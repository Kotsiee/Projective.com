# Product Specification — Projective

> **Canonical business/product source of truth.** This document was renamed from `brain.md` (same
> `documentation/business/` folder) during the July 2026 restructure — content moved verbatim. It is
> the **absolute, overriding authority** for all business logic, workflows, escrow, hiring, stage
> lifecycles, the sitemap, and visual identity. Its technical counterpart is
> [`documentation/architecture/SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md)
> (formerly `brain2.md`). If any other document conflicts with this one on a business rule, **this
> file wins.** Governance: root [`CLAUDE.md`](../../CLAUDE.md), folder [`CLAUDE.md`](CLAUDE.md), and
> [`documentation/CLAUDE.md`](../CLAUDE.md).

App Name: Projective

Projective is a collaborative freelancing marketplace that enables businesses to hire entire
teams—functioning as "micro-agencies"—to deliver projects end-to-end. By replacing fragmented
individual hiring with structured, stage-based team collaboration, we provide the predictability of
an agency with the cost-efficiency of the gig economy.

[toc]

## Features

### Stage-Based Projects

Projects on Projective are not monolithic. They are decomposed into atomic, actionable **Stages**.
This modularity ensures that payment (Escrow) is only released upon verified progress. Every stage
is categorized by the **CREATE** framework to define its objective:

##### The CREATE Framework

- **Create:** Asset generation and production (e.g., UI Design, Code Implementation, Copywriting).
- **Run:** Operational and maintenance activities (e.g., Server Management, Social Media Posting, Ad
  Monitoring).
- **Educate:** Structured knowledge transfer (e.g., Programming Tutoring, Language Lessons).
- **Advise:** Strategic consulting and high-level guidance (e.g., Architecture Review, Business
  Strategy).
- **Test:** Validation and quality assurance (e.g., Bug Hunting, Security Audits, User Testing).
- **Empower:** Final handover and client enablement (e.g., Team Onboarding, Documentation Delivery).

#### Stage Formats

To accommodate everything from software development to live consulting, Stages exist in two distinct
functional formats.

##### 1. Deliverable-Based (Pipelines & One-Offs)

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
  3. **Review:** Client reviews the submission against the checklist.
  4. **Resolution:** Client Accepts the submission (the ticket completes and its escrow is released
     to the payee) or Requests Revision (Moves back to In Progress). Accepting asks for one
     confirmation first, since it releases money for good. Approving the stage pays out any escrow
     still held and closes the stage (Decision #194). A stage nobody was ever hired on cannot be
     approved — there is no one to pay — and a prepaid ticket still unclaimed when a hired stage is
     approved is refunded to the Client and left open, not completed (Decision #213).

##### 2. Session-Based (Services)

This format is used for time-bound, synchronous interactions. It relies on real-time presence and
verified attendance rather than asynchronous file uploads. It is the primary engine for Advisors,
Tutors, and Consultants.

###### A. Scheduling & The "Proactive" Calendar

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

###### B. Verification: The Digital Handshake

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
  (Decision #383, ruling R6).

###### C. Financial Integrity & The 24-Hour Rule

The financial lifecycle of a session is governed by strict "Time-to-Event" (TTE) windows to protect
both the freelancer’s time and the client’s capital.

| Event                        | Timeline                     | Financial Outcome                                                                                                                                                                                                                                                                                    |
| :--------------------------- | :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Booking**                  | At Checkout                  | **Escrow Locked:** Funds are held by Projective.                                                                                                                                                                                                                                                     |
| **Cancellation (Standard)**  | $>24\text{h}$ before         | **Full Refund:** Escrow returned to Client.                                                                                                                                                                                                                                                          |
| **Cancellation (Late)**      | $<24\text{h}$ before         | **Forfeit:** Escrow released to Freelancer (Time Protection).                                                                                                                                                                                                                                        |
| **Freelancer Cancel**        | Any time                     | **Auto-Refund:** Full Escrow returned to Client immediately.                                                                                                                                                                                                                                         |
| **Reschedule**               | Decided $>24\text{h}$ before | **Moves only outside the cancellation window:** a move must be decided before the cancellation-notice window opens, so every attendee can still cancel against either time. A provider-proposed move carried inside the window counts as a provider cancellation for anyone who did not vote for it. |
| **Booked inside the window** | Within 60 min of booking     | **Grace:** a booking made inside the cancellation window may be cancelled for a full refund within an hour, while the sitting has not started.                                                                                                                                                       |
| **Session Complete**         | T + 0                        | **Review Window:** 24-hour countdown begins.                                                                                                                                                                                                                                                         |
| **Payout Release**           | T + 24h                      | **Automatic Release:** Payment sent to Freelancer wallet (Negative Consent) as **Pending**; it becomes Available after the 7-day clearing window (§Escrow, Wallets & Finance 5).                                                                                                                     |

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
delivered (the dissent exit, Decision #344 (f), Option A). A late cancellation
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

###### D. The Session Workflow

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
   Fixed](#why-sessions-are-fixed), Decision #642).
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

#### Logic Summary Table

| Feature                  | Deliverable-Based           | Session-Based           |
| :----------------------- | :-------------------------- | :---------------------- |
| **Primary Project Type** | Tasks / One-Offs / Pipelines | Session Services       |
| **Success Metric**       | Completed Checklist / Files | Time Spent / Attendance |
| **Escrow Trigger**       | Starting the Ticket         | Booking the Slot        |
| **UI Representation**    | Kanban / Timeline           | Calendar                |

---

### Freelancers & Teams

Projective treats individuals and groups with the same level of architectural flexibility. Whether
you are a solo consultant or a global collective, the platform provides the infrastructure to manage
work, money, and time without the administrative overhead of traditional agency registration.

##### The "Virtual Agency" Concept

Teams on Projective exist to eliminate the legal and financial friction of collaboration.

- **No Incorporation Required:** Form a group, invite members, and start accepting enterprise-level
  projects without setting up a legal entity or a joint bank account.
- **Freelancer-Only Space:** The Teams workspace belongs to the freelancer side of the platform. It
  is visible only when the active persona is a Freelancer profile, and is never surfaced to a
  Client/Business persona. `/teams*`, the Create Team action and every team write are
  freelancer-only: client and operator (`org.users_public.is_operator = true`) accounts are refused
  in the app **and** the database (Decision #228 (A)). A member acting as a team keeps its console
  whatever their personal persona; anyone else who types a `/teams` address is sent to `/home`, which
  says why. A Business stays open to any adult account.
- **Additive, Unlockable Personas:** A user's persona is not fixed at signup. Someone who onboarded
  as a Client/Operator can unlock a Freelancer profile at any time from the **Become a Partner**
  conversion page (`/become-partner`) — the freelancer suite layers on top of the same identity and
  reputation, and the two are switched from the account menu. A freelancer profile carries the
  seller's **skills** (used for discovery ranking); it does **not** carry an hourly rate —
  Projective does not treat a signalling hourly rate as a platform field. Unlocking is free,
  idempotent, and immediately activates the Freelancer persona; the person chooses one to ten
  starter skills from the platform's skills taxonomy on the way in, and lands in their profile
  editor to finish the go-live baseline (Decision #150). Reaching the profile's **go-live
  milestone** (a baseline of photo, headline, story, and at least three skills) is what lets a
  freelancer publish publicly, sell premium services, and apply to workspaces — this can happen
  before the profile is 100% complete. A seller's profile is **complete** when it also has a payout
  method ready and published working hours; a buyer's checklist is photo · headline and story ·
  published working hours, with no go-live milestone. The account menu shows that completeness as a
  ring around the person's avatar and, below 100%, a setup nudge listing each remaining step — every
  step DERIVED from stored data, and a step the platform cannot check is left out rather than
  counted (Decision #149).
- **Draft-First Creation:** Creating a Team is deliberately low-friction — a member supplies only a
  display **Name** (2–80 characters) and a unique **`@handle`** (3–40 lowercase letters, numbers
  and inner hyphens, never a reserved route word — the database's rule, TEAMS_AUDIT F2). The Team
  is created instantly in a **Draft/Unverified** state; the rest is completed afterwards from the
  console. Its Overview leads with a setup band of five steps, each DERIVED from stored facts:
  invite a second member (two ACTIVE members are required to apply — an invitation still out does
  not count, Decision #228 (E)), set the split, complete the public profile (mark and one-liner),
  verify the owner (the payout-ready gate, Decision #196), and publish. A step's action is offered
  only to a member who holds its right (the same right that opens its module), so a plain member
  sees where the team stands and no control they cannot use. Verifying the owner is the owner's own
  identity check, so only the owner is offered it — in their personal settings, never to an admin —
  and once it is with the reviewers the step says so and offers nobody anything. The next open step
  carries the band's one filled action; Publish is offered only once every step before it is done.
  The band is dismissible per member, and the two-member rule and the verification lock still show
  once it is hidden. The `/teams` roster card's "% set up" (and its needs-setup filter) counts the
  same five steps.
- **Bringing people in (a Team or a Business alike):** a member who may invite opens **Invite**
  from anywhere in the console, and it opens in place — it never takes them to Members. One field
  takes `@handles` and email addresses together (the text decides which; a paste of many is read
  whole) beside the role they are invited as, and one Invite issues up to ten invitations at that
  role — each still names one person or one address that only they can accept, for 14 days; people
  invited at different roles are invited in turn. Only roles the inviter may grant are offered; the
  plan's free seats ("3 of 4 seats available") cap the batch, and on a Business, a role past the
  plan's manager headroom closes Invite. A refusal never unsends the others: what was refused stays
  in the field with its reason. Under the link, **People with access** lists the members, each role
  changeable and each member removable exactly where the inviter's rank allows (Decisions #318,
  #405).

  > **An invite link asks; it never seats.** Whoever may invite can make the entity's **invite
  > link** — one at a time, naming the role a request asks for — copy it, share it, **reset** it
  > (the old URL stops at once) or **turn it off**. Opening the link asks the person to sign in,
  > shows the Team or Business, the role and who shared it, and offers **Ask to join** with an
  > optional note. Asking files a **join request** in Members › **Requests**, and whoever may invite
  > is notified; they **approve** it (at that role or another they may grant) or **decline** it, and
  > the asker may withdraw it. A request holds no seat and grants nothing: approving runs every check
  > an accepted invitation runs — the seats, a Business's manager cap, a Team's freelancer-only and
  > payout-ready rules — and is refused with the reason when one fails. A link is refused to a
  > member, to someone already invited or already asking, and on an archived entity (Decision #318,
  > reversing the 2026-09-28 cut of share links and join requests).
- **Automated Payment Splitting:** Payments are distributed at the moment of Escrow release. If a
  Stage payout is $1,000, Projective automatically routes percentages to individual member wallets
  based on predefined **Contribution Agreements**. A Team chooses its **split template** (Co-op ·
  Finder's fee · Benevolent dictator) and sets its members' stakes on its Payouts module. A member
  who may manage the Team's finances can write the template; which templates a plan unlocks is data;
  rounding dust always stays with the Team Vault. When a member leaves, their stake is redistributed
  over the members who remain by the team's split rule (Decision #337, ruling M10 (b)). A team that
  drops below the plan its template needs falls back to Co-op, and a departed finder's cut is
  dropped rather than paid on: it joins the members' split (ruling M10 (a)). The rules and figures are in
  [`finance-model.md` §5](finance-model.md#5-team-payouts-per-stage-smart-splits) (Decisions
  #228 (F), #234).
- **Unified Identity:** Teams can create "Services" (Sessions) and bid on "Projects" as a single
  entity, building a collective reputation and portfolio.
- **The public page:** a Team's storefront is its `/@handle` — showcase, services, the public
  roster, its collective reviews and its own Standing — while `/teams/:teamHandle` is the members'
  console. The page opens for anyone while the Team is **active** and **public** or **unlisted** (an
  unlisted Team by its link only, never listed). While it is a **draft**, **archived** or
  **invite-only** the page is missing to everyone outside it — worded exactly as an unknown handle —
  and its members see it with a note saying why ("Only members can see this until the team is
  published", and for a Team created invite-only, "…and no longer invite-only"); a member who may
  open the Team's Settings also gets a link to them there, and so does a Business's (Decision #713). A
  Team is created draft and invite-only (Teams P1).
- **The console:** a Team's or Business's console opens on `/home`'s command center over the entity
  (Decisions #713, #715, #718), with no header band over it: a hero in the canvas — a full-width top
  bar with Act as centred and a `···` menu at the far right (its public page, its profile and its
  settings, as the viewer may open them), then the centred mark, name and `@handle · lifecycle ·
  Standing rung · available balance` (the balance to those who may see money) — then the Overview ·
  Analytics · Activity tabs with Settings at the row's far right, then one
  slim score pill, then what needs the viewer, its active work and its proposals (a Team) or recent
  escrow and spend (a Business), beside the next 48 hours of its calendar and its roster and split (a
  Team) or its wallet (a Business). Every region is one solid tile; active work is a list of rows
  inside its tile, never cards. An empty region is an icon, a title and at most one way onward; what a
  region is for is its heading's `?` hint. Analytics folds in Standing; Activity is the entity's
  money, work and membership history.
- **The console's score pill (Decision #715):** one split pill — its left half opens the steps, its
  right half takes the next one in place. A **Team** shows its canonical **Discovery Score** (the Discovery Score section below;
  `search.fn_compute_team_discovery_score`, Decisions #670/#675/#689/#690) on every team, draft
  included, to members who may edit its profile; there is no second team score. A **Business** shows
  its **Readiness Score** (`org.fn_compute_business_setup_score`, 0–100) until it reaches 100, in four
  phases that follow a person's onboarding (Decision #719): **Profile & trust** — the business
  profile completed (25, earned part by part: the brand mark 10, a headline 5, a description 5, the
  location 5) and the business verified (KYB, 30); **Team** — a colleague invited (15); **Money** —
  money added to the pooled wallet (15) and spend rules set (5; offered on Business Pro only, so
  credited to a Free business); **Go live** — published (10). Each step names who may take it (KYB is the owner's); a viewer who may not take the
  next one sees it as plain text, not a link. The Readiness Score ranks nothing — it is a
  setup guide, never a discovery input.
- **One breakdown for both scores (Decision #716, amended by #719):** either left half opens the
  current phase's open steps in a small panel first and, from its corner, the full breakdown, exactly
  as on Home; a business with nothing left in its current phase opens the full breakdown directly.
  The bar fills in order, phase by phase, so a later phase never lights before an earlier one. A
  Business's full breakdown is the score, a bar split by phase, the four
  phases, the open steps first and the done ones under "Completed", each step with its own symbol and
  points, and the footer's link to the scoring guide (`/help/discovery-score#businesses`). A
  business's phases are never locked — each is done, current or open — and a step the viewer may not
  take stays listed, unlinked, saying whose it is ("The owner verifies the business"). The
  profile step lists its parts beneath it, each opening the console Profile at its own editor.
- **Publish where the draft is managed (Decision #719):** a draft team or business offers
  **Publish** to whoever may manage its settings in three places — the console's side lane, under
  its name; the Overview's hero, under the facts line; and Settings. Publishing makes it live and
  public at once; an archived one is restored, never published.
- **A complete profile before Publish (Decision #720):** a draft is published only once its profile
  is complete — the same parts its score counts: a business's brand mark, headline, description and
  location; a team's photo, headline, story and two showcase pieces. Nothing else holds it (KYB, an
  invitation, money and the roster wait on other people). Pressing **Publish** while a part is still
  open takes the member straight to that part's editor on the console Profile, the first in the
  score's order; with nothing left it opens a confirmation saying what publishing does (what the
  page does under its visibility, what being live lets the entity do, and that it never returns to
  draft), and only that confirmation publishes. The server refuses a publish whose profile is
  unfinished, so a part cleared in another tab is caught too. A restore is never held by it.
- **Profile:** a Team's or Business's Profile is its own lane row under Core operations, right below
  Overview (`…/profile`, for whoever may edit the page; Decision #715). It is the public `/@handle`
  page in its owner layout — Back to the Overview, the score pill, a preview toggle (View as a
  visitor) and Settings as icon buttons — editable in place block by block (one editor per block, on
  the page and here), its tabs addressed as `?tab=`. `/@handle` stays the public page.
- **Settings and the lifecycle:** a Team's or Business's Settings (`…/settings`, Decision #713;
  for members who may open any of its sections) is built like the person's own: a page head (its
  title, and Publish while the entity is a draft) over a searchable rail of sections beside one at a
  time — General & identity, Members & access (a list of where each is managed), Verification &
  payouts, Billing & plan, and Lifecycle. The bare address opens the first section the member may
  open, with what needs their attention above it while anything does; there is no page of section
  cards (Decision #715). It holds the display name (editable by whoever may edit the profile; the
  `@handle` never changes), its visibility (public · unlisted · invite only), and its lifecycle. A
  draft is **published** from there by anyone who may change its settings — which lists it as its
  visibility allows and lets it apply once it has two active members; a published Team never returns
  to draft. **Archiving** (the owner, or whoever holds the archive right) is refused while money is
  held in escrow for the Team's work, while it is still assigned to live work, while its wallet
  holds money or money is still clearing into it, or while a withdrawal from it is in flight, and
  Settings names each of those before anybody presses Archive, with a link to where it is cleared
  (the wallet, or the Projects module) — never an Archive button that would fail. While a Team is
  archived its members can still read its wallet, but nobody adds, spends, distributes or withdraws
  money until it is restored, which gives everyone's rights back (the same holds for a Business). **Restoring** an archived Team
  brings it back **active if it was ever published, otherwise as a draft** (Decision #250 (c)); the
  platform decides which, from the Team's own history, and the Restore control says which it will
  be. A Business restores by the same rule (#236 (d)) (Teams C6).

##### Role-Based Access Control (RBAC)

A Team member's authority is a **role** plus per-member overrides, resolved to workspace
**capabilities** (the role's, plus what was granted, minus what was revoked), and every team write is
checked against a capability, never against a role's name. The preset roles are **Owner · Admin ·
Lead · Member**. What each preset holds, how they rank, and which capabilities a Team can hold at all
are the database's, in
[`database/org/Functions.md` §6](../database/org/Functions.md#6--the-permission-engines-sql-twin)
(Decisions #228, #250). A Team adds **custom roles** on top of a preset. The role editor offers
ready-made **role templates**, kept as data; the first is **Contributor**, a one-click custom role
based on Member (Decision #250 (a)). Today it carries the team Member preset's capabilities under
its own name and summary; whether it should add a grant is open (Decision #264 FLAG (a)).
Contributor is a template, not a fifth preset. Who may use the Teams workspace at all is the
freelancer-only rule above (Decision #228 (A)).

##### Resource Allocation Logic

Teams have total flexibility in how they deploy their talent across a Pipeline or One-Off project:

- **Solo-Stage:** One member is dedicated to a single project.
- **Sequential Handover:** Member A handles the "Design" stage; Member B handles "Development."
- **Collaborative Stage:** Multiple members assigned to a single "Stage Ticket" to work in parallel.

#### Work Management Tools

Both Solo Freelancers and Teams have access to "Meta-Management" tools to handle their internal
throughput.

##### The Global Workload Kanban — **Planned** (Decision #338, ruling P3)

Users can track their entire business lifecycle through a customizable Global Kanban. This board
aggregates data from all active projects and proposals. When it is built it is a read-only board
over the same Workload Intensity sums the claim check uses:

- **Proposals Sent:** Track open bids and active negotiations.
- **Ready:** Projects/Stages where Escrow is locked and work can begin.
- **In-Progress:** Active tickets currently being worked on.
- **Complete:** Finalized work awaiting its review window and payout.

##### The "Board" Tab (Stage-Level)

Inside every Project Stage, next to the "Chat" and "Files" tabs, is the **Board**.

- This is a granular, internal Kanban specifically for that stage.
- **Purpose:** To break down a "Deliverable-Based" stage into micro-tasks (e.g., "Initial Sketch,"
  "Color Pass," "Exporting").
- **Client Visibility:** Clients can see the progress of the Board to maintain transparency without
  needing to interrupt via chat.

#### Sessions & Scheduling

Projective’s Session engine functions as a high-integrity calendar, similar to enterprise tools like
MS Teams or Google Calendar, but with integrated financial protection.

##### The Proactive Calendar

- **Two things, not nine** (Decision #388). A person's calendar holds **Events**, which have a length
  (meetings, calls, syncs from a connected calendar, a project's sessions), and **Reminders**, which
  are a moment (deadlines and their own alerts). Creating an entry asks which it is, and the filter
  narrows by the same two.
- **Reading an entry is not leaving the calendar.** Picking one opens it in an inspector beside the
  grid: what, when, where, who and the agenda, with Join and copy buttons for the link and passcode. Its
  host changes the title or a time where they read it, one field at a time. The agenda and the
  meeting each have their own Edit, and an entry with no meeting has Add meeting: each opens the full
  editor, the same dialog an entry is created in, with that section in focus: the agenda on Details
  with the cursor at the end, the meeting on its own Meeting tab (Decision #711). Anything else is one
  press away in that editor (Decision #700). The editor's header carries what the entry is and how it
  sits in the week (its colour, whether it is an Event or a Reminder, its availability and its
  routine), so Details holds only what it says: when and how it repeats, the agenda, the reminders,
  and whether it stays on Projective. The
  editor's Reschedule tab appears only once someone besides the host is on the entry, since until
  then there is no one to agree a new time with.
  Someone who prefers a lighter touch can set events to open in a small popover instead (Settings →
  Scheduling & calls), and step up from there. Below a laptop's width the inspector slides in as a
  drawer. An entry's address names it, so a reload or a shared link lands on it.
- **A meeting is opt-in** (Decision #700). A new Event has no meeting: its provider reads None, and
  it reads "Event", not "Event · Meeting", until it has one. Its host adds one on the editor's Meeting
  tab, which also holds who is invited, the lobby's link to share, and everyone's answers: a room Projective makes on Google Meet, Zoom or Microsoft Teams through a connected
  account, or a link of their own. A pasted link must be on a supported video service (the allow-list
  in Help → Calendars & integrations), and a Twitch or YouTube link only while that stream is live or
  scheduled, which the server checks against the platform; the save refuses anything else, whatever
  the client sent. A made room's link shows read-only with Copy and Regenerate. Regenerate makes a new
  room and the old link stops working for everyone who holds it; the server allows it once every 15
  minutes and three times in an hour, and until then the button is disabled and says when it opens.
  With no account to make the room on, the host is offered Connect, which opens Settings → Integrations
  → Video calls over the editor without losing the draft, or a link of their own. In local
  development a made room is a real Jitsi room, so a developer's link opens. On the grid, a card shows
  the faces of who else is on it only when someone else is, and its meeting's provider as a small mark
  in a white circle on its own line under the time.
- **Reminders are each person's own.** Everyone on an entry hears about it when they chose to: up to
  five alerts, up to a week ahead, in the app, by email, or both (one alert per lead time, Decision
  #711). Everyone has a default (ten minutes before,
  in the app, until they change it) and can set any entry differently, whichever seat they hold, and
  nobody else sees or is bound by it. An entry that moves alerts again at its new time, and one made
  inside its own lead still alerts once. A session keeps its own T-60, T-15 and T-5, a call its own
  reminder, and a connected calendar's entry the alerts its provider sends.
- **A routine keeps a cadence as one thing** (Decision #389). The gym, focused work, language study:
  a person groups recurring entries under a named Routine, which lists once in the agenda and unfolds
  when they want the detail, so a daily habit is not forty disconnected rows. Entries drag in and out,
  an entry from a connected calendar can be organised too, which changes nothing at its provider, and
  a routine can carry the cadence its new entries repeat on. A routine organises time and never scores
  it: no check-off, no completion, no streak (§5 keeps attendance streaks out on purpose).
- **Any entry can repeat, routine or not** (Decision #711). Daily, every weekday, weekly, monthly or
  a custom rule, or the days an Availability template already follows. A saved entry that stands
  alone and has nobody invited can take a cadence later, which lays its series down when it is
  saved; one with guests cannot repeat until a series can take invitations.
- **An edit to a repeating entry reaches the whole series unless its owner says otherwise**
  (Decision #712). Opened from any occurrence, the entry shows the series' own rule, and Save changes
  every occurrence alike: title, agenda, place, colour, routine, availability, meeting room, the
  owner's own reminders, time, length, and the rule itself.
  - **Moving to another day moves the series.** A weekly Wednesday series moved to Thursday from any
    occurrence repeats on Thursdays from its first date.
  - **A new rule re-lays the series from its first date.** Occurrences still on a date keep their
    room and reminders, new dates are added, and dates the rule no longer reaches come off the
    calendar (archived, never deleted). Taking the rule off keeps the occurrence being edited and
    takes the rest off.
  - **This event only** saves the edit on that occurrence alone. It leaves the series and stands on
    its own, and the series keeps a gap on its date, so no later series edit lays an occurrence there
    again or touches the one that left. Dragging an occurrence on the grid moves it alone, the same
    way.
  - A series edit reaches its past occurrences too, as it does in other calendars. An occurrence
    deleted on its own stays off when the series is next edited.
- **Whether an entry blocks bookings is its owner's call** (Decisions #389, #701). An entry's
  availability is one of four, each shown with its dot:
  - **Busy** (stored `disruptive`) counts as busy for discovery calls and session bookings.
  - **Tentative** is a hold. Paid discovery calls and paid services treat it as busy. A free meeting
    with the owner's own teams, friends, businesses and projects may still be held over it, because
    the owner's clash check for an invitation lets it through. A free (courtesy) discovery call is
    refused over it too: the call gate reads the entry's availability, not the price.
  - **Available** (stored `passive`) leaves the time free, so a client can book over it. It shows on
    the grid as a hatched ghost rather than a solid card.
  - **Not working ⁄ Out of office** blocks every booking, as time off, and reads as Out of office in
    the owner's status.

  An entry takes its routine's setting on joining and follows it, unless its host set it apart.
  Leaving a routine gives a non-Busy entry its time back: it is Busy again until its owner says
  otherwise (Decision #441). A commitment somebody else relies on (a booked session, a call, an
  engagement's meeting, anything with people on it) always holds its time as Busy. An Available
  routine's details point to matching Session Services on the marketplace.
- **An imported calendar becomes your own entries** (Decision #442). A calendar file (`.ics`,
  `.ical`, `.vcs`), picked from Import or dropped on the calendar, is saved as the person's own
  events, which they edit, move, colour, give a room and file under a routine like any other; it does
  not follow later changes to the original, which is what connecting a calendar is for. A whole-day
  block is a whole-day entry however the file wrote it, and an entry the file marks as free time comes
  in Passive, so it does not start blocking bookings. Nothing is written twice: an entry already on
  the calendar, or repeated inside the file, is left out, and a cancelled one is not imported. A
  repeating series stays one repeating entry, and so do several identical entries on a regular
  pattern. A larger file (more than eight entries) is reviewed before anything is saved, where entries
  can be merged into one repeating entry, gathered into a new routine, split apart or left out.
- **An entry takes a colour of its host's choosing** (Decision #408). One of twelve: Default, which
  keeps the colour its kind is drawn in, and the eleven hues a folder can take in Files. Everyone
  the entry is shown to sees it in that colour, and the rules of an availability template take the
  same palette, so a week's hours read apart at a glance. The default template's working hours keep
  their rule's colour on the owner's Events calendar too, as a light wash with a solid edge
  (Decision #698). Text on a filled block is white or near-black, whichever reads at 4.5:1 or
  better on that colour. Past the palette, the host may pick a colour of their own (**Custom colour**
  at the end of the swatch row, Decision #701). An entry and a template rule can both take one. It
  is stored as that exact colour and drawn as picked, with its text ink chosen by the same 4.5:1
  rule. Unlike a swatch, it does not shift with dark mode, the colour-blindness overlays or high
  contrast, which is the trade-off the owner accepted.
- **Availability is edited in plain words** (Decision #698). A template rule is Available for
  booking, Only these hours (replaces the day) or Unavailable (block out hours). A block on the
  availability grid is titled with its rule's name and shows the price of a call that starts in it
  (Free, or the amount) where it fits. The open rule keeps its name, its sentence and Close pinned
  while the form scrolls. A time range splits around a 1-hour break in one press. Hours drawn on a
  day no weekly rule covers become a new rule, which opens in the editor. Save and Discard appear only
  when there is something to save, and each template says how many services and profiles use it. The
  RRULE field explains itself and links to the availability guide in the help centre
  (`/help/getting-started/set-your-availability`).
- **Invitations** (Decision #390). The host of an entry can invite anyone on Projective to it, up to
  50 people, and each hears in the app, by push and by email. An invitation waits under Invitations
  beside the search, and as a hatched ghost on the grid, holding none of the reader's time until they
  answer. Accept or Tentative hold it. Decline takes it off their calendar, and its link still opens
  it if they change their mind. Anyone invited can propose another time instead, by the Handshake and
  Majority Decision below: with one guest the other person says yes, and with more, the host puts the
  times to a vote. The host hears of a proposed time, the guests of a vote, and everyone of a move.
  The host can withdraw an invitation, and deleting the entry withdraws them all, and each person is
  told. A series takes no guests yet.
- **Guests** (Decision #391). A host can invite an email address as well as somebody on Projective,
  and that person needs no account. They get an email with a link of their own, which opens a page
  with none of Projective's navigation, showing the title, the time and who invited them. The link
  alone answers Accept, Tentative or Decline, and the host's roster shows it. Joining the call takes
  more: only somebody who has said they are coming can ask for a code, it goes to the invited
  address, and a forwarded link gets nobody in without it. Each join is recorded against the guest,
  the link and the device, for an investigation. Everyone but the host sees "Guest", never the address.
  An address is only ever an address: nobody can use an invitation to learn who owns one, so somebody
  with an account is invited the same way. They move the seat onto their account themselves, from
  that page, once the address is verified on it, because doing so shows their name to the host and
  the other guests. A guest has no vote. An entry with only guests moves freely, a new time reaches
  them by email and asks them again, and with people on Projective on it too, the round runs among
  those people. A withdrawal or a deleted entry reaches a guest by email. A paid sitting, a booking, an
  engagement's meeting and a discovery call never take a guest. Somebody under 18 can only invite
  people on Projective. A person can invite 50 addresses a day, and an address gets at most 10
  invitations and new times a day, whoever sends them; a new time past that waits a day and says the
  latest time when it goes. Every email a host causes offers a way to stop them, from any link ever
  sent, the wording is fixed, a link in a title is hidden, and an address is forgotten 30 days after
  the event. The option appears only where email can really go out.
- **A clash is said, never enforced.** An entry or an invitation that overlaps what already holds
  the reader's time says "Clashes with" what, in the list, the inspector and, as the times change,
  the event modal, which also sees time off and discovery calls. Nothing is refused for it: two
  meetings at once is the reader's call. An unanswered invitation counts what it would clash with
  and takes nothing itself, and time left passive holds nothing.
- **Work Windows:** Freelancers set their availability based on their local **Time Zone**, which the
  system automatically converts for the Client.
- **The Proposal Flow:** 1. Freelancer/Team proposes a Date, Time, and "Location" (Integrated Zoom,
  Google Meet, or Teams link). 2. **Notifications:** Attendees are notified via Webhook-driven
  Email, SMS, and In-App Push. 3. **The Handshake:** Attendees can **Approve** or
  **Counter-Propose**. 4. **Majority Decision:** In multi-attendee sessions (Group Sessions), a
  change in time requires a majority consensus to be finalized. (Delivery channels, the meeting link
  and the majority's denominator: §Stage Formats 2A.)
- **Connected calendars are two one-way flows** (Decision #383, ruling R3). A connected Google or
  Outlook calendar blocks bookings and shows here with what its entries say (title, repeat pattern,
  location, notes, meeting link), read-only, to its owner alone; everyone else sees Busy (Decision
  #387). A series,
  connected or Projective's own, is one row in the agenda list, on its next occurrence, and states
  how it repeats in its details; the grid still draws every occurrence. A person who turns
  on publishing gets a separate Projective calendar at that provider, holding their Projective
  events with a Projective join link and no attendees, each as a plain event that blocks that time
  or, when passive, leaves it free; a routine is never named there. An agreed discovery call goes there too, for
  each party who publishes, as "A call on Projective" so that neither is named. It comes off when
  the call is cancelled, and while a new time waits for an answer. An edit made at the provider
  never moves a Projective event: a time moves only through the reschedule rules here. An entry
  marked Projective-only is never published. Calendly and Notion Calendar have no connector of their
  own, because they read and write the same Google and Outlook calendars (ruling R9).

##### Cancellation & Escrow Protection

- **Freelancer Cancellation:** If a Freelancer cancels a session, the system triggers an **Immediate
  Full Refund** of the escrowed amount to the attendee(s).
- **Attendee Protection:** If an attendee cancels more than 24 hours in advance, they are refunded.
  Within the 24-hour window, the Escrow is forfeited to the Freelancer to compensate for the lost
  time slot. The reschedule window and the late-booking grace are in §Stage Formats 2C.

---

### Projects & Services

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

#### The Three Work Flows

##### 1. One-Off Projects (The "Sprint")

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
  moves only by both sides' agreement (#338 P5 (c)). Met, the bonus is paid with the stage's release;
  missed, or on any other exit (a Fair Exit, a dispute ruling, a refund of the escrow, a removal
  before the work is approved), it goes back to the client at once with no fee taken. Its rate is in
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

##### 2. Pipelines (The "Engine")

Pipelines are designed for high-volume, recurring, or complex multi-part work.

- **Structure:** Multiple "Tickets" moving through various columns/stages.
- **Dynamics:** Ideal for ongoing maintenance, content production, or software development where
  work is fed into the system continuously.
- **Deadline Bonus:** the same funded bonus as a One-Off (above; Decision #337, ruling M7), held
  per ticket and stage and judged the same way.
- **Visualization:** **Kanban Board.** Focuses on throughput, bottlenecks, and the current status of
  various work units.

##### 3. Session Services (The "Sync")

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

#### Services vs. Projects

The distinction between a "Project" and a "Service" lies in **Who Architects the Stages.**

| Attribute        | Project                               | Service                                            |
| :--------------- | :------------------------------------ | :------------------------------------------------- |
| **Originator**   | Client                                | Freelancer / Team                                  |
| **Definition**   | Client posts a Request.               | Freelancer lists a "Productized Service."          |
| **Architecture** | Client & Freelancer negotiate stages. | Freelancer pre-determines the stages/lesson plans. |
| **Flow Type**    | Usually One-off or Pipeline.          | Can be One-off, Pipeline, or Session-based.        |

##### Productised Services

Services allow freelancers to act as the "Lead Architect." A client may initiate a request (e.g., "I
need a 4-week SEO Audit"), but the freelancer provides the template. The client purchases the
service, and the corresponding Kanban, Timeline, or Calendar is automatically instantiated based on
the freelancer’s pre-set workflow.

**The seller owns the engagement; the buyer is its client (Decision #427).** Instantiating a service
makes the freelancer (or their team) the project's owner and records the buyer as its client — the
same shape a session engagement has always had. The seller is seated on every stage, edits the
project's details, adds stages and staffs it. A seat is not a claim: a ticket the client funds is held
with nobody to pay until the seller, or a member of the seller's team, claims it, so the claim's
workload cap applies and unclaimed money comes back on the prepaid window (Decision #466). The
client reads those details and never edits them,
and keeps every commercial act: creating every ticket (the project's details the seller edits never include its tickets: Decision #427 (a), confirmed 2026-11-24), funding them from their own wallet or card,
reviewing and approving the work, paying for revisions, and completing, cancelling or archiving the
engagement. The workspace opens on its **Overview** for both sides — for the client, the service's
scope, its provider, its status and each stage's deliverables — and names the other party from the
viewer's side: the client sees who provides it, the provider who it is delivered for.

**The seller decides how intensity sells (Decision #417).** Every stage of a Pipeline service states
its intensity — Low, Standard or High (§The Weighting Engine) — and the service sells it one of two
ways. **Fixed**, the default for a productised service: each stage sells at its one intensity and its
one price, and the stages a client instantiates arrive with both locked, so no ticket can change
either. **Tiered**: the client picks the intensity per ticket, priced at the Standard price scaled by
the platform's tier multiples, or at the Low and High prices the seller set for that stage — a Low
price never above the stage's price, a High price never below it. Either way the terms are the
seller's commitment once the service is instantiated: like the revision allotment, they are frozen on
the engagement, for its seller as much as its client.

**A bought stage keeps the listing's CREATE category (SC2, #417 (c)).** The seller picks one CREATE
category for the listing (§The CREATE Framework). Every stage the listing becomes in a client's
engagement carries it, whether the service was added to projects, bought at checkout or bought on a
quote's terms. An untyped listing gives untyped stages. It labels the work only: it weighs nothing in
$W_i$ (Decision #338, ruling P4).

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

##### Extension Logic

For both Projects and Services, the "End" is non-binding. If a client and freelancer agree to
continue, new tickets (for Pipelines) or new sessions (for Services) can be added to the existing
engagement, maintaining the historical data and communication thread.

An engagement **completes** on its own when its last stage settles: every stage paid or cancelled,
every ticket ended, nothing held or reserved. Its client may also complete it while it holds no
money, which closes the work nobody funded. Completing it opens its reviews and tells the other side.
A completed engagement takes no new money, so continuing it starts with the client's **Reopen**,
which returns it to active with its history and its thread intact (Decision #546).

---

### The Entity View — the public evaluation & purchase surface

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
[`DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) §D.7–§D.8.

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

---
### The Public Profile — the entity's editorial front page

`/[handle]` is where a visitor decides whether to open a conversation. It is the destination of
every `@handle` on the platform — a card's owner line, a message sender, a review author, a roster
row — and its job is to make an entity's **work, standing and story** legible in one screen, not to
list every table the entity has a row in.

**One page, four sections — and a seller's listings above them.** The profile is a single column:
a split hero, a context bar, a seller's **Services row**, a seller's **Products masonry** directly
beneath it, and a four-section tab bar over the routed section body. The Services row is its own
region because it is the thing a seller is hired through: it renders directly above the tabs on
EVERY section — one row of listings at first, with a "Show all" disclosure when more exist — so it
never depends on which section a visitor arrived at. The Products region follows the same clamp:
the masonry's first row (exactly its column count of tiles) at first, the full interlocking columns
on "Show all". A product tile is the work tile's register — a prominent picture with compact, muted
metadata beneath it — and is sized from the picture's own measured ratio inside the showcase band
(§Assets & Attachments), so the same picture is the same shape on the profile, on Explore and in an
entity view's rails.

**The chrome follows the reader down the page.** The hero's controls are the page's one conversion
rig, and a visitor who has scrolled to the portfolio has scrolled past them — so the moment the rig
leaves the screen, a condensed identity **migrates into the shell's header band** (the same strip a
listing's identity condenses into on its own page): the way back, the avatar, the name and its
crest, `@handle` and the entity kind, the live **Available now ⁄ Away** badge with the seller's
local time, the rating as one jump to the reviews, and **the same rig** in its compact size. It is
the hero's rig, not a copy: a listing picked from the band opens the modal a listing picked in the
hero opens, and the band reveals exactly as the hero's controls leave, so the two are never on
screen together. Beneath it the four-section tab bar is the page's own sticky element: a plain
full-width strip in flow, and — once it has scrolled up to a small gap under the band — a floating
glass pill of the tabs' own width, the same glass as the band, over the content scrolling beneath.
Nothing about the bar's box changes between the two states, so the page never shifts under the
reader. On a guest's phone the shell renders no header band, so the hero's rig scrolls away like
any in-flow control; the tab bar still pins.

**Every page in the Explore tree knows the way back.** A profile and a listing both carry a
contextual **Back** — in the page's own header (a quiet arrow + "Back" above the profile's avatar;
the listing's start rail and inline link) and as a compact circle at the start of the migrated
band. It walks a session-scoped stack of the visitor's own Explore visits (`/explore` with its
query, `/view/[id]`, and every page under a `/@handle`) — so from a listing it returns to the
profile it was opened from, and from the profile to the exact `/explore?category=…&price=…` the
visitor left, filters intact — and falls back to `/explore` when there is nothing beneath it, or
when the page before was somewhere outside the tree (a project board, the inbox): "back" from a
profile reached from a project is Explore's root, never a search abandoned ten pages ago. The
browser's own Back and Forward walk the same stack, and the control prefers the browser's cached
history entry when it IS the target, so the page comes back as it was left. In the signed-in
shell, another entity's profile lights **Explore** in the rail and the phone's bottom bar — a
stranger's page is a discovery destination; the viewer's own profile lights nothing.
**Work** (the index) shows the client proof, the completed projects, the portfolio, and — for a
team, business or enterprise — the roster. On a business the completed projects it commissioned
(public ones whose client allows portfolio display) are its client proof and lead the section, and
a roster row reads the member's title or role · "since" as plain text, never a chip
(Decision #244). On a **team** the roster is a list of rows — avatar, name, and one line of plain
text: the member's public role (a preset's name; a custom role reads as the preset it is based on,
its own name being a members-only fact) · "since" the year they joined · their top two skills (only
to a reader the member's own profile admits — a private member's skills stay off the team page as
they are off their own) — each row linking to the member's own page; no payout stake and no
workload is ever shown on the public page (Teams P1). **The portfolio ("Selected work") is a live
grid of pieces (Decision #688).** A piece is one to five items — pictures, full-length videos and
glTF 3D models, mixed — with a title, a Category (a discipline from a curated list or the owner's
own words), the client when disclosed, what it is about, and an optional per-item caption. The
first item is the piece's tile unless the owner chose a still as its cover. The grid MOVES while it
is on screen: a video tile plays muted and looped, a 3D tile turns slowly on a turntable. Hovering
or focusing one piece brings it forward — the others soften and dim, and their videos and
turntables pause — so one piece plays at a time. Nothing moves on its own for a visitor who asked
for reduced motion, or on a low-spec device (two or fewer cores, or two GB or less of memory): a
video rests on its poster with a Play control and a model holds its opening view and turns under a
drag. A tile reads its title and its client · category UNDER the picture, never over it, and a
piece of several items says how many. Opening a piece shows it at full size in a widescreen
inspector: the item on a stage (a video with its sound to turn on, a model to orbit and zoom, a
picture to zoom into), the piece's items as a strip to step through (or ← ⁄ →), and beside it who
made it, the title, the category, the client, when it was published, what it is about, how many
items it holds, and the profile's Hire and Message — or, on the owner's own page, Edit piece.
**Experience** shows a person's career history,
education and verified certifications, and renders only for an individual (a company has no CV).
**Reviews** is the dual-track reputation, filterable in place by the stance the profile held (all ·
as freelancer · as client). It opens on a rating summary (Decision #688): the score at display size
with its stars and the number of reviews behind it, the 5★→1★ distribution as bars, and, under All
for a person reviewed on both sides, each side's own score. The summary follows the filter — As
client shows the client-side score and that side's distribution. The score is the stored aggregate
over every review; the bars count the latest 60 reviews the section holds, and say so when a stance
has more. Each review reads the author and their side of the engagement, the stars and the date, the
review as a quote, and the project or listing it was left on. A **team's** Reviews are its collective ones — the reviews whose subject
is the team — under one aggregate star rating with the review count beside it, and no stance
filter (a team is only ever the provider); a member's personal reviews stay on that member's own
page and are never merged in (Teams P1). **Posts** is what the entity has published. There is no fifth section;
a fact that fits none of the four does not get a tab, it gets a line in the context bar or nothing.

**The hero states identity, proof and one conversion.** Avatar · name · `@handle` and entity kind ·
the action rig · three inline metrics — the rating, completed stages, and the earned Standing rung
(with delivered volume, when disclosed; a **team's** rung — its own — carries the factors behind it
beneath, as one line of text: on-time delivery · completion · disputes, once the team has the volume
the ladder's first earned rung demands (Established's floor of signed-off stages, §Standing), so a
single flawless engagement never reads "100% on time · No disputes"; a freelancer's rung is shown
alone, their rates unpublished, Teams P1) — beside the **showcase**: a raised 16:10 frame carrying
ONE primary still (the thumbnail every card and preview of the profile leads with, so it is never a
video) and up to five further slides — six slots in all — each a still or a full-length video. The showcase advances
on its own — a still dwells, a video plays through and then holds its last frame for the same
dwell so it can be replayed before it moves on — and it holds while the visitor's pointer or focus
is on it; a viewer who asked for reduced motion sees nothing move by itself. A video slide carries
the platform's one video control set, revealed on hover or by a tap (and standing while the video
is paused): play ⁄ pause, mute with an expanding volume slider, a seekable scrubber with the current
time against the duration, and a playback-speed cycle. It starts silent — sound is the visitor's to
turn on, and a slide the carousel returns to starts silent again. It is the SAME carousel as a
listing's media stage on its own page (Decision #688), so the two behave alike: a drag or a swipe
scrubs it and comes to rest on one slide (a flick moves on by exactly one), ← ⁄ → step it while
focus is inside it, and a centred rail along the bottom edge (‹ · one dot per slide, the active one
a pill · ›) jumps or steps it, wrapping. A drag or a swipe in progress also holds the advance. When no showcase is uploaded the hero
collapses to a single typography-first column; it never renders an empty frame, because an empty
frame is a placeholder and a placeholder is an invitation nobody asked for. **A visitor may open the
profile photo full size only when the owner has allowed it** (a privacy switch, off by default: a
larger copy of someone's face is theirs to offer); otherwise the avatar is a picture, not a control.
The rig depends on what the entity
IS: a **seller** (freelancer · team) carries two conversion controls — **Hire** and **Add to
project** — with Message and Follow folded into compact icon-only secondaries beside them; a
**buyer** (client · business · enterprise) cannot be hired, so **Message** stays its primary with
Follow as its secondary. On a **business** Message is the one filled control (the teal pill Hire
takes on a seller) with Follow as an icon beside it, and it opens a direct message with the
business's **owner** — a direct message is between people; a member who may edit the business sees
**Manage business** (its console) in Message's place, and there is no Hire, no Add to project and no
price anywhere on the page (Decision #244). On a **team** the rig is the seller's, and its Message
likewise opens a direct message with the team's **owner**; a member who may edit the team's profile
sees **Manage team** (its console, a utility link) in Hire's place, with Add to project still beside
it (Teams P1). Both conversion controls open a popover **at the button**, never a scroll
to the Services row. **Hire** lists the seller's listings (thumbnail · title · starting price ·
rating) and, when the seller takes discovery calls, a "Book consultation" row carrying its price or
the word Free; it renders only when there is something to list. Picking a listing opens the
**service modal**: a two-column dialog whose left column holds the buyer's inputs (an optional
message; the seller's own intake questions — text,
numbers with an optional slider, yes/no, single and multiple choice as dropdowns, radios, pills or
checkboxes, or a file upload, each required or not as the seller marked it. A file question takes one
to five of the buyer's own files (pictures, PDFs, text, Office documents or ZIPs, 10 MB each), which
stay in the buyer's library and open to the seller only once the quote request, invitation or order
reaches them, never from a basket; withdrawing the request takes them back, and the buyer cannot
delete one while the work it belongs to runs (Decisions #639 (1), #648); a question may be a **follow-up**, shown
(or hidden) only when an earlier yes/no or choice is answered a given way, or an earlier number is
above or below the seller's figure, read from what the buyer entered or, untouched, the seller's
starting value (Decision #639 (2)), and a hidden follow-up is never required (Decision #522); a number may start at the seller's chosen value, its field and
slider moving together, and may move the seller's **guide price** linearly per unit past an included
amount, a guide the quote dialog states and never a price checkout charges) and whose right column is the listing in
the entity view's own vocabulary (cover · title · meta line · summary · seller line · the stage run
or session facts · what is included); the footer states the starting price, the rating and the
turnaround, and its one primary does what the listing's own page would — a scoped engagement stages
its brief and continues to checkout, a pipeline is added to the buyer's projects as a draft. A
Session or Group Session listing opens the listing page's own booking dialog instead — the date
rail with session 1 and any later sittings of a block, or a cohort's fixed sittings and seats, then
the intake — and continues to checkout exactly as the page does (Decision #453). Picking the consultation opens the
**consultation modal**: the same date rail and slots, a **custom start time** inside the provider's
working hours with the end computed from the provider's configured duration (never chosen by
the buyer), the **platform** restricted to those the provider has connected (one is stated, several
are chosen, none means the provider arranges the room), an optional message — required when the
provider asks what the call is about — and a footer carrying the rate or Free beside Confirm
booking. **Add to project** is always present on a seller: it lists the viewer's open projects,
published first and drafts after, under a persistent **Create new project** row. Picking a project
opens the **assignment modal** — the same two-column dialog, with an optional message, the seller's
own intake for joining a project, and which stage(s) they join, beside the project in the entity
view's vocabulary (title and lifecycle status · meta · summary · the stage run with each stage's
configured rate · the roster). There is no compensation field: the terms are the project's own
configured rates, resolved by one rule the modal and the server both call, and an **unpublished**
project takes a **placeholder assignment** — the seller is attached to the stages now and the terms
are settled when the client prices and publishes. Picking Create opens a two-step wizard — a type
card (Task · One-off project · Pipeline) with a prominent glyph, then the same lightweight setup the
projects lane's Quick-Init collects (a name, the currency and an optional baseline price; the brief
is written in the configuration workspace, Decision #404) — that mints the draft, invites the seller onto it as a placeholder assignment
(settled at publish, exactly as Add-to-project does), and sends the client to its setup page. If the
invitation is refused — the seller's intake has a required question, or a re-invitation cooldown is
running — the draft is kept and the client is told why. A **guest** sees the
same controls in the same places: the popovers and the modals open (a listing's preview and a
provider's availability are public), and every claim on the reader's own account — Follow, Message,
a modal's primary, Create — opens a sign-in prompt explaining what the action needs, with the
standard sign-in ⁄ create-account flow and a return path back to this profile, rather than bouncing
them off the page. Following is acknowledged with a brief, decorative micro-interaction (a settle on the
control and a small burst) that reduced-motion removes. **Message opens the conversation in place,
never the inbox page**: on desktop a floating, draggable messenger docked in the bottom-end corner
that persists across every navigation and sends through the inbox's own door — the thread it types
into IS the one `/messages` opens — with the same attachment menu, drop zone and voice memo the
inbox composer has; on a phone, the same conversation in a bottom sheet.

**Colour is reserved for what the entity uploaded.** The profile chrome is monochrome — the neutral
ramp, the ink, one hairline — so the avatar, the showreel and the portfolio tiles are the only
colour on the page and therefore the first thing the eye lands on. Tags and client logos are
grayscale for the same reason: a logo strip in six brand palettes competes with the work it is
meant to vouch for.

**The context bar opens with the entity's own words.** A one-line headline over the story, both
written by the owner — and never filled in by the platform: a profile with no headline shows a
visitor nothing, because a sentence the platform wrote reads as one the person wrote. The location
line and the live local clock each render only while the owner's privacy switches allow them.

**Availability and the at-a-glance facts live in the context bar — derived, never asserted.** A
seller who has published working hours gets an availability block (Decision #688): a live
**Available now ⁄ Away** status with its next edge ("Away · Back Mon 9:00 AM"), where they are and the
time there as one line ("Europe/London · 3:41 PM", the time only while the owner shows their local
clock), the week as a Mon–Sun grid — each day's working bands on a 24-hour track with its span in
words, today marked and, with the clock shown, a "now" tick — and the way to act on it: **Book
consultation** for a seller who takes calls, and the full bookable calendar — every one of them DERIVED from the same weekly bands the bookable
`/[handle]/availability` calendar paints and from the clock, so the badge cannot say something the
calendar contradicts. Presence (an "online" pip) is still not shown: it is the one of the old three
facts that has no data behind it a visitor can check. **A person's status is theirs to set** (Decision #701, amending #676 (A); Decision #718). It is
always one of five, and there is no "Auto" status:
- **Available**.
- **Busy**.
- **Tentative**.
- **Focus ⁄ Do not disturb**.
- **Not working**.

A separate switch, **Sync with calendar & working hours** (on by default), decides whether the
status follows the person's time. While it is on, the status reads what holds their time right now:
- An entry on their calendar. Time off or Out of office outranks Busy, which outranks Tentative.
- Otherwise their working hours: **Available** inside a band, **Not working** outside one.
- A seller is **Busy** inside a band once the held $W_i$ has reached the Global Soft Cap.
- With no calendar entry and no working hours, **Available**. A person never reads "Set a status".

The status can carry a short note ("Back after lunch", up to 80 characters). Picking a status by
hand while the sync is on holds it over the sync until it clears (30 minutes, an hour, four hours,
today or this week), then the sync takes over again. Picking it with **Don't clear** turns the sync
off, so the status stands until it is changed. With the sync off, a status that clears reads
Available. Turning the sync back on ends any hand-set status.

The status is drawn as a dot that reads by colour and shape. The dot sits at the bottom-left of the
avatar in the top bar, on Home and on the profile hero, inside a tooltip that says the status. The
person changes it from the account menu, Home's status pill (the first cell of Home's top bar) or
**Settings → Profile → Status & availability visibility**. Each of those opens with the sync switch,
and every one of them redraws at once.

**Show status publicly** (on by default) is the privacy gate. While it is off, anyone else gets
neither the status nor the note: not on the profile, and with no marker saying it is hidden. The
person still sees it on their own pages. A minor's status is never shown to anyone else.

The context bar's **Available now ⁄ Away** badge is unchanged. It answers whether a call can be
booked, so it stays derived from the bands. A visitor can therefore see "Focus" on the avatar over
"Available now" in the bar. Beside the block, the at-a-glance facts: the
measured average response time, the **Fast responder** mark (earned against the SAME threshold the
discovery card's "Fast replies" chip uses), the **Free consultation** mark (a disclosure of a
courtesy discovery call the seller actually offers), and an estimated project spend — the cheapest
starting rate across the seller's listings, resolved through the same rule the service cards print.
A fact that is unmeasured or absent is omitted whole; nothing on the bar is inferred from a
neighbouring signal.

**The owner edits the profile on the profile itself.** When the person looking at a profile is the
one who manages it — the individual, a team's owner or an admin (whoever holds its profile right; a
team gives a lead that right through a custom role, Decision #250 (b)), a business's owner or an
admin (whoever holds its profile right, Decision #244), an enterprise's owner or admin — `/[handle]`
is both the page visitors read and the page the owner edits (Decision #439). There is no separate
editor, preview or availability page: `/[handle]/edit` and `/[handle]/edit/availability` only
redirect here.

- **One row above the page is the owner's (Decision #689).** On the left, the way back. In the
  centre, their Discovery Score's two-part strip: the score opens the current phase's steps in
  place, and the next step names the profile part still to fill (§Reputation & Discovery 2,
  "Discovery Score", Decision #690). On the right, two round controls: **Preview** and
  **Settings**. The row lines up with the page's own edges: the way back sits flush with the page's
  left edge and the two controls with its right edge, with no extra inset of its own (Decision #690).
- **The showcase explains itself on request (Decision #690).** The showcase's editor heads its
  pieces with a "Showcase" label and a `?`. The `?` explains the six slots and why the first is
  always a picture (it is the thumbnail on cards and in search). It opens on hover, on keyboard
  focus or on a press, and replaces the standing two-line hint.
- **Two modes, one page (Decision #689).** **Edit mode** is the owner's default. Every block is
  editable where it stands. The visitor's conversion controls (Hire, Add to project, Message,
  Follow) are not drawn. Only the two sections the owner fills on the page, **Work** and
  **Experience**, are tabs. **Visitor preview** shows the page exactly as a visitor reads it: no
  pencils, no empty invitations, the conversion controls back, all four tabs, and each empty section
  as a visitor meets it. Preview is one press, it is addressable (`?preview=1`, so a refresh or a
  shared link keeps it), and opening an editor's address leaves it. A team's or a business's editor
  sees its console link in preview (**Manage team** in Hire's place, **Manage business** in
  Message's) (Decision #244; Teams P1), and the conversion controls stay inert on the owner's own
  account.
- **The sections switch in place (Decision #689).** Pressing a section tab shows that section
  without reloading the page or moving the reader. The address follows (`/@handle/experience`), so a
  refresh or a shared link lands on it, and Back and Forward walk the sections.
- **Every block is edited where it stands.** Each block the owner can change carries a pencil that
  shows while the block is hovered or focused (always, on touch). Pressing it swaps the block for its
  form in the same place, with Save and Cancel (and Escape, and Ctrl + S); nothing changes until Save,
  so reading the page can never edit it by accident. The blocks are the photo (its hover overlay opens
  the File Picker to upload a picture, choose one from their library or bring in their sign-in
  account's picture, then frame it — Decision #158), the name, the headline, the story (two blocks,
  each saved on its own, Decision #689), where they are based (and, for a person, the time zone
  their local clock reads in), the availability block (whether the weekly hours show on the profile
  and the time zone they are kept in), skills, languages, the showcase, the portfolio, and the
  Experience section's roles, education and certifications. A block a visitor would not see,
  because it is empty, stands in its place as one dashed invitation to fill it, with what it adds
  to the Discovery Score where that is exact (Decision #687). For the portfolio and each Experience
  ledger, the invitation is the only Add while the list is empty ("Showcase your best work", "Add a
  role", "Add education", "Add a certification"). Once the list holds an entry, the invitation gives
  way to a compact "+ Add" beside the list's heading (Decision #689). A refused field is marked
  where it is, and leaving the page with an open, changed form asks first. A visitor's page carries
  none of it.
- **The showcase is managed in the hero.** In Edit mode the showcase column IS the six-slot grid
  (below) — no pencil to press first (Decision #688). A slot is filled from the library or by
  dragging pictures or videos from the desktop onto it (the slot dropped on first, then the empty
  slots in order; slot 1 only ever takes a picture); slots reorder by drag, and a filled one is
  replaced or emptied. Each change is applied at once — a picture is already a public rendition the
  moment it is applied. Visitor preview shows the carousel a visitor sees.
- **New entries are added in a dialog.** Each Experience ledger has its own Add (a role, education, a
  certification) and the portfolio has **Add work**; each opens a dialog rather than growing the page,
  and the new entry stands on the page the moment the dialog saves. An existing ledger row is edited
  in place; an existing portfolio piece is edited in the same dialog it was added in, because a tile
  is a picture in a grid and a form inside it would reflow the grid around it. The dialog holds the
  piece's items in five slots, filled from the owner's library as the showcase is (or from files
  dropped on it), to reorder, caption and remove, the first slot always the piece's cover (Decision
  #693), and its facts.
  Files dragged from the desktop onto Selected work light it as a drop target ("Drop to add new
  work"); dropping opens Add work with them already uploading into the owner's library (Decision
  #688). A 3D model is a glTF file (.glb or .gltf, at most 25 MB) whose textures are screened like
  any picture. A
  certification the platform has verified loses that verification the moment its name or issuer is
  edited, because the check described the credential that was checked. A removed portfolio piece is
  archived, never deleted; a private piece shows on the owner's page marked as theirs alone.
- **The Experience dialogs suggest as the owner types (Decision #694).** The school, the company or
  client, the role, the qualification, the field of study, the certificate's issuer and the
  certification itself each search a directory Projective keeps: about ten thousand universities
  (with their country), well-known employers and every public, active Projective business, the
  bodies that award certifications (Coursera, Udemy, edX, AWS, Google, Microsoft, Figma, MongoDB,
  CompTIA, Cisco, …) with the certifications each awards, and lists of common qualifications, fields
  and role titles. A suggestion shows the institution's logo and one line of plain detail. Picking
  one gives the row that institution's **logo, and nothing else**: it is never a verification,
  because choosing "Google" from a list proves nothing about having worked there — the verified
  crest stays the platform's own check of the credential. Anything not listed is kept exactly as
  typed and saves as an ordinary row without a logo; the directories are never added to from a
  profile, so nobody can mint a "known" institution. Editing a matched name afterwards drops the
  match and its logo. Every Experience row shows a small square logo, or the ledger's own mark when
  there is none (a building, a mortarboard, a rosette).
- **Every Experience date may carry its month (Decisions #692, #695).** A role ("Mar 2019 –
  Present"), a qualification ("Sep 2018 – Jun 2021") and a certification ("Mar 2022 – Mar 2025")
  are each picked with the same month-and-year control; the month is optional on every side, so a
  row stated by years alone ("2014 – 2018") stays valid and reads as it always has. Rows in the same
  year order newest month first. An end (or expiry) can't fall before its start (or issue), and a
  month can't be given for an end that has no year. A role and a certificate's issue can't be dated
  after this month. Someone still studying ticks **I'm still studying** (the qualification then
  reads "Sep 2024 – Present", as a current role does), or gives the month they expect to finish: a
  qualification's dates may run up to seven years ahead.
- **A certification may carry its credential ID and the certificate itself (Decision #694 (D)).** The
  credential ID shows beside the issuer on the public row. The certificate file — a PDF, PNG or JPG
  up to 10 MB — is uploaded into the owner's own **private** files as their proof and is seen by the
  owner alone: a certificate often carries a legal name, a date of birth and a candidate number, so
  a visitor never learns that one is attached.
- **Account-level settings are not on the page.** Who can see the profile (public · unlisted ·
  private), whether visitors may open the photo full size, and whether the location line and the
  local clock show are **Settings → Profile**, which the owner row's Settings circle opens as the contextual Settings
  modal; the handle is Settings → Account; a team's or business's visibility is its console's
  Settings. The discovery-call terms are **Settings → Scheduling**: whether calls are taken, automatic
  confirmation and whether a reason is required, a free courtesy call and ⁄ or a paid one with its
  duration and fee, and the burnout guards every call is booked within — gaps before and after a
  call, minimum notice, how far ahead, and for free calls a weekly cap and a per-person cooldown. The
  weekly working hours are edited on the calendar (`/calendar?view=availability`), the default
  availability template being their one source (Decision #408). Everything the public profile says
  about availability is derived from what is saved in these places.

**The showcase is a six-slot grid, and slot 1 is the profile's face.** While the owner manages it, each empty slot
is a dashed placeholder and each filled one offers replace and remove on hover or focus (removal is
confirmed). **Slot 1 is the primary thumbnail** every explore card, search result and public listing
of the profile leads with, so it takes a still only; the other five take stills and videos. A video is remuxed on the safety node first, so its
location, device and creation tags never publish, then screened frame by frame, and only the stripped
copy is public (T&S SN5, #654; Decision #340). Choosing media for a slot or for the photo opens one **media selection
modal**: the person's own library of uploaded images (and videos, filterable, where the target
accepts them), newest first, beside an upload; then a cropper fixed to the target's shape — 1:1 for
the photo, 16:10 for a showcase slot — with pan, zoom and rotation that can never leave empty space
in the frame, a **Reset** back to the default crop before saving, and alternative text. The crop is
applied by the platform to the original, never by the browser to a preview.

**Nothing a person uploads is published until it has been checked.** Every upload lands in a
quarantine first; the platform confirms from the bytes themselves what the file is — never from its
name or declared type — refuses anything that is not a picture or a video it can read (a disguised
script is kept out and its bytes discarded), and only then admits it to the person's private
library with smaller copies for every screen size. What a profile shows publicly is always a fresh
copy the platform cut and re-encoded, so no location data from a camera or anything smuggled inside a
file ever reaches a visitor. A library file a person makes public follows the same rule: visitors
get a screened copy with its metadata stripped and the original stays private (Decision #340,
ruling T3 (a)); only a picture can be made public, and any other file is shared by link or with
named people (Decision #621 (B)). A new
profile photo reaches every place that shows the person — the navigation bar, profile cards,
project rosters and feeds, message senders — on their next load, and the tab it was changed in
updates at once.

**Every retired address still resolves.** The eleven legacy tabs (`services` · `products` ·
`projects` · `portfolio` · `education` · `articles` · `teams` · `businesses` · `members` ·
`departments` · `about`) redirect permanently into their consolidated section. A link in a
message or a bookmark keeps working; nothing that was reachable on the old profile is a dead end on
the new one.

---
### Clients & Businesses

While an individual can hire freelancers directly, the **Business** entity is designed for
companies that need to coordinate multiple stakeholders, budgets, and projects under a single
umbrella.

##### What is a Projective Business?

A Business is a collaborative shell for project consumers. It acts as the "Employer of Record" for
the platform's workflows, providing a centralised point of management for work requested by various
team members.

- **Who may create a Business:** any adult account — a client, a freelancer (a freelancer is a
  superset of a client) or an operator. A Business is buyer-side: acting as one is always acting as
  a client, whatever else the account does elsewhere — a Business context shows no seller surface
  (Services, Products, Teams), and the person's own persona returns when they switch back. How many
  Businesses an account may own is metered by its personal plan (`finance-model.md` §16.1); joining
  one is never capped (Decision #230 (a)). The navigation offers **Create Business** while that
  allowance has room (never inside an enterprise context), and the **Businesses** entry to anyone
  who may create one, belongs to one, or is acting as one.
- **Draft-First Creation:** Creating a Business is low-friction — the owner supplies only a display
  **Name** and a unique alphanumeric **`@handle`**. The Business is created instantly in a
  **Draft/Unverified** state. The rest is completed afterwards in its console: its name, logo and
  banner on its public profile, edited in place (`/@handle`), member roles on Members and Roles, spending rules
  on Spend, billing and invoicing terms on Billing, and its verification (KYB) on Verification. The
  console's **Overview** walks the setup
  in order (Decision #248): **Invite a colleague** · **Verify the business** (KYB) · **Add money**
  (load the pooled wallet so members can fund work without a card each time — done once money has
  ever been added) · **Set spending rules** (only on a plan that can set them, Business Pro; a
  Business on Business Free walks four steps, never held at 80% by one it could not finish) ·
  **Publish**. Each step offers a control only to a member who may act on it, and the setup band
  carries ONE filled control — the viewer's next step; when that is **Add money**, the act that
  starts a financial flow, it is the tier-1 commit and opens the wallet's top-up. **Publishing is not
  held behind the earlier steps** — KYB waits on reviewers and a top-up on the payment processor —
  save the business profile itself, which must be complete first (Decision #720), so a member who
  may publish (`manage_settings`) publishes a draft from the Overview at any time:
  the band's fill when it is their first open step, a quieter control otherwise. A draft Business
  whose setup band the viewer has hidden states that it can't buy, hire or pay yet, with **Publish**
  and the fact that publishing can't be undone (or, for anyone else, to ask the owner to publish
  it). An **archived** Business shows no setup steps — nothing in its wallet can be spent until it
  is restored, so it is never asked for money — and it **takes no money in**: a top-up, a recurring
  deposit or a member's transfer into its wallet is refused until it is restored, and a card payment
  that completes after it was archived is not added to the wallet but held for the platform to
  refund (or to settle once the Business is restored). A **draft** Business still takes money in — Add money is one of its setup steps (Decision
  #248 (k)). The roster's "% set up" counts the same steps.
- **Visibility:** a Business takes the same visibility a team does — **public**, **unlisted** or
  **invite-only** — and only a public Business is listed in the directory (Decision #230 (h)). Its
  public page (`/@handle`) opens for anyone while the Business is active and public or unlisted (an
  unlisted one by its link only and never listed, as an unlisted person's or team's — ruled by the
  owner 2026-10-17, Decision #244 (a)); while it is a draft, archived or invite-only the page is
  missing to everyone outside it — worded exactly as an unknown handle — and its members see it with
  a note saying why. The note gains a link to the Business's Settings once Settings can publish it
  or change its visibility (Decision #244 (d)). A Business is created draft and **invite-only**, as
  a team is, so publishing alone neither opens its page nor lists it. Its visibility is changed from
  the Business's Settings, which is not built yet (Decision #244 (d), #261 (c)); until it is, a
  published Business stays invite-only.
- **Only a published Business transacts, and it is archived only once nothing is left open.** A
  draft or archived Business cannot create a project, buy, fund escrow, ask for a spend approval,
  hire, pay an invoice or change its invoicing terms (Decision #236; the request, #299 (5)). The
  Owner, or a co-owner holding the archive right, archives it only once no money, work, request or
  debt is still open on it; a refused archive names the first thing left, and the console's header
  withholds Archive while anything is.
  Restoring brings it back **active if it was ever published, otherwise as a draft**, by the team
  rule (Decision #236 (d)). The states and the seven archive blockers are `PRODUCT_MANAGEMENT.md`
  §3.5 (Workspace entity).
- **Unified Management:** Instead of isolated projects, a Business can manage "Sets" of projects,
  allowing for cross-project visibility.
- **Shared Capital (The Business Wallet):** Much like Freelancer Teams, Businesses utilise a shared
  wallet. Funds can be pre-loaded into the vault, allowing individual managers to initiate "Escrow
  Locks" without needing access to a primary corporate credit card for every transaction.
  Per-member spending caps and an approval threshold are **Business Pro** features; a free Business
  has the shared wallet without caps (`finance-model.md` §16.1, Decision #230 (e)). Whoever runs the
  wallet's policy sets, in the Business's Spend module, the threshold, who may approve spending and
  who may add money, and each member's limit — whether they may spend, a ceiling per week, per month
  or in total, and a per-purchase cap — for the members they outrank; the owner always may do
  everything. Changing a member's period keeps what they have already spent in the current one
  (Decision #246).
- **Legal Simplicity:** The Business entity handles the administrative side of hiring, ensuring all
  contracts and invoices are issued to the Business entity rather than individual employees.

##### Hierarchy & Role-Based Permissions

To prevent unauthorized spending and ensure project quality, Businesses utilise a strict hierarchy.
Every member holds one role — a preset, or a custom role the Business writes itself:

| Role       | Actions                                                                                                                                                                  |
| :--------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Owner**  | Everything, including withdrawing from the Business Wallet, archiving the Business, and its billing and business verification. One per Business.                        |
| **Admin**  | Manages the Business Wallet, sets budget caps and invites/removes members — everything but withdrawing, archiving, billing and verification, unless the Owner grants them. |
| **Member** | Contributes to the Business Wallet and sees analytics; anything more comes from a custom role.                                                                           |

- **Project Manager and Observer are templates, not presets.** The role editor offers them as
  starting points for a custom role: a **Project Manager** creates Projects/Pipelines, approves
  submissions and releases Escrow payments; an **Observer** has view-only access to progress,
  analytics and chat logs and cannot approve payments or change project scope. The plan's manager
  cap counts Admins plus every member whose role may manage projects (`finance-model.md` §16.1,
  Decision #230 (b)). As built (Decision #249): the **Project Manager** template carries exactly the
  remit above — it creates projects, hires and approves the work that releases escrow, and funds
  escrow and buys from the pool within the spending cap set for it — on a Member rank, so an Admin
  can set its limit; managing projects is what takes a manager seat. It manages no members, roles,
  settings or money policy, and the owner ruled it stays so (#249 (a), 2026-10-19). The **Observer**
  template ranks as a Member and carries viewing analytics alone. Either is an ordinary custom role
  once created, editable like any other. The Members view shows the manager headroom ("1 of 2
  managers"), counting open invitations, and says the cap — with who to ask, or that plans can't
  change yet — before an invitation or a role change would pass it.
- **One permission per act.** Every member of a Business sees its projects, reads their details
  and deliverables, and can comment and ask for a free revision. The acts that commit the Business
  each need their own permission: **hiring** (accepting or declining an applicant, inviting,
  assigning work, appointing a project delegate) and **approving work that releases escrow**
  (accepting a submission, approving or force-completing a stage, a Fair Exit) need the hiring
  permission; **creating a project billed to the Business** needs the project permission; **buying
  with the Business Wallet** (the basket, on account) needs the purchasing permission on top of the
  right to spend from the wallet; and **funding escrow** (a stage, a ticket, a paid revision, by
  wallet or by card) needs the right to spend from the wallet — whoever created the project. The
  member who created a project keeps the hiring and approval authority over it. The Owner and Admin
  presets hold all of these; the Member preset holds none, and a custom role grants exactly what it
  lists — a "Finance" role holding only the spend right funds escrow but hires nobody
  (BUSINESSES_AUDIT §4.2, work order BB2).
- **Billing and verification are the Owner's.** Invoices, payment instruments, invoicing terms and
  the Business's verification (KYB) need the billing right, and the Billing and Verification views
  open only to its holders. Only the Owner holds it unless the Owner grants it explicitly to a named
  Admin, after a warning they confirm by typing CONFIRM. The Owner may also grant an Admin their own
  exact permissions — a co-owner in all but name — after an explicit warning of what that Admin can
  then do, confirmed the same way (Decisions #238, #249). The Business
  still has one Owner (Decision #230 (d)). A co-owner holds the three rights the Admin preset lacks —
  withdrawal, billing and archiving; only transferring ownership stays the Owner's. Only the Owner
  grants or takes away any of the three, to anyone: a co-owner or billing Admin cannot pass them on,
  and no custom role carries them. The holder may give a grant up; leaving the Business, being
  removed, or moving off an Admin seat (for billing) ends it; and a transfer of ownership ends every
  such grant, so the new Owner grants afresh (Decision #238).
- **Who sees whose spend envelope.** A member sees their own spending limit and their own spend
  requests. Every member's, and the whole request queue, are seen by those who manage finances or
  approve spend, and by the Owner (Decision #238). The Members view follows the same line: its
  Spending column ("US$500.00 / month" · "No ceiling" · "Spending off") shows only to those who see
  every envelope, and a member's panel shows their envelope with a way to their row on Spend
  (Decision #249). The Businesses roster shows a Business's spend over the last 30 days, per
  currency, only to members who may open its Finance (Decision #245).
- **Contracted project managers (post-MVP).** A Business will be able to hire a freelancer into a
  temporary or contractual project-management role, on Projective and on third-party tools. It is
  out of scope for the MVP — it needs third-party integrations and may need the Business to share
  credentials — and it will join the future tooling for virtual assistants (Decision #230 (b)).

##### Multi-Business Ownership

A single Projective account (User ID) is not tethered to a single Business.

- **Entrepreneurial Flexibility:** A user can own multiple Businesses (e.g., "Main Corp" and "Side
  Venture") and switch between them via the dashboard without re-logging.
- **Cross-Role Participation:** A user can be an **Owner** of Business A while simultaneously being
  a **Member** or **Freelancer** for Business B.

#### Business Operations & Analytics

Businesses have access to advanced tools designed to streamline the "Purchasing" side of the
marketplace.

##### Intervaled Invoicing

To satisfy accounting and tax requirements, Businesses can opt into an **Intervaled Invoicing
Model**.

- Instead of hundreds of micro-transactions on a bank statement, Projective generates a single,
  consolidated monthly invoice.
- This invoice lists every Escrow **released** in the period with its deadline bonus, the Business's
  service fee, the seller's commission and tax. The commission is shown as the part of the total the
  platform kept, never added on top (§Escrow, Wallets & Finance — Consolidated Invoice).
- Intervaled invoicing is a **Business Pro** feature (`finance-model.md` §16.1, Decision #230 (e)).

##### Expenditure Analytics

The Business Dashboard provides a "Bird's Eye View" of company-wide spend and project health:

- **Velocity Tracking:** Visualize how quickly tickets are moving through your various Pipelines.
- **Budget Burn-down:** Real-time tracking of how much capital is currently locked in Escrow versus
  what remains in the Business Wallet.
- **Performance Grading:** Data-driven insights into which Freelancers or Teams are delivering the
  highest ROI for the business based on revision counts and deadline adherence.

##### The Bench

A Business's **Talent** view is its bench: every freelancer and team it has hired — at least one
live or completed engagement on a project billed to the business (a stage they hold that is still
being worked, one that was approved or paid, or one whose work had begun when the project
completed; a seat they declined, left or had cancelled, or one on a stage nobody started, does not
count, and an erased account leaves the bench). It shows how many of the business's projects each
worked on, when they last delivered ("Now" while working), and the average rating the business gave
them (reviews its own members wrote on its projects). Only members who may hire (`hire`) see it.
Each row offers **View profile**, **Message** (a team's reaches its owner) and **Add to project** —
the re-hire, which opens that freelancer's or team's own Add-to-project picker. A party whose profile
the viewer cannot open (an invite-only or archived team, a private person) stays on the bench
without a profile link or Add to project, and a viewer is not offered Add to project for a profile
they manage — their own, or a team they own or administer (Decision #230 (i), #241).

##### Workflow Orchestration

A Business can deploy its members across different initiatives:

- **Departmental Isolation:** "Marketing" members only see marketing pipelines, while "Product"
  members see software development timelines.
- **Centralized Oversight:** Owners can see the totality of the company's engagement with the
  marketplace, ensuring no duplicate work is being commissioned across different departments.

---

### Messaging, Collaboration & Connections

Projective provides a multi-layered communication suite designed to facilitate high-velocity
collaboration while protecting the integrity of the marketplace.

#### 1. Platform Integrity & Monitoring

To maintain a secure and fair ecosystem, Projective implements an automated monitoring layer on all
messaging channels.

- **The Protected Phase:** From the initial proposal until the final Escrow release, messages are
  monitored for **PII (Personally Identifiable Information)**. A conversation that starts on a
  marketplace surface — a service inquiry, a listing, an Explore card or a proposal — is protected
  from its first message, until a first escrow funds or 30 days pass. Ordinary profile-to-profile
  messages between connected people are not protected. When an engagement, application or invitation
  ends without the work going ahead, the conversation between its parties stays protected for a
  cooling-off period of 30 days (Decision #340, ruling T1; Decision #622). A conversation between
  people who were not connected when it opened, such as a cold message from a profile reached
  through Explore, is protected like a marketplace one. People are connected when they share an
  active team, business or enterprise, have completed a project together, or have followed each
  other for at least 30 days; a conversation reopened from a marketplace surface between people
  who are not connected starts its window again (Decision #622). Both lengths are dials, 30 days
  each: `protected_marketplace_window_days` and `protected_cooling_off_days` (T&S P2b, #636).
- **Restricted Data:** Sharing of bank details, external social media handles, personal emails, or
  phone numbers is strictly prohibited. Details fall in two kinds (Decision #683):
  - **Financial details** are refused in chat in **every phase**, the Unlock included, because in a
    chat they only ever serve to pay outside escrow or to redirect someone else's payment. They are
    bank details (a UK sort code and account number, a US routing and account number, an IBAN, a
    SWIFT/BIC code), card numbers, payment links and handles, and crypto addresses.
  - **Contact details** are refused while the conversation is protected. They are email addresses,
    phone numbers, messaging and social links, and social handles, written with or without an `@`
    (`IG: ahmed.kotwal`).
  - A bare service or bank word ("pay by bank transfer?") is never refused on its own: it only turns
    the number or handle beside it into one.
- **Consequences:** Attempting to circumvent the platform’s payment system results in severe
  penalties, ranging from temporary account suspension to permanent bans.
- **The "Projective Unlock":** Once a project is successfully completed and escrow is released,
  the contact restrictions are lifted. We encourage clients and freelancers to exchange contact
  details for long-term relationships or potential employment. The Unlock never lifts the
  financial ones: every payment between them still goes through escrow (Decision #683).
- **Courtesy before a hire:** A conversation between people who are not connected and have never
  had an escrow funded between them is not yet a collaboration: a client's first message to a
  stranger, a freelancer's reply to a brief, a room on a project nobody has funded. Profanity in it
  is **masked, never refused** (`Fucking wanker` → `F****** w*****`): the first letter stays and
  the rest becomes asterisks, so the sentence keeps its shape. From the first funded stage between
  them the words are their own, as the private zone's safe harbor (§1.C) promises (Decision #683).

> **Why the change?** We believe that if Projective has successfully facilitated a high-value
> connection, that success is our best marketing. Furthermore, our internal tools—Kanban, Automated
> Invoicing, and Stage-tracking—are so deeply integrated that moving "off-platform" for active work
> would be an operational disadvantage.

##### A. The leakage-prevention pipeline (Decision #147)

Contact and payment leakage is caught by three tiers. Each has one job, and only the database tier
is authoritative: the other two may add checks but can never relax what the database enforces.

| Tier | Where it runs | When | What it does | Status |
| :--- | :------------ | :--- | :----------- | :----- |
| **1 · Edge pre-filter** | In-process, inside the fat send services (Deno, TypeScript/WASM), before the insert; the composer runs the same verdict first (`inspectOutboundMessage`); also at the write service of every other surface Tier 2 masks (T&S P2c), which refuses a financial detail in every phase and a contact detail inside the protected phase (#742 (a)) | Synchronous, < 2 ms, $0 infrastructure | Normalises Unicode confusables/homoglyphs, extracts URLs and domains (`tldts` / `linkify-it`), Luhn-checks digit runs so a card number is caught and a long numeric reference is not. It refuses a message carrying a financial detail in any phase, or a contact detail in the protected phase, before it is stored, with a `422` naming what cannot be shared. The composer shakes once and shows one floating notice; the draft is kept. Nothing of the text is kept, and the refusal is counted per person and day (Decision #340, ruling T4; Decision #683). It then masks the profanity of a pre-engagement message (§1 **Courtesy before a hire**) before the insert. | **Shipped** (T&S P1d; #683): `packages/types/comms/pii-detect.ts` + `outbound.ts` at the one send door and at a hiring request's intro, and since T&S P2c (#742) at each protected surface's write service |
| **2 · Database enforcement** | `BEFORE INSERT OR UPDATE` triggers on `comms.project_messages` and `comms.dm_messages`, calling `comms.mask_pii` / `comms.mask_pii_financial` and `comms.mask_profanity`; since T&S P2c the same two masks on every other text one side of an engagement writes for the other, its financial details in every phase and its contact details while it is protected (a group's name, a ticket, a submission and its review, a revision request, a cohort sitting, a calendar entry a counterparty reads, and the text around the work: the terms, a service's brief, an application, an invitation, a sale request, a status change, a workload report, an entry's notes, a quote and a discovery call; Decision #750), and a shared file's name in what its reader sees (Decision #742 and its flag (a)) | Every insert and edit, on every path (service, RPC or direct write) | It rewrites each financial detail in every phase. While the conversation is protected (`projects.is_protected_phase` for a stage room; `comms.fn_dm_is_protected` for a direct message: an engagement, the marketplace window or a cooling-off), it rewrites each contact detail too. Each match becomes a category placeholder (`[email hidden]` · `[link hidden]` · `[handle hidden]` · `[wallet hidden]` · `[iban hidden]` · `[bank details hidden]` · `[card hidden]` · `[phone hidden]`), the same categories Tier 1 refuses, and the row gets `pii_masked = true` + `pii_categories`. While the conversation is pre-engagement (`comms.fn_is_pre_engagement`) it also masks profanity from its word list, keeping the formatting. | **Shipped** (`00001300` / `00001840`; #683; the other surfaces T&S P2c, #742) |
| **3 · Deep NLP** | Self-hosted Microsoft Presidio microservice (spaCy NER + rule matchers) | Asynchronous, after commit, off the send path | Scores obfuscated intent the regexes cannot see — spelled-out numerals, disguised handles, split addresses — and files the message for review | **Built · gated off** (T&S SN6, #653): `ops.moderation_queue`, the `moderation-drain` job and `ModerationBackendService.drainQueue` on the safety node's Presidio; scores once `MODERATION_BACKEND_LIVE` is on, until then queued messages wait; the other protected surfaces and shared file names are queued too (T&S P2c, #742) |

Rules that hold across the tiers:

- **The database tier is the floor.** A category Tier 1 refuses must also be masked by Tier 2, or a
  direct write would carry exactly what the edge refused.
- **Tier 3 never edits, deletes or delays a message.** Its output is evidence: a review-queue entry
  feeding the **Consequences** ladder above. Whether an automated restriction may be applied without
  telling the user is an open question (Decision #147 flag (d)).
- **Tiers 1 and 3 run only where Tier 2 would mask.** For contact details that is the protected
  phase, so the Projective Unlock lifts all three at once. For financial details it is every phase,
  so Tier 1 refuses one and Tier 2 masks one even after the Unlock (Decision #683).
- **Beyond messages, the same rule holds.** A ticket, a submission and its review, a revision
  request, a calendar entry, a group's name and a shared file's name are masked by Tier 2 and refused
  by Tier 1 as a message is: a financial detail in every phase, the Unlock included, and a contact
  detail while the phase holds, when they are also queued for Tier 3. After the Unlock their contact
  details are stored as written (Decision #742 (a), the owner's ruling "Yes, extend #683"). A personal
  project's text and an entity channel's name are never masked: nobody else reads them.
- **The text around an engagement too (Decision #750).** An entry on someone's own schedule is masked
  once a counterparty is seated on it, as the pair's chat would be. The terms' addendum, a service's
  brief and intake answers, an application's and an invitation's words, a sale request, a status
  change's or a workload report's reason, and an entry's location and notes are masked and refused
  as the engagement's own surfaces are, without being queued for Tier 3. A quote, its offer and a
  discovery call between a buyer and a seller who were never connected are masked and refused as
  their marketplace window's messages are. The rest of a brief (its stages, staffing roles, open
  seats and budget notes, a cohort's name, a curriculum) is public copy: refused, never masked.
- **Profanity is masked, never refused, and only before an engagement.** The send door masks it
  with the same word list as Tier 2. While hosted moderation is on, it also masks Sightengine's
  profanity matches (slang, obfuscation, other languages), sending a pre-engagement message's text
  for that check and nothing else. Tier 2's list is the floor under both (Decision #683).
- **Tier 3 reads across messages.** A number, address or handle split over several messages ("555",
  "123", "4567") is caught by joining a sender's recent messages in a conversation over a short
  window. The window is read from the stored messages when they are scored, so no second copy
  exists, and nothing it reads is kept: the report it files (`evasion_fragmentation`) names the
  messages, never their text, and a penalty follows only once a reviewer confirms it (Decision #340,
  ruling T2). Built with Tier 3 (T&S SN6, #653): five minutes and eight messages by default
  (`moderation_fragment_window`).

##### B. Public surfaces are never unlocked (Decision #147)

The Projective Unlock applies to **project messaging only** (stage channels and the DMs that fall
under a protected engagement, and the engagement's own text: its tickets, submissions, revision
requests, calendar entries, group names and shared file names, Decision #742, and the text around it,
Decision #750). Public, marketplace-facing copy is **permanently** barred from:

- personal banking or payment details (account and routing numbers, IBANs, card numbers);
- off-platform payment links and handles (PayPal, Venmo, Cash App, Zelle, Wise, Revolut, Ko-fi,
  `$cashtags`, and the like);
- external direct-contact redirects (email addresses, phone numbers, messaging links such as
  `t.me` / `wa.me`, and social handles offered as a way to transact off-platform).

The rule covers every surface a stranger can read, and it does not lapse when a project completes:

| Surface | Columns |
| :------ | :------ |
| Public profile | `org.users_public.headline`, `org.users_public.bio`; a team's and a business's `name` / `headline` / `bio`; an organisation's legal and trading name; a freelancer's skills; every role (employer, role, summary), qualification (school, credential, field) and certification (name, issuer); a portfolio piece's title, description, client and category and its captions; the showcase's alt text (PRD-D17, Decision #737); a person's first and last name, each alone and the two side by side (PRD-D24, Decision #748) |
| Public services | `marketplace.service_blueprints` title, description, deliverables, and every string of `stage_template`, `team_roles`, `session_plan` and `intake_fields` |
| Digital products & catalogue listings | `catalogue.products.title` / `description` / `specs` / `compatibility` / `file_manifest`, `catalogue.listings.title` / `description` / SEO title and description / delivery label; a listing's tags; a seller's collection names and descriptions (PRD-D18, Decision #737) |
| Articles | `catalogue.articles.title` / `topic` / `summary` / `body` |
| Public project briefs | `projects.projects.title` / `description` / screening questions |
| Reviews | `reviews.entity_reviews.title` / `comment` / `reply_comment` |

Enforcement is at **creation and update time**, in the database: each surface's table refuses an
offending field itself on every write, drafts and private briefs included, and the services turn
that refusal into a `422` naming the field (Decision #340, ruling T2 (a); T&S P2a, Decision #634) —
never silently masked, because public copy is authored and the owner must see and fix it. Rich text
is read as it is shown, and every link in it on its own. Structured links (a profile's
`org.profile_links`, an enterprise's `website`, a certification's credential link) are held to a
host rule instead: an `https` address
only, refused when it points at a payment service, a messaging app or a direct-message link, a
booking page or another freelance marketplace (PayPal, Gumroad, WhatsApp, Telegram, Calendly, Fiverr
and the like), while a portfolio, a corporate site or a social profile (LinkedIn, Instagram, X and
the like) is allowed (Decision #622, which rules #147 flag (a); refined by #634). Text stored before
the rule is not frozen: an edit that leaves an old field alone still saves.

**A person's own name** (PRD-D24, Decision #748) is held like the rest: each half alone and the two
side by side, so a number split across them is still refused, on the half that completes it. Signing
up never fails on a name. `/join` checks it before the account exists and answers under the First or
Last name field. A path that skips the form is provisioned with no name: every surface shows the
person's `@handle` until they set a clean name in the profile editor, which refuses a contact detail
under the field like any other.

##### C. Content safety & moderation — the Two-Zone model (Decision #148)

Content is moderated by **where it is seen**, not by what it is. Two zones, two regimes:

| | **Public Glass Front** | **Private Collaborative Workspace** |
| :- | :--------------------- | :---------------------------------- |
| **Scope** | Public profiles (`org.users_public`: avatar, banner, `headline`, `bio`), the showcase carousel, digital marketplace listings (`catalogue`), public service cards (`marketplace.service_blueprints`), public project briefs, a library file made public, and a group's photo (world-readable by its link) (Decision #340, ruling T3) | Project channels (`comms.project_messages`), stage deliverables (`projects.stage_submissions`), DMs (`comms.dm_messages`), project and message attachments (`files`) |
| **Audience** | Anyone, signed in or not; cached at the edge | Only the parties to the engagement or conversation |
| **Regime** | **Proactive.** Automated pre-screening before anything is published | **Reactive.** No automated content screening; moderation starts from a user report |
| **Screened for** | Explicit content (nudity, sexual content, graphic violence, hate symbols and speech) and platform leakage (§1.B) | Nothing automatically, except platform integrity (§1.A), which still applies: the financial filter in every phase, the protected-phase contact filter, and the profanity mask before an engagement (§1 **Courtesy before a hire**, Decision #683); and pictures and videos before a hire (explicit media throughout, suggestive media on a first contact) and in any conversation someone under 18 is part of, screened before delivery (below, Decision #684) |
| **Status** | **Pictures screened** for nudity and contact details (T&S SN3, Decision #645), and for violence and hate symbols, with public text screened for hate, abuse and threats (T&S SN4, Decision #651): **built**, the hosted half switched off until its provider's data-processing terms are signed | **Built**: a person reports from the thing itself (Decision #635) and reports are reviewed at `/admin/reports` (Decision #632) |

**Public zone — screen, then publish.** An image only becomes public when the pipeline cuts its
public rendition (an avatar, a showcase slot, a listing cover or gallery image); that is the moment
it is screened. A clean verdict publishes it. A flagged image is **not published**: the owner gets a
plain-language correction notice naming the reason ("This image can't be used on a public profile —
it appears to contain nudity") and keeps the original in their private library, untouched, because
a private copy harms nobody. Public text follows §1.B and is screened for hate speech the same way:
every public word of a profile (its headline, story and tagline, every role, qualification and
certification, the skills, a portfolio piece and its captions, the showcase's alt text) and every
team's, business's and organisation's name, each by the service that writes it, before the door it
calls as the service role, so no client writes one past the screen (PRD-D23, Decision #748). A
person's own name is held by §1.B's floor, not by this screen (#748 flag (a)).
Nothing in this zone is ever exempt — no creative brief, no Standing level and no plan buys an
exception. Nudity is screened by a self-hosted model; violence, hate symbols and toxic public text
by a hosted service (Sightengine) that is sent public-zone material only, never a private file. It
has one narrow exception: the text of a message sent before an engagement (§1 **Courtesy before a
hire**) may be sent for a profanity check alone, and only while hosted moderation is switched on
(Decision #683). An
animated image or a video is screened one frame every 2 seconds, at most 30 frames, always including
the first and the last, and every thumbnail cut from one of its frames is screened too (Decision
#340, ruling T2; the density is the safety node's own setting).

**Known illegal imagery is matched in both zones.** Every upload, private ones included, is
hash-matched against known illegal imagery; it is platform integrity, not content moderation, so the
private zone's safe harbor below does not exempt it (Decision #340, ruling T5, pending counsel).
**Built behind an off switch, pending counsel** (T&S H1, Decision #731). Until counsel names the
provider, the reporting body and who may open held material, the switch stays off: nothing is
matched and no image or hash leaves the platform. Once on, a match is never published or added to a
library: the file is held for preservation and the person who uploaded it sees only the refusal any
unacceptable file gets.

**Private zone — the creative safe harbor.** Creative and technical work routinely needs adult or
explicit material: character and anatomy modelling for games, life drawing, film and script
dialogue, voice acting with profanity, medical and forensic illustration. Inside a private
collaboration none of this is scanned, flagged or blocked (the known-illegal-imagery match above is
the one exception); an automated classifier here would misfire on legitimate work, chill the briefs
Projective exists to host, and cost compute on every message and file. The safe harbor covers
material that serves the work and is shared among the people engaged on it, so it begins with the
engagement: before one, profanity is masked (§1 **Courtesy before a hire**). It **never** covers
content that is illegal (including any sexual content involving minors), harassment or threats
directed at a participant, or explicit material sent to someone who has not engaged on that work —
all reportable, and illegal content is escalated beyond the platform as the law requires.

**Before a hire — screened before it is delivered (Decision #684).** The safe harbor's one automated
edge is the direct conversation (a DM, a group or a service inquiry) between people who are not yet
working together: not connected, and never had an escrow funded between them (§1 **Courtesy before
a hire**, Decision #683). Its pictures and videos are screened by the self-hosted model **before
anything is delivered**, in two tiers (owner ruling, 2026-12-03):

- **Explicit media** (exposed nudity) can't be sent at any point before a hire.
- **Suggestive media** (lingerie, swimwear, other covered nudity) can't be sent on a **first
  contact**: while no other person in the conversation has sent a message of their own (an
  auto-reply is not an answer). Once the other side has written it goes through; explicit media
  still waits for a hire.

A flagged attachment blocks the whole message: the recipient receives nothing (no message, no
notice, no tombstone), and only the sender sees "Blocked: explicit content detected · Not
delivered" (or "suggestive content detected") with Remove, never Retry. The file stays private in
the sender's own library, as a refused public image does. Explicit media also files a finding (ids
and scores, never the image) for the review queue, where it penalises nobody until a reviewer
confirms it; suggestive media breaks no rule, so it files none. A video the model cannot sample is
refused the same way, because unverified media is never let through, and a screen that cannot run
refuses the send for now (retryable), so nothing is delivered unchecked.

**Never shown to a minor.** Explicit or suggestive media is never shown to anyone under 18 (owner
ruling, 2026-12-03; §Age guardrails). Every conversation a minor is part of (a direct conversation
in any phase, a project room, a team's or business's channel) is screened for both tiers, whoever
sends, the minor included. The sender is told only that the media can't be sent in this
conversation, never who or why. Either tier found there files a finding under "content that
sexualises or endangers a minor", which reviewers take first.

**Otherwise, project channels, a team's or business's channels, and conversations between people
who are already connected or have worked together are never screened**: nudity is permitted there
and is moderated only when someone reports it (owner ruling, 2026-12-03). Files that are not
pictures or videos were already refused at upload if they were programs, scripts, shortcuts or disk
images, and scanned for malware, in every conversation (Decisions #396, #662).

**Reporting.** Any party who can see a message, submission, file, DM or public item can report it,
choosing a reason from one closed list (Decision #533): taking contact or payment off Projective ·
harassment, threats or sharing someone's private details · hate · sexual content · content that
sexualises or endangers a minor (its own reason, so it is reviewed first and escalated as the law
requires) · violence · other illegal content · spam, a scam or fake activity · impersonation · using
someone's work without permission · something else. Contact details split across messages is a
reason only the fragmentation detector files. At filing, the platform freezes an **immutable snapshot** of what was reported —
the content, its author, its context and timestamps — in the same spirit as the Evidence Vault
(§Dispute Resolution 1), so editing or deleting the original afterwards changes nothing. A reviewer
resolves each report as **dismissed** (no violation) or **actioned** (violation verified). The
reported party is never shown who reported them. Automated findings (the publication screen, Tier 3)
land in the same review queue as people's reports, marked with where they came from, and no
automated finding penalises anyone until a reviewer confirms it. A refusal is logged only as a count
per person per day, never its text (Decision #340, ruling T4).

**Copyright notices and takedowns (MARKETPLACE SC8, Decision #496).** A rights-holder reports a listing
that uses their work without an account: a public notice form (`/legal/notice`) takes who they are and
how to reach them, the work, how the listing uses it, three statements and a typed signature, and files
it as a report like any other. A signed-in person may pick "using someone's work without permission" in
the ordinary report dialog too. A reviewer may **take the listing down** on a pending claim: it is paused
and held, its seller (the person who created it, and on a team listing every member who can publish its
listings) is told the reviewer's reason, and the person who sent the notice is emailed. While the hold
stands the seller cannot publish, copy or delete the listing; they may still edit it, archive it, or
answer the claim **once** with a **counter-notice** (their name and address, why it was taken down by
mistake, two statements and a signature), which is forwarded to the claimant. Only a reviewer lifts the
hold: dismissing the claim lifts it, and so does a separate lift with notes; the listing then waits,
paused, for its seller to publish again. An upheld claim keeps the hold and is a **strike**; the reviewer
sees the strikes against the person who created the listing and against the workspace that owns it
(#496 (b), ruled both), and nothing acts on them yet. ⚖️ The notice regime — the fields a valid notice
needs, the counter-notice and its waiting period, the repeat-infringer rule, the designated agent and the
public words — is counsel's (#496 (C)); the public form stays shut until the owner switches it on.

**Consequences tie into Standing.** An actioned report issues a penalty against the author, sized
to the severity of the violation. Active penalties are the `penalty` term of the Reliability Index
($R_i$) (§Reputation 5 "What moves a rung"), so a verified violation lowers the score and can
**demote the author's Standing rung** — with it the listing allowance, proposal bonus, discovery
weighting, clearing time and earned placements that rung carries. Serious or repeated violations escalate along the
existing ladder (§1 **Consequences**: suspension through to a permanent ban). Every actioned outcome
is a moderation decision and is therefore a **mandatory notification** to the person it affects
(§Notifications rule 1). A penalty can expire or be reversed; it is never deleted. Every
content-report penalty, automated or not, lands on this one Standing penalty term, and a person's
discovery penalty is read by the platform's own ranking only — never by a guest or another user
(Decision #340, ruling T4). A penalty that lapses is expired the same day and its effect lifts with it;
only a penalty on trust moves the Standing rung, while a ranking penalty lowers the Explore rank alone
(Decision #629).

##### D. Blocking between two people (Decision #749)

A person can block another person. Blocking is for keeping someone out of your way, not for judging
them: it is separate from reporting, nobody reviews it, and it never counts against either person's
Standing or Explore rank.

- **What a block stops, both ways.** Neither can open a new direct conversation or service inquiry
  with the other, or send in one they already have. Neither can share a file with the other by name,
  invite the other to a project, team or business, apply to the other's project or seat, ask the
  other for a quote, or follow the other. Each is refused at the moment it is tried. Buying from the
  other's catalogue stays open, and each can still view the other's profile.
- **What carries on.** Everything the two already do together: shared projects and stages, rooms,
  tickets, submissions, approvals, escrow, disputes and reviews, and the channels and group
  conversations of a team or business both are in. Only a direct conversation between the two closes,
  and its history stays readable.
- **What a block removes.** Files either had shared with the other by name stop being shared (the
  removal is recorded, as any removal is), and each stops following the other. Unblocking restores
  neither: they are shared and followed again only by doing it again.
- **Who knows.** The person who blocks sees a **Blocked people** list in Settings → Privacy, each with
  **Unblock**, and a refusal tells them what they did ("You blocked {name}. Unblock them to message
  them."). The blocked person is never told: nothing is sent to them, and a refusal says only what
  can't be done ("You can't message this person."), the same sentence whoever holds the block.
- **Where to block.** From a person's profile (the overflow menu in its header and in the sticky
  header band, and **Block** beside **Report** at the page's foot), from a direct conversation's menu,
  and Unblock from Settings → Privacy.

Only a person blocks, and only a person is blocked; a team, business or enterprise is not. An
account's blocks go with it when it is erased.

#### 2. Channel Architecture
(Decision #629).

#### 2. Channel Architecture

Communication is partitioned into specific channels to ensure that the right people have the right
context without "ping fatigue."

##### A. Stage Channels (Operational)

- **Scope:** One channel per Stage.
- **Participants:** The Client and all Freelancer(s)/Teams assigned to that specific stage.
- **Access Control:** The stage room is **stage-scoped, not project-scoped** — only the stage's
  assigned talent (an assigned freelancer, or an active member of an assigned team) and the
  client/owner side may open, read, or post in it. A project participant who is _not_ assigned to
  that stage is locked out of its room. (Enforced by `projects.has_stage_access` at the channel-open
  RPC and in the comms row-level-security policies; the project-wide General Channel below keeps the
  broader project-level access.)
- **Purpose:** Deep-dive discussions on current deliverables, task-specific feedback, and file
  iterations.

##### B. General Channel (Strategic)

- **Scope:** Project-wide.
- **Participants:** Everyone associated with the project (Client, Business members, and all
  Freelancers across all stages).
- **Purpose:** High-level announcements, project milestones, and general coordination.

##### C. Team Channels (Private - Freelancer Side)

- **Scope:** Internal to one hired Freelancer Team, on one stage.
- **Participants:** Only the active members of that Team.
- **Logic:** Each team holding a seat on a stage receives its own private room there; if several
  teams are hired, even onto one stage, none reads another's. A solo freelancer has no team room.
  The Client cannot see these messages.
- **When it exists:** Eagerly. The room opens in the same transaction as the team's seat on the stage
  going live (`assigned` or `accepted`), whichever door seats the team: an accepted application or
  invitation, a service purchase, a publish. A Session or a Task keeps its one conversation and has
  none (Decision #561).
- **Access Control:** Talent-side only — an active member of the team the room belongs to, while that
  team holds its seat. The client/owner is locked out. A team whose seat is released loses the room,
  its earlier messages included; the room and its messages stay for the record. (Enforced by
  `comms.can_access_scope` on the `team_private` scope and the room's team, at the channel-open RPC
  and in the comms row-level-security policies, which every read passes; no comms table is in the
  Realtime publication, Decision #339 ruling N2.)
- **Purpose:** Internal strategy, peer review, and task delegation.

##### D. Business Channels (Private - Client Side)

- **Scope:** Internal to the Client's Business, on one stage.
- **Participants:** Only verified (active) members of the Business entity, plus the project owner.
- **Logic:** This channel is hidden from all freelancers. Only a project whose client is a business has
  one; a client with no business has no business room.
- **When it exists:** Eagerly, on every stage of the project: when the stage is created, when one is
  added, and when the project is re-pointed at a business (Decision #561).
- **Access Control:** Client-side only — the project owner or an active member of the paying client
  business (`projects.can_review_project`). (Enforced by `comms.can_access_scope` on the
  `business_private` scope in the comms RLS policies.) The project's Business group lists these rooms
  on the client side only.
- **Purpose:** Budget discussions, internal stakeholder alignment, and freelancer performance
  reviews.

##### E. Direct & Group Conversations (the global inbox)

- **Scope:** Person-to-person, outside any project. A DM is **one thread per pair** — the same
  record a project DM opens (unified messaging; `dm-{handle}`) — and a **group** is any thread with
  three or more people, or one created with a name. One send path writes every message, a thread is
  addressed by its own opaque `cht-…` slug (`/messages/dm-<handle>` answers 303 to it), and a DM
  sent inside a project is stamped with that project so the project shows the same thread the inbox
  does; the two message stores stay separate (Decision #339, ruling N1).
- **Inside a project** (Decision #560): a project's Private Messages group shows every conversation
  a person has with its people that was sent inside the project, groups included. Either person in
  a DM may **bring it into** a project they are both on (the Members "Message" action does it), and
  the other person is told; either may **take it out** again, which removes it from the project for
  both of them but keeps it, and every message sent inside the project, exactly as it was — those
  messages stay part of the project's record. Bringing it back restores it. Inside the project the
  conversation has its own Files and Members, and reading it there marks it read everywhere.
- **Creating one:** from the `/messages` root (the empty state's _New message_ / _New group_), the
  inbox lane, or a listing/profile. One pick starts (or reopens) the pair's DM; several picks —
  or a named pick — start a group. An optional opening message is posted **in the same act**, so
  a first message to somebody never leaves an empty thread behind a question that failed to
  land. Adding people to a DM converts it into a group; a member who had deleted the conversation
  for themselves is restored by being added back. A **service inquiry** is its buyer's and its
  seller's alone and takes nobody else: to bring someone in, either of them starts a group. A
  widened inquiry would stay the pair's thread, so the next "message this person" between the
  seller and the newcomer would land where the buyer reads it (Decision #482).
- **What a newcomer reads:** someone added to a group reads its messages **from the moment they
  joined**, never what was said before they arrived, because the people already there wrote for one
  another. A team's or business's channel is the workspace's record, so a member who joins it reads
  its whole history (Decision #482 (b)). That covers everything hung on a message, not only its
  text: its reactions and pins, its attachments and the group's Files list, and a reply's quote of
  an earlier message, which reads "Original message unavailable" to the newcomer. The people who
  founded the group, and the two people of a DM that a newcomer turned into one, keep everything;
  someone added back after deleting the conversation for themselves reads from when they first
  joined (Decision #509).
- **When it appears in the list:** a conversation joins its **starter's** inbox list the moment it
  is created, empty or not — they asked for it, and one that stayed hidden until they wrote in it
  read as a create that had failed. Everyone it was started **with** sees it once it holds a
  message, so an empty thread never lands in a stranger's inbox. Someone added to a group that
  already holds messages sees it at once, dated from when they were added, even though nothing in
  it was written in their time (Decision #509). Opening a conversation directly (by its address) is
  never gated on either rule — only on being in it.
- **A group's photo:** a group may carry its own picture, chosen when it is created (beside its
  name) or later from its header menu — **any member** may set, change or remove it, like the name.
  It is picked from the member's own media library (or uploaded) and cropped square; the server cuts
  the published picture from the original. Because anyone holding its link can open it, the picture
  is screened like any public image (§1.C; Decision #340, ruling T3 (b)). A DM
  has no photo of its own — its picture is the other person's. A group with no photo shows a
  stand-in picture (temporarily `test_images/banner_5.jpg`).
- **Who is offered (the ranked picker):** before the viewer types, the picker suggests people
  ranked by how the viewer knows them, then by the most recent interaction, newest first —
  (1) a **shared team / business / enterprise**, (2) a **mutual follow**, (3) somebody the
  viewer **follows**, (4) a **prior collaboration** (a project both were on; a completed one is
  named first), and, below the brief's four, (5) an existing **conversation**. Being followed
  WITHOUT following back earns no tier — that is the other person's choice, not the viewer's.
  A brand-new account with no relationships sees an honest empty state and a search box: the
  picker never fabricates a relationship. Typing searches **globally by name or `@handle`**; known
  people keep their rank and directory hits follow.
- **The inbox root:** the conversation list is the middle-nav LANE on every `/messages` route
  (the same list beside an open conversation), and the body with no conversation open is an
  empty state pointing at it. Below the shell's phone breakpoint, where the lane is removed, the
  list transfers into the body — moved, never duplicated.
- **Folders — Primary · Requests · Archived.** Every conversation sits in exactly one folder, and
  the folder is the VIEWER's: the two people in a DM file it independently. A hiring request (an
  invitation's intro, an application's cover note — see §The Hiring Process) opens the pair's DM
  in the recipient's **Requests**, unless the two follow each other, in which case it lands in
  Primary; the sender always keeps it in Primary. **Replying is accepting**: the moment the
  recipient replies, THEIR copy moves to Primary. The requester's follow-ups never move the
  recipient's copy — a request cannot talk its way out of Requests. A row's `…` menu offers
  Favourite · Move to Primary (from Requests) · Archive / Unarchive · Delete; a reply into an
  archived conversation leaves it archived. The Requests tab carries an unread dot (the count is
  spoken, never printed — `DESIGN_SYSTEM.md` §D.1), and an empty Requests folder explains what
  arrives there.
- **What a conversation is about (the context panel).** Beside a one-to-one thread — standing in
  the page from 1280px, sliding over it below that — the panel names the counterpart (photo,
  name, `@handle`, Standing) and the request between the two: its project, stage, role and price,
  the intro or cover note, the scope, the questionnaire answers and the milestones, each as plain
  rows. Its action rig is derived by the server from what the viewer may actually do: a freelancer
  answers an invitation (**Accept request** — the thread moves to Primary — or **Decline**, which
  starts the 48-day lockout below and archives the thread); a client confirms an applicant's seat
  (**Fund escrow & confirm seat**, which lands them where the stage is funded). Earlier requests
  between the two are listed beneath.
- **Links in messages.** A link to Projective itself — a profile, a project, a listing — gets a
  mini card read with the reader's own permissions (a project's escrow position only for someone
  party to it). An external link is checked server-side before anyone is sent to it: the sender's
  link is never fetched by the reader's browser, private and local addresses are refused, and the
  address is checked against Google Web Risk. A link found **safe** opens directly and may
  show the page's title and its icon; a link that could not be checked shows only the site's icon (Google's copy, fetched and re-hosted by the server, never by the reader's browser) and why it could not be checked; a **suspicious** or **blocked** link shows no preview — its
  card names the site and says "Suspicious link" (or "Blocked link") with the reason, in words
  rather than a badge — and opens only through the `/exit` interstitial, which asks for an
  explicit "I understand" first — and never opens a blocked link at all. A link not yet checked
  also goes through `/exit`, so the safe default holds before the verdict arrives. The
  interstitial never forwards anybody by itself, and it is a page of its own with no app
  navigation around it. Right-clicking a link in a message offers Open link (the same safe road
  a click takes), Copy link, Copy domain and Safety details (what the check found, without leaving
  the chat) (Decision #682).
- **Formatting (every channel and conversation).** A message may carry four inline marks —
  **bold**, _italic_, underline and ~~strikethrough~~ — applied by highlighting text while writing.
  Nothing else (no headings, lists, colours or embedded links: a written link is still detected and
  safety-checked as above). The words are stored once as plain text, which is what search,
  notifications, previews and the protected-phase PII mask read; the formatting is stored beside
  them and can never add a word the plain text lacks. A message whose text the PII mask rewrote is
  shown plain — formatting is dropped rather than risk showing what was masked.
- **Replies.** Any message can be answered with a reply, which quotes the original (author and a
  one-line excerpt) and jumps to it when pressed. A reply always belongs to the same channel or
  conversation as its original; an original that is later deleted, or that the reader can no longer
  see, is quoted as "Original message unavailable" rather than disappearing. One reply answers one
  message — replying to several at once is not offered.
- **Files in messages.** A file sent in a conversation or channel is readable by everyone who can
  read that message — the recipient opens and downloads it exactly as the sender can — and by
  nobody else. Attaching a file is only possible for a file the sender can already read. Pressing a
  file in a message opens it in the preview modal (§Assets & Attachments → The preview modal);
  middle-, Ctrl- or ⌘-clicking it opens it in the inspector in a new tab instead.
- **Go to message.** A file opened from a conversation's or channel's Files tab, the hub or a
  project's files shows the message it was posted in — the sender, when, and the start of the text
  as it was stored (masked text stays masked) — with **Go to message**. Pressing it closes the
  preview and lands in the conversation at that message, highlighted briefly; when the preview was
  opened from the same conversation's chat it scrolls there without leaving the page. Only messages
  the reader can read are offered; a deleted message is never offered, and a file the reader holds
  without seeing any of its messages shows no source at all. A message link is shareable: it is the
  conversation's own address with the message named (`?m=<message>`). A very old message beyond the
  conversation's reach-back says so rather than jumping (flagged, Decision #162(g)).
- **Long messages.** A message may be up to 8,000 characters. Over 750 characters (or 10 lines)
  it shows its first four lines with _Show more_; over 4,000 it shows as a card that opens the
  whole message in a reading view.
- **Editing and deleting a message (every channel and conversation; Decision #562).** Only its
  author can change a message. They may **edit** it for 15 minutes after sending it (a platform
  setting, `message_edit_window_minutes`), as often as they like: the new words are checked by the
  same contact-detail filter as a send, and the message then reads "Edited" for everyone. They may
  **delete it for everyone** at any time: it stays in the conversation, in its place and with its
  time, as "Message deleted", and its words, files, reactions and pin are gone for every reader. This
  is not "delete for me" (hiding a conversation from one's own inbox), which is separate. Nothing in
  an **archived** room or channel can be edited or deleted, and neither can anything in a stage's rooms,
  or in the project's General room, while a dispute on that stage is live: the Evidence Vault
  (§Dispute Resolution 1) is capturing them. Every earlier version of a message, its original
  included, and the words of a deleted one are **kept** as evidence. The chat never shows them; a
  dispute's Evidence Vault records that a message changed, when and by whom, with a fingerprint of the
  words, and only Projective's operators can read the words themselves. ⚖️ How long a deleted
  message's words are kept is with counsel; nothing removes them until that is ruled, except an
  account erasure, which empties the words of every message the person sent, earlier versions
  included, unless a dispute holds that room (Decision #616).
- **Live messages (every channel and conversation; Decision #339, ruling N2).** An open chat keeps
  up without a reload: a new message appears in it, and an edit or a delete for everyone redraws its
  bubble, within about a second, or about six seconds where the server runs without its shared cache
  tier. Someone else's new message plays the chat sound when the person's Messaging setting
  "Chat sound" is on and the tab is in view; edits, deletes and one's own messages never chime. The
  conversation list re-reads itself every 30 seconds while it is in view, and at once when the open
  chat hears news. A hidden tab asks nothing until it is shown again. There is no live socket in the
  browser: the page asks the server, which answers the moment something lands. A streamed connection
  (SSE) is **Planned**.
- **Muting a conversation (Decision #339, ruling N3 (d)).** Muting is the person's own, kept on the
  server, so it holds on every device and in every tab at once: a muted conversation tells them nothing
  — no new-message, mention or reaction notice — and still sits in their inbox, marked muted. The other
  people in it are not told. A project room has no mute; a team's or business's channel does.
- **Deleting a conversation for yourself (Decision #595).** _Delete conversation_ takes it out of the
  person's own inbox on every device, after they confirm; nobody else's copy changes, and nothing is
  ever deleted from the record. Deleting also ends the person's access, so how it comes back depends on
  the kind of conversation:
  - **A direct conversation or a service inquiry** comes back, with its history, the next time the other
    person writes in it, or when the person opens it again themselves (a profile's _Message_, or a
    hiring request between the two).
  - **A group** comes back only when one of its members adds the person back; they then read from when
    they first joined (Decision #509). Nothing written while they were away reaches them until then,
    and no notice of it either.
  - **A team's or business's channel** cannot be deleted: leaving it means leaving the team or business
    (Decision #306).
  Deleting is not archiving: an archived conversation stays the person's, out of the way in Archived,
  and a reply into it leaves it there.
- **Reactions.** Any reader may react to a message with one of six reactions — 👍 ❤️ 😂 🎉 👀 ✅ —
  and take it back; every reader sees the counts, and whether they are among them. A reaction is never
  free text, so it cannot carry words past the contact-detail filter. Someone reacting to another
  person's message tells its author in the notification centre only (never by email, push or text),
  one entry per message however many react; nobody is told about their own message, or in a
  conversation they muted. Other readers see a new reaction the next time they load the conversation:
  the live chat carries messages, edits and deletes, not reaction counts.
- **Selecting messages.** Readers can select several messages (Ctrl/Shift-click, the arrow keys, or
  a long press on a phone) to copy them together — the copy reads as a transcript with who said
  what and when. Selecting is a reading aid only: it changes nothing anybody else sees.
- **Sending (Decision #684).** Send clears the composer at once and the message appears straight
  away at the end of the conversation, slightly faded, with a clock by its time ("Uploading 1 of 3",
  then "Checking", while files travel), so nobody waits on the network to keep writing. Once it is
  stored it brightens and a check shows briefly by its time; it is never shown twice, whether the
  send's answer or the live update arrives first. A send that fails stays on the sender's screen
  only, marked in red: "Failed to send" with **Retry** and **Remove**, or, when only a change to the
  draft can fix it (a contact or bank detail, a file too large), **Edit**, which hands the draft back
  to the composer when it is empty. A message blocked for explicit or suggestive media (§1.C) says
  "Blocked: explicit content detected · Not delivered" (or "suggestive content detected") with
  **Remove** only; the line's tooltip gives the reason in words that name nobody and no age. Leaving
  the page while a message is still sending asks first. Nobody else ever sees a message that was not
  stored.
- **Sharing:** every _Share_ control on the platform (a discovery card, a listing, a project)
  opens ONE share surface, headed **Send to…**: a search over the same ranked people first, where
  a press chooses a person rather than sending, then the link with the external quick actions
  (Snapchat · WhatsApp · Facebook · Instagram · X · Telegram · Copy link) and, where the device
  offers one, its own share sheet (`•••`). Choosing anyone brings up an optional note and **Send to
  {n}**: one send reaches up to ten people, each as their own message with the link in the pair's
  DM — never a group — and a refusal keeps that person chosen without unsending the others
  (Decision #406). A guest sees the link and the apps only. Instagram has no web share intent; the
  control is honest about it (the device sheet where one exists, otherwise copy-and-open).

#### 3. Technical Implementation: The "Handover" State

The protected phase is tracked at the project level by `projects.handover_unlocked_at` (NULL while
protected; a timestamp once unlocked), read via `projects.is_protected_phase`.

1. **Protected (`handover_unlocked_at IS NULL`)**: A `BEFORE INSERT` trigger on stage messages
   (`comms.mask_pii`) scans every payload and **masks + flags** any email address, external phone
   number, or third-party payment link/handle (the row is stored with a `[… hidden]` placeholder and
   `pii_masked = true`). Enforcement lives in SQL so it cannot be bypassed via direct writes; the
   `@projective/backend` `PIIFilter` mirrors the same rules for instant client feedback. **Direct
   messages are covered too:** a DM between two people negotiating or working on a protected project
   — an open or accepted invitation or application between them, or a protected project both are on
   — is masked by the same rules (`comms.tg_mask_dm_message_pii`), and so is an invitation's intro.
   So is a conversation inside its marketplace window or a cooling-off (§Messaging 1, T&S P2b).
   Neither side can opt out of it, because the contract the filter protects is not theirs alone.
2. **The "Projective Unlock" (`handover_unlocked_at` set)**: When the **final escrow releases**
   (`projects.approve_stage` settles the last stage) — or its client completes it — the
   filter switches off for that project's threads and the full, unrestricted file library unlocks,
   allowing the "Contact Handover."

#### Notifications — what we tell you, and what you can turn off

Every notification belongs to one of eight **categories**: Money · Work · Messages · Schedule ·
Discovery · Account · System · Marketing. A user controls delivery at three grains — globally, per
category, and per individual event — across four transports (in-app, push, email, SMS).

Four product rules govern the whole surface:

1. **Some alerts cannot be turned off.** Anything that moves money, changes access, or affects legal
   standing — escrow and payout events, chargebacks, invoices, identity-verification outcomes,
   password and new-device events, permission changes, moderation decisions, policy updates — is
   **mandatory** and ignores every preference, a global snooze included. A user is never left
   unaware that they were paid, that a payout failed, or that someone signed in as them.
2. **Quiet hours silence the interruption, not the record.** Inside a user's quiet window, push and
   SMS are withheld; the in-app inbox still receives everything, so nothing is lost. Only the event
   types marked to override quiet hours — genuinely time-critical ones such as a session starting in
   minutes, a security alert or a failed payout — break through for push and SMS (Decision #339,
   ruling N3 (a)).
3. **Unsubscribing from marketing never silences anything else.** An unsubscribe suppresses that
   address for Marketing only — a transactional or security email still reaches it. A **hard
   bounce** is different: the address cannot receive mail, so it is blocked for every category, and
   the user is asked in the app to fix their email (Decision #339, ruling N3 (b)): a notice, and a
   warning on their address in Settings with **Confirm again**. Confirming the address again proves it
   receives mail and lifts the block; changing the primary address leaves the old one blocked. A
   spam complaint counts as an unsubscribe, because the address works and the person objects.
   Every marketing email has a one-click unsubscribe. The click also turns the person's Marketing
   email off in Settings → Notifications, and turning it back on there lifts the unsubscribe on
   their primary address; a complaint, made at their mailbox provider, and a hard bounce stay
   (Decision #627).
4. **Marketing is opt-in.** Nothing in the Marketing category reaches a person on any channel until
   they turn Marketing on for that channel in Settings → Notifications; turning a channel's master
   switch on never turns Marketing on, and turning it off turns Marketing off too (Decision #492).

**The newsletter is double opt-in, list by list.** Anyone can type an address into a public
subscribe form, so nothing is sent to it until its owner confirms from the link mailed to it; the
link works for seven days. An address already on one list confirms each new list on its own.
Unsubscribing (one click in the mail client, or the link in any newsletter mail) holds until the
owner subscribes again **and** confirms: typing the address into the form again only asks. The form
answers the same way for every address, so it never tells anyone who is on the list (Decision
#480). Issues are composed and sent from the mail provider, to the confirmed addresses Projective
keeps there, each issue on one list. The provider can take an address, or one list, off the
newsletter (its own unsubscribe, a list left on its preference page, a spam complaint about any
Projective mail), but it can never add one back: consent is given only through Projective's
confirm link (CD1 step 5). **Not proved yet:** a real issue sent on a hosted environment (CD2).

A muted chat stays muted on every device: the mute is kept on the server, not per device (Decision
#339, ruling N3 (d)). A message tells everyone who can read its conversation except its sender and
anyone who muted it, in one entry per conversation; a person it @mentions is told of the mention
instead. The notice names the sender and links the conversation, and never carries the message
(COMMS MS4).

Supporting behaviours the user should expect: repeated events of the same kind **collapse into one
entry** rather than flooding the inbox (five messages in one channel become one line, not five); a
digest cadence rolls low-urgency mail into a daily or weekly summary delivered at the user's local
hour; an urgent alert left unread falls back to email after a short window; and **dismissing archives
rather than deletes**, so the record survives.

Reminders (a session at T-60/T-15/T-5, a calendar entry at the leads its person chose, a nudge on an
abandoned basket, a chase on a submission left unreviewed) are scheduled ahead of time and **cancelled
automatically when the reason disappears** — cancelling a session cancels its reminders.

**The abandoned-basket reminder is marketing** (owner ruling A, Decision #492). A person whose own
basket still holds something they have not bought, removed or saved for later, and which nobody
has touched for a day, gets **one** email reminder, and no other until they touch the basket again
and leave it for another day, never two inside three days. It goes only to an adult who turned
Marketing email on, never to a 13–17 account, never after they have ordered since, and never to an
address that unsubscribed. It names what is in the basket but never a price, because prices can
change: its link opens checkout, which prices every line again. A wishlist and a team or business
basket are never reminded. **Built and switched off** until counsel confirms the consent basis.

_Schema, routing precedence and delivery mechanics:
[`database/comms/`](../database/comms/Tables.md) · `SYSTEM_ARCHITECTURE.md` §The Notification
Engine._

#### Project lane activity marks — what changed since you last looked

Inside an engagement, each of the lane's views carries a quiet mark when something changed there
since **this person** last opened it (Decision #146). Opening the view clears it; nothing else does.
The marks are computed per person, so the owner and a freelancer on the same engagement see different
things:

- **Overview** — a dot when the engagement's details, status or stages changed; on arrival the changed
  regions are briefly highlighted.
- **Discussion** — the number of unread messages from other people (up to "9+").
- **Board** — a dot for new tickets or stages; a neutral dot when cards moved lanes.
- **Timeline** — a warning dot when a deadline falls within the next 48 hours; otherwise a dot for
  recorded progress.
- **Files** — a dot when the owner shared a new file.
- **Submissions** — the number waiting on you: new work to review if you review, new verdicts on your
  own work if you submit.
- **Members** — the number of membership changes: people joining for everyone, plus join requests
  and invitation outcomes for those who staff the engagement.

Each room in the engagement's tree (a stage's room, a team room, the project-wide room) and each of
its Private Messages carries an unread dot when somebody else wrote there since **this person** last
read it (PROJECTS CH3). Reading is seeing the latest messages in an open, visible tab; opening the page
in a background tab, or a link preview fetching it, reads nothing. A dot, never a count.

What happened before a person's first visit to an engagement is not marked.

---

### Escrow, Wallets & Finance

Projective’s financial layer is built on a **Trust-First** architecture. By utilizing a
multi-layered wallet system and a state-aware escrow engine, we ensure that no work begins without
funding and no payment is released without verification.

#### 1. The Wallet Ecosystem

Every entity on Projective has an associated **Vault**, but their behaviors differ based on their
entity kind.

##### Individual Wallets

The base unit of the platform. Every user has a personal wallet to hold earnings from freelance work
or personal funds for hiring.

- **Use Case:** Solo freelancers and individual clients.
- **Access:** Owner-only.

##### Business Wallets (The Pooled Fund)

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

##### Team Wallets (The Distribution Hub)

Designed for collaborator groups (Virtual Agencies).

- **Automated Splitting:** When a Stage payout is released to a Team, the Team Wallet instantly
  parses the **Contribution Agreement**.
- **Instant Disbursement:** Funds are automatically routed to the individual members' personal
  wallets based on their % stake, eliminating the "Master-Slave" payment delay common in traditional
  agencies.

##### Automation that does not run yet is locked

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

#### 2. Escrow Lifetimes by Project Type

Escrow is a "Locked" state. While the money is in Escrow, it belongs to neither the Client nor the
Freelancer—it is held by the platform’s secure ledger.

| Project Type  | Lock Trigger                                                               | Release Trigger                                                                                       |
| :------------ | :------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| **One-Off**¹  | **Upfront:** When the project or first stage begins.                       | **Manual:** Upon Client approval of the final deliverable.                                            |
| **Pipelines** | **Just-In-Time (JIT):** When a freelancer **claims** the ticket at the latest — or earlier, when the client prepays the ticket or its whole stage (Decision #197) (§Escrow Lifecycle for Tickets is the authoritative wording). | **Chain Reaction:** Approving a ticket's stage releases that stage's payout and automatically locks the escrow for the same ticket's **next** required stage (Decision #210 — see below). |
| **Sessions**  | **Booking:** When the time slot is confirmed.                              | **Negative Consent:** at the end of the 24-hour review window after the session ends (assuming no "No-Show" claim), into the 7-day Pending clearing (§5). |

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
same freelancer only when they could claim it there: a live seat on that stage and room for the
ticket's $W_i$ under their workload caps. When either is missing, the ticket enters that stage
**unassigned and open to claim** — with Fund on arrival on, its escrow is held as a prepayment for
whoever claims it (Decision #197), else it is Needs funding; off, it waits unfunded — and both the
freelancer and the client are told why (Decision #593, PM_BUILD_PROMPTS §0.5 #9).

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

#### 3. Finance Tracking & Analytics

Projective provides a "Financial Control Center" for both sides of the marketplace to track their
fiscal health.

- **Ledger Transparency:** Every movement of capital (Deposit $\rightarrow$ Lock $\rightarrow$
  Release $\rightarrow$ Withdrawal) is logged with a unique transaction ID and a link to the
  corresponding Stage or Session.
- **Projected Revenue (Freelancer):** Analytics showing "Locked Capital"—money currently in Escrow
  for active work that hasn't been released yet.
- **Burn-Down Charts (Client):** Visual representation of budget consumption over time, especially
  useful for long-running Pipelines.

#### 4. Business Invoicing & Intervaled Billing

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

#### 5. Funding, Payout Readiness & the "No Forever-Escrow" Guarantee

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

#### 6. Global Multi-Currency & Localized Money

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

#### 7. Subscriptions, Allowances & Entitlements

Projective monetises **three axes, and never the fourth**. The distinction is a platform-level rule,
not a pricing detail:

| Axis                       | What it governs                                                              | Monetised?                    |
| :------------------------- | :--------------------------------------------------------------------------- | :---------------------------- |
| **Execution capacity**     | How much work a freelancer may hold concurrently                             | **Never** — governed by $W_i$ |
| **Distribution**           | Outbound proposals and invitations                                           | Yes — a tiered _allowance_    |
| **Marketplace footprint**  | Live public projects, published listings, entities owned, seats, promotion   | Yes — tiered caps             |
| **Reputation (Standing)**  | The earned rung a client reads before hiring                                 | **Never** — earned only       |

Charging for execution capacity would be the hourly-tracking sin Projective exists to avoid, and a
purchasable rung would make the trust signal worthless. Both are permanently off the table.

##### Governing principles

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

##### Proposal allowances

Outbound proposals are metered per week, with a rolling buffer that returns a few every several
hours. This is an **anti-spam** mechanism, not a paywall: when the same handful of top performers
apply to every posting, the average freelancer is less likely to be chosen and the client's shortlist
is worse. A ceiling therefore exists on **every** tier — a paid plan raises it, never removes it, and
proposals are never sold à la carte. Withdrawing a proposal returns its unit.

An entity must be **published** (`active` — a draft or archived team sends nothing) and hold at least
**two members** before it may send proposals as a team, on every application path — a stage, a role
or a posted seat (Decision #228 (E)).

How it reads to the person sending them:

- **Two meters, one spend.** Applying spends one unit of the **weekly** allowance _and_ one
  **buffer token** from the rolling drip; either at zero stops an application. The week resets each
  Monday at 00:00 UTC; the buffer returns a few tokens every several hours and banks up to a small
  multiple of that, so a quiet day is not lost but a week can never be spent in one burst.
- **Always visible.** Anyone who sends proposals sees both figures — the weekly units left and the
  tokens ready — with when the next token arrives, from the account menu, and the cost of an
  application ("1 proposal token") beside every Apply. When the week is nearly spent or the buffer is
  empty, the way to accelerate (a paid plan) is offered; it is never the only way forward.
- **Told before, not after.** The application form checks the allowance before it is sent and says
  plainly what stands in the way — the pacing limit with a live countdown to the next token, the
  spent week with its reset, a team that is not yet published (with a way to its settings), a team
  with fewer than two members, or a member without the authority to commit the team to work. While
  the platform runs the allowance as a meter only, the form still says so but lets a metered
  application through; the three team rules refuse regardless.
- **Withdrawal returns the week, not the token.** Withdrawing a pending proposal returns its weekly
  unit at once; the buffer token stays spent, because a token that came back would let a sender
  apply, withdraw and apply again to the same client without limit.
- **Teams.** A team applies through a member who may commit it to work, spends the team's own
  allowance, and is held to the two-member rule above.

##### Entitlement resolution

A subject's effective limit is **plan × earned rung**, then optionally raised by an administrative
grant. A grant may only ever raise a limit, never lower it. Concrete magnitudes, prices, the ladder
table and the fee-flex rules are in `finance-model.md` §16.

##### Public pricing (Decision #252)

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

##### Agency scale (Decision #252)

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
- **What never scales:** each member's own Workload Intensity caps — a 200-seat agency still has
  every member capped individually, and a claimed ticket left unstarted returns to the backlog with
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

---

### The Hiring Process

Hiring on Projective is a two-way discovery engine. Whether a client seeks out a specific expert or
a freelancer applies to an open project, the final engagement is cemented through a modular
negotiation process at the **Stage** level

#### 1. Discovery Paths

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

##### Discovery & Courtesy Calls (the third path)

Before either party commits to a negotiation, they may simply **talk**. A discovery call is a
short, scheduled conversation booked directly from a provider's availability page — the
lowest-friction way for a client to establish fit and for a provider to qualify a lead.

> **A discovery call is a conversion tool, not a deliverable.** It creates **no** Project, Stage, or
> Ticket; it never enters the delivery state-machine in
> [`PRODUCT_MANAGEMENT.md`](../PRODUCT_MANAGEMENT.md) §3.1; and it does **not** count toward
> Workload Intensity. This is the distinction that keeps a fifteen-minute chat from being
> administratively identical to a paid engagement.

**Two flavours.**

| | **Courtesy Call** (free) | **Paid Consultation** |
| :--- | :--- | :--- |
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
[`SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md) §Conferencing for the technical
contract and `documentation/database/scheduling/` for the schema.

#### 2. The Negotiation Logic

Projective distinguishes between "Intent" and "Agreement" through **Soft** and **Hard** budgets.

##### Soft Budget (The Anchor)

When a client creates a project, they set a **Soft Budget** for each stage. This acts as a public
signal of their price range and expectations. It is non-binding.

##### Hard Budget (The Contract)

The **Hard Budget** is the final, negotiated price that governs the Escrow lock.

- **The Client Proposal:** If hiring, the client proposes a specific rate for the stage.
- **The Freelancer Counter:** The freelancer can **Accept**, **Reject**, or **Counter-Offer** with a
  different rate.
- **The Iteration:** This "Counter-Offer" cycle continues until both parties agree. Once accepted,
  the Hard Budget is locked into the Stage's financial ledger.

> **Note:** A freelancer can be hired for multiple stages within the same project, each with its own
> independent Hard Budget and negotiation history.

#### 3. Budgeting by Project Type

The financial structure of a hire adapts to the workflow of the project type.

| Project Type  | Budget Basis    | Negotiation Type                                                |
| :------------ | :-------------- | :-------------------------------------------------------------- |
| **One-Off**   | **Per Stage**   | Full negotiation (Counter-offers allowed).                      |
| **Pipelines** | **Per Ticket**  | Negotiation on the "Unit Price" for all tickets in that stage.  |
| **Sessions**  | **Per Session** | **Fixed Price:** Set by the Freelancer/Service. No negotiation. |

##### A Pipeline ticket's price follows its intensity

A Pipeline stage's Unit Price is its **Standard** per-ticket price. A ticket's price in each stage is
that Unit Price at the intensity the ticket runs at there — **Low 0.75× · Standard 1.0× · High
1.5×** (§The Weighting Engine, Intensity pricing). A stage instantiated from a service follows the
service's terms instead: one fixed intensity and price, or tiered prices the seller may set
themselves (§Productised Services). The price that funds and escrows a ticket is the same figure
the composer quotes, computed by the database (`projects.fn_ticket_stage_price`, Decision #414).

##### Why Sessions are Fixed

Since Session-Based projects are defined as **Services** (the freelancer’s product), the price is
set by the provider. This ensures that advisors and tutors can maintain a consistent "Market Rate"
without the administrative friction of haggling over hourly time slots.

**Per session or per hour (SC10, Decision #642).** The provider prices a Session or Group
Session one of two ways. **Per session**, every sitting of a Session costs the listed price, and a
Group Session seat costs it once, every sitting of its cohort included (Decision #171; #642 (a)).
**Per hour**, the price is an hourly rate and each sitting costs it for its own length, rounded down to the minor unit
per sitting ([finance-model.md §4](finance-model.md#session-based-educateadvise)). Per hour is still
a fixed price, not metered time: every sitting's length is on the listing before anyone books, the
buyer pays for that length, and a sitting that runs long or short changes nothing. Only a per-hour
listing may give its sittings lengths of their own (a 90-minute kickoff, then 45-minute check-ins).
A per-session listing has one length, so one flat price never covers a 30-minute and a two-hour
sitting alike. A block costs the sum of its sittings and holds each one's own price in escrow. A
Group Session seat sold per hour costs the sum over the listing's sittings, held as one escrow per
seat, as every seat is.

#### 4. Participation & Onboarding

Once the Hard Budget is accepted:

1. **Escrow Lock:** The system attempts to lock the first stage's budget from the Client/Business
   Wallet.
2. **Channel Access:** The freelancer is automatically granted access to the **General** and
   **Stage-Specific** messaging channels.
3. **Internal Board:** The freelancer can begin populating their internal **Board** (Kanban) for
   that stage to track their individual progress.

#### Individualized Hiring & Stage Roles

In many projects, a single Stage requires a diverse squad rather than a single individual.
Projective handles this through **Individualized Approvals**, allowing clients to build tailored
teams where each participant is compensated based on their specific experience and role.

##### 1. Stage Roles & Open Seats

When a client architects a Stage, they can define multiple **Seats**, each assigned a specific
**Role**.

- **Example Stage:** "Frontend Implementation"
  - **Seat 1 (Role: Architecture):** Targeted at senior freelancers or teams.
  - **Seat 2 (Role: Implementation):** Targeted at mid-level contributors.
  - **Seat 3 (Role: QA/Testing):** Targeted at specialised testers.

##### 2. The Granular Negotiation Flow

Because every freelancer brings a different level of expertise, negotiation does not happen at the
Stage level—it happens at the **Assignment level**.

- **Per-Seat Negotiation:** If a Stage has three open seats, the client initiates three separate
  negotiations.
- **Tailored Pay:** Freelancer A (Senior) may negotiate a Hard Budget of $2,000 for the
  'Architecture' seat, while Freelancer B (Junior) accepts $800 for the 'Implementation' seat.
- **Privacy of Rate:** Negotiation history and final Hard Budgets are private between the Client and
  the specific Freelancer/Team. Other participants in the same stage do not see each other's
  financial agreements.

#### 3. Approval & Onboarding Logic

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

#### 4. Why This Matters for "Open Seats"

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

---

### Resource Allocation & Ticketing

To ensure project velocity and prevent freelancer burnout or "ticket hoarding," Projective utilises
a weighted resource allocation engine. This system balances automation (Pull-based work) with
managerial control (Push-based work).

#### 1. The Claim-and-Commit Protocol (Pipelines)

In Pipeline-based stages, tickets move through a refined state machine to prevent race conditions
and ensure accountability.

- **Ready (The Backlog):** Tickets are visible to all freelancers hired for the stage.
- **Claimed (The Lock):** When a freelancer "Claims" a ticket, it is soft-locked to their ID.
  - **Concurrency Check:** The system verifies the freelancer is under both their Project and Global
    caps.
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

  A ticket whose work has started, or that a workload report suspended, is never touched. The lapsed
  claimant is told the claim expired, and the client is told the escrow came back or that the ticket
  is back in Ready, still funded; one ticket-history entry records whose claim lapsed (Decision
  #338, ruling Q0.3).

#### 2. The Weighting Engine (Workload Intensity)

Not all tasks are created equal. Projective calculates **Workload Intensity ($W_i$)** to measure the
load a ticket places on a freelancer's bandwidth: the caps below sum it over the tickets a
freelancer holds, and a freelancer who thinks a ticket's figure is too low disputes it through
Workload Intensity Reporting (§5). A ticket's $W_i$ comes from its **Difficulty Multiplier** alone;
the CREATE category plays no part in it (Decision #338, ruling P4).

##### The Architect’s Override (Multipliers)

Clients can refine the intensity of a specific ticket using Difficulty Multipliers:

- **Low:** 0.5x
- **Standard:** 1.0x
- **High:** 2.0x

> **Formula:** $W_{ticket} = \text{DifficultyMultiplier}$

##### Intensity pricing — the same choice, on its own scale

Intensity is one choice read on two separate scales (Decision #414). The **Difficulty Multiplier**
above is **bandwidth**: it is what $W_i$ and the caps measure, and it never prices anything. The
**price** of a ticket in a stage scales on a gentler curve of its own, applied to the stage's
Standard per-ticket price:

| Intensity    | Bandwidth ($W_i$) | Price                              |
| :----------- | :---------------- | :--------------------------------- |
| **Low**      | 0.5×              | 0.75× (or the seller's Low price)  |
| **Standard** | 1.0×              | 1.0×                               |
| **High**     | 2.0×              | 1.5× (or the seller's High price)  |

So a High ticket draws two units of a freelancer's capacity and costs one and a half times the
stage rate. The choice is made per stage of the ticket, defaulting to the ticket's own. Where the
stage was instantiated from a service, the seller's terms govern (§Productised Services): a service
sold at **one fixed intensity** (the default) holds every ticket in that stage to the seller's
intensity and price — the client reads them and cannot change them — while a service sold at
**tiered intensity** lets the client pick Low, Standard or High per ticket, at the seller's own Low
and High prices where set, else at 0.75× and 1.5× of the stage's price. On a client-architected
project every stage is tiered at the platform multipliers. The composer quotes, and every funding
path holds, the same per-stage price (`projects.fn_ticket_stage_price`). A workload report that ends
with the client raising a ticket's $W_i$ moves bandwidth only, never the price.

How efficiently a freelancer actually works — the time they take against the time they said, the
deadlines they meet, how far they slow down when several projects run at once — is a separate,
measured number: the Reliability Index (§Reputation & Discovery 1). Search ranking weighs both
heavily: $W_i$ as current load, $R_i$ as proven efficiency (§Reputation & Discovery 2).

#### 3. Concurrency Limits

To maintain platform health, the system enforces limits at two layers. Both are expressed as a sum
of Workload Intensity ($W_i$) and are validated by `projects.check_ticket_capacity` before **any**
claim or assignment; a violation raises a clean, user-facing error rather than silently over-loading
the freelancer:

1. **Project Hard Cap:** Set by the Client/Business on a stage
   (`project_stages.max_concurrent_intensity`, `NULL` = unlimited) — the max summed $W_i$ a single
   freelancer may hold concurrently within that stage (a cap of `2.0` == "max two standard-weight
   tickets").
2. **Global Soft Cap:** The max summed $W_i$ a freelancer may hold across all projects
   (`org.freelancer_profiles.max_workload_intensity`, falling back to the
   `global_workload_cap_default` platform parameter). At the global limit they cannot claim new
   tickets anywhere until they submit current work. The live figure feeds the **Workload Capacity
   Gauge**, which a freelancer sees in their `/projects` header and beside every Claim ("This ticket
   adds 1.5 · you'd be at 3.5 of 5"). When a claim would pass either cap, Claim says
   `check_ticket_capacity`'s own sentence before the click and is disabled; the door still decides.
   The gauge reads `projects.get_my_workload_capacity()`, which takes no argument and answers only
   about the caller, with their held $W_i$ per stage for the Project Hard Cap. The two-argument
   `projects.get_workload_capacity` answers for any user and is never granted to a client (Decision
   #550).

$W_i$ is a sum over **tickets held**, not seats. Accepting an application or an invitation seats the
freelancer on the stage's roster and hands them no ticket, so it adds nothing to their $W_i$ and is
not capacity-checked; the caps bite at the claim or assignment that lands a ticket (Decision #214).
A seat is still guarded against double-booking at acceptance (one live seat per stage,
`fn_assignee_slot_conflict` for overlapping stages). A cancelled engagement's stages book nobody:
its seats stay as the record, but they never block their holder from other work.

#### 4. Assignment Modes

Clients can configure how work is distributed within a stage:

- **Open Pull (Default):** Any hired freelancer can claim any "Ready" ticket, provided they have the
  capacity.
- **Round Robin — Planned (Decision #338, ruling P3):** The system automatically assigns the next
  ticket to the freelancer with the lowest current $W_i$.
- **Manual Assignment (Decision #547):** The Client/Business assigns each Ready ticket to a freelancer
  who holds a live seat on the stage, and that freelancer accepts it before anything binds. The
  assignment (a _pin_) holds no money and counts against no capacity; it is a reservation that only
  the pinned freelancer may take. They are told (`ticket.assigned`) and either **Accept** it, which
  is their own claim, with the IP Transfer Deed, the capacity check, the escrow hold and the claim
  window a self-claim has, or **Decline** it, which clears the pin and tells the client
  (`ticket.pin_declined`). The client may move the pin to someone else at any time before it is
  accepted. A pin is offered only for someone hired on the stage, refused when the ticket would take
  them past their stage or global cap, and cleared when the ticket leaves the stage or the stage
  leaves Manual. Other freelancers on a Manual stage claim nothing there; they read "Assigned by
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
> declines. `auto_assign_round_robin` (next ready ticket → the capacity-cleared roster member with
> the lowest current $W_i$) and `assign_parallel_stream` (fan the stage's ready tickets across the
> roster) stay ungranted until their modes ship. Every claim funnels through
> `projects.fn_assign_ticket_core`, so the concurrency caps above are always enforced. Review
> authority (with `hire` on a business project) selects the mode from the **Routing** control in a
> stage's Operating settings (the ticket view's stage inspector, Stage overview), and pins from a
> ticket's **Assign to…** menu row, a picker of the stage's live-seat holders and their load. The
> current mode is surfaced on the board (`BoardStageRef.assignmentMode`) and through
> `projects.get_stage_details`.

#### 5. Ticket Lifecycle & Business Rules

##### Creation & Purchasing Gate

- **Minimum Viable Creation:** A ticket requires only a **Title** to be created. Every other field,
  including the description, is optional at creation time.
- **Purchasing Gate:** A ticket cannot be purchased through any channel until a **Description** has
  been added. A title-only ticket is a draft placeholder — it is visible for planning but not yet
  sellable.

##### Due dates, stage by stage

A ticket may carry its own **due date in each stage** it runs through, set in that stage's settings
on the ticket; the ticket is due on the **latest** of them (Decision #414). A one-stage ticket is due
when its stage is; a ticket whose stages carry no dates keeps its own single date. The database
derives the ticket's date from its stages' (`fn_enforce_ticket_due_date`), so the two never
disagree, and the Timeline draws the ticket stage by stage — each stage's work from the step before
it falls due (or the claim) to its own date. A stage date is a due date like the ticket's: it needs
the project's deadline bonus terms (§1 One-Off Projects, Soft Deadline), and once the ticket is
claimed its stage dates are frozen with its other terms (Decision #291).

##### Payment Tracking (Installments)

Ticket payment is not a single lump-sum transaction. The system tracks a running **Amount Paid**
against the ticket's Hard Budget, since clients may fund a ticket in installments (e.g., topping up
a Business Wallet incrementally — see "Escrow, Wallets & Finance" §4 for the intervaled-billing
equivalent at the Business level). Maintenance cycles are **Planned**, and nothing is pre-authorised
for them (Decision #337, ruling P3).

##### Purchase Methods

| Method              | Use Case                                                                                                            |
| :------------------ | :------------------------------------------------------------------------------------------------------------------ |
| **Buy Now**         | Immediate, single-ticket purchase and escrow lock.                                                                  |
| **Basket Checkout** | Batch-purchase multiple tickets across one or more stages/projects in a single checkout flow.                       |
| **Invoicing**       | For an active, KYB-verified Business on intervaled invoicing (Business Pro) with on-account headroom — routes through Intervaled Invoicing rather than an immediate charge (§Escrow, Wallets & Finance #4). |
| **Paid revision**   | One extra revision round on a ticket once its free rounds are used, at the source listing's extra-revision price.   |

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

##### Escrow Lifecycle for Tickets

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
  bought at. If the stage's price, or the ticket's intensity there, changes before the ticket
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

##### Ticket Movement, Placement & Default Stage Selection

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
  into Claimed, Cancelled or Hidden. A claim enters Claimed, the stage's cancellation enters
  Cancelled and a workload report enters Hidden, and each settles or keeps the escrow on its own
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

##### Ticket Ordering

- **"New" Stage:** Clients may manually reorder tickets.
- **All Other Stages:** Order is determined automatically by most-recent-update timestamp — no
  manual reordering is available once a ticket has left "New."

##### Editing & Reordering Restrictions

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

##### Deletion Protocol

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
— cancelled, kept with its history, submissions and workload reports, off the board — and the
client's confirmation says which before they accept. Nothing but that door removes a ticket.

##### Freelancer Removal Mid-Ticket

If a freelancer is removed from a stage or project while actively holding a claimed ticket (Decision
#338, ruling P2 (a)):

1. Escrowed funds for that ticket follow the Deletion Protocol above: refunded to the client in full
   if work had not started, split under the ticket's Fair Exit at its floor once it was in progress
   (Decision #605). The confirmation lists each ticket's outcome before the client accepts.
2. The ticket's status is reset to **"New,"** returning it to the backlog. Once it is Ready
   again (funding it moves it there), another freelancer can claim it (Decision #744).

##### Dispute Mechanism: Workload Intensity Reporting

A freelancer may report a ticket if they believe its assigned Workload Intensity ($W_i$, see
"Resource Allocation & Ticketing" §2) does not reflect the actual effort required, from the ticket
view's **Report workload** (Decision #338, ruling P3; PM-WP5a). The expiry sweep that ends a lapsed
window runs every 15 minutes (Decision #519), and the penalty sizes are `finance-model.md` §16.3's.

1. **Report Filed:** The ticket enters a 48-hour **"Hidden"** status — it is removed from public
   view and all work on it is suspended. **A report moves no money** (Decision #290): the
   freelancer stays on the ticket and its escrow stays held — a report is never a way to be paid
   without the client's approval. A report is filed against work under way (claimed or in
   progress), one at a time, and while it is open the freelancer cannot resume the work or change
   the disputed $W_i$ themselves.
2. **Resolution Window:** If the client — any of its reviewers, not only the owner — increases the
   ticket's Workload Intensity within the 48-hour window, the ticket is unhidden and work resumes at
   the new $W_i$.
3. **Client Non-Response:** If the client does not adjust the $W_i$ within 48 hours, **both parties
   incur a penalty** (see "Reputation & Discovery" §1 for how penalties feed the Reliability Index),
   and the ticket is unhidden with work resuming at the original $W_i$.
4. **Unsubstantiated Report:** If the report is resolved with no $W_i$ change (i.e., a moderator or
   the client determines the original weighting was fair), the reporting freelancer receives a
   **ranking reduction** on the Explore page, and work resumes at the original $W_i$. **Not built
   yet:** the moderator's verdict and the client's "keep" answer (PROJECTS EX4; Decision #552, whose
   ruling (a) makes a "keep" penalise nobody and refer the report to a moderator, whose bad-faith
   flag alone reduces the ranking). Until then a report the client does not answer lapses (step 3).

While a ticket is hidden the client keeps every other settlement: approving its stage pays it,
ending the stage under Fair Exit splits and cancels it, and removing the freelancer applies
§Freelancer Removal Mid-Ticket. A report whose ticket is settled this way is closed at once without a
penalty to anyone (Decision #519; PM-WP5a). Nobody moves a hidden ticket to another column or stage:
it leaves Hidden through its report or a settlement. A ticket that holds no escrow resumes as ready to
start, not in progress, because work starts only once its escrow is held.

---

### Project Creation

Creating a project is **two stages, deliberately** — "quick to onboard, slow to set up", the same
principle §Individual onboarding applies to accounts. There is no create PAGE: `/projects/create` is
retired to a `308` back to `/projects`.

#### 1. Quick-Init

A modal on `/projects` collects the **smallest payload that can mint a coherent draft**, and nothing
more:

| Field            | Notes                                                                                      |
| :--------------- | :------------------------------------------------------------------------------------------ |
| **Title**        | Required, at least 3 characters. Long enough to be a name, short enough not to be a brief. |
| **Project type** | **Task**, **One-Off** or **Pipeline** — three types, stored as two formats (see below).   |
| **Currency**     | Seeded from the viewer's display preference, then **fixed to the project**.                |
| **Baseline**     | ONE price: a pipeline's default ticket rate, or a one-off's escrow budget. Optional.       |

On submit the backend mints the row as `status = 'draft'`, `visibility = 'unlisted'` and provisions
**one root stage** (and its rooms) so tickets, submissions and escrow have somewhere to hang — all in
one transaction, so a draft never exists without its stage — and the client lands on the
configuration workspace at the project's `prj-` address (Decision #195).

**Why a modal and not a page.** A creation form that collects a stage architecture has to be closed
before the client can look anything up, and a half-filled one loses everything on dismiss. A draft
row loses nothing. So the modal's only job is to reach a URL, and the URL is where the work happens.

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

#### 2. Configuration

Everything else is collected on `/projects/[project id]/details`, the engagement's configuration (while
the project is a draft its root forwards the owner there; once it is published the root is the
engagement's Overview, and the configuration stays one link away — the lane footer's Edit project).
The client side configures: the owner **or an active member of the paying client business** may
open it, edit the brief and stages, attach reference files and change the status, while who owns
the project and which business pays for it remain the owner's alone (Decision #163). It is laid out
as **one continuous scrolling flow with a sticky section navigator — not a stepper**: the brief, IP ownership, visibility, deadline bonuses,
reference attachments, the NDA (the platform standard or the client's own document), language and
location requirements, and the stage architecture — per stage its scope, tasks, required skills
(max 10), duration, dependency, seat capacity, roles, submittable file kinds and NDA override.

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
pricing, one staffing answer) is the narrower gate that opens Preview — so a project can read well
short of 100% and still be previewable.

**A one-off without milestones relaxes the staffing answer** (2026-09-21). A one-off that does not
break into stages — a Direct Deliverable staffed by roles, or a flat one-off priced on its single
stage — is one fixed piece of work, and a client may hire a single freelancer against the brief
with no team assembled at all. So its **Team roles are optional**: the ladder keeps the row (its
length does not change with the shape) but no longer gates Preview on it, and the section says so
rather than implying an omission. The project-level **Timeline preset** is absent on that shape for
the same reason — it describes how stages run against one another, and there is no run. A pipeline
that merely has one stage so far is not this: it is a run that has not been built yet, and the form
keeps asking (`teamRolesRequired` / `timelinePresetApplies`, `packages/types/projects/setup.ts`).

**The live preview and escrow panel** (Decision #671). Beside the configuration, a panel shows the
engagement as its two sides will meet it, redrawn from the draft on every edit before anything is
saved: the title with its type, currency and visibility; the price per ticket (or for the
engagement); each stage on a vertical escrow timeline with its price and when its money is held
(before work starts, as it opens under the Chain Reaction, or when the client funds it); the sum
held before any work starts; and the protections that always apply — the agreement in force, No
hold no work, and Fair Exit. A **Client / Freelancer** switch reads the same figures from either
side: the client funds each stage's price plus the 3.5% service fee, shown as one total with the fee
inside it, and the payee is released that price less the stage commission (12%, 10%, then 8% as work with
the same client adds up), truncated to the minor unit (`finance-model.md` §1.1). The
Freelancer side adds one line on team splits: a team is paid as one payee and divides its net by its
own split rule, which the client's form never sets, so the panel states the rule and invents no
split. It is a view and edits nothing. From 1280px it is docked in the frame's right panel, whose
toggle in the header collapses it (the frame remembers the choice); below that the same toggle opens
it as a drawer. A personal project, having no money, has no panel.

**One-press stage structures** (Decision #671). Above the stages the client may type one total and
press a structure — **Single delivery** (100%), **Kickoff and delivery** (50 / 50) or **Three
stages** (30 / 40 / 30) — or **Split total evenly** across the stages already there. A structure
reshapes the list in place: it renames, reprices and appends, and never removes a stage (removing
one has its own guard, §Stage Management 3), so a longer list is refused with the number to remove
first. A stage the client has named keeps its name; only a default name takes the structure's. A
split truncates each part and gives the remainder to the last stage, so the parts always add back to
the total typed. A price frozen by an onboarded seat (§Stage Management 4) is never rewritten: a
structure or split that would change one is refused with that reason. Every stage stays editable
afterwards.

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

Either may carry **additional terms** in the client's own words (at most 4,000 characters), shown in
the preview and flagged on the panel as "+ Custom addendum". The panel's footer names the agreement
in force ("Standard Projective Agreement" or "Custom PDF + Escrow Protection"), and its **View
terms** opens the same preview. The choice is never on the public project page: the client side, the
engagement's members and a freelancer with a pending application can read it.

**Direct Client Proposal** — a freelancer or team configuring an engagement for a named client to
accept — is planned, not built. Its open questions (who owns the draft, how the client accepts, how
the addressee is stored, and whether it counts against the proposal allowance) are logged with
Decision #671.

#### 3. Linked projects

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
escrow, handover, rooms, roster and W_i. Nothing on the pipeline changes when one is created. The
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

Who reads a ticket's files: its assignee, its client side, and anyone on the project while the ticket
is not suspended under a workload report. A stranger reading a public listing never sees them.

---

### Stage Management

Stages are the client's primary structural unit within a project, and clients retain full CRUD
control over them, subject to the protections described below once tickets are actively claimed.

#### 1. Client Capabilities

Clients are authorized to **create, rename, edit, reorder, and delete** stages at any point in a
project's lifecycle — a delete archives the stage once anything has happened on it (§3).

#### 2. Stage Reordering

Reordering the stages themselves does **not** alter the existing sequence or order of the tickets
assigned within those stages — ticket order (per "Resource Allocation & Ticketing" §5, Ticket
Ordering) is preserved independently of where the stage sits in the overall project sequence.

#### 3. Stage Deletion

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

#### 4. Post-Onboarding Immutability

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

#### 5. Ending a Stage Early (Fair Exit)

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

---

### Digital Marketplace & IP Governance

The Projective Marketplace is a repository for templates, artwork, digital assets, and code. It
functions both as an independent storefront for creators and as a secondary lifecycle for
project-derived assets.

#### 1. Intellectual Property (IP) Framework

Projective operates on a "Client-First" IP default to protect business interests, with a structured
pathway for shared ownership.

- **Default State (Client-Only):** Upon final escrow release, the Intellectual Property of all
  deliverables is transferred 100% to the Client. The Freelancer retains only the right to display
  the work in their Projective portfolio (unless a Non-Disclosure Agreement is in place).
- **The Shared IP Request:** A Freelancer may request "Marketplace Rights" for assets created during
  a project (§3, the "Request to Sell").
  - **Negotiation:** The Client must explicitly approve this request.
  - **Result:** The grant itself is the record of the Freelancer's right to list and sell the granted
    files (or derivatives) on the Projective Marketplace. A grant may cover only part of the work, so
    it never rewrites the stage's IP mode (Decision #493 (c)). A stage made under **Shared Ownership**
    already gives the Freelancer that right, so its work lists without a grant. **Built** (MARKETPLACE
    SC7).
- **Independent Assets:** Creators may upload and sell assets created entirely outside of a platform
  project. These are 100% owned by the creator.

#### 2. Marketplace Sourcing

The marketplace populates from two distinct sources:

1. **Project-Derived Assets:** Assets built during a One-Off Project or Pipeline. These are linked
   to the original project ID for provenance tracking.
2. **Independent Listings:** Assets uploaded directly by a seller (e.g., a UI Kit, a custom font, or
   a Shopify template).

#### 3. The "Request to Sell" Workflow

To maintain trust, the transition from "Project Deliverable" to "Marketplace Product" follows a
strict approval gate:

1. **Submission:** Freelancer completes the project/stage work, and the stage is released (paid).
2. **Request:** Freelancer triggers the "Request Marketplace Listing" action ("Requests to sell" on
   the project's Overview): what they want to sell, the delivered files it is made of, the royalty
   they offer the Client and a note. Only the Freelancer (or team) the stage paid may ask, on an
   Exclusive Transfer or Licensed Use stage; a Projective Partner stage can't be sold from yet.
3. **Client Review:** The Client reviews the request. They may grant shared IP for the whole asset
   or specific components (e.g., "You can sell the UI layout, but not the logo"): they grant some or
   all of the files asked for, each named by its fingerprint, and may say the scope in their own
   words. They approve or decline the royalty as offered and never counter. A business decides
   through a member who manages its projects; a 13–17 account can't ask or grant.
4. **Listing:** Once approved, the asset is minted as a **Marketplace Listing** with a cryptographic
   link back to the original project for IP verification: a draft product naming the request (the
   project, the stage and each granted file's SHA-256), which the Freelancer prices and publishes
   through the normal gate, and which can deliver only granted files.

**Built** (MARKETPLACE SC7, Decision #493). ⚖️ A grant is refused until counsel has written the
licence it creates (`sale_grants_enabled`, off): a request can be made, declined or withdrawn, and a
Shared Ownership stage lists at once, but no grant is recorded until then.

#### 4. Dispute Resolution & Legal Documentation

Projective acts as the **System of Record** for IP ownership but does not act as a legal arbiter for
off-platform activity.

- **On-Platform Disputes:** Similarity claims are only investigated if a Freelancer lists an asset
  derived from a project they worked on _without_ obtaining Shared IP approval. In these cases,
  Projective may remove the listing and suspend the seller.
- **Off-Platform Sales:** If a Freelancer sells project-derived assets on a third-party site without
  permission, Projective cannot intervene directly.
- **The IP Audit Trail:** Projective provides both Clients and Freelancers with **Verified IP
  Documentation** (timestamps, chat logs, and escrow release records) to be used as evidence in
  external legal proceedings.

#### 5. Revenue & Royalties

When a project-derived asset is sold, the marketplace logic can be configured to support:

- **Direct Sale:** Freelancer takes the revenue minus the **marketplace commission**: a flat 8% for every
  seller, at least £1 a sale, which the seller pays (`finance-model.md` §1.2; Decision #764). No Standing
  rung or plan changes it; only a volume contract does. A product sale never charges the buyer a service
  fee: that fee belongs to escrowed work.
  Each seller in a basket pays their own commission, and the seller sees in their wallet the rate their
  next sale pays.
- **Shared Royalty:** A percentage of every sale is automatically routed to the original Client's
  wallet as a "Founding Partner" incentive for allowing the asset to be sold. The rate is the one
  the Freelancer offered and the Client granted: 0–50% of what the seller earns from a sale, after
  the marketplace commission. It reaches the Client's wallet through the same clearing window as
  the seller's share, a refund takes both back, and it stops if the Client's account is erased (the
  seller keeps it). A Shared Ownership asset carries none. `finance-model.md` §16.9. **Built**
  (MARKETPLACE SC7).

#### 6. Orders, Refunds & Promo Codes

The commerce rules every order follows (Decision #337, ruling M8):

- **A digital product is not refunded once it has been downloaded,** except for non-delivery or a
  defective file, which the buyer raises as a dispute; that recovery comes first from the seller's
  money still clearing (§Escrow, Wallets & Finance 5).
  - **"Downloaded" means delivered in full** (Decision #393 ruling A8, ruled 2026-11-18 by #488): the
    first time any file of the line has streamed to the buyer to its last byte. Starting a download,
    a partial range or a cut connection is not a delivery. Once an in-app reader exists, opening an
    entitled reader session counts too. **Built** (the fact is recorded on the purchase).
  - **The buyer accepts this before paying.** Whenever a line delivers files, `/checkout/payment`
    shows this notice and an unticked box that must be ticked before Pay, and the tick is recorded
    with the purchase. The words, **pending counsel** (⚖️):
    > **Digital files are non-refundable once downloaded.** You get these files straight after
    > payment. Once a file has finished downloading in full, the order is no longer refundable,
    > unless the file is defective or never arrives.
    >
    > ☐ I want the files now, and I understand I lose the right to a refund once one has downloaded
    > in full.
  - **The refusal itself waits for counsel.** Until the owner turns on the
    `finance.delivered_refund_refusal` flag after counsel signs off, a delivered line is refunded
    like any other; a line paid without the tick is never treated as downloaded. **Built behind the
    flag, off.**
- **A source-code product installs from a private npm registry** (Decision #656). Its buyer, or
  any member of the team or business that bought it, makes a named token on the purchase (shown
  once; at most ten live; each lasts until revoked) and installs `@projective-kits/prd-…` at the
  version they bought, through two `.npmrc` lines the purchases view gives them. The package carries
  a signed licence file naming the purchase. A refunded or withdrawn purchase stops every token, and
  revoking one stops it at once. A kit may check its licence with Projective, and keeps working
  when Projective cannot be reached: the check only decides updates. **Built.**
- **An order is refunded line by line.** When an escrow behind a line is refunded, the line records
  it; a line refunded in full before any delivery began (no sitting held, no work started) is
  **cancelled**, and one refunded in full after is **refunded** (Decision #469). The order is
  cancelled once every line is, and refunded once every line is refunded or cancelled with at least
  one refunded. **Built** (FBP DB19).
- **A buyer may cancel a digital product while its sale is still clearing** (the days its seller's
  money is held): what they paid comes back at once, the seller's earnings from it are taken back,
  and its files stop downloading. **Built** (FBP DB21).
- **After a download, while the sale still clears, a buyer may report a faulty or missing file.**
  The seller's earnings from the sale are held while Projective reviews it. Upheld, what the buyer paid
  comes back to the wallet that paid; dismissed, the seller is paid as usual. A purchase is reported
  once, and a report is never split. Once the sale has cleared, support handles a problem. **Built**
  (FBP DB21).
- **An order's states are the ones it can reach.** An on-account order is **invoiced**; refunds and
  cancellations write **refunded** and **cancelled**; the never-written `processing` and
  `awaiting_payment` states are retired. **Built.**
- **A promo code is recorded on the order,** and by default each account may redeem a code once; a
  code may allow more. A refund does not give the use back. **Built** (FBP DB19).
- **A seller issues promo codes for their own products** (Decision #485): a person for their own
  listings, a team member holding `publish_listings` for the team's, over all of their product
  listings or the ones they choose, from the seller console's Promotions view. The seller funds the
  discount: their commission is taken on what the buyer paid after it. In a mixed basket a seller's
  code discounts only that seller's product lines, and no code ever discounts an escrow line (a
  ticket, a revision, a seat, a session, a One-Off or a Task). A code is never edited; the seller
  archives it and issues another, and an archived code stays listed. Platform-wide codes stay
  operator-only, and the platform funds them: the seller is credited as if the code had not applied.
  The code box is rate-limited, so codes cannot be guessed in bulk. **Built** (MARKETPLACE CK2,
  Decision #536).

The download refusal above waits for counsel. **A refund to the card** is started only by a platform
operator, from `/admin/ledger` (Decision #464 (A)): for a payment that settled without its ledger
credit, or a top-up support agrees to return while its wallet still holds it, after a sign-in in the
last 10 minutes. Who asked and why are recorded before Stripe is asked, and the wallet changes only
when Stripe confirms the refund. A payer withdraws to their bank instead; there is no self-serve
refund to card. **Built** (FBP MR3).

#### 7. Asset Protection (Decision #393)

**Delivery is built (phase 0, Decision #488); protection is not.** A buyer receives every file of a
product they paid for, from their purchases (`/files?source=purchases`) and the order confirmation.
These rules come from the owner's brief of 2026-11-06. The design is in
[`ASSET_DELIVERY_ARCHITECTURE.md`](../architecture/ASSET_DELIVERY_ARCHITECTURE.md) and
[`ANTI_PIRACY_ENGINE.md`](../architecture/ANTI_PIRACY_ENGINE.md), and the questions they leave open
are that decision's rulings A1 to A11 and B1 to B10.

- **What a buyer pays for is frozen at publish** (ruling A6, ruled 2026-11-18 by #488). Publishing a
  product snapshots the files it delivers into a numbered version; a seller who renames, replaces or
  deletes a library file afterwards cannot change what a buyer already bought. Publishing again with
  different files makes a new version for later buyers; each buyer keeps the version they bought.
  Whether a later version reaches earlier buyers is a later rule. **Built.**
- **A product goes on sale only with a file to deliver** (MK-60, Decision #488 (a)). Its draft must
  attach at least one library file; one that only describes its bundle cannot be published, because
  it would sell a licence with nothing to fetch. **Built** (MARKETPLACE SC4).
- **A purchase's files reach only its holder.** The person who bought, or, for a team, business or
  enterprise purchase, its members while acting as that account; a refunded or withdrawn purchase
  delivers nothing more, though what was already delivered cannot be recalled. **Built.**

- **Protection deters and traces; it never promises prevention.** Anything shown to a person can be
  copied, so no surface tells a seller that a file cannot be copied.
- **Originals stay private on every plan.** A stranger sees a lesser preview, and bytes reach a buyer
  only through the platform, after it confirms the purchase. A sale original is a **third zone**
  (ruling A6): never elevated to Link only or Public by being attached to a product, and copied
  rather than shared (§Assets & Attachments). The bytes reach a buyer only after the purchase is
  confirmed (**built**); the lesser preview is a later phase. A sale original may be up to
  **2 GiB** (ruling A7, Decision #657; in practice 3 bytes less, the most the malware scan reads in
  full): it is uploaded resumably and checked in the background (Decision #659), while every other
  upload keeps the platform-wide 50 MB. A product delivers only files in the
  formats buyers can open safely (images, documents, audio, video, 3D, fonts, and ZIP or TAR
  archives; ASSET §8.3), checked by their bytes when attached and again before publishing; an
  archive may not hide a program, a link or a path out of it, and every file is scanned for malware.
  A refused file is named, with why. **Built** (Decision #658).
- **A copy sold can be traced.** A file delivered to a buyer may carry an invisible fingerprint that
  resolves to the purchase, and buyers are told before they pay.
- **The creator decides how a file is marked.** Heavy, Subtle or Disabled, with adjustable parameters
  for edge cases such as gigapixel artwork or scientific scans, and a preview of the effect on their
  own file before they confirm it. Every seller has these controls.
- **Sales are non-exclusive.** A creator may sell an independent asset elsewhere at the same time.
- **Automated leak monitoring belongs to premium seller plans** (`finance-model.md` §16.8).
- **Monitoring is best-effort.** It reaches as far as public web indices allow. It cannot find every
  copy, and it cannot see private groups, closed networks or the deep web. Sellers are told this
  wherever it is offered.
- **Nothing is taken down without the creator.** A match asks "Is this your listing or an
  unauthorized seller?", and only the creator's confirmation produces a takedown package, which the
  creator sends themselves. Projective stays the system of record (§4 above).

---

### Saved & Favourites (Decision #180)

One saved system, one page. Whatever a person stars, saves or favourites lands on **`/saved`**
(the account menu's **Saved**), and every star / save control on the platform writes the same way:
it changes at once, persists, and — if the platform refuses — changes back and says why.

| What is saved | Where the control lives | Notes |
| :-- | :-- | :-- |
| A service, product or article | The Explore card's star; the listing page's **Save** and **Add to collection…** | A bookmark. |
| A person, team, business or enterprise | The Explore card's star | A bookmark — private. **Following** is separate and public (the profile's Follow); the people someone follows are listed on `/saved` under **People you follow**, and unfollowing there is the same unfollow. |
| A project | The star on `/projects` cards and the project header; **Save project** on its public page | The project's star — the `/projects` **Starred** filter and `/saved` agree. |
| A project room | The channel header's star | The room tree's **Starred** filter reads it (Decision #181). |
| A conversation | The conversation header, row menu and inbox row | The `/messages` **Starred** view reads it. |
| A message | Favourite in the message menu | Private to the person. (Pin is different: it is shared with the whole room.) |
| A file | The star in a file's preview | The **owner's** mark — the star is offered only on files the viewer owns. |

- **Collections.** Saved listings, people and rooms can be filed into **named collections** (one
  collection each, or none); `/saved` can be narrowed to one. Deleting a collection never un-saves
  what is in it. A basket's named lists stay what they are (Decision #70): purchasables waiting to be
  bought, not saves.
- **The page.** Tabs All · Services & products · People · Projects · Messages · Files; newest save
  first; rows are removed in place; nothing is boxed or tagged (DESIGN_SYSTEM §C.1, Saved).
- **Followers / following.** A profile's follower and following counts open the list of the people
  behind them (a person's profile only has a following list — teams, businesses and enterprises do
  not follow). A profile the viewer may not see is left out of every list.
- **What a follower hears** (Decision #494 (C), ruled 2026-11-18). When a listing goes on sale for
  the **first** time, everyone who follows its seller — the person for a personal listing, the team
  for a team's — gets one in-app notice linking to the listing's public page. A day's new listings
  from one seller, a batch included, fold into one notice. A listing that was live before (resumed,
  re-published from draft, restored with its account) is not news, and the person who published it is
  never told. **Built** (MARKETPLACE SC4).

---

### Reputation & Discovery

Projective is a meritocracy. Discovery is driven by a combination of verified performance data,
current availability, and mutual trust. We prioritize actual output over "Pay-to-Win" mechanics,
ensuring that the best-performing and most available freelancers are always surfaced to the right
clients.

#### 1. The Reliability Index ($R_i$)

Instead of a binary star rating, Projective calculates a multi-dimensional **Reliability Index**.
This score is derived from hard data captured by the `ResourceAllocation` engine.

##### Performance Metrics

- **Velocity:** Measured by the average time taken to move a ticket from `Claimed` to `Complete`
  relative to the estimated $W_i$ (Workload Intensity).
- **Accuracy:** The ratio of **Initial Approvals** vs. **Revision Requests**. High accuracy
  indicates a freelancer who understands requirements the first time.
- **Retention:** The "LTV" of a freelancer-client relationship. It tracks how many clients return
  for a second project or add additional tickets to an existing pipeline.
- **Estimate accuracy:** how long a freelancer says a piece of work will take, against how long it
  actually takes.
- **Deadline adherence:** the deadline a client asked for, against when the work was delivered.
- **Load resilience:** how far a freelancer's delivery slows when several projects run at once.

The last three are the platform's measure of how efficiently someone works, built from delivery data
rather than from any category or self-declared figure. A freelancer may give an optional delivery
date when they claim a ticket: the client sees it, and it is fixed once given. Deadline adherence is
the on-time delivery the index already scores, now read from when the work was first sent against
the ticket's deadline. Until someone has delivered enough work of their own, each of the three reads
the platform baseline (the typical figure of those who have), so a newcomer starts mid-field rather
than at zero. The index refreshes within minutes of a ticket settling, never inside the settlement
itself (Decisions #338 ruling P4, #597, #609; the weights, the minimum history and the baseline are in
`finance-model.md` §16.3).

> **The "Architect" Tier:** Freelancers who consistently manage multi-person Stages with high
> Velocity and Accuracy earn the "Architect" designation. This unlocks the ability to lead
> Team-based projects and architect Stage templates for the Marketplace.

#### 2. Dynamic Search & Availability Boost

To prevent "Marketplace Entrenchment," the search algorithm is **Workload-Aware**.

- **The Discovery Loop:** A high-reputation freelancer who is currently at their **Global Intensity
  Cap** will see their ranking temporarily lowered.
- **The Fighting Chance:** Newer or less experienced freelancers with 100% availability and a clean
  (even if short) track record receive a "Discovery Boost."
- **Recommender Logic:** For freelancers browsing the "Explore" page, the system utilises their
  project history and "Saved" preferences to surface Pipelines and One-Offs that match their
  demonstrated skill set. _How a save weighs in the ranking is not yet specified, so the saved
  signal does not feed Explore ranking yet — Decision #180 flag (c)._
- **Your own context, once you are signed in.** When a signed-in person has at least five interest
  events in the last 90 days (the items they opened or clicked through to), what they lean toward
  re-ranks their own Home rails ("Because you viewed", "Picked for you"), the order of Home's
  sections and Recommended lists, and an Explore browse with no words in the Recommended order. It
  weighs a quarter against the marketplace's own order and only re-ranks: nothing is added or
  dropped, and an item it knows nothing about keeps its place, so the Discovery Boost and the
  Standing multiplier still decide who a newcomer is shown beside. A typed search keeps its meaning
  blend alone, a guest's order and every promoted slot are never touched, recent interest counts
  more than old, and a person's own listings, profile, teams and projects never come back to them
  (Decision #585; the weight and thresholds are in `finance-model.md` §16.7).
- **Load and efficiency weigh heavily.** A freelancer's current Workload Intensity load and the
  Reliability Index's efficiency measures (§1) are both large factors in ranking (Decision #338,
  ruling P4): together they outweigh reviews. A newcomer without enough delivery history sits at the
  platform's baseline, mid-field, never last; a team is judged by its active members; a trust
  penalty still outweighs the widest efficiency gap (Decisions #587, #615; the weights are in
  `finance-model.md` §16.7).
- **Words first, when you search (Best match).** A typed search is ordered by how well each result
  matches the words typed, blended with its quality score; browsing with no words keeps the quality
  order ("Recommended"), and a reader can still pick Recommended, Top rated, Price or Newest. A word
  counts most in a title, then in the skills and category, then in the description, then in the
  seller's name; the words in the order typed count extra; a word found only inside another word
  counts for nothing, and repeating a word buys nothing. A result whose title is exactly what was
  typed comes first, even after the re-rank by meaning below. Between results that match about
  equally, the quality score decides, so the Discovery Boost and the Discovery Loop still apply,
  and a far better-reviewed result can still pass a slightly better match. Nothing paid moves it
  (Decision #459; the weight and the word rules are in `finance-model.md` §16.7).
- **Meaning, not only words.** A typed search is re-ranked by meaning: each result's place in the
  order is blended with how close it is in meaning to the search, a match below a similarity floor
  gains nothing, and a few close matches the words alone missed join the results if they pass the
  same filters. If the meaning service fails, the search falls back to the plain order (Decision
  #339, ruling N4; the weight, the floor and the number of extras are in `finance-model.md` §16.7).

How these apply (Decision #178; the concrete dials are in `finance-model.md` §16.7):

- **One score, every surface.** Every "recommended" order — the Explore Home's lists, a recommended
  search — ranks by one quality score: the reviews that speak for the item (a seller's delivery
  reviews; for a project, its client's), pulled toward the marketplace average until there are
  enough of them to speak for themselves, so a newcomer starts at the average and never at zero;
  review volume with diminishing returns; availability against the Global Intensity Cap; the
  Discovery Boost; the Standing rung's discovery weighting; and any active discovery-rank penalty,
  which a rung never offsets. Verification and payment never move it.
- **The Discovery Boost is earned, never sold.** It goes to a seller who is new or still on the first
  Standing rung, has nothing claimed against their cap, and carries no penalty and no rating below
  the clean bar. No plan buys it.
- **Organic ranking is never for sale; a promotion is a labelled slot beside it** (Decision #454).
  Paid visibility never reorders results, never adds a listing to a search it does not match, and
  never marks a listing's own card. A promoted listing appears in a separate slot at a fixed
  position — the head of an Explore rail, or before a services or products results feed — marked
  "Promoted", and keeps its organic place, unmarked. A slot only ever shows a listing that already
  matches the search, and is never shown to a 13–17 account (no targeted promotion of a child, under
  the Children's Code). While plans cannot be bought, promotion is allocated by the seller's plan
  rather than sold per slot: a seller on Pro (or a team on Pro Team) runs one promotion at a time, on
  the Explore home or in search results, for a fixed run, and may stop it early. **Standing earns
  promotions too** (Decision #764): a Trusted, Expert or Elite seller gets one, two or three each calendar
  quarter, on any plan, one at a time and beside the plan's own. They carry the same "Promoted" label and
  follow the same slot rules, and they are never sold. The run length and
  how a contested slot is shared are in `finance-model.md` §16.7.
- **Personal rails.** A signed-in person's Explore Home adds "Because you viewed …" — relatives of
  something they recently opened, or, without such history, picks matched to what they have been
  exploring and else to their stated skills and interests: briefs for someone who takes work, what
  to hire or buy for anyone else — and "Saved". Everyone sees "Trending": what several people opened
  or saved this week, shown only once enough distinct people agree that no one's history can be
  inferred, and otherwise "New on Projective". A rail with nothing honest to show is not shown, the
  personal rails never recommend a person's own work back to them, and their own visits never count
  toward Trending.
- **A viewing history is private.** It is recorded only for a signed-in person, read only by them,
  and never shown to anyone else; Trending is an aggregate over at least three people.

##### Discovery Score (Decisions #670, #675)

A seller's setup and discovery standing is **one earned number from 0 to 100**, the Discovery
Score, read the way a credit score is: it says how ready a solo freelancer or a team (a
micro-agency) is to be found and hired, and what would raise it. It replaced the setup checklist,
Discovery Readiness and the account popover's profile-setup ring for every seller (Decision #675). A
buyer-only account has no score and keeps its setup checklist (Decision #155).

**Four tiers.** 0–49 _Foundation_ · 50–74 _Emerging_ · 75–89 _Established_ · 90–100 _Top Tier_.
Points are whole numbers.

**Four phases, met in order (Decision #690).** The score has two halves: setup (0–40) and growth
(40–100). The owner meets them as four phases in sequence: 1 _Account_, 2 _Profile & trust_ and
3 _Go live_ make up setup, and 4 _Optimization_ is growth. A phase orders and reveals the steps; it
never changes what a step earns.

- **Phase 1 — Account (+5).** Verify the email and the account details (full name and date of
  birth). Sign-up normally completes it, so the full breakdown shows it as done, below the open
  phases.
- **Phase 2 — Profile & trust (+22), a freelancer's first open phase.**
  - Complete the profile (+10): a photo, headline, story, catalogue skills and published working
    hours, two points each. The step is earned and shown as five parts in one expandable row
    (Decision #687). The photo part counts the picture the person is shown with: an uploaded photo,
    or their sign-in provider's picture (Google) wherever the profile draws it (Decision #687 (h)).
    The account ring's photo step reads the same rule, so the two never disagree.
  - Verify their identity (+6): the ID check in Settings › Verification.
  - Add a payout account (+6): the account escrow pays their earnings into. The identity check and
    the payout account together open the marketplace gate below. Each has its own row and its own
    link, where one combined 12-point step used to be.
- **Phase 3 — Go live (+13): the first offers** (Decision #689), three rows of their own: publish a
  service (+5), publish a digital product (+4), send a proposal (+4).
  - **Any one of them completes setup.** Each earns its own points whenever it is done, so the ones
    a seller skips stay open as extra points, and setup's 40 is reached only by doing all three.
  - **Phase 3 stays out of sight until every Phase 2 step is done**, so a new seller meets one short
    list at a time. An offer published before then still earns its points: the phase hides the
    row, not the points.
- **A team starts at Phase 2.** Complete the team profile (+8, 2 a part: the team photo, a
  headline, the team's story and two showcase pieces); seat two members who passed the earning gate,
  in different roles (+12); agree the stage-payout split (+4). Its Phase 3: publish the team (+3), and
  publish a team service or product, or send a team proposal (+13) (Decisions #689 (b), #719).

**Phase 4 — Optimization (40–100): four factors.**

- Catalogue and offerings (up to +20): up to four live listings, shown work, cover images and
  rated services.
- Ratings and buyer reviews (up to +18): a 4.8★ average (Bayesian, so three reviews cannot fake
  it), ten reviews and repeat buyers.
- Standing and delivery (up to +14): the Standing score, deadline and estimate accuracy once
  Standing has enough history, and completed stages.
- Search and responsiveness (up to +8): catalogue skills, availability and replying within a day.

**Phase 4 counts only once setup is complete**: every required step done, and any one of the first
offers. A seller who undoes a step (or their only first offer) drops back into setup. A finished
setup scores from 31 (one first proposal or product) to 40 (all three first offers), still
_Foundation_: growth points carry a seller into _Emerging_, and a first offer they had skipped still
adds its points when they do it.

**The gate stays binary beside the score.** A freelancer is marketplace-eligible once their
identity is verified and a verified payout account is in place (the step that awards Phase 1's
largest points and says it unlocks Explore), they are not set to unavailable or hidden, and their
profile is public. A team is eligible while it is active and public and at least two of its active
members pass that gate themselves. Points never open the gate.

**Explore.** A seller stands on the Explore Home's curated people rails ("Freelancers to watch out
for", its team shelves and the people it recommends from them) when they pass the gate **and** score
at least 50, the _Emerging_ floor: a complete setup plus growth points that reach it (ten after a
full 40-point setup, more after a lighter one). The bar is the platform
parameter `discovery_rail_min_score`. Nothing else changes: a rail's order is still the one quality
score above. Category browse, search, the personal rails, Trending and a direct link show a seller
below the bar exactly as before. The score never moves a rank (Decision #670 (A)).

**Earned only (zero pay-to-win).** No plan, entitlement, subscription, wallet balance, payment or
promotion earns a point, opens the gate or hides the score. Every seller sees their score and its
insights for free, on every plan.

**Where it shows.** The score is private to its owner. Home's Overview opens with it: during setup,
the score, its tier, a two-segment bar marking 40, and the setup steps as rows the seller can press.
After setup it is a compact _Momentum & score insights_ strip: the score, the week's change and the
three actions that would add the most points, and the link to how the score is counted. A
team console's Overview carries the same card for the members who edit the team's profile. No public
card, profile or Explore surface ever shows a score.

**The strip has two parts (Decision #690).** Wherever the score is drawn on one line (Home, the
seller's own profile and the Settings header), it is two controls side by side behind one hairline:

- **The score**: its ring, "Discovery Score · 17 / 100" and the phase the seller is in ("Phase 2").
  Pressing it opens a small panel beside it, without dimming the page, that lists the current
  phase's open steps. A composite step opens into its parts. An expand control in the panel's corner
  opens the full breakdown.
- **The next step**: the one thing to do next on the page the strip sits on. On the seller's own
  profile it is the next profile part to fill; in Settings, the identity check or the payout account;
  anywhere else, the current phase's first open step. It is always one part with its points ("Next:
  Add skills · +2 pts"), never a five-part step.

**One breakdown, opened in place (Decisions #687, #690).** The full breakdown is a centred modal,
680px wide, that any page can open without leaving it.

- The account popover's row ("Discovery Score · 17 / 100") opens it wherever the seller is: on
  Explore, in the wallet or on a profile. So does the strip panel's expand control.
- It shows the four phases in order, each marked done, current or locked with a one-line note ("2 of
  3 done", "Opens after Phase 2"), then the steps.
- It names what the next threshold unlocks: setup's 40 starts growth points, and the rails' 50 puts
  the seller on Explore.
- Its footer links to **How scoring & optimization work** (`/help/discovery-score`, Decision #716),
  opened in a new tab: what each phase and growth are worth, when growth counts, the rails' bar, the
  earned-only rule, what each growth factor earns and the habits that keep a score high. A team's
  modal links to the guide's `#teams` section and a business's to `#businesses`. There is no
  inline disclosure any more.
- A composite step opens into its parts, each linking straight to the editor that completes it.
- Every step and every part wears its own symbol in a small round well: a picture for the photo or
  logo, a shield for identity or KYB, a wallet for payouts or funding, a person joining for an
  invite, a pie for the team's payout split, a clock for working hours. A done step keeps its symbol,
  dimmed, with a small check in the brand colour and the points it earned at the row's end
  (Decision #716).

**Every step lands on its field (Decision #690).** Pressing a step, a part or the strip's next step
goes to the place that completes it, on this page or another. The field it names briefly lights up
in the brand colour (about 1.4 seconds, a ring and a faint wash) and takes the keyboard focus, so
the seller types straight into it. A reader who has asked for reduced motion gets the focus without
the light.

**Open steps first, done steps last (Decision #689).** The modal lists what is still to do at the
top: the required steps, then the first offers under "Any one of these finishes setup" (or "Extra
points" once setup is complete). The steps already done sit at the bottom under a muted "Completed"
divider, dimmed and inert: they show what was earned and open nothing. Phase 1, normally complete
from sign-up, is there. Every open row is one control, pressed anywhere along its width; no row
carries a second button inside it.

**A gain is acknowledged once.** When a saved edit raises the score, the seller sees one toast with
the points and what earned them ("+2 pts · Skills added"). Two moments take their own words:
finishing setup ("Setup complete") and reaching the rails ("You're on Explore"). A drop, or a score
that did not move, says nothing.

**Finishing Phase 2 is a moment of its own (Decision #690).**

- When a freelancer completes their last Profile & trust step, a small centred dialog opens in
  place of the toast: a brief burst of brand-colour sparks, "Phase 2 complete · Phase 3 unlocked",
  and one choice, **Profile visibility**.
- The choice is a three-way switch, Public · Unlisted · Private, with a `?` that defines each:
  - **Public**: listed in Explore and search; anyone can open it.
  - **Unlisted**: hidden from Explore and search; anyone with the link can open it.
  - **Private**: only the owner can see it.
- It starts on **Public**, the setting the marketplace gate needs. An account under 18 cannot be
  Public (Decision #208), so for them it starts on Unlisted and Public is not offered.
- "Save and continue" saves the choice and refreshes the score. "Not now" leaves the profile as it
  is.
- The dialog appears once, on the moment Phase 2 completes, never again after. A team has no such
  moment.
- The same `?` and the same three definitions sit beside the visibility setting in the Profile
  settings, so the words never differ.

**The owner's own profile.** Above the page sits the owner's row (§The Public Profile): the way back, the
score's strip, Preview and Settings. An empty Story, Skills, Working hours, Portfolio or Services
block becomes an invitation to fill it, naming the exact points it is worth when a step pays for it.
Visitors never see an empty block or an invitation.

The score is recomputed when the facts it reads change, and daily for the time-based ones. A daily
history, kept for 35 days, gives the week's change. The weights, the tiers, the bar and the history
window are in `finance-model.md` §16.7.

#### 3. Reciprocal Reviews

Trust is a two-way street. Projective enforces a review system that protects both the workforce and
the purchasers.

##### Governance Rules

- **Atomic Reviews:** A Project/Service must be completed, or a freelancer must have exited the
  engagement, before a review can be submitted. Ruled concretely (Decision #487): the client party of
  a **completed engagement** reviews each provider who held a seat on it, and the provider of the
  listing it was bought from; on an engagement still running, a provider whose seat was **released
  after work began** (they had submitted work). The attendee of a **completed sitting**, or of a
  completed cohort membership, reviews the session's provider. A review of a provider bought through a
  listing shows on that listing and on the provider's profile — the same review, read twice.
- **No self-reviews, no minors:** nobody reviews themselves, their own team or their own business,
  and a 13–17 account never writes a review.
- **The window and edits:** a review can be written for **30 days** from its anchor's completion. Its
  author may edit it until the window closes or the reviewed side replies, whichever comes first, and
  may withdraw it at any time: a withdrawn review is hidden everywhere and kept, never deleted, and
  the party does not get a second one on that engagement. An operator may hide a review (kept, with
  a reason). A hidden or withdrawn review leaves every reader and every average.
- **The reply:** the reviewed side posts **one public reply** under each review — the freelancer, or
  the team's or business's owner or a member holding its profile or listing capability. It is 1–1,000
  characters and editable for **7 days**. A review is at least 100 characters.
- **Entity Consolidation:** A **Business** counts as a single entity. Individual members within a
  business cannot spam reviews; only one aggregate review per business-freelancer engagement is
  permitted. Ruled (Decision #487, closing #244 (e)): **one review per (anchor, reviewing party,
  target)** — a business client is one party however many of its members took part, and any of its
  members holding hiring authority on the engagement may write it.
- **Products:** a product's buyer reviews the product once the purchase has been delivered at least
  once and is still active (Decision #487 ruling 5, built by RV1's product arm on CK1's delivery
  record). The window runs 30 days from that first download; edits, the seller's one reply and one
  review per purchase follow the rules above. A refunded or revoked purchase opens no review; nobody
  reviews their own product; a business's purchase is one party, written for by a member allowed to
  buy for it. A product review is public as it is written and moves the product's average. The buyer
  reaches it from the purchase in Purchases and from its line in the order history.
- **One reminder:** each client party and attendee is asked once per engagement or session to review
  it, three days after it completed.
- **Reciprocity:** Freelancers and Teams provide ratings for Clients and Businesses. These ratings
  contribute to the **Client Trust Score**. Ruled (Decision #486): each provider who worked on an
  engagement (the same seats that open the client's review of them, and the listing's provider)
  reviews the client party back on the same anchor, within the same window; a team reviews as one
  party, like a business.
- **Double-blind:** on an engagement, each side's review is read by its author alone until the other
  side's review of them on the same anchor arrives, or the 30-day window closes; until then it is in
  no reader, no average and no score, and it tells nobody. The second submit reveals the pair at once,
  and the target is told at reveal. A session seat or a product purchase is reviewed one way and is
  public as it is written.

##### The Client Trust Score

One score per client party, a person or a business (Decision #486 (B), (D)). Over the party's
revealed, visible reviews by providers, it is the Bayesian mean with a cold-start prior of 5
pseudo-reviews at the client track's mean (finance-model §16.7), less a named deduction for each
dispute the party opened and lost in the last 12 months and for each submission approved
automatically because the party left it unreviewed for 14 days (ghosting, Decision #599), floored at
1.00. It is recomputed on every reveal, edit, withdrawal or hiding of a revealed review, every dispute
ruling, and daily, and shown, as plain
text, only once 3 reviews stand behind it; below that a profile says how many reviews it has. The
numbers are in finance-model §16.7.

##### The Warning System

If a Client or Business falls below a critical Trust threshold (a shown score under **3.00**):

1. **Search Penalty:** Their project posts are de-ranked on the Explore page.
2. **Safety Guard:** When a freelancer attempts to join a low-rated project, the UI triggers warning
   modal.
3. **Informed Consent:** The freelancer must acknowledge the low rating and review the client's
   history before the system allows them to submit a proposal or accept a hire. The acknowledgement is
   recorded once per freelancer and project, with the score shown, and the proposal, invite-link and
   hire doors refuse without it, so no request can skip the dialog.

#### 4. Discovery for Services

Services (Sessions, Templates, and Productized Pipelines) are ranked using the same **Reliability
Index**.

- **Session Attendance:** For Session Services, the "Reliability Index" is heavily weighted by the
  **Digital Handshake** data (No-show rates).
- **Marketplace Feedback:** For templates and digital assets, ranking is driven by "Utility Scores"
  (successful downloads and positive usage signals from clients who implemented the asset).**

#### 5. Standing, Mastery & Progression

**Standing** is the client-facing rung of the Reliability Index — the same score, discretised into a
five-step ladder (New → Established → Trusted → Expert → Elite) so that both a freelancer and a
prospective client can read it at a glance. It does not replace $R_i$; it is $R_i$ made legible.

##### The governing rule of gamification

> **Every reward must map to something a client independently values. Reputation is the currency, not
> points.**

Projective is moving real money through escrow, and clients are paying for professionalism. The
moment progression feels like an arcade, it cheapens what the client is buying and invites gaming.
Held to that rule, progression stops being a bolt-on feature and becomes the platform's competitive
position: incumbents rank by who earned most or paid most; Projective ranks by who is **reliable and
available**.

##### What a rung unlocks

Standing carries real capacity, not cosmetics: a larger published-listing allowance, a weekly
proposal bonus, a higher discovery weighting, and, from Trusted up, faster clearing of work the client
approved and earned promoted placements. It never lowers a fee (Decision #764). No plan buys faster
clearing or an earned placement, and neither changes how much work a freelancer may hold.
There are therefore **two paths up the same mountain — earn it, or accelerate it with a
subscription — and they stack.** A high-standing free user is rewarded rather than starved, and a
paid plan reads as an accelerant rather than a gate.

##### What moves a rung

Stage completion, on-time delivery, the reviews clients wrote (the client track alone, Decision #489:
it moves the moment a review is revealed, edited, withdrawn or hidden, and counts nothing until the
first one), a low dispute rate (counted from the first escrow), $W_i$ reliability (delivering at
capacity without dropping tickets), and tenure — each offset by active penalties. A perfect record
reaches the top rung. **Never raw earnings and never raw proposal counts.** Ranking by spend or by volume is the
pay-to-win trap the ladder exists to avoid. A volume floor also applies at each rung, so a single
flawless engagement cannot vault a newcomer to the top.

##### CREATE mastery

Because every stage is typed against the CREATE framework, a freelancer's specialisation is
**derived** from what they have actually delivered rather than self-declared — an intensity-weighted
share per category that surfaces as "Create specialist", "Advise specialist", and feeds discovery
matching so Create-heavy stages route to proven Create deliverers. No competing marketplace can
compute this, because none have the stage taxonomy.

##### Streaks, milestones and designations

Streaks track **delivered quality** — on-time delivery, fast response, dispute-free runs — and are
visible to clients because they are things a client cares about. Milestones (first payout, first
five-star, a returning client) are light celebratory garnish. A **designation** such as _Architect_
carries real capability: leading multi-person, team-based stages and authoring Marketplace stage
templates.

Deliberately absent: login and attendance streaks, vanity points detached from client value, and
public earnings leaderboards. The first is hostile to freelancer wellbeing, the second cheapens the
signal, and the third drives race-to-the-bottom pricing.

##### Trust signals and verification crests (Decision #155)

A seller's delivery record also earns **trust signals** — short claims a client can check, such as
_Fast replies_, _On schedule_, _Dispute-free_, _Long-term partner_, _Rated 4.8+_ or _Architect_.
There are six dimensions (communication · turnaround · delivery integrity · client retention ·
review sentiment · mastery) of three tiers each, every threshold read from the platform's own
records and protected by a volume floor; a seller holds at most one signal per dimension (its
highest tier) and a public profile shows the **top three**, highest tier first. They are recomputed
with Standing, never awarded by hand, never purchasable, and never shown for a buyer. They render as
one line of plain text with an explanation on demand — never as badges (the rule above).

**Verification is shown as a crest beside the name, one per authority:** _Identity verified_ (a
government ID check), _Payout verified_ (identity AND a verified payout account — the
No-Forever-Escrow pair, so escrow can always be released to them) and, on a business or
enterprise profile, _Corporate verified_ (KYB). The crest shows the STRONGEST authority behind the
profile and moves the moment the provider's verdict lands. A verification landing or profile setup
reaching 100% is congratulated in place — a brief animation and one notification that says only
what the milestone unlocks — never a blocking screen and never a claim the platform does not honour
(no discovery boost is attached to verification; discovery weight comes from Standing alone).
Verification does decide one thing in discovery: with a verified payout account it is part of the
curated people rails' gate (§2, Discovery Score, Decisions #670, #675), which never moves a rank.

**Profile setup progress** is a buyer's setup rule (Decision #155): computed in one place on the
server, it is the account details, a confirmed email and chosen skills or interests (the 40% a
finished sign-up reads), then a profile photo (an upload, or the sign-in picture the profile shows,
Decision #687 (h)), a headline and story, and published working hours (20% each). It drives a buyer's account-popover ring and Home's "Get set up". A seller's setup and
discovery are one rule instead, the **Discovery Score** (§2, Decision #675): the popover's ring runs
to its 40-point setup mark, and its row replaces the setup nudge.

##### Buyers are not gamified

Clients, businesses and enterprises carry the **Client Trust Score** and verification badges, not a
Standing rung. Buyers want efficiency and trust, not quests; over-gamifying that side makes serious
clients leave. A business profile, and a person's whom no provider-side review rates, shows its
**Client Trust Score** with how many freelancer reviews stand behind it, once there are 3; below that
it shows how many there are and that the score appears from 3. A business shows no Standing block
(Decisions #244, #486, #644).

(Rung thresholds, the score weighting, the listing, proposal, clearing and placement ladder and the
interaction with subscriptions are all in `finance-model.md` §16.3.)

---

### Dispute Resolution

While Projective's Stage-based architecture and "Digital Handshakes" minimize friction, disputes can
occur. Our resolution process is designed to be data-driven, objective, and prioritized toward
mutual agreement.

> **As built (Decisions #531 (B), #548, #549; PROJECTS EX2, 2026-11-24).** A session's dispute is a
> no-show claim, or a sitting with no attendance record: §3's attendance audit decides what it can,
> and the rest goes to the other side for 48 hours and then to an operator, who releases, refunds or
> splits the escrow (`00001260_functions_finance_disputes.sql`). **Stage work** can be disputed by
> either side: the client or the freelancer raises a dispute on a ticket's money on one stage, while
> it is held (the work submitted for review) or within the pending window after approval, which
> freezes the earnings still clearing. That window is 7 days, or 5, 4 or 3 when the client approved the
> work of a Trusted, Expert or Elite seller (§Escrow, Wallets & Finance 5), and the client's time to
> dispute is the same. Phase 1 is the built 48-hour respondent deadline (#548 ruling
> 4): inside it, and until a ruling, either side offers the freelancer's share as a percentage, and
> the other side accepting it settles the case at once through Fair Exit's arithmetic; otherwise the
> respondent's statement, an escalation or the deadline sends it to a Projective auditor (Phase 2),
> who releases, refunds or splits. While a dispute stands the ticket neither moves nor is claimed, and
> the board shows it Disputed (#549). A freelancer may also contest a Fair Exit's tier inside its
> 48-hour contest window (§Stage Management 5), which opens the same case on the money the window
> holds, the freelancer as the claimant (Decisions #594, #602). A ruling on money already released
> takes back what the
> freelancer is no longer due from their clearing earnings and returns it to the client with the
> commission and the client's service fee on it. The Evidence Vault of §1 is built for a ticket dispute (PROJECTS EX3; #548
> (6)): the raise itself freezes, in the same transaction, a manifest of the ticket's and stage's terms
> as they stood, the contested escrows, the ticket's history, every submission on the stage with its
> files (each by its stored hash), and the messages of the stage's rooms (each one's current text, a
> deleted one's empty, and since Decision #562 its edit and delete trail: each replaced text by
> when, by whom and the SHA-256 of its words, which only operators read). The manifest's SHA-256 is
> fixed with it, and the files' bytes
> are copied into a private store no client can reach. The parties read the manifest and its hash, a
> Projective auditor the raw snapshot; nothing purges it (⚖️ retention is counsel's, FOUNDER_QUESTIONNAIRE
> E2.5). The Dispute Summary PDF of §5 (the case, its timeline, statements, offers, ruling and the
> vault's hash) downloads from the case for either party or an auditor at any point, not only after a
> ruling. The board, session presence metadata and Business/Team channels are not in the vault yet.

#### 1. The Evidence Vault (Immutable Audit)

The moment a formal dispute is raised, the `DisputeService` creates an **Evidence Vault**. This is a
point-in-time, immutable snapshot of the project’s state, ensuring that neither party can "clean up"
or delete evidence after a dispute has begun.

The Vault captures:

- **The Board:** All internal tasks, their completion status, and who checked them off.
- **Communications:** Full chat logs from General, Stage, and relevant Business/Team channels.
- **Files:** The exact versions of files submitted for the disputed stage.
- **Metadata:** IP addresses, timestamps for "Digital Handshakes" (sessions), and browser metadata
  for presence verification.

#### 2. The Resolution Lifecycle

We utilise a tiered escalation model to reduce the need for platform intervention and speed up
capital recovery.

##### Phase 1: Mutual Resolution (The "Refund Offer")

Before an auditor is assigned, the system forces a 48-hour "Cooling Off" period where the parties
must attempt a manual settlement.

- **The Tool:** A specialised interface where the Client can request a partial refund (e.g., "Give
  me back 50% of the Escrow") or the Freelancer can offer a partial release.
- **The Outcome:** If both parties agree to a percentage, the `EscrowService` executes the split
  immediately and closes the dispute.

##### Phase 2: Platform Intervention (The "Audit")

If no agreement is reached in Phase 1, either party can escalate the case to a **Projective
Auditor**.

- **Audit Process:** A neutral third party reviews the Evidence Vault against the original **Stage
  Requirements** and **CREATE Framework** objectives.
- **Decision:** The Auditor has the authority to release the funds to the freelancer, refund them to
  the client, or execute a split they deem fair based on the proof of work.

#### 3. Session-Specific Disputes (No-Show Claims)

For Session-Based Services, disputes are largely automated through our conferencing integrations.

- **The Attendance Audit:** If a client claims a "No-Show," the system automatically
  cross-references the Zoom/Meet/Teams attendance logs in the Evidence Vault.
- **Deterministic Ruling:**
  - If the logs show the Freelancer was not in the room within the first 15 minutes while the
    attendee came (the 15-minute rule and the no-show evidence of §Session-Based B, Decision #383
    ruling R5): **Instant Refund.**
  - If the logs show both in the room for >80% of the duration: **Claim Dismissed.** Exactly 80% is
    not enough (Decision #343, ruling C5 (b)), and the figure is time actually in the room, not the
    span from first join to last leave (Decision #383 (b)).
  - If the logs are ambiguous: **Escalated to Manual Audit.** A presence matched only by the email a
    provider reported counts as ambiguous (ruling C4 (b)), and a sitting with no logs at all is held
    for review instead of being released (ruling C5 (a)).

#### 4. Reputation Impact

Disputes have a significant weight on the **Reliability Index ($R_i$)**.

- **The "Strike" System:** Frequent disputes, even those resolved in the freelancer's favor, will
  trigger a "Quality Audit" of the freelancer's services.
- **Bad-Faith Reporting:** If a client is found to be abusing the dispute system to avoid payment
  (demonstrated by a pattern of "No-Show" claims that are proven false by API logs), their **Client
  Trust Score** is severely penalized: each dispute they opened and lost costs it the deduction in
  finance-model §16.7 (Decision #486 (D): one score per client party, a person or a business).

#### 5. Finality & The Legal Shield

Once an Auditor makes a final ruling, the Escrow is released, and the transaction is considered
closed on the platform.

- **Post-Resolution:** Users are provided with a "Dispute Summary PDF" containing the Evidence Vault
  hash. This document can be used as the definitive record if either party chooses to pursue the
  matter in a local court of law.

---

### Identity, Taxes & Compliance

To operate as a high-trust global marketplace, Projective implements a rigorous compliance layer.
This ensures that every participant is verified, every transaction is reported correctly to tax
authorities, and the platform remains protected against financial crime.

#### 1. Identity Verification (KYC & KYB)

Projective uses a tiered verification system to balance ease of onboarding with enterprise-grade
security.

- **Level 1: Basic (Individual):** Email and Phone verification. Allows for limited project
  participation and small-cap Escrow locks.
- **Level 2: Verified (Freelancer/Client):** Requires Government ID and biometric "liveness" checks
  (via Stripe Identity). Necessary for significant payouts and appearing in the "Explore" rankings.
- **Level 3: Business (KYB):** Requires corporate registration documents and "Ultimate Beneficial
  Owner" (UBO) verification. Necessary to **spend from** a Business Wallet — buy, fund escrow,
  transfer out, pay an invoice, withdraw — and to pay on account under **Intervaled Invoicing**.
  Adding money needs none: a Business has its wallet from creation, and a draft or unverified one
  takes top-ups (Decision #248 (k)).

> **Where each gate applies (refinement, 2026-07-23 — logged in root `CLAUDE.md` §8):** Level-2
> verification is a **freelancer onboarding gate** (an earner is verified _before_ landing a gig,
> not only at payout time), and **individual clients are exempt** — buying is tap-and-pay, requiring
> no ID and no wallet (§Escrow, Wallets & Finance #5). Level-3 KYB is required to **operate** a
> pooled Business Wallet. This narrows the former "Freelancer/Client" Level-2 label to the earner.
> Concrete gate + predicates: `finance-model.md` §10.

#### 2. Tax Reporting & Documents (Stripe first — Decision #527, ruling A)

Projective keeps the ledger a tax authority may ask about and does not file tax forms itself. What
Stripe collects and files stays Stripe's; the platform account is GB (#423), on Connect Express over
Accounts v2 (#125). ⚖️ Which seller-reporting duties Projective has, and in which jurisdictions, is
counsel's (#527 (A)); this section describes what is built, not that it meets them.

- **Stripe's forms:** any tax form Stripe makes available for a seller's payout account is in their
  Stripe Express dashboard; Settings → Verification & payouts → **Tax documents** points there.
  Stripe issues no 1099 itself for this account set-up (the platform collects the fees), so any US
  1099 duty would be Projective's, filed through Stripe's 1099 tool. **Not built:** 1099-K / 1099-NEC
  generation and W-9 / W-8 collection (Stripe's collection is a US-business preview and is not on
  Accounts v2); both wait for counsel and Stripe (#527 flags (a), (b), (d)).
- **Seller reporting dataset (UK platform-operator rules, EU DAC7):** an operator exports, per seller,
  currency and calendar quarter, what the ledger credited them, the platform fees attributed to it,
  the number of paid activities, the country their profile states, and the payout-account reference
  to the identity and tax number Stripe holds (`GET /api/finance/tax-report?year=`). A person files
  it, through Stripe's Platform tax reporting (a private preview that takes these totals) or with
  counsel. Kept for the window in `finance-model.md` §17.
- **Tax at checkout (Decision #490). Built, Not switched on:** ⚖️ `tax_collection_enabled` stays off
  until the owner and counsel rule, and while it is off no order is taxed. The rule, once on: the
  platform collects tax only where it is the supplier — digital products (`tax_collected_kinds`) —
  through Stripe Tax, added on top of the price (the seller's price and net never move). Checkout
  shows the tax line with its jurisdiction and rate from the payment step on, recalculated when the
  buyer's billing details change; every service and session line says its seller is responsible for
  any tax on their work. The order, each taxed line and the monthly invoice record the tax; a refund
  gives it back. `finance-model.md` §9.1 is the mechanism.
- **Reverse Charge Mechanism:** a business buyer may give a VAT ID on `/checkout/details`; Stripe Tax
  applies reverse charge to a business in another VAT jurisdiction, and the order records the VAT ID.
  Built with tax at checkout, **Not switched on** (Decision #490). The typed ID is passed to Stripe as
  given: Projective makes no VIES check of its own before the calculation.
- **Tax on the platform's own fees (Decisions #626, #649). Built, Not switched on:** ⚖️
  `platform_fee_tax_enabled` stays off until counsel and an accountant rule on the place of supply,
  the registrations and the reverse charge (E2.23). The rule, once on: the fees are **tax-inclusive**.
  The stage commission (charged to the payee) and the marketplace commission (charged to the
  seller) stay the figures they are, and where Projective must charge tax on one, the tax sits inside
  it. The client service fee (charged to the client) requests no tax yet: how it is taxed is a question
  for the accountant (Decision #764). No payout, preview or claim changes; Projective keeps less. Each
  fee records the tax Stripe Tax
  returns for its customer's billing address (a business's VAT ID gives a reverse charge), and a fee
  given back gives its tax back. A payee or seller gets a monthly fee statement on Wallet's "Invoices &
  statements" page, listing each fee and the tax inside it. Projective's supplier details are pending
  (LG1 (b)), so the statement is not yet a VAT invoice. `finance-model.md` §9.2 is the mechanism.
- **Tax Residence Certificates:** a seller uploads their certificate in Tax documents. It is private
  to them until they show it to the client of one of their projects, one client at a time, and they
  can make it private again whenever they like. It is content-checked and malware-scanned like
  every upload.

#### 3. Anti-Money Laundering (AML) & Fraud Detection

The money doors themselves record what they see as monitoring signals, which a platform operator
reads beside the ledger (Decision #529). A signal is a fact, never a finding about a person: the person
never sees it, and nothing acts on it except the Safety Hold below.

- **Suspicious Pattern Detection:** Automated flags for "Round-Tripping" (where a user hires
  themselves to move money) and "Rapid Churn" (large deposits followed by immediate withdrawal
  requests). **Built:** a round trip is recorded when an escrow is funded and when it is released, if
  one person is on both sides: the same account pays and is paid, or the person holds a seat on the
  paying business or the paid team. A withdrawal is rapid churn when it, and the card money the person
  put in shortly before, both reach the churn dial. **Not built:** hiring yourself through a _second_
  account, which needs a card or bank fingerprint the platform does not store (Decision #529 (d);
  PRODUCTION_READINESS PRD-M9).
- **Sanctions Screening:** All users are screened against global watchlists (OFAC, etc.) during
  Level 2 and Level 3 verification.
- **The "Safety Hold":** New accounts or high-risk transactions may be subject to a 72-hour security
  hold before funds can be withdrawn from the platform. **Built behind a switch that is off** (⚖️,
  `aml_safety_hold_enabled`; the owner turns it on after counsel). When on, a withdrawal waits 72 hours
  after a sign-in change (Decision #451 (c)), after the card money behind rapid churn, after a round
  trip, or, for a new account, after any card payment. The withdrawal is refused with the time the
  person can try again, in plain words; no money moves and the escrow holding period is untouched. The
  dials are in `finance-model.md` §13.1. Separately from that switch, a withdrawal also waits 72 hours
  after an operator resets the person's two-step verification (§Authentication, a lost
  authenticator; Decision #612 (B)). That wait is live whatever the switch says: it guards against an
  account takeover, not money laundering (IDENTITY MFA3, `mfa_reset_hold_hours`).
- **Posture: not AML-obliged, AML-ready.** Projective operates as a platform that is not obliged
  under anti-money-laundering law, but it captures from day one the records an obliged platform
  would need — customer due-diligence and KYC references and the monitoring signals above — and
  keeps them for the AML period. The monitoring signals are **built** and kept for the AML period
  (`finance-model.md` §17). The programme around them (a reporting officer's role, a
  suspicious-activity review queue, regulator registration, reporting exports) exists but stays
  switched off, ready if a court or regulator rules that Projective is obliged (Decision #336,
  ruling I1, pending counsel). **The programme half is not built yet** (Identity X2, Decision #529
  (a)).

#### 4. Legal Handover & IP Documents

Compliance doesn't end with money; it extends to the **Chain of Title** for Intellectual Property.

- **The IP Transfer Deed and its signed record (Decisions #530, #643):** once a ticket escrow's money
  has **finally cleared** to its payee (when its clearing window matures, or at once when the window is
  0 days), Projective issues one cryptographically signed **transfer record** for that escrow: the
  delivered files of the accepted submission, each stored file with the SHA-256 of its bytes read on
  the server, the project, stage and ticket, both parties (the maker, a person or a team; the payer, a
  person or a business), the project's effective IP setting and portfolio right at that moment, the
  deed version in effect and the maker's acceptance by reference. It is RFC 8785 canonical JSON signed
  with the platform's Ed25519 key, a permanent record of the IP handover. No record issues for money
  that went back: a refund, a lost dispute, or a Fair Exit or split ruling (what happens to the IP
  there is counsel's, ⚖️ FOUNDER_QUESTIONNAIRE E2.18). Its parties keep it in the IP workspace
  (`/legal/workspace/transfers`, with its PDF and signed JSON); anyone can check a record's address and
  hash at `/legal/verify`, which says only whether Projective issued it and when, and names no party.
  Every reader-facing word says **Transfer record** until counsel rules on "deed" (⚖️ E2.17). A 13–17
  account never reads one.
- **When each party accepts (Decision #534):** a maker accepts the IP Transfer Deed on their **first
  paid claim** (a claim that holds escrow, on any project but a personal one), and a payer accepts the
  Escrow Terms on their **first funding** (a stage, a ticket or a paid revision round, from a wallet,
  in their own currency or by card). Each is asked **once per version**: a dialog names the version in
  effect beside an unticked box, and the claim or funding goes ahead only once it is ticked, recorded
  as part of that claim or funding. A new version asks again at the next commit. A 13–17 account is
  never asked (it cannot transact, Decision #190), and checkout does not ask yet. Whether this click
  is the assignor's signature an assignment needs is counsel's (⚖️, FOUNDER_QUESTIONNAIRE E2.16).
- **Verified Audit Trail:** In the event of a dispute or an acquisition, Projective can provide an
  "Audit Pack," which includes all contracts, invoices, and transfer records in a single,
  verified bundle (LEGAL LG5, Decisions #530 (B), #646). A party requests one for a project at
  `/legal/workspace/audit-packs`, and it is ready to download for 7 days, usually within minutes. **Who
  gets which pack:** the **client party** (the client, or a member of the paying business who manages
  its projects) gets the whole project: every transfer record, every party's acceptances of the
  platform's documents, the NDA, every invoice that carries a line for the project's escrows (whole: a
  consolidated invoice spans many projects, and is never cut), the escrows and the card payments that
  funded them. A **payee** gets only their own: the transfer records they made (in person, or for a team
  whose projects they manage), the documents they accepted, the NDA, and a statement of their own
  payouts on the project, never a client invoice or another payee's payout (a team member's pack holds
  their own share, not the others'). An **operator** may produce either for a dispute, and that is
  recorded with the dispute and the reason. A pack holds a manifest of every file with its SHA-256,
  signed with the key that signs the transfer records, so anyone holding it can check it without asking
  Projective. A 13–17 account requests none; one a day per project, after a recent sign-in. The
  project's IP setting is stated as it is now; each transfer record states the setting as at its issue,
  and earlier changes to the setting are not stored.

#### 5. Data Privacy & The "Vault"

Projective treats sensitive identity data with "Zero-Trust" principles.

- **PII Encryption:** Sensitive data (SSNs, Passport numbers) are never stored in plain text. We
  utilise **Supabase Vault** and AES-256 encryption at the application layer.
- **Retention Policies:** We strictly adhere to GDPR/CCPA "Right to be Forgotten" protocols, while
  maintaining the minimum data required by financial regulators. Each class of record is kept for
  the longest period any obligation could require; every period is a platform setting with a
  per-country override, and the periods are in `finance-model.md` (retention) (Decision #336, ruling
  I1, pending counsel).
- **A copy on request is self-serve.** A person downloads a copy of their own data from Settings →
  Account; nobody has to ask support (§Settings — Downloading your data; Decision #450).
- **Erasure keeps only a legal-hold record.** When an account is erased, the platform keeps a
  minimal, encrypted identity record (legal name, date of birth, country, payout-account and
  verification references), linked to the money records it must retain, readable only by the
  platform's own service, and destroyed once every period it serves has ended: the hold's own, and the
  money, seller-tax and dispute periods where they apply, each read with the person's country
  (Decision #336, ruling I1 (a); the periods in `finance-model.md` §17). A person with no money or
  verification records leaves no such record.
- **Two windows.** A freelancer who switches to a client-only account keeps their freelancer profile
  for 90 days in case they come back; an explicit erasure request always completes within 30 days, on
  every path, an explicit erasure of a seller's data included. Both windows are platform settings with
  a per-country override, and a missing or broken one falls back to 30 days, never longer (ruling
  I1 (b); the settings in `finance-model.md` §17; Decision #620).
- **Seats are left at once.** Scheduling an erasure leaves every team, business and enterprise seat
  immediately, and the person's stake is redistributed by each team's split rule (ruling I1 (c)). A
  switch to client, or an explicit erasure of a seller's data, leaves the team seats only, since a team
  seat needs the freelancer persona, and a team owner hands the team over or archives it first. A
  cancelled erasure does not give a seat back (Decision #610 (A); Decision #623).
- **Erasure reaches every personal row.** An erasure deletes or blanks everything that is the
  person's own and kept for no obligation: profile content, saved lists and settings, messages and
  their earlier versions, files and their stored bytes, connections, community posts, the newsletter
  and sign-in credentials. What a record class must keep (money, disputes and their evidence, consent,
  security logs, moderation records) stays whole, linked only to an anonymous tombstone, and other
  people's evidence (reviews, Standing, the work they did together) names the person only by that
  tombstone (Decision #336, ruling I1; Decision #616).
- **Search forgets too.** Erasure removes the person's search vectors, search history and affinity
  data (ruling I1 (d)).
- **Backups.** Erased data survives only in encrypted backups until they expire (at most 30 days);
  backups are never used for ordinary access, and any restore re-applies every erasure, from a log
  holding no personal data, before the system goes live (ruling I1, pending counsel). A copy of that
  log is kept outside the platform's database, so a restore cannot lose it (Decision #610 (B)).

**Built** (Decision #336, ruling I1): the legal-hold record and its purge, and the backup statement's
erasure log, its copy outside the database and the restore replay (Decision #631; the runbook is
`SYSTEM_ARCHITECTURE.md` §Backups, restores and the erasure replay). Seats are left at scheduling
(Decision #623). The two windows and every retention period are built as platform settings, with the
explicit erasure of a seller's data inside 30 days (Decision #620). The values, the hold's contents
and the 30-day backup ceiling stay pending counsel, and the copy outside the database waits for its
bucket to be configured.

### Screen Sharing & Privacy Mode

_Specified 2026-10-19 (root `CLAUDE.md` §8, Decision #297); built 2026-12-11 (ST3–ST5). Technical contract:
`SYSTEM_ARCHITECTURE.md` §3 and §State Hydration. Visual contract: `DESIGN_SYSTEM.md` §B.14._

**The problem.** People show Projective to an audience more and more. Freelancers stream their
work on YouTube, TikTok and Twitch. Teams demo progress on live client calls. Agencies record
walkthroughs for prospects. Each time, the screen shows things the audience should never see:
the wallet balance, a rate quoted to another client, a teammate's payout split, a client's legal
name under NDA, an email address, a phone number, an identity document or a meeting link. Today
the only defence is to hope nobody notices. One leaked figure can cost a freelancer their pricing
power. One leaked client name can breach a contract.

**The promise.** One switch, **Screen sharing mode**, makes every Projective page safe to show.
While it is on, sensitive things are hidden wherever they appear, from the very first frame of
every page, in every open tab. The page keeps its layout, so the person can still navigate, demo
and work with no extra steps.

**Who it is for, and how they use it.**
- **The creator.** A freelancer streams a build session on YouTube or a time-lapse on TikTok. They
  turn the mode on before going live. The board, files and messages stay usable on camera. Money,
  contact details and client identities never reach the stream.
- **The live client call.** A team lead shares the project board with one client on a call. Other
  clients' names, the team's internal payout splits and the lead's wallet stay hidden. The
  micro-agency's internal economics stay internal, which is the trust a team needs before it lets
  a client watch it work.
- **The forgotten stream.** Someone is already sharing when they realise. **Ctrl + Shift + S**
  (**⌘ + Shift + S** on a Mac) turns the mode on at once, even while typing in a field. No menu
  needs to be opened first.

**Where the switch lives.**
- **Settings → Privacy & screen sharing.** The setting, with a plain description of what it hides.
- **The account menu** (the avatar menu in the top bar), next to the theme control. One press
  turns the mode on or off, and the row shows the keyboard shortcut.
- **The keyboard shortcut** above.
- **While the mode is on**, the top bar shows a small "eye-off" mark. It is the reminder that the
  mode is on, and pressing it turns the mode off. Nobody should wonder later why their balance
  shows dots.

**What is hidden.** There are four treatments, chosen by how much harm the leak would do:

| Treatment | What it covers | What the audience sees |
| :-- | :-- | :-- |
| **Masked** | Exact money: balances, wallet and ledger figures, transaction amounts, hourly and stage rates, platform fees, payout splits, bank details. | The currency symbol and a fixed run of dots (`£••••••`). The run never grows or shrinks, so its length gives no clue to the amount. |
| **Redacted** | Personal and highly sensitive details: email addresses, phone numbers, postal addresses, identity and business-verification documents, dispute statements. | A solid block the size of the field. Nothing underneath can be read, selected or copied. |
| **Blurred** | Visual context with little harm in it: file thumbnails, submission cover images, portfolio media, partner banners. | A heavy blur that keeps the page's look without the detail. |
| **Removed** | Things that must never appear at all: client legal names in project headers, meeting links in the calendar, API keys, webhook URLs, developer tokens. | Nothing. Where a sentence needs a subject, "the client" stands in. A Join button stays and still works; only the link text is gone. |

**The rules.**
- **It is per device, not per account.** The mode belongs to the screen being shared, so it is
  remembered on this device (across visits and every tab) and never synced to the person's other
  devices. Nothing about it is saved to the account.
- **It is about what is shown, not what is allowed.** The mode hides things from a viewer of the
  screen. It never changes what the person can do, what anyone else can see, what is charged or
  what is paid. Paying, withdrawing and approving all work normally. Amounts typed into a money
  field are masked too. The person must still be able to check an amount before committing money,
  so a money field and every payment confirmation carry a press-and-hold **Show** control. It
  reveals the figure only while it is held.
- **It cannot be weaker than the person expects.** Every page must apply it from the first frame,
  including standalone pages such as the file inspector. A page that flashes a real balance
  before hiding it is a defect, not a cosmetic issue.
- **A file the person opens on purpose is shown.** Thumbnails and covers are blurred because they
  appear incidentally. A file opened deliberately in the inspector is shown, because demoing it is
  usually the point. Identity documents and dispute evidence are the exception and stay redacted.
- **Secrets cannot be revealed while it is on.** A "Reveal" or "Copy" control for an API key, a
  webhook URL or a token is disabled, with the reason given beside it.

**Feature boundaries (what it does not do).**
- **It cannot detect that the screen is being shared.** No browser tells a web page that, so the
  mode never switches itself on. The shortcut is the fast path.
- **It does not cover the operating system's notifications.** A desktop notification is drawn by
  the operating system, outside the page. The Settings description recommends the system's own
  "do not disturb while sharing" option, which macOS and Windows provide.
- **It does not hide message text.** Conversations stay readable, otherwise a demo of the
  workspace would be pointless. Contact details inside messages are already masked during the
  protected phase (§Messaging, Decision #147). After that it is the person's own judgment.
- **It is not a security control.** It protects the frame on screen. It does not protect data
  that a technical viewer could pull from the browser's developer tools or the network. Secrets
  are the exception: they are removed from the page entirely.

**Why it matters commercially.** Creator-led acquisition is the cheapest growth channel a
freelancing platform has. Every "build with me" stream recorded inside Projective advertises the
stage board, the escrow and the team workspace to the audience most likely to adopt them. Without
the mode, the platform's most-shown screens (wallet, payouts, pricing) are the ones a creator cannot
afford to show. For teams, hiding internal splits during client calls protects the operational
transparency the Micro-Agency thesis sells. The client sees the work, never the margin. Trust in
the money surfaces is what keeps funds in stage escrow. Discord's Streamer Mode shows that
streamers expect this feature. We know of no platform-wide equivalent on Fiverr or Upwork; check
that claim before it appears in any marketing copy.

---

## Account Creation, Age Guardrails & Onboarding

_Added 2026-07-13 (see root `CLAUDE.md` §8, decisions 5–7). Governs `/join`, `/login`,
`/forgot-password`, and `/verify`._

### Authentication surfaces

MVP auth is **Google OAuth + email/password** (per `SYSTEM_ARCHITECTURE.md` §Authentication). The
password sign-in asks for **one identifier — an email or a `@handle` username** — plus the
password, and never says which half was wrong. **Keep me signed in** (on by default) keeps the
session on this device for 30 days between visits. Unticked, the session ends when the browser is
closed (Decision #201). Canonical routes: **`/join`** (account creation),
`/login`, `/forgot-password`, `/verify` (6-digit
email code — the `CodeField` OTP pattern). Email confirmation still ultimately rides on GoTrue's
single-use token; the 6-digit entry is the in-app confirmation surface. The email's link opens
`/verify/confirm`, which spends the token only when the reader presses **Confirm my email**, so a
mail scanner that opens links before the reader does cannot use it up (Decision #445). `/verify`
also notices a confirmation made through the email's link, but only for the account this browser
just created or signed in to, and it never reveals whether some other address has an account
(Decision #185). If the link was confirmed in this browser, the page continues in. If it was
confirmed on another device, the page says "Email confirmed" and asks the reader to sign in here.

**Enterprise SSO is Planned, and hidden until it works** (Decision #336, ruling S7). `/login` shows
no SSO path while no identity provider can answer it. The roadmap is verified company domains first,
then SAML through the platform's auth provider, then seats granted on a member's first sign-in — on
Enterprise plans only; this sits alongside the roadmap's Microsoft/GitHub/Apple SSO in
`SYSTEM_ARCHITECTURE.md` §Authentication. Alerting a domain's existing
colleagues when someone signs up with it is off, and will return only for DNS-verified domains with
free-mail domains excluded — **Planned** (ruling S7 (a)).

**Two-step verification.** Anyone may turn on an authenticator-app code, from Settings → Account
(Decision #336, ruling I3). Once it is on, signing in asks for the code after the password, or after
Google, before anything else opens (Decision #612 (C)). Turning it on signs out every other device
that signed in without a code. An account holds up to five authenticators.
While it has only one, Settings suggests a backup, such as a password manager or a second device, so a
lost phone is not a lock-out. Removing an authenticator asks for a code first.

**A lost authenticator** (Decision #612 (A)). A person who has lost every authenticator asks for a
reset: they confirm their password and a code emailed to their sign-in address. A Projective operator
then re-verifies them and turns two-step verification off. A person with a verified payout account is
re-verified against that account's identity check. The person gets a notice, and can add an
authenticator again. After a reset, withdrawals wait 72 hours, whether or not the Safety Hold's
switch is on, because a reset obtained by deception is an account-takeover path (Decision #612 (B)).

**The sensitive actions.** A withdrawal, a change of payout account, an ownership transfer, a
co-owner grant, an erasure and a change of sign-in address ask for a code from the authenticator
app, given in the last 10 minutes; one code covers every such action in that time. Being signed in
with a code days ago is not enough (Decision #729 (A)). The same actions check that the session has
not been signed out elsewhere, since a signed-out session could otherwise act for up to an hour; a
session signed out on another device is refused within 30 seconds (ruling I3; the sign-in address
added by Decision #451). Someone without an authenticator turns two-step verification on before a
withdrawal, a payout-account change, an ownership transfer or a co-owner grant. They can still erase
their account or move their sign-in address after entering their current password (Decision #729
(B)). An erasure asks for it beside the typed CONFIRM. An account that only signs in with Google
signs in with Google again instead, from the same dialog, with the Google account it uses here.
Either counts only if it was made in the last 10 minutes, so a session left signed in on another
device cannot erase the account (Decision #743).

### Onboarding step sequence (single-screen, non-scrolling wizard)

`/join` is a fixed, viewport-height (no-scroll) two-column experience: a deep-primary **illustrative
sidebar** — a single large SVG scene that adapts to the active step and expressive imaginative step
titles (never a literal "Step 1.2") — beside a stepped form, whose one progress track sits directly
above the step (Decision #664). Choice-only steps
**auto-advance** the instant a card is pressed (no "Next" click) — the already-picked card too, so a
reader who stepped Back goes on by pressing their choice again — and the first step opens
**neutral** (neither account type pre-selected). Back, Continue and "Already have an account? Sign
in" hold the same place on every step; only the step's own content may scroll, and only on a screen
too short for it (Decision #663). An optional step offers "Skip for now" directly beneath it.

**Account paths diverge on the first choice.** An **Individual** is asked **1.2** Client or
Freelancer _(required)_. An **Enterprise is a buyer/client by definition** — it registers to hire,
**not to provide services** — so it **skips 1.2 entirely** and never sees the Freelancer-only skills
step.

Step slots: **Step 1** account type (Individual / Enterprise) · **1.2** Client or Freelancer
_(Individual only; required)_ · **1.3** Purpose _(Individual: optional interest tags, max 5;
Enterprise: scale — employees + industry + **website / corporate domain**)_ · **1.4** Skills &
interests _(Individual: optional, max 5, **shown only when Freelancer**; Enterprise: structure —
address + departments)_ · **1.5** identity _(Individual: first/last/username; Enterprise:
legal/brand name, handle, CRN)_ · **1.6** credentials _(Individual: email, DoB, password;
Enterprise: the owning admin's first and last name and DoB, corporate email, phone, admin
password)_. Every natural person, an enterprise's owner included, has a profile with a date of birth
(Decision #336, ruling I2). An owner whose account predates this step has none, so at their next
sign-in they are asked for their name and date of birth before they can use the app, and their
profile is created private, as a new owner's is. An owner who gives a date of birth under 18 there
is refused as at sign-up. Their account holds the enterprise, so it is never deleted: it stays
without a profile, so it cannot act, and a person is flagged to follow up. **Password setup is
skipped entirely for OAuth/SSO signups.** Individuals may reach for **Google OAuth at any step** —
authenticating mid-flow pre-fills their identity and returns them to the flow rather than bypassing
it: to the same step, with the hire/work choice and the tags they had chosen (nothing about the
person is kept across the round trip; Google supplies the name and email).

**Terms acceptance (Decision #446).** The final step of every path carries an unticked box: "I
agree to the Terms of Service and the Acceptable Use Policy, and I have read the Privacy Policy".
Each document is linked and opens in a new tab. That step is individual 1.6, enterprise 1.6, an
OAuth sign-up's 1.5, or a profile-less owner's completion. The account cannot be created until the
box is ticked.

The record is written in the same transaction that creates the profile. It holds:

- the Terms and Acceptable Use versions **accepted**;
- the Privacy Policy version **shown** (a privacy notice informs, and its lawful basis is not
  consent);
- where it was given and when;
- for an enterprise owner, the enterprise they accepted for.

It never holds the IP address or the browser. The versions are the ones in effect that day; a
client cannot name its own. An under-13 attempt records nothing. A new version of the Terms or the
Acceptable Use Policy may be marked **material**. Once it takes effect, a signed-in person who has
accepted only an older version, or none, must accept it on `/join?complete=terms` before using the
app again. Any other new version applies through the Terms' continued-use clause. Acceptance records
are kept for the life of the account plus 6 years (`finance-model.md` §17).

The optional Purpose/Skills tags are chosen in three stacked parts (Decision #664): the chosen tags
as removable chips; one short row of suggestions, ranked by the earlier answers — the hire/work
choice ranks the purposes, the chosen purposes seed the skills — and by what pairs with the tags
already chosen, which narrows to the matches while the reader types; and a field for typing only,
which adds the reader's own words. Capped at **5** per cluster.

### Return-path redirection (`redirectTo`)

Every auth surface carries a **`redirectTo`** query parameter — the in-app path the user was on
before entering the flow. After a successful join/login **and** verification, the user is returned
to that exact path — except that a sign-up begun on the front page (`/`) or the explore landing
(`/explore`, whatever its query) lands on `/home`, the command center, since a new account has
nowhere it was heading (Decision #664). A deeper page is kept. `redirectTo` is untrusted input and is sanitised to a **same-origin absolute
path** before use (open-redirect guard). The dashboard auth-guard bounce populates it (renamed from
`redirect` → `redirectTo`, 2026-07-13, for one consistent contract).

### Google OAuth pre-fill

If a Google sign-in succeeds but no Projective profile exists yet, the OAuth callback routes the
user to **`/join`** with their Google **first name, last name, email, and profile picture**
pre-filled. Pre-filled avatar URLs are host-allowlisted (provider CDNs + the media fallback
registry); names/email are length-clamped.

**Google One Tap (Decision #665).** A signed-out guest who is already signed in to Google in their
browser is offered Google's one-tap prompt on `/login` ("Sign in with Google") and `/join` ("Sign up
with Google"). Taking it is the same Google sign-in, so it lands the same way: a returning account
goes back to the page it came from, and a new identity finishes on `/join` with the same pre-fill
(read from the verified Google session, never from the address). On `/join` the reader's place is
kept, as with the mid-flow Google button. The prompt is never shown to a signed-in person, to someone
finishing the owner or updated-terms step, to an enterprise sign-up (on `/login`, while the
Enterprise SSO entry is open), or under the under-13 lock, and is absent wherever Google sign-in is
not configured. Every credential is checked on the server before any account is touched.

### Age guardrails (Date of Birth)

The age policy (Decision #208) follows COPPA (16 C.F.R. § 312), the UK Data Protection Act 2018 and
the ICO Age Appropriate Design Code ("Children's Code"), EU GDPR Article 8, minors' contract law (UK
Minors' Contracts Act 1987, the US infancy doctrine — a minor's contracts are voidable) and the
Stripe Connect terms (an account holder must be 18 or over). Individual sign-up collects **Date of
Birth**, and the join form, the API and the database all enforce:

```
[ 0 -------- 12 ] | [ 13 -------- 15 ] | [ 16 -------- 17 ] | [ 18+ ]
    Under 13      |  Mid-minor tier    |  Upper-minor tier  |  Adult
    (Blocked)     |       (Restricted — one rule set)       |  (Full)
```

| Age                               | State          | In one line                                                                  |
| :-------------------------------- | :------------- | :--------------------------------------------------------------------------- |
| **< 13** (up to 12 years 364 days) | **Blocked**    | No account, and nothing about the attempt is kept.                           |
| **13 – 17**                       | **Restricted** | Explore and build a private profile; no money, selling, workspaces or strangers. |
| **≥ 18**                          | **Full**       | Unrestricted, subject to the ordinary KYC / KYB gates.                       |

(`MIN_AGE = 13`, `ADULT_AGE = 18`.) The mid-minor (13–15) and upper-minor (16–17) tiers are a
classification only: the platform applies one restricted rule set to both, and the EU's national
digital-consent ages (13 to 16) are not applied separately — a minor's data is processed on a basis
other than consent, under one global rule, and nobody under 16 receives marketing email or
non-essential cookies (Decision #336, ruling I4). Under 16 the notification router gives the
Marketing category no channel whatever the person's switches say, the newsletter refuses a signed-in
account and any address its holder has verified, Settings shows one sentence in place of the
Marketing switches, and every cookie is strictly necessary or a preference (a new non-essential one
must check the age band first). A 13th or 18th birthday changes the state automatically, and a 16th
lifts the Marketing bar the same way. None of this adds a column to the work/delivery
status machine in `PRODUCT_MANAGEMENT.md`.

**Birthdays turn over on the person's own date.** An age is whole years counted on today's date in
the person's time zone — the zone their browser reports at sign-up, stored as the profile's time
zone (UTC when unknown). Every layer applies that one rule, so a birthday unlocks at the same moment
everywhere. A 29 February birthday turns over on 1 March in a common year.

#### Under 13 — Blocked

1. **No registration.** The date of birth is refused before anything is written: no profile, no email
   confirmation, no account. A Google sign-up already holds an identity when `/join` asks for the date
   of birth, so that identity is deleted, with its email and sessions.
2. **No retention.** The refused date of birth, the IP address and the contact details are neither
   stored nor logged.
3. **No retry.** The browser session is locked once an under-13 date of birth is submitted: the join
   page shows only the minimum-age message, and the server refuses every further sign-up from that
   session, individual or enterprise, so stepping back and changing the birth year does not reopen
   the form.

#### 13 – 17 — Restricted

The `restricted` state is **re-derived server-side from the stored date of birth** at every check —
never accepted from a request body, never stored as a flag — and lifts on the 18th birthday.

1. **No commercial transactions.** No buying services, funding stages, locking escrow, claiming paid
   tickets, selling, publishing listings, or booking calls or session seats.
2. **No payout account, no wallet.** No Stripe Connect payout account, no linked bank or card details,
   no withdrawals, no wallet. A restricted account never **creates or joins a Team, Business or
   Enterprise** (each holds a pooled wallet and signs for work).
3. **High-privacy defaults (Children's Code).** No profiling or behavioural tracking — no viewing
   history, no interest events, no personalised discovery, and searches are logged anonymously. The
   profile's location and local time are never shown to anyone else. No published working hours,
   availability or discovery calls; a personal calendar stays available.
4. **Direct-message shielding.** Direct messages only between people who **follow each other**; an
   unfollow ends the conversation. (Project workspaces are the other permitted context, and a minor is
   never on anyone else's project.)
5. **Portfolio drafting only.** The profile is **unlisted or private, never public** in the directory.
   A restricted account may build its profile and portfolio, browse Explore and read articles, and
   create **personal projects** (below).
6. **Hidden, not refused.** Anything it cannot use is left out of the interface rather than shown and
   refused: Wallet, Businesses, the basket and checkout, the Catalogue (and creating services or
   products), Teams, Analytics, Become a Freelancer, Settings → Billing, Verification & payouts and
   Scheduling & calls, the IP workspace (`/legal/workspace`, Decision #270), Home's Analytics, and
   every invitation link — to a stage, a seat, a team or a business, none of which it may join
   (Decision #633 (a)). A typed or stale link to one of these goes to Home. Every menu that offers to
   create or switch — the header's Create menu, Home's, the account switcher, the checkout's Add
   Business — reads one rule, so none offers what another withholds: a restricted account is offered
   Create Project (its projects are personal, and private, by default) and nothing else. Where a listing or project
   page would offer Buy, Book, Hire or Apply, one line explains that buying services and selling work
   unlock on the 18th birthday; Settings → Account names it a "Limited account". Choosing "I want to
   work" at sign-up starts the account as a client.
7. **Never shown explicit or suggestive media.** Every picture and video in a conversation a minor is
   part of is screened before it is delivered, whoever sends it, and explicit or suggestive media is
   never delivered there (§Messaging 1.C, Decision #684). Public pictures and videos are screened at
   publication for everyone (T&S SN3): explicit media never publishes, and suggestive media (a
   swimwear listing, a lingerie portfolio) publishes **marked**, with everything cut from it
   (Decision #686). A marked picture is never shown to a signed-in person who is not provably 18 by
   their stored date of birth, re-derived on every request and failing closed: not in Explore or its
   cards, not on a profile (avatar, banner, showcase, portfolio), not in a listing's gallery, an
   article's cover, a review's byline or the media proxy. It draws the absence a missing picture
   already draws (initials, the banner, no slide). A signed-out visitor has no date of birth and is
   shown it. A restricted account cannot publish suggestive media: the publication is refused and a
   child-safety finding is filed.

#### 18 and over — Full

1. **Contracts.** Commissions work, hires, executes stage agreements and signs IP transfer deeds.
2. **Marketplace and payouts.** Buys, sells, operates an individual vault and opens Team or Business
   pooled wallets, subject to Level 2 KYC / Level 3 KYB verification.

**Personal projects — every account.** Anyone can create a project as a **personal** management tool,
and every project a restricted account creates is one:

- Owned by one person, never public or listed (and never under a business, team or enterprise),
  with stages, tickets, a board, files and a timeline but **no money at all** — no prices, budget,
  funding, escrow, payments or paid revisions. Work moves across the board without a hold.
- **Nobody joins it:** no members, invitations, invite links, open seats, staffing roles, applications
  or hiring, and its workspace shows none of those controls (no Members or Preview, no pricing, terms
  or visibility, no Publish). Never published, it is labelled **Personal** rather than Draft.
- A project stays personal for life — a minor's after their 18th birthday too; a new project is
  started to hire.

**Legal responsibility for minors — the proxy model (built behind a switch that stays off).** A
13–17-year-old may contribute within a Business, at a member's seat with no right to move, commit
or bill money, once this is switched on. Then an **adult aged 18
or over** — the age of majority across the US, UK and EU, not a higher threshold — must hold the
verified Business vault, execute the stage contracts and assume full legal, contractual and
IP-indemnification liability; the minor never holds money. A Team seat stays closed to a minor even
then: Teams are the freelancer side, and nobody under 18 holds a freelancer persona, so team work
waits for counsel to design it (Decision #611). **Raw guardian IDs are never stored
for child freelancing** unless the platform is operating an enterprise entity proxy (data
minimisation, GDPR Art. 5(1)(c)). The model is built (IDENTITY MIN2), but its switch
(`org.minor_workspace_proxy`) stays off until counsel approves it; until then the database refuses
every minor as a member of a Team, Business or Enterprise (the owner's decision, 2026-10-13;
Decision #336, ruling I4, pending counsel).

### Individual onboarding — "quick to onboard, slow to set up"

Deliberately lean (consistent with the low-friction, Draft-First creation philosophy for Teams and
Businesses). Collected at signup **only**:

- **Intent:** Client ("I want to hire") or Freelancer ("I want to work"). This seeds the initial
  active session context **only** — personas remain **additive** (§Additive, Unlockable Personas): a
  Client can unlock a Freelancer profile later via `/become-partner`, and vice-versa.
- **Credentials:** Email, Password (+ confirm).
- **Profile basics:** First name, Last name, Username (`@handle`), Date of Birth.

Everything else (photo, headline, story, skills, professional details) is completed later inside the
app shell — the UI states this explicitly.

### Enterprise onboarding — comprehensive, multi-step

Business/enterprise signup is the deliberate opposite: a structured wizard. Collected at signup:

- **Company & identity:** Legal company name; Trading / brand name (if different); Company
  Registration Number (CRN) / Tax ID (EIN, VAT, …).
- **Administrative & contact:** Primary corporate email (billing/legal notices); Corporate phone;
  Registered business address (street, city, postcode/ZIP, country).
- **Scale & structure:** Estimated employees (tiers **1–50 / 51–200 / 201–500 / 500+**); Primary
  industry / sector.
- **Initial IAM:** Initial **departments** (expandable top-level list); initial **admin/stakeholder
  invites** (repeatable Name · Email · base permission tier).
- **Admin login:** the owning admin's name, date of birth and password (signs in with the corporate
  email); the owner is a person with their own profile (Decision #336, ruling I2). Their personal
  `@handle` is derived from their name (they can change it later), their profile starts private, and
  the account opens in the enterprise's context. The owner must be 18 or over: under 13 is refused
  and locks the browser session as on the individual path, and 13–17 is refused.

> The enterprise is still created in a **Draft/Unverified** state; full KYB (registration
> documents, UBO) remains deferred to verification Level 3 before a Business Wallet opens. This
> onboarding **gathers** the identity/scale/IAM baselines up front; it does not itself complete KYB.
>
> **After creation (Decision #150):** the enterprise's `@handle` shares one namespace with
> people, teams and businesses, so it is refused at creation if any of them holds it. Its owner and
> admins may edit the trading name, contact details, address, scale, industry, departments,
> purpose, billing email and default currency; the **legal identity** — legal name, registration
> number and corporate email — is the **owner's** alone to change, and is **frozen** once KYB is
> under way or complete, because an identity that could be edited after verification would verify
> nothing. Every edit is recorded in the audit log.

## Settings

_Added 2026-10-07 (root `CLAUDE.md` §8 Decision #151)._ A person reaches every setting two ways, and
the two always agree: in place, from wherever they are — a gear in the inbox, the calendar or the
wallet opens **Settings as a window** over the page, on the section that gear is about — and on the
full **Settings console** (`/settings`), one page per section. One search finds a setting in either.

- **What a section is.** Account (legal name, date of birth, `@handle`, freelancer or client, email
  addresses, password, connected sign-in accounts, deleting the account — Decision #156) ·
  Profile (who can find you, local time and city on your page, photo zoom) · Workspaces (who you are
  acting as; your teams, businesses and enterprises) · Language & region (number and date format,
  display currency, text direction) · Appearance (theme, high contrast, a dyslexia-friendly font, a
  colour-vision adjustment, reduced motion) · Notifications · Messaging (message alerts and the chat
  sound, away replies; read receipts and the typing indicator are stored but not offered until presence
  exists, **Planned** with the streamed connection) · Scheduling & calls (working hours, discovery calls, courtesy-call
  length, weekly cap and cooldown, buffers and notice) · Billing (the plan, saved cards) ·
  Verification & payouts · Integrations.
- **Nothing is hidden in the window.** A setting too large for it (the weekly schedule) or one that
  must leave Projective to be changed (an identity check with Stripe, a provider's consent page)
  shows its current state there and one clear way into the console.
- **The front page (Decision #156).** `/settings` opens with a search over every setting, then what
  needs attention, then how complete the person's profile is — a bar and ONE call to action to the
  next step — and then every section as a card that opens it. While searching, the cards narrow to
  the matching sections and list the matching settings, each a link straight to it.
- **Attention.** The front page lists only what stands between the person and earning, paying or
  keeping their account: an identity check to start or retry, a missing payout bank account, a
  business awaiting verification, a connection that stopped syncing, an email address not yet
  confirmed, a profile step left, a saved card that has expired (or expires this month or next), a
  plan whose payment failed, a single way of signing in when another could be added, and a scheduled
  deletion — most urgent first, each with its one action. A section with something listed carries a
  dot in the menu beside it, on the console and in the window alike; its shape, not only its colour,
  says how urgent.
- **Changing your handle.** A person may change their `@handle` twice within three days — enough to
  fix a typo — and after the second change it is locked for 90 days. Settings says before each change
  how many are left and, once locked, the date it unlocks. A handle given up is held for its previous
  owner for 90 days: nobody else can take it, and they may take it back.
- **Freelancer or client.** A client becomes a freelancer through the standard onboarding. A freelancer
  can switch to client only, behind a confirmation that spells out the consequence and asks them to
  type CONFIRM: they stop selling at once, their own listings are taken down, and the freelancer
  profile is permanently erased after **90 days**. Reviews, Standing and money records are kept —
  other people and the regulator rely on them. Becoming a freelancer again inside the 90 days restores
  everything. A freelancer who wants the seller data gone rather than kept can instead ask to **erase
  their freelancer data**: the same confirmation, the same consequences, but done within **30 days**,
  and they can cancel until then. Either way they leave their team seats at once (a team needs a
  freelancer), and Settings lists them before the confirmation. It cannot be done while money is held in
  escrow for them, while they hold live work, while their wallet still holds money or while they own a
  team. Settings states each window from the
  platform settings, never a fixed number (Decision #620).
- **Deleting an account.** Behind the same typed confirmation, a person may delete their account:
  their profile is hidden at once and their personal data is erased after **30 days**, during which
  they can cancel from Settings. It cannot be done while money is held, work is live, a wallet holds
  money, a project they own is running or they own a team, business or enterprise. Erasure
  anonymises; records of money that moved are kept anonymised for the retention period
  (§Security — Retention Policies).
- **Downloading your data.** Anyone, minors included, can ask for a copy of everything their account
  holds from Settings → Account → Download your data (GDPR Art. 15 access and Art. 20 portability;
  Decision #450). It is prepared in the background as a ZIP of machine-readable JSON, one file per
  part, and announced in-app (and by email once notification email is live); it can be downloaded
  for **7 days**, through a link minted each time it is opened, then it is deleted. A person may have
  one copy being prepared at a time and ask at most once a day (a copy that failed does not count),
  must have signed in within the last **10 minutes** — so a stolen session cannot take a copy — and
  cannot ask while their account's deletion is scheduled. The copy holds: their identity and
  profile, email addresses and preferences; the projects they hold (as owner or as the client) and
  what they did in other people's projects; the messages **they sent** and the details of each
  conversation they are in, other people named only by @handle — never anyone else's messages;
  their own wallets' ledgers, the invoices they issued, their statements and orders; reviews they
  wrote and those about them or their listings, never who wrote one; saved items, calendar entries
  and invitation answers, notifications, searches and recent views; and their sign-ins, sessions and
  account activity. Their files are listed with size and checksum and a link that opens each once
  they are signed in; the files themselves are not inside the copy. Secrets (tokens, passcodes,
  payment references) are never included. Deleting the account deletes any copy waiting.
- **Connected accounts.** A person can sign in with Google, Apple, Facebook, LinkedIn, Microsoft or
  Amazon as well as, or instead of, their email and password — where that provider is switched on.
  One that is not shows "Not available yet", never a button that does nothing. A sign-in method can be
  disconnected only while another remains; the email sign-in is managed under Email addresses.
- **Plans.** Billing shows the plan the person holds (the free plan every account has, unless they
  subscribe), its renewal, and the individual plans side by side. Changing plans is not available yet,
  and the page says so.
- **Dates and direction.** Dates follow the person's language until they choose a format (DD/MM/YYYY ·
  MM/DD/YYYY · YYYY-MM-DD); a chosen format stays when the language changes. With text direction on
  Automatic, a right-to-left language (Arabic, Hebrew, Urdu …) lays every page out right to left.
- **Away replies.** A person can answer, automatically: the first message of a conversation, a message
  containing a keyword, a service inquiry, a product inquiry or a project invitation — or any message
  while they are away (notifications paused), busy (in a call or event), out of hours (outside their
  published working hours) or on holiday (between dates they set). A rule can be limited to dates; each
  answers a conversation at most once a day, and an automatic reply never accepts a request on the
  person's behalf. These statuses are worked out from what the person already keeps — there is no
  status to set by hand.
- **Email addresses.** A person holds up to five: the address they sign in with plus others. An added
  address counts only once confirmed through a link mailed to it — one use, for that account, within
  24 hours. Only a confirmed address can become the **primary** (where Projective writes to them), and
  only a confirmed address unlocks invitations sent to it. The sign-in address and the primary cannot
  be removed from Settings.
- **Moving the sign-in address** (Decision #451). A person can sign in with any of their confirmed
  addresses instead, from that address's "Use to sign in". They prove it is them first: their
  current password, and a code from their authenticator given in the last 10 minutes as well if
  they use one (Decision #729). An account that only signs in with Google sets a password first, from Password. The
  move signs every other device out, tells the account in-app (a required notice), and emails the
  old address. The old address stays on the account as an ordinary confirmed address, which can then
  be removed unless it is also the primary; the person can move the primary in the same step. Two
  moves are allowed in any three days. An account scheduled for deletion cannot move it. If the
  address is already another account's sign-in, the refusal says only that the move could not be
  made and to contact support; it never says the address is taken.
- **Accessibility follows the person, and applies at once.** Appearance choices take effect on the
  device the moment they are made, are remembered on that device from the very first screen of the
  next visit, and are saved to the account so another device can adopt them. "Off" never overrides
  the device: with high contrast or reduced motion off, the device's own setting still applies.
- **Required alerts cannot be switched off.** Money movement, account security and system notices
  are shown as locked, always-on rows ("Required for financial and account security") — never as
  switches that look as though they could stop them (§Notifications — what we tell you, and what
  you can turn off).
- **A new account starts where the person is.** Signing up takes the browser's language and region
  as the account's locale, its time zone for notifications, and that region's display currency —
  each only when Projective offers it, otherwise English (United Kingdom), UTC and pounds sterling.
  An enterprise owner's account starts the same way. All of it is changeable in Settings.
- **Display currency is presentation only** (§Global Multi-Currency & Localized Money): it changes
  how prices read, never what is charged or paid.
- **Screen sharing mode** (Decision #297, built). It is the thirteenth section,
  **Privacy & screen sharing**, holding the one per-device switch that hides money, personal
  details and client identities while the screen is shown to others. It is also in the account
  menu and on Ctrl/⌘ + Shift + S. The behaviour is in §Screen Sharing & Privacy Mode.

## Assets & Attachments

Every file, image, recording and web link on the platform is one **asset**, owned by one principal
(a user, team, business or enterprise) and reachable through one hub at `/files`. The same asset
appears wherever it is used — a deliverable in a submission, a banner on a profile, an attachment in
a channel — without being copied, so renaming or revoking it takes effect everywhere at once. **The one
exception is a sale original** (Decision #393 ruling A6, #488): publishing a product copies the files
it delivers, so a buyer keeps what they paid for whatever later happens to the seller's library copy.

### Privacy scopes

Four scopes, ordered by reach. Elevation is **automatic and one-directional**; narrowing is always
an explicit owner action, so attaching something can never silently revoke access another surface
already depends on.

| Scope         | Who can read it                                    | How it is reached                                                                              |
| :------------ | :------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| **Private**   | The uploader only (plus entity members, for an entity-owned asset, unless its owner turned it away from them; plus a project's people, for a project's file) | The default for everything.                                                    |
| **Restricted** ("Specific people") | The uploader, the people they sent it to as a link in a message, and the people, teams, businesses and projects they added in the file's Access tab | Chosen in the inspector's Access tab (Decision #402), or elevated automatically from Private when the owner shares their own file **as a link** in a conversation or a project room (Decision #401). Setting the file back to Private pauses every link share and every grant at once; choosing Restricted again brings them back. Never a folder. |
| **Link only** | Anyone holding the opaque share slug                | Elevated automatically when attached inside a **semi-private** context — a channel, a direct message, a project submission. A recipient who can read the message must be able to open what it carries. |
| **Public**    | Anyone                                              | Elevated automatically when attached to a **public** entity — a service, a product, a public profile, a banner. **Except a product's sale files** (Decision #393 ruling A6, #488): a file a product delivers is never elevated by being attached; publishing copies it into a private sale-original zone, and buyers receive that copy (§Digital Marketplace 7). |

**Sending a file to people (Decision #401).** A file sent in `/messages` or a project room goes one of
two ways, chosen per file in the composer's tray and in the share modal:

- **Send a copy** — the file rides the message as an attachment, and everyone who can read the message
  may open and download it for as long as the message exists. This is what attaching has always done.
- **Send a link** — offered only for an upload in the sender's own personal library. The file stays the
  sender's: it is drawn in the conversation as a link card (its picture or type tile, its name, type and
  size, and its address), opens in the inspector for the people who can read the message, and raises a
  Private file to **Restricted**. Setting it back to Private stops every link share opening, while copies
  sent earlier stay with their readers. A team's, a business's or a project room's file, a mounted drive
  file and a saved web link can only be sent as a copy.

A file's inspector or share address pasted into a message unfurls into the same link card for a reader
who can open it, and stays a plain link for one who cannot.

**Who has access (Decision #402).** The inspector (`/inspect/{file}`) has an **Access** tab beside View
and Details. It shows the file's scope as four choices — Only you · Specific people · Anyone with the
link · Public — and, for Specific people, the people, teams, businesses and projects it is shared with:

- **Adding.** One search finds people on Projective (ranked as in the share modal), the teams and
  businesses the person belongs to, and the projects they are on. A file can be shared only with a
  workspace or project its sharer is in, and with at most 50 grantees.
- **Levels.** **Can view** opens and downloads the file. **Can edit** also adds and removes people and
  changes their levels; it never changes the scope or the workspace switch, never moves, renames or
  deletes the file. Only the owner changes the scope.
- **Private pauses, it does not forget.** While the file is Private the list stays, dimmed, and nobody on
  it can open the file; choosing Specific people again restores them. Removing someone is recorded,
  never erased.
- **Where the file lives decides the start.** A file in a team's, business's or enterprise's library
  opens to every member, and its owner can turn that off ("Everyone in {workspace} can view"); the
  workspace's owners and admins always keep it. A file in a project room always stays open to the
  project's people — a project's files are the engagement's record, which funded stages, approvals and
  disputes depend on — so sharing can only widen it. The people a file was sent to as a link in a
  message keep it while the file is not Private, and copies sent earlier stay with their readers.
- **Saving.** Changes are drafted, then saved together with **Save changes** or dropped with
  **Revert**; one save lands entirely or not at all.

Viewers see the scope as text and are not shown who else has access; a signed-out visitor is asked to
sign in. The Share button's external shortcuts appear only while the link would open for whoever
receives it.

**Who is told, and where shared files are found (Decision #570, #402 (d) ruled).** Sharing a file
with a person by name tells that person ("{name} shared a file with you", opening the file), unless
the file is left Only you, where the share opens nothing. Changing someone's level, removing them, and
sharing with a team, business or project tell nobody. Every file shared with someone, by name or with a
team, business or project they are in, is listed in their **Shared with me** (`/files?source=shared`):
who shared it, through what, at what level and when, newest first. A file set back to Only you leaves
the list. A person on a block with the sharer is refused, both ways: the save names the blocker's own
block to the blocker and is neutral to the other side, and a block removes the shares already made
between the two (Decision #749, §Messaging 1.D; closes #402 (e)).

**A team's or business's drive also shows what it works with (Decision #723).** Below the
workspace's own library, its Files tree carries two read-only places. **Project files** holds one
folder per project the team delivers (it holds a live seat on one of the project's stages) or the
business commissions (it is the project's client, and the project is past its draft). An archived
project leaves the list for both, as it leaves the workspace's Projects; its files stay reachable from
the project itself. Each opens that project's files where the project keeps them: nothing is copied, and none
of it counts against the workspace's storage. **Shared with {workspace}** lists every file people
shared with the workspace from their Access panel, whoever owns it, while the share stands; a file
set back to Only you, or removed, leaves it. Only files can be shared, not folders, so only files
appear there. Every active member sees which projects are listed, but inside one each person sees
only the files they can already open in that project, so a member who is not on it finds it empty.
Every active member can view and download what is shared with the workspace. Nobody renames, moves
or deletes anything in either place, because each file stays managed where it lives. The workspace's own
library is unchanged: every active member can view and upload, and only a file's uploader can rename,
move or delete it.

**The details panel describes what is picked (Decision #723).** On every file drive the panel opened
from the header describes the folder being viewed when nothing is picked (what it holds, its size,
who may do what there, with New folder and Copy folder link where they apply), one folder or one file
when one is picked (a file's name can be changed there by whoever may manage it, and it opens in the
full inspector), and several items as a batch: how many, their combined size, and Download, Move and
Delete for those the person may act on. On a team's or business's drive each file names the member
who uploaded it, since everyone's files sit together there.

A share link is **read-only** and revocable. Its slug is opaque, server-minted and high-entropy: it
is a credential, so it is never enumerable, never derived from the asset id or the owner, and the
share route is excluded from indexing. Every dead state — unknown, expired, revoked, or past its
download limit — returns an **identical** not-found response, because a distinguishable failure
tells a stranger that something is there.

**A link does not outlive its file's scope (Decision #570, #402 (k) re-ruled).** Setting a file to
Only you or Specific people revokes every share link to it in the same save. The owner is asked first,
in words that name how many links will stop working ("Its share link stops working, for everyone you
sent it to"). A revoked link stays dead if the file is shared again; the owner makes a new one. A link
to a file below Anyone with the link opens nothing. A folder's link is not tied to the folder's
scope, nor to its files': it opens every file in the folder, whatever each one's own scope
(Decision #570 (a), ruled).

**What is admitted.** Every file is checked from its own bytes before it is admitted, and scanned
for malware on the platform's own safety service. A document carrying macros (an Office file with
macros) is admitted for private use only: it is recorded as such and never published (Decision #340,
ruling T5). A file that matches known malware is refused, and the uploader is told why. Where the
scan cannot run, the upload waits and can be finished later; it is never admitted unscanned
(Decision #621). A file with macros can be kept private, shared with specific people or by link,
but never made Public (Decision #637). An upload that never finishes is cleared after a day, and a
person can have only so many uploads waiting to finish at once.

### Storage quotas

Storage is a **stock**, not a periodic allowance: it is metered against the owning principal's plan
and does not reset. Quotas apply only to assets the platform itself stores — a file mounted from a
connected drive counts against that provider, and a web link stores no bytes at all. Every byte the
platform stores for an asset counts: the original and the smaller image sizes it derives for display
(Decision #564). Deleting the asset frees them all.

| Plan tier                                     | Included storage                                                                |
| :-------------------------------------------- | :------------------------------------------------------------------------------ |
| Free (individual, team, business, enterprise) | 25 GB                                                                           |
| Individual Pro                                | 150 GB                                                                          |
| Team Pro · Business Pro                       | 500 GB                                                                          |
| Agency                                        | 2 000 GB (Decision #252, ruling S2)                                             |
| Enterprise                                    | 2 000 GB, as Agency (Decision #252, ruling S2)                                  |

Consistent with every other footprint cap, the quota **meters and warns before it refuses**:
enforcement is gated by a platform parameter that ships off, so exceeding a quota is visible long
before it is obstructive. Turning refusal on is a deliberate decision, never a side effect; it goes
on first in UAT, by the owner's hand (Decision #564).

A deleted file is kept for **30 days**. After that its stored bytes (the original and every size
derived from it) are erased, and its record stays and says when (Decision #564). A file that a
delivery submission, a dispute's evidence, an order version or a legal record depends on is never
erased. A legal hold placed on a file will join that list once such a hold exists.

### The showcase band

An image is measured once, at upload, and its width, height and aspect ratio are stored with the
asset. Every **showcase tile** — a product's cover in a masonry, a rail or a cross-sell rail — is
sized from that measured ratio, **clamped into one band: 4:5 (portrait) to 16:9 (landscape)**. A
picture inside the band is drawn whole at its own shape, which is what lets a masonry interlock; a
picture outside it is drawn in the nearer bound and cropped to fit (`object-fit: cover`), so a tower
or a panorama can never run away with a column. The upload itself is never refused for its shape —
an attachment, a reference brief and a product cover are all legitimate at any ratio — but an image
outside the band is **flagged** on its stored metadata, so a showcase surface can say "this will be
cropped" before the seller publishes. In a uniform-height context (a horizontal rail, a carousel, a
fixed grid) the tile takes the family's 16:10 frame instead, with the same crop.

### Links as assets

A web link added by hand, or detected in a message or description, is stored as a first-class asset:
its target, host, title, and a **re-hosted** favicon. Favicons are re-hosted rather than hotlinked
because a hotlink would report every viewer's IP address to a host the link's author chose. Links
are checked for safety before they are embedded or followed, and a link that fails that check is
shown as blocked rather than quietly rendered.

### Connected drives

A person connects a drive in Settings → Integrations → Cloud storage and browses it in Files beside
the library. **Google Drive** and **S3** (an AWS bucket, or an S3-compatible store such as R2 or MinIO)
ship for UAT (PROJECTS FL2, ruled 2026-11-25). **Dropbox, OneDrive & SharePoint and Frame.io are
Planned**: their clients exist but stay switched off until each provider's app is registered.

- **Google Drive is its own connection**, beside the Google calendar connection: one Google sign-in
  per purpose, so connecting a calendar never grants access to files, and the reverse (Decision #394
  (a), ruled in FL2).
- **S3 connects on a form, not a sign-in screen.** An AWS bucket is reached by assuming an IAM role the
  customer creates, whose trust policy names Projective's account and the ExternalId the form shows; no
  AWS key is ever stored. An S3-compatible store is reached by its own key pair, which is encrypted when
  saved and never shown again. The form lists the bucket once before it saves anything.
- **Add to Library** files a drive file in the library as a reference: nothing is copied, it does not
  count against the storage quota, it stays read-only in Files, and it opens where it lives. Adding it
  again is the same entry; a file already in another library stays there. The person picks where it
  goes: a list of the library's root and every folder, starting at the root; a library with no folders
  takes it at the root straight away (Decision #568 (b)).
- **Remove from Library** takes a drive file out of the library again. The person who added it can,
  and so can whoever governs that library: a team's, business's or enterprise's owners and admins.
  Nobody can in an archived workspace (the owner's ruling on Decision #568 (c)). It removes Projective's reference and nothing else: the file
  stays in the drive untouched, it is never purged, and the storage quota never counted it. Adding it
  again brings the same entry back (Decision #568 (c)).

### Deduplication and download history

A file is fingerprinted in the browser **before** its bytes are uploaded, so an exact duplicate is
recognised without transferring it twice and without consuming quota twice. Downloads are recorded
per person and per device, so someone who already has a file on the machine they are using is told
so before it downloads again — a courtesy, not a restriction, and one that deliberately does not
fire for the same person on a device that genuinely does not have the file.

### The File Inspector

Any file the platform stores opens in its own browser tab at `/inspect/[file]` — from the hub's
"Open in new tab", a ticket's attachments and submissions, and the attachment preview — as a
**full-window inspector with no app chrome**: a slim top bar (the Projective mark, the file's name,
its type and size, Download, full screen and the panel toggle), the file itself filling the window,
and a details panel beside it (a sheet from the bottom on a phone). The panel holds the controls for
that kind of file, its keyboard shortcuts, its facts (type, format, size, dimensions, duration,
pages, upload date, owner, visibility, download count for the person who manages it, content hash)
and its links (copy this inspector link, copy the share link for a manager, download the original).
Web links and files mounted from a connected drive keep opening where they live today.

The same canvases open in place from `/files`, in the preview a double click or the details panel's
**Open preview** brings up, 3D models included. Every card there shows a small preview of the file
itself: page 1 of a PDF or Word file, slide 1 of a deck, the top of a sheet, the first lines of code, a
waveform, a video's poster, a model rendered once. A card shows its coloured type tile at once and
its preview when ready, starting only as it nears the viewport, and a preview is drawn once and kept on
the device until sign-out. A stored web link shows the page's own share image and icon, both copied
to the platform when the link is saved, so looking at a link contacts neither the site nor anyone
else (Decision #396).

| File | What the inspector does |
| :--- | :--- |
| **Images** (JPG, PNG, GIF, WebP, AVIF, BMP, ICO; SVG) | Zoom at the cursor and pinch on touch, pan, fit / 100%, rotate, flip, a checker, dark or light backdrop. HEIC, TIFF and PSD show their stored preview rendition instead of the original. |
| **Video and audio** | The platform's own video player and waveform player: speed, loop, frame stepping, picture-in-picture, a still of the current frame, and a waveform drawn in the browser when none was stored. |
| **PDF** | Continuous pages with selectable text, page jump, zoom and fit, rotation, thumbnails, find, the outline, document properties, and a **Print** dialog (page range, quality, fit). |
| **Code, text, Markdown, tables** | Highlighted source with line numbers, wrap, find, go to line and linkable lines; Markdown rendered (sanitised) or as source with a table of contents; Very large text is not read into the page. |
| **Spreadsheets** (XLSX, XLS, ODS; CSV, TSV) | A grid that draws only what is in view, so a sheet of 200,000 rows scrolls as lightly as one of twenty: sheet tabs, cell selection with the mouse or keyboard, copying the selection, a bar showing the selected cell's address and its formula or value, sortable columns, a row filter and the file's own column widths. |
| **Presentations** (PPTX) | One slide at a time with next and previous, at full sharpness at any window size: backgrounds, shapes, text, pictures, groups and tables. A chart or a picture format a browser cannot draw shows as a labelled box, so a slide never silently loses something. Animations are not played. |
| **Textures and panoramas** (HDR, EXR, and any 2:1 image) | A 360° view from inside the picture: drag, arrows or pinch to look around, zoom by field of view, exposure for HDR files. A 2:1 image opens flat with a 360° switch, and on the sphere by itself when its name says it is a panorama. |
| **Archives** (ZIP, TAR, TAR.GZ) | A folder tree of what is inside, with sizes and dates, without unpacking or downloading the archive. A ZIP of any size lists from its last few kilobytes. |
| **3D models** (GLB / glTF, OBJ, STL, PLY, FBX, 3MF, DAE, USDZ) | Orbit, pan and zoom; perspective or orthographic cameras, view presets and the model's own cameras; studio and built-in lights, environments, wireframe, grid, axes, bounds; animation playback; mesh and size facts. A model that references files it does not carry says which are missing. |
| **Word documents and fonts** | DOCX rendered as pages with zoom and print; a font as an editable specimen with a size control and a glyph grid. |
| **Everything else** | An honest fallback: the file's coloured type tile, name, "No preview available for … files", Download, and the preview image when one exists. A canvas that fails (no WebGL, a damaged file) falls back the same way with the reason. |

**Who can open it is exactly who can read the file** — the owner, a member of the owning team or
business, a participant of the project it sits in, anyone at all for a public file, and a holder of a
live share link (the inspector carries the link's slug along). Anyone else, and every dead link,
sees the same calm "This file isn't available" page — it never reveals whether the file exists. The
page is never indexed. Viewing is not downloading: only the Download action is recorded in the
person's download history, and a share link's download limit counts those recorded downloads, not
views (flagged, Decision #161).

### The preview modal

Pressing a file anywhere it is listed — the hub, a project's or a conversation's Files tab, a
ticket's attachments or submissions, a submission review, a file in a chat message — opens it in
place in the **preview modal** (Decision #162), without leaving the page. A stored file shows the
inspector's own view of it — the same zoom, pages, playback, highlighted source, tables and
specimen — inside the modal, with that kind of file's controls in a side panel. Two things stay
on the inspector page only: printing, and 3D models, which show a card with **Open in inspector**.
A web link or a file mounted from a connected drive shows its own preview with a working Open or
Download.

- **Header.** The file's kind, its name (renamed in place by whoever can manage it), and its format,
  size and dimensions or duration as plain text. Star, **Download** (recorded in the person's
  download history, as from the hub), **Copy link** (the file's inspector address — it opens only
  for people who can already read the file), **Open in new tab** (the inspector), the side-panel
  toggle and Close.
- **Side panel.** The file's facts (size, dimensions or duration, format, when it was uploaded and
  by whom), the controls for that kind of file, the message it came from with **Go to message**
  (§Messaging), notes where the surface keeps them (Submissions), and the keyboard shortcuts. On a
  desktop it can be hidden, and the choice is remembered on that device.
- **More than one file.** A strip of thumbnails along the bottom, with previous and next; the arrow
  keys move between files while focus is on the header or the strip.
- **Phone.** The preview fills the screen. An **Info** button opens the side panel as a sheet from
  the bottom that a swipe down closes; zoom, fit, rotate and page controls sit on the file itself,
  and two fingers pinch and turn an image.
- **One at a time.** A file opened from inside a ticket or a submission review replaces it rather
  than covering it; closing the file returns to the ticket or review exactly as it was left,
  unsaved feedback included.
- **Format, not "verified".** The modal states the file's format; it never claims the type was
  verified, because the platform does not record whether an upload's content matched its declared
  type (flagged, Decision #162(a)). The modal carries no Report action: a file is reported from the
  files hub's row menu, its details panel or its inspector page, and an attachment through the
  message's own Report (Decision #635).

Who can open a file in the modal is exactly who can read it, as on the inspector page.

## Sitemap and Route Overview

| Category      | Path / Route              | Sub-Path                 | Description                                                                                    |
| :------------ | :------------------------ | :----------------------- | :--------------------------------------------------------------------------------------------- |
| **Auth**      | `/onboarding`             |                          | User onboarding flow — answers `308` to `/join`, where the wizard lives (IDENTITY LOW1 item 6) |
|               | `/reset`                  |                          | Reset password — answers `308` to `/forgot-password`, whose code step resets it (#448; LOW1 item 6) |
|               | `/verify`                 |                          | Account verification                                                                           |
|               | `/login`                  |                          | User login                                                                                     |
|               | `/join`                   |                          | User registration (account creation — canonical; renamed from `/register`, 2026-07-13)         |
|               | `/forgot-password`        |                          | Password recovery                                                                              |
| **Dashboard** | `/home`                   | `index`                  | **The command center** of whoever the session acts as — the person (as a freelancer or a client), a team, a business, or a 13–17 account's narrowed home (Decision #633). A single-rail page with no section lane (Decision #676), laid out since Decision #680 as a two-column bento under a spacious centred header, the same frame `/wallet` uses. At the header's top centre, one pill names who they are acting as with that account's available balance (`[avatar] Personal · £0.00`); it opens the switch between the person, their teams and their businesses, starting a team or business, and the wallet. In its top-right corner, a `···` menu (also opened by a right-click on the header) starts a new project, service or proposal, sets their availability, and opens settings, beside a Settings button. Centred below, the header greets them by name on their own clock. Their avatar and name open their profile, beside their verification crest. Under the name, one line gives their handle, Standing rung or client trust and a seller's live workload, and beside it their availability — Available now, Busy or Away, derived from their working hours and held workload, never chosen — which opens the working hours it comes from. Overview · Analytics · Activity are one tab bar that docks under the top bar as they scroll (Analytics never shown to a 13–17 account). Under the tabs, one line shows a seller's Discovery Score (Decision #675) or a buyer's setup progress with the single next step, and the full breakdown opens beside the page. The main column holds what needs them now, most urgent first, unread notifications included, each with the deadline the platform enforces: a submission's auto-approval, a claim's lapse, a report's window (only when nothing does, it says they are caught up and offers a way to find work, or for a buyer to post a brief); their four most recent live engagements with each stage's status; and a seller's proposals still awaiting a client's answer, with their proposal allowance, and open funded briefs matched to the seller's skills while they hold fewer than two live engagements (never one they already work on or have proposed to). Beside it: the sittings and discovery calls of the next 48 hours with a Join once the room opens, the drafts they have not published, their basket, and a seller's teams. An empty region says, with its own icon, what will land there. Every figure on it is in their display currency. A 13–17 account sees no money, selling or basket here. The inbox (`/notifications`) and the saved items (`/saved`) stay top-level addresses of their own, never tabs of Home; `/dashboard` stays retired — Home is the dashboard (Decision #296 (B)) |
|               | `/home`                   | `analytics`              | Real figures only, as a two-column bento (Decision #680); anything the platform does not measure yet says so in words, never a placeholder number. For a seller: net earnings over 30 days, escrow held, distinct profile viewers (shown only from three people up, so no single visit can be traced) with their listings' views, and how many inquiries became paid work; money in and out over 7 days, 30 days, 90 days or a year, each window its own address; where the earnings came from (staged projects, services, digital products) beside the 8% commission their product sales pay (finance-model.md §1.2: the same for every seller, whatever their Standing or plan); how many people viewed their profile and how many came back (views by day are not recorded yet, and the page says so); their best-performing listings; Standing's pillars; what is expected to clear next; and the search phrases that showed their listings. For a buyer: escrow, the pool, spend awaiting approval, engagements, spend over the same windows and the bench's re-hire rate. Never a 13–17 account's: it is sent to `/home` |
|               | `/home`                   | `activity`               | Everything that happened to the acting account's money, submissions and (for a team or business) membership, newest first, a page at a time, filtered by All · Escrow & payouts · Stages & submissions · Team & membership; an empty filter says what will appear there                                                                                                                       |
|               | `/become-partner`         |                          | Freelancer conversion funnel (Client/Operator → unlock freelancer suite)                       |
|               | `/businesses`             | `index`                  | Show all businesses (any adult account — Decision #230 (a))                                   |
|               | `/businesses/create`      |                          | Create a new business                                                                          |
|               | `/businesses/[businessHandle]` | `index`             | The console's **Overview** — `/home`'s command center over the business (Decision #713), addressed by the business's `@handle` ([ROUTING.md](../architecture/ROUTING.md) business rows); the Readiness Score pill until it reaches 100 (Decision #715), and the Wallet panel (its default currency's Available · In escrow · Awaiting approval · Spent, last 30 days) with Recent escrow & spend for whoever may open `finance` (Decision #248) |
|               |                           | `members`                | Members                                                                                        |
|               |                           | `projects`               | Projects the business has commissioned                                                         |
|               |                           | `finance`                | The door to the pooled Business Wallet — the balance per currency and **Open the business wallet** (the wallet is the finance UI); opens for anyone who pays into, spends from or runs the wallet (Decision #248) |
|               |                           | `spend`                  | The approval threshold, who may approve and who may add money, each member's limit (priced before it is saved), the request queue (Pending · Decided — Approve, Decline, the requester's Withdraw) and the attributable pool ledger (Decision #246) |
|               |                           | `billing`                | Invoices (with **Pay**), statement PDFs, invoicing terms, auto-funding and the balance floor (§Escrow, Wallets & Finance #4) |
|               |                           | `talent`                 | The bench — freelancers and teams the business has hired (Decision #230 (i))                    |
|               |                           | `verification`           | Retired as a module (Decision #713): **308→** `settings?view=verification`, Settings' Verification & payouts — business verification (KYB): where it stands, what is still due, what it unlocks, and the start of Stripe Connect onboarding for whoever holds the billing right (Decision #242) |
|               |                           | `settings`               | The team's Settings (Decision #713, closing #244 (d) and #261 (c)): General & identity (name, visibility), Members & access, Verification & payouts (KYB), Billing & plan and Lifecycle (archive with its blockers named, restore). It is published from Settings' own Publish (its page head, Decision #715) while draft, ownership moves from Members, archive also from the console header and the roster, and restore also from the roster |
|               |                           | `calendar`               | The business's calendar — the meetings, stage due dates and ticket deadlines of every project it has commissioned, on one grid, each as the viewer may see it on that project and linking to it; an event is answered or rescheduled as on its project, and a project's new entries are added on the project's own calendar (Decision #308). The business also keeps its own private events and reminders, tied to no project or service: every active member sees them, and only a member holding `manage_calendar` (the owner, admin and lead presets) creates, edits or deletes one; they take no guests and stay off members' personal `/calendar` (Decision #725) |
|               |                           | _other modules_          | `roles` · `invitations` · `profile` (its own lane row, Decision #715) · `analytics` · `activity` (the Overview hub's tabs are the team's, Decisions #713, #715; `standing` **308→** `analytics#home-standing`) — the rest of the kind-business module registry (`features/workspaces/core/module-registry.tsx`). A business has no `catalogue`: it shows no seller surface |
|               | `/connections`            | `index`                  | View network connections                                                                       |
|               | `/calendar`               | `index`                  | Personal agenda — the union of every engagement the account is on, over its own working hours and booked leave. The same occurrence as on `/projects/[project id]/calendar`, not a copy |
|               | `/catalogue`              | `index`                  | Seller console — the listings (cards or rows by zoom, facets, a batch bar for the selection) and the Analytics and Clients views (`?view=`). A listing is created in the `?create=` Quick-Init modal, never on a page of its own |
|               | `/catalogue/[listing slug]` | `edit`                 | One listing's workspace — the Edit tab (basics, the offer, pricing, availability for a session, the media showcase, buyer questions and a folded SEO and reach, Decision #525, with the live feed card and the publish checklist beside it), then Preview, Analytics and Clients. A Direct Deliverable is one piece of work delivered once, so its offer lists no milestones. Autosaves; the footer holds the save status, the publish gate and the lifecycle actions (Decision #304) |
|               | `/catalogue/[listing slug]/plan` | `plan`            | A Session's or Group Session's session plan (Decision #525) — how many sessions one booking holds, in order, and what each one covers, added, removed, written and dragged into order on the listing's own draft. Any other listing is sent back to its Offer section |
|               | `/catalogue/[listing slug]/questions` | `questions`  | A service's buyer questions (Decision #525) — question types dragged onto the list or pressed to add, each follow-up drawn under the question it follows. A product is sent back to its workspace |
|               | `/catalogue/[listing slug]/simulate` | `simulate`    | The owner's buyer simulation (Decision #217(j)) — the real listing page, framed by the Preview tab with no shell; every buyer action shows what would happen and nothing is booked or charged. Owner only; anyone else gets a 404 |
|               | `/messages`               | `index`                  | The inbox with no conversation open — the conversation list is the lane                        |
|               | `/messages/[conversation]` | `index`                  | The conversation's Chat. A conversation is addressed by its opaque `cht-…` slug, and `/messages/dm-<handle>` answers 303 to the conversation with that person (Decision #339, ruling N1) |
|               |                           | `files`                  | The files shared in the conversation                                                           |
|               |                           | `members`                | The conversation's members                                                                     |
|               | `/files`                  | `index`                  | Asset hub — personal/entity library + read-only mounted project & channel attachments          |
|               |                           | `[...path]`              | Folder navigation (deep-linkable; the tree, breadcrumbs and URL address the same node)         |
|               | `/saved`                  | `index`                  | Everything the account saved, starred, favourited or followed (`?tab=` · `?collection=`) — Saved & Favourites |
|               | `/settings`               | `index`                  | The Settings hub: a search over every setting, what needs your attention, the profile completeness tracker, and every section as a card (§Settings) |
|               |                           | `[section]`              | One section: account · profile · workspaces · language & region · appearance · keyboard shortcuts · notifications · messaging · scheduling & calls · billing |
|               |                           | `verification`           | Verification & payouts — identity check, payout account, business verification                 |
|               |                           | `integrations`           | Connected cloud-storage drives (Google Drive, Dropbox, Frame.io, custom S3)                    |
|               | `/teams`                  | `index`                  | Show all teams (freelancer persona only — Decision #228 (A))                                   |
|               | `/teams/create`           |                          | Create a new team                                                                              |
|               | `/teams/[teamHandle]`     | `index`                  | The console's **Overview** — `/home`'s command center over the team (Decision #713), addressed by the team's `@handle`; a uuid or wrong-case handle **308→** the handle ([ROUTING.md](../architecture/ROUTING.md) team rows, Decision #228 (B)) |
|               |                           | `profile` · `analytics` · `activity` | Profile is its own lane row (Decision #715): the public `/@handle` page in its owner layout, edited in place block by block — the mark, the name, the headline and story, the showcase; one editor per block, on the page and here — for whoever may edit the page, its tabs addressed as `?tab=`. Analytics and Activity are the Overview hub's other tabs (Decisions #713, #715): Analytics is `/home/analytics` over the team with Standing folded in (the former `standing` module **308→** `analytics#home-standing`); Activity is `/home/activity` over the team |
|               |                           | `members`                | Members                                                                                        |
|               |                           | `projects`               | Projects — the team's live engagements (each stage assignment with its assignees' Wᵢ against the stage cap, or each one's own workload cap on a stage that sets none) under its proposal allowance; `?view=proposals` the applications filed for the team, awaiting an answer ([ROUTING.md](../architecture/ROUTING.md) team rows) |
|               |                           | `payouts`                | Payouts                                                                                        |
|               |                           | `roles`                  | Roles                                                                                          |
|               |                           | `settings`               | One Settings for both kinds (Decisions #713, #715): a page head (the title; Publish while draft) over a searchable rail of sections beside one at a time — the bare address opens the first section, Needs your attention above it while anything does, General & identity (name, visibility), Members & access (links to where each is managed), Verification & payouts (the former `verification` module **308→** `?view=verification`), Billing & plan, Lifecycle (archive, what blocks it named first; restore); Publish is the page head's commit while draft (Teams C6; no header band since Decision #715) |
|               |                           | `files`                  | Files — the team's shared drive (entity-owned `files.items`)                           |
|               |                           | `calendar`               | The team's calendar — the meetings, stage due dates and ticket deadlines of every project it is delivering, on one grid, each as the viewer may see it on that project and linking to it; an event is answered or rescheduled as on its project, and a project's new entries are added on the project's own calendar (Decision #308). The team also keeps its own private events and reminders, tied to no project or service: every active member sees them, and only a member holding `manage_calendar` (the owner, admin and lead presets) creates, edits or deletes one; they take no guests and stay off members' personal `/calendar` (Decision #725) |
|               |                           | `catalogue`              | The team's listings — the services and products it sells as one seller, narrowed by status and search, for members holding `publish_listings`. A member acting as the team opens a listing's workspace and adds new ones through `/catalogue`; a member acting as themselves reads them and is offered the switch, because a listing is edited and created as the acting seller (Decision #308). Any member holding `publish_listings` edits, publishes, pauses and copies every team listing, whoever created it, and creating one needs it; deleting one (only without buyer history) is its creator's while they still hold it, or an admin's or owner's; a refusal says who may. A team listing's availability binds the team schedule's presets (Decision #500) |
|               |                           | `channels/[channel]`     | The team's chat channels — every active member is in every channel; `/channels` lands on `general` (Decision #306) |
|               |                           | _lane hubs_              | The lane groups the modules into hubs (Decision #306, superseding #228 (C)): Core operations — Overview (`overview` · `analytics` · `activity`, Decisions #713, #715) · Profile (`profile`, Decision #715) · Projects · Calendar · Files · Catalogue (team only) · Members (`members` · `invitations` · `roles`) · Wallet (`finance` · `payouts`; a business's `finance` · `spend` · `billing`) (Decision #332 folded the former Governance section in); Channels; the plain one-word labels are Decision #308; Team settings / Business settings (`settings`) in the lane footer. Every module keeps its own address |
|               | `/analytics`              | `index`                  | Performance data                                                                               |
|               | `/wallet`                 | `index`                  | **The command centre.** A balance hero (total · available · in escrow · clearing) headed by the scope carousel that switches between the viewer's wallets (chevrons, a sideways drag or the dropdown, each a `?w=` address) and carrying every money action, over a sheet of the balance breakdown, cash flow, upcoming obligations, recent transactions and payment methods. A middle-nav lane links the wallet's four pages and shows its pots and standing schedules at a glance; it carries no money action, which live in the hero on every wallet page (Decision #438). The retired deep pages `activity` **308→** `analytics`; `payouts`, `funding`, `access`, `methods` **308→** overview sections |
|               |                           | `transactions`           | The full ledger, newest first, paged, with a CSV export                                         |
|               |                           | `analytics`              | Cash flow over the window picked on the pinned range ruler, the balance breakdown, and money moved by category and by project |
|               |                           | `invoices`               | A business vault's bills due, the accruing month and past statements; listed in the lane for every wallet, and a non-business wallet is told it is not billed |
|               |                           | `[wallet id]`            | View specific wallet — addressed as `?w=scope:id` on `/wallet` (a view filter), never a path segment |
|               | `/checkout`               | `index`                  | **Step 1 — Basket & lists.** The acting principal's basket plus its named lists (a list is a named basket row, not a separate table). `/basket` **302→** here, query string preserved |
|               |                           | `details`                | **Step 2 — Delivery & billing.** Distraction-free chrome (DESIGN_SYSTEM Part D.6). Auto-skips to `payment` when the saved details are already complete; `?edit=1` forces the form open |
|               |                           | `payment`                | **Step 3 — Method & commit.** Distraction-free chrome. Bounces back to `details` when the details are incomplete, so a deep link can never reach a Pay button the server would refuse |
|               |                           | `confirmation`           | **Step 4 — Post-purchase hub.** Full chrome restored: per-item fulfilment (download · project deep link · calendar export), the invoice, the order record (`?order=`) |
|               | `/projects`               | `index`                  | The **portfolio index** — every project in every workspace the reader belongs to, filterable by status (All · Draft · Active · On hold · Completed, `?status=`), with the aggregate **stage burn** (delivered ÷ planned stages, summed across the staged projects in view). An empty portfolio's one action opens the **Quick-Init** create modal (`?create=1`). `/projects/create` **308→** here; there is no create page |
|               | `/projects/[project id]`  | `index`                  | **The engagement's Overview** — the command center for its owner and everyone working on it: what needs the viewer (submissions to review, applications to decide, stages still to price; work to deliver or revise), the brief, its inclusions & terms, the client's project files, where each stage stands, and — beside them — a participant's active submissions, claimable tasks, work and earnings, the rooms (hidden when there is only the Discussion the lane already links) and the people (Decision #163). Prices stay the owner's: a participant sees the composed brief only. `[project id]` is the project's `prj-` slug. The owner of a DRAFT is sent to `details`; somebody who is not on the engagement is sent to its public listing |
|               |                           | `details`                | **Stage 2 — the configuration workspace.** One continuous scrolling flow, not a stepper. Review authority only — the owner or an active member of the paying client business (Decision #163); anyone else is sent to the Overview. `/edit` and `/settings` redirect here |
|               |                           | `board`                  | Task/Kanban board                                                                              |
|               |                           | `finance`                | Project budget/costs                                                                           |
|               |                           | `settings`               | Project configuration                                                                          |
|               |                           | `team`                   | Project-specific members                                                                       |
|               |                           | `timeline`               | Timeline / Gantt — the stage run on a time axis (one lane per stage: scheduled window, dated tickets, dependency links). The One-Off project's board view. **Not on a Task** — 303 → the project. |
|               |                           | `calendar`               | Project dates — **not on a Task** (303 → the project)                                                                                  |
|               |                           | `discussion`             | The engagement's one primary conversation — the lane's first link on every archetype. A Task's stage room; any other engagement's project-wide room. Its tabs live beneath it (`discussion/files`, …); the room's old addresses 303 here |
|               |                           | `[channel id]/index`     | In-project channel/DM conversation (`/projects/[project id]/[channel id]`; §Unified Messaging) |
|               |                           | `[channel id]/timeline`  | One stage's Gantt — its window, then a lane per ticket (the channel header's Timeline tab, gated like Tasks; **not on a Task** — 303 → the room) |
|               |                           | `[stage id]/index`       | Specific stage view                                                                            |
|               |                           | `[stage id]/review`      | Stage approval/review                                                                          |
|               |                           | `[stage id]/files`       | Stage-specific files                                                                           |
|               |                           | `[stage id]/submissions` | Stage deliverables                                                                             |
|               | `/disputes`               | `index`                  |                                                                                                |
|               |                           | `[dispute id]`           |                                                                                                |
|               | `/admin/disputes`         |                          | **Operator dispute desk** (Decision #212) — platform operators only (`ops.admin_users`); 404 for anyone else. The live queue by status (Under review · Awaiting response · Open), oldest-due first with overdue reviews flagged; a case opens in a dialog (never its own URL) to read the Evidence Vault and rule release · refund · split, with reasons both parties read |
|               | `/legal/workspace`        | `index`                  | The IP chain-of-title workspace (signed in; moved from the bare `/legal`, which is now the public document hub — Decision #270): what a transfer record is, the latest ones, how to check one (Decision #643) |
|               |                           | `audit-packs`            | A project's agreements, invoices and transfer records in one verified bundle, the client's or a payee's, requested here, ready to download for 7 days (§Identity, Taxes & Compliance 4; Decision #646) |
|               |                           | `transfers`              | The signed transfer records the viewer is party to, issued once an escrow's money finally clears, each with its PDF and signed JSON (§Identity, Taxes & Compliance 4; Decision #643) |
| **Public**    | `/index`                  |                          | Front page (Decision #349): a guest's Explore Home (the `/explore` feed); a signed-in visitor is sent on to `/explore`|
|               | `/features`               |                          | Everything Projective does (L5, [`flows/LANDING.md`](../flows/LANDING.md) §2.5–§2.6, §4.12): an editorial chapter index — Find & hire · Run the work · Money · Trust · Coming soon — where each feature is a row with its one-line description, "Try it" (the landing's example demo, example data, no real money moves) only where a demo exists, and "Learn more" only where a help article exists; the Coming soon rows are static. After the index, the deep dives that left `/` (Decision #349): the demo stage, Payment protection, Pricing and the common questions. Off-system (`LandingShell`, Decision #280), indexable, listed in the sitemap, linked from the header, the footer and `/about` |
|               | `/about`                  |                          | The mission page (Decision #277): the shift from working alone to protected teamwork, the friction set against the model, live platform figures (money protected in escrow, stages delivered, median funding → approval, the fees — real aggregates only, each hidden below `public_metrics_min_n`, updated hourly), an interactive walkthrough of one stage's money (Fund → Prepaid escrow → Claim → In progress → Submit → Accept & release → 7-day clearing → Withdraw), the founders (once real ones are supplied; until then the band is not drawn), how it's built (no certification claims), and Start a project / Talk to sales |
|               | `/explore`                |                          | Discovery/Search                                                                               |
|               | `/pricing`                |                          | (Decision #252) Every plan by audience (Individual · Team / Agency · Business / Enterprise) over the two payment planes, in the viewer's currency, with what no plan changes (§Escrow, Wallets & Finance 7 "Public pricing") |
|               | `/contact`                |                          | **Contact intake** (Decision #276) — `?intent=` `sales` · `support` (default) · `dispute` · `security`, each a shareable link and its own form; every request gets a `CT-XXXX-XXXX` reference and reaches operators (`ops.contact_requests`, unified machine). Attachments for signed-in senders only; a signed-in dispute picks the reader's open engagement (a session goes to its Report no-show); an anonymous security report keeps no name, address or account. Works without JavaScript (`POST /api/contact`) |
|               | `/[handle]`               | `index`                  | Public profile — the **Work** section (client proof · services · completed projects · portfolio · roster) under the split hero + context bar (§The Public Profile) |
|               |                           | `experience`             | Career history · education · verified certifications (individuals only)                        |
|               |                           | `reviews`                | Verified client and peer reviews                                                               |
|               |                           | `posts`                  | Published articles and updates                                                                 |
|               |                           | `availability`           | Full-page availability calendar (no profile chrome; linked as "Full calendar" from the context bar's availability block) |
|               |                           | `edit` · `edit/availability` | **Retired** (Decision #439) — each 308s onto `/[handle]` (`edit/availability` onto its Availability block), where the owner edits in place; privacy and display switches are Settings → Profile, call terms Settings → Scheduling (§The Public Profile) |
|               |                           | _retired_                | `services` · `products` · `projects` · `portfolio` · `teams` · `businesses` · `members` · `departments` · `about` · `education` · `articles` — each 308s into its consolidated section |
|               | `/share/[slug]`           |                          | Share-link resolution. Renders the asset for a holder of the opaque slug; every dead state (missing / expired / revoked / exhausted) returns an identical 404 |
|               | `/rsvp/[token]`           |                          | A guest's invitation (Decision #391), for somebody with no account. No shell and no sign-in: the emailed link shows the invitation and takes Accept, Tentative or Decline, and joining the call takes a code sent to the invited address. Every dead state reads the same. `noindex`, `no-referrer`, `no-store`, because the path is a capability. |
|               | `/legal`                  | `index`                  | The legal hub — every legal document, in two groups, with its version in effect, its effective date and a plain-English line (Decision #270) |
|               | `/legal/verify`           |                          | The public check of a transfer record: its address and its SHA-256 in, "valid, issued <date>" or "not valid" out, never a party (Decision #530 (e), #643) |
|               | `/legal/[slug]`           | `index`                  | One legal document: `terms` · `privacy` · `cookies` · `acceptable-use` · `copyright` · `escrow-terms` · `ip-transfer-deed` · `marketplace-licence` (Decision #540). Numbered clauses, each with a plain-English summary; `?v=` reads an earlier version, `?compare=` shows what changed clause by clause. A draft until a lawyer signs it off: a visible "Draft — pending legal review" disclosure and never indexed (Decision #270) |
|               |                           | `pdf`                    | The same version as a PDF download                                                             |
|               | `/changelog`              | `index`                  | The changelog (Decision #278): every published release, newest first, ten to a page (`?page=`), filterable by category (`?category=`, repeatable — a release in ANY selected category); a dated timeline with each release's pictures in a lightbox (`?image=`); an RSS link and the changelog newsletter list |
|               |                           | `[version]`              | One release's canonical page (`/changelog/0.12.0`; `v0.12.0` redirects there) with the previous and next releases. A version that is unknown, withdrawn or dated in the future is a 404 |
|               |                           | `rss.xml`                | The changelog as RSS 2.0 (`application/rss+xml`), one item per release with its canonical URL |
|               | `/feedback`               | `index`                  | The feedback board & roadmap — suggest an idea, vote, follow it from Planned to Shipped. Ideas store unified-machine states (Under review = Backlog, visible to its author and operators until accepted; Planned · In progress · Shipped public), Decision #272. The same board opens over any page as a drawer with `?feedback=open` (`idea=` · `compose=1` · `status=` · `sort=`) |
|               | `/inspect/[file]`         |                          | The File Inspector — one stored file full-window with no app chrome, the canvas that suits its type and a details panel (§Assets & Attachments → The File Inspector). Readable by exactly who can read the file, or with `?share=` by a share-link holder; every refusal is one identical not-found page; never indexed |
|               | `/help/[...article path]` | `index`                  | The help centre (P2): the hub (search · Start here by role · the nine Topics, the ninth Calendars & integrations since Decision #700 · the FAQ · Still stuck?), `/help/<category>` and `/help/<category>/<article>` — readable, permanent slugs (Decision #274 (k)); a guessed or moved address redirects to the canonical one. Articles are platform-authored `editorial` rows; "Was this helpful?" votes are `community.help_feedback`. Search at `?q=` (an overlay; a server-rendered results list without JavaScript) |
|               | `/help/discovery-score`   | `index`                  | **How scoring & optimization work** (Decision #716): the public guide to the Discovery Score and the business Readiness Score — the earned-only principle (no plan, payment or promotion buys a point), the four phases (Account → Profile & trust → Go live → Optimization) and the 50-point bar for Explore's discovery rails, the point breakdowns for a person (`#personal`), a team (`#teams`) and a business (`#businesses`), and the habits that keep a score high: a complete showcase, accurate availability, quick replies and clean stage delivery. Every score modal's footer links here, in a new tab. A static page ahead of the help catch-all, so `discovery-score` is never a help category's slug; in the sitemap, not in the help search |
|               | `/view/[entity]`          | `index`                  | Public entity viewer — the evaluation & purchase surface. One page, six bodies (Pipeline · One-Off · Session · Cohort · Digital Product · Project) resolved from the listing's delivery model. The transaction lives in the contextual lane, never a third column (§The Entity View; DESIGN_SYSTEM §D.7–§D.8) |
|               |                           | `schedule`               | Bookable availability leaf for Session / Group-Session archetypes — fills the content region itself (no lane) |
|               | `/articles`               | `index`                  | Projective's own articles (Decision #271): a lead story, two features and the rest, filtered by topic (`?topic=`, repeatable, any of) and paged (`?page=`) |
|               | `/articles/[slug]`        |                          | One Projective article on the shared document reader — its one canonical address, a readable slug that never changes. Member posts stay at `/view` and `/[handle]/posts` (Decision #271) |
|               | `/sitemap.xml`            |                          | Every public page a search engine should index (Decisions #279, #452), as an index of files: the home page, the features index, Explore, About, Contact, Feedback, the help centre (hub, the scoring guide, categories, articles), the changelog and its releases, Projective's articles, a legal document only once a lawyer has reviewed it, every published service, product and member post (at `/view/…`), and every public person, team and business profile. Never a draft, paused or archived listing, a project brief, or anything an unlisted or private account holds — so never a 13–17 account's |
|               | `/robots.txt`             |                          | What crawlers may fetch (Decision #279): never the signed-in app, the API or a page's `?feedback=open` drawer; names the sitemap |
|               | `/[handle]/view/[item]`   | `index` / `schedule`     | Profile-scoped twin of the above; identical body, back-links scoped to the profile              |

---

## Tech Stack

Projective is engineered for maximum performance, type-safety, and developer velocity. The following
stack has been selected to support our high-trust financial architecture and modular "Virtual
Agency" logic.

| Layer            | Choice                    | Rationale                                                                                                             |
| :--------------- | :------------------------ | :-------------------------------------------------------------------------------------------------------------------- |
| **Runtime**      | **Deno 2.x**              | Secure-by-default, native TypeScript support, and zero-config workspace management.                                   |
| **Framework**    | **Fresh 2.x**             | **Islands Architecture** ensures zero-JS by default for public pages with selective hydration for complex dashboards. |
| **Language**     | **TypeScript**            | Strict typing is non-negotiable for our $W_i$ (Workload Intensity) math and financial ledger integrity.               |
| **Database**     | **Supabase (PostgreSQL)** | Relational integrity for Escrow/Wallets, combined with built-in **Row Level Security (RLS)** and Realtime.            |
| **Architecture** | **Modular Monolith**      | Physical integration with logical isolation allows for shared types and simplified deployment.                        |
| **API Strategy** | **Integrated Handlers**   | Deno Handlers within Fresh routes allow for "Thin Controllers" to call "Fat Services" with zero network latency.      |
| **Styling**      | **Pure CSS + BEM**        | Native CSS nesting and variables ensure high performance without the build-step overhead of CSS-in-JS.                |

### Architectural Strategy: The Modular Monolith

To avoid the complexity of microservices while maintaining clean boundaries, Projective utilizes
**Deno Workspaces**.

- **App Layer (`/apps/web`):** Handles routing, UI Islands, and API Request/Response parsing.
- **Logic Layer (`/packages/backend`):** Contains the "Source of Truth" for business logic
  (Services).
- **Type Layer (`/packages/types`):** Centralized Zod schemas and TypeScript interfaces shared
  across all workspaces to prevent drift.

---

## Libraries

Projective operates on a "Performance-First" philosophy. To maintain the leanest possible hydration
profile in our Fresh Islands, we prioritize **In-House Built Components** over generic, bloated UI
libraries. This ensures complete control over the DOM, CSS-BEM adherence, and optimal performance
for complex data-heavy views.

### 1. The Core UI Library (`@projective/ui`)

The following components are built from scratch using Preact/Signals, ensuring zero unnecessary
dependencies and full themeability:

- **Navigation & Layout:** Splitters, Steppers, Accordions, Cards, Skeletons.
- **Form Controls:** Buttons, Inputs, Time Pickers, Custom Date Pickers.
- **Feedback:** Toasts, Progress Bars, Tooltips.
- **Data Display:** Virtualized & Infinite Scrolling Tables, Grid Views, Lists.
- **File Management:** Drag & Drop File Pickers with chunked upload support.

### 2. Specialized Third-Party Integrations

While we favor in-house logic, we utilize industry-standard primitives for specialized,
high-complexity tasks, wrapped in our own **Islands Architecture** boundaries:

- **Rich Text Editing:** Powered by **Quill.js**. Wrapped to ensure proper lifecycle management
  within Preact.
- **Data Visualization:** **Tiered rendering** (resolved 2026-07-12 — see root `CLAUDE.md` "Resolved
  Decisions"):
  - **D3.js** owns scales, geometry, and path math, and renders **low-density charts as SVG**
    (crisp, stylable, accessible).
  - **Canvas2D** renders **mid-density** charts to avoid DOM bloat.
  - **PIXI.js (WebGL)** renders the **high-density "stage"** (Gantt timelines, pipeline flows, 10k+
    entities at 60 FPS), fed by the Rust/WASM geometry engine.
  - The renderer is selected automatically by a performance metric (entity count + measured frame
    budget). This supersedes the earlier "strictly Canvas-over-SVG" wording.
- **Drag & Drop:** Custom wrappers around native browser APIs to support Kanban ticket movement
  without the overhead of heavy external libraries.

### 3. Hooks & Utility Wrappers

Consistency across the monorepo is maintained through a robust layer of custom hooks located in
`@projective/shared/hooks`:

- **State Persistence:** `useLocalStorage` / `useSessionStorage` for persistent UI states.
- **Intersection Logic:** `useIntersectionObserver` for infinite scroll and lazy-loading components.
- **Financial Math:** `useWorkloadIntensity` for real-time $W_i$ calculations in the UI.
- **Presence:** there is no real-time presence hook. `usePresence` (`@projective/ui/overlay`) is an
  overlay's mount-and-exit helper, not a collaboration signal (Decision #339 (k)). Messages reach an
  open page through the chat's long-poll (§Messaging 2.E, "Live messages"; Decision #339 ruling N2).

### 4. Charting & Visualization Suite

Our charting library handles the visualization of complex timelines and financial data. All charts
are encapsulated in specialized Islands:

- **Gantt Charts:** Custom D3 + Canvas implementation for One-Off project timelines.
- **Pie/Donut Charts:** Business expenditure and budget burn-down.
- **Line/Area Graphs:** Velocity tracking and revenue projections over time.
- **Kanban Connectors:** Visual logic for "Chain Reaction" escrow locks in Pipelines (the rule itself:
  §Escrow, Wallets & Finance #2, Decision #210).

---

## Directory & Project Structure

Projective follows a Domain-Driven Design (DDD) approach within a Deno 2.x Workspace monorepo. This
structure ensures that features are encapsulated, logic is shared efficiently via local packages,
and the Fresh 2.x (Vite-based) routing remains thin and performant.

### The Unified Internal Structure (features, packages, sub-packages)

Every **feature**, **package**, and **sub-package** organizes its files into the same seven folders.
This is a template, not a mandate to create empty directories — populate the folders a unit actually
needs; the menu is fixed so any unit is navigable the same way.

| Folder        | Holds                                                       |
| :------------ | :---------------------------------------------------------- |
| `components/` | Preact components (Pure CSS + BEM, token-only, zero/low JS) |
| `islands/`    | Hydrated, interactive components (`*.island.tsx`)           |
| `styles/`     | Component-specific BEM CSS                                  |
| `hooks/`      | Custom Preact hooks                                         |
| `wrappers/`   | HOCs / provider wrappers                                    |
| `types/`      | TS interfaces / Zod schemas                                 |
| `core/`       | Critical logic & helpers                                    |

### 1. Shared Packages (`/packages/*`)

```text
packages/[package]/
├── components/ islands/ styles/ hooks/ wrappers/ types/ core/   # (populate as needed)
├── [sub-package]/      # multi-export taxonomy — mirrors the same 7-folder shape internally
│   ├── components/ styles/ types/ … + mod.ts
├── deno.json           # package config + multi-export sub-paths
└── mod.ts              # entry barrel
```

Package-wide shared helpers/types live at the **package-level** `core/`/`types/`; a sub-package
(e.g. `@projective/ui/layout`) imports those and adds its own `components/`, `styles/`, etc. (See
`packages/ui/` for the reference implementation: package `core/`+`types/`, sub-packages `layout/`
and `system/`.)

### 2. Feature-Based Application Structure (`/apps/web/features/`)

To keep `/routes` thin, a "Feature Folder" pattern hosts the fat controllers; `routes/` re-exports
them. Features use the same seven folders and **may add** `routes/` (fat page components) and
`services/` (feature-specific API/logic) for this pattern.

```text
apps/web/features/[feature-group]/[sub-feature]/
├── components/ islands/ styles/ hooks/ wrappers/ types/ core/   # the unified seven
├── routes/             # (feature-only) "fat" page components
└── services/           # (feature-only) API callers / logic
```

### 3. Fresh 2.x Vite Configuration

We utilise the Fresh Vite plugin to customize the crawling behavior of our monorepo. This allows us
to treat local feature directories as sources for islands and routes, maintaining strict separation
of concerns.

```ts
/*
 * apps/web/vite.config.ts
 * Configures the Fresh 2.x Vite environment for Projective.
 */
import { defineConfig } from "vite";
import fresh from "@fresh/vite";

export default defineConfig({
	plugins: [
		fresh({
			serverEntry: "./main.ts",
			clientEntry: "./client.ts",
			// Define centralized directories for standard Fresh behavior
			islandsDir: "./islands",
			routeDir: "./routes",
			staticDir: ["static", "generated"],
			// Allow Fresh to discover islands within the features/ directory
			islandSpecifiers: [
				"./features/**/islands/*.island.tsx",
				"@projective/ui/*.island.tsx",
			],
			// Ignore folders to prevent route collisions during crawling
			ignore: [/[\\/]internal[\\/]/],
		}),
	],
});
```

### 4. Path Alias Strategy

To maintain the Strict Import Strategy, the deno.json at the root maps all workspaces. This
eliminates relative path nesting (e.g., ../../../) and ensures the UI and Backend packages are
easily accessible.

- @server/services/* -> ./packages/backend/services/*
- @projective/ui -> ./packages/ui/mod.ts
- @projective/types -> ./packages/types/mod.ts
- @features/* -> ./apps/web/features/*

---

## Visual Identity

The Projective brand is built on a "Calm Tech" aesthetic, utilizing a teal-primary palette that
invokes trust and clarity.

**Off-system surfaces:** `/features` runs under the scoped `lp-` exemption (Decision #280; `/` left
it when it became the Explore Home, Decision #349); its direction, tokens, copy and claims table live
in [`flows/LANDING.md`](../flows/LANDING.md).

#### Logo Specifications

- **Brand Teal:** #288690
- **Brand White:** #FFFFFF
- **Aspect Ratio 1:1:** Icon-only (Favicons, Profile Placeholders).
- **Aspect Ratio 7:2:** Wordmark (Primary Header Navigation). The wordmark is "Projective" drawn as
  outlines, never live text, in a calm medium weight (never bold): Poppins at 550, its i/j dots the
  mark's bowl in miniature and one shear cut shared by `t` and `r`. The word takes the surrounding
  ink in light, dark and high contrast; the mark beside it is unchanged (Decision #668).

### Color Palette (Semantic Mapping)

While implementation utilizes HSL for dynamic delta-shifting (hover/active states), the following
Hex values define the base visual target.

#### 1. Base Surfaces (Light Mode)

- **Primary Background (#FAFAFA):** Used for the main body background to reduce eye strain.
- **Surface Layer (#FFFFFF):** Used for Cards, Headers, and Sidebar elements to create elevation.
- **Primary Teal (#288690):** Brand primary (Button Interaction Matrix tier 3) — major navigation
  active states and core workflow commits (DESIGN_SYSTEM §B.8.1, §B.4.2).
- **Success (#268C66):** Used for "Complete" status and approved submissions.
- **Warning (#D98216):** Used for "In Progress" status and time-sensitive alerts. _(Drift: the
  engine's warning seed is #F19C13 — #ca8100 light, #ed990d dark. #D98216 seeded the old amber
  accent until Decision #424 retired it. Pending a ruling, Decision #157 (c).)_
- **Danger (#D94141):** Used for "Incomplete" status, errors, and no-show claims.
- **Conversion Accent — monochrome (#191C1D fill, white ink):** Terminal financial / conversion
  commits only — a commit inside a financial or conversion flow, or the act that starts one: every
  checkout commit (Pay / Place Order), a listing's Buy now / Book / Reserve and its dialogs'
  Continue to checkout, Fund Escrow (DESIGN_SYSTEM §B.8.1 tier 1; its scope ruled, #337 E3 D-13).
  It is the page's own ink inverted — never a hue, so a commit can never be mistaken for a warning
  or a delete (Decision #424, replacing Accent Amber). The profile's Hire is teal by owner direction
  (Decision #183).

#### 2. Typography & Contrast

- **Text Main (#1A1A1A):** High contrast for primary body and headings.
- **Text Secondary (#666666):** Used for labels, descriptions, and muted info.
- **Text Disabled (#B3B3B3):** Non-interactive or pending elements.
- **Border Subtle (#E6E6E6):** Low-contrast dividers and component outlines.

#### 3. Dark Mode Targets

- **Background (#1A1A1A):** Deep neutral for the main canvas.
- **Surface Layer (#212121):** Elevated cards and navigation bars.
- **Text Main (#FFFFFF):** Maximum readability for dark backgrounds.
- **Text Secondary (#B3B3B3):** Muted contrast for secondary information.
- **Conversion Accent (#E0E3E3 fill, near-black ink):** The accent in dark mode — the inversion
  flips with the theme (DESIGN_SYSTEM §A.1.2, Decision #424).\

### Geometry & Elevation

Projective prioritizes soft, rounded geometry to maintain a friendly, professional interface.

#### Border Radius Hierarchy

- **X-Small (4px):** Checkboxes, small badges, and internal task indicators.
- **Small (6px):** Standard buttons and input fields.
- **Base (8px):** The standard "Projective Rounding"—used for most cards and dropdowns.
- **Large (12px):** Project stage containers and large modal overlays.
- **X-Large (16px):** Primary dashboard widgets and major layout containers.

#### Shadows & Depth

- **Elevation Low:** `0 2px 4px rgba(0,0,0,0.05)` — Used for standard cards to provide a subtle
  "lift."
- **Elevation Medium:** `0 4px 12px rgba(0,0,0,0.1)` — Used for hover states and sidebar headers.
- **Elevation High:** `0 8px 24px rgba(0,0,0,0.15)` — Reserved for Modals and active Popovers.\

### Interaction & Motion

Animations must be purposeful and subtle. Avoid "Cascading" or "Bounce" effects.

#### Transitions

- **Fast (150ms):** Hover states for buttons and icons.
- **Medium (250ms):** Sidebar expansion/retraction and modal entry.
- **Slow (350ms):** Theme switching and complex layout shifts (Gantt transitions).

#### Interaction Cues

- **Hover Delta:** Surfaces should lighten (Dark Mode) or darken (Light Mode) by approximately 8% on
  hover.
- **Active Delta:** Surfaces should shift by 12% on click to provide tactile feedback.
- **Focus Ring:** A 3px semi-transparent teal glow (#28869066) must be applied to all focusable
  elements for accessibility.
- **Ripples:** Applied to primary buttons only. Use a low-opacity white/teal overlay that expands
  and fades within 350ms.\

### Component Sizing

- **Header Height (48px):** Fixed height for Guest and User headers.
- **Sidebar Width (64px / 224px):** Collapsed (Icon-only) vs. Expanded (Full Label) states.
- **Input Height (40px):** Standardized vertical height for all form controls.\

### Composition rules (the anti-decoration contract)

Three rules govern how a page is assembled, and each exists because its violation was found shipping.
The enforceable detail lives in [`DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md); they are
stated here because they are product positioning, not styling preference — Projective is a surface
people trust with money, and visual noise reads as a lack of rigour.

- **No card-in-card.** Static content — prose, stage breakdowns, scope lists, specification ledgers —
  is never wrapped in a box, and boxes never nest. Separation is spacing first, then a solid tonal
  step, then at most one hairline (§B.4, §B.9.7).
- **No tagification.** A pill or chip means "you can act on this." Categories, skills, formats,
  turnarounds and timestamps are not actionable, so they render as muted inline text separated by
  middots. Containment is reserved for controls, lifecycle statuses, required disclosures and counts
  (§B.11).
- **Hierarchy before weight.** Four typographic registers — display, section header, body, meta —
  each moving size, case and tracking together. A title is `500`, never `700`+; two adjacent elements
  at `600`+ is a hierarchy failure (§A.4).

### Accessibility Compliance

- **Scaling:** All font sizes and spacing must be defined in `rem` units to support browser zoom and
  user-defined font size increases.
- **Contrast:** The primary Teal (#288690) must be checked against Backgrounds to ensure a minimum
  4.5:1 ratio for readable text.
- **Motion Reduction:** All transitions and ripple effects must respect the `prefers-reduced-motion`
  media query by jumping directly to the final state.
