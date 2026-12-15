# Freelancers and teams

Individuals, teams, roles and how a team is formed and paid.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Freelancers & Teams

Projective treats individuals and groups with the same level of architectural flexibility. Whether
you are a solo consultant or a global collective, the platform provides the infrastructure to manage
work, money, and time without the administrative overhead of traditional agency registration.

#### The "Virtual Agency" Concept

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
  [`finance-model.md` §5](../finance-model/fees-and-exits.md#5-team-payouts-per-stage-smart-splits) (Decisions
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

#### Role-Based Access Control (RBAC)

A Team member's authority is a **role** plus per-member overrides, resolved to workspace
**capabilities** (the role's, plus what was granted, minus what was revoked), and every team write is
checked against a capability, never against a role's name. The preset roles are **Owner · Admin ·
Lead · Member**. What each preset holds, how they rank, and which capabilities a Team can hold at all
are the database's, in
[`database/org/Functions.md` §6](../../database/org/Functions.md#6--the-permission-engines-sql-twin)
(Decisions #228, #250). A Team adds **custom roles** on top of a preset. The role editor offers
ready-made **role templates**, kept as data; the first is **Contributor**, a one-click custom role
based on Member (Decision #250 (a)). Today it carries the team Member preset's capabilities under
its own name and summary; whether it should add a grant is open (Decision #264 FLAG (a)).
Contributor is a template, not a fifth preset. Who may use the Teams workspace at all is the
freelancer-only rule above (Decision #228 (A)).

#### Resource Allocation Logic

Teams have total flexibility in how they deploy their talent across a Pipeline or One-Off project:

- **Solo-Stage:** One member is dedicated to a single project.
- **Sequential Handover:** Member A handles the "Design" stage; Member B handles "Development."
- **Collaborative Stage:** Multiple members assigned to a single "Stage Ticket" to work in parallel.

### Work Management Tools

Both Solo Freelancers and Teams have access to "Meta-Management" tools to handle their internal
throughput.

#### The Global Workload Kanban — **Planned** (Decision #338, ruling P3)

Users can track their entire business lifecycle through a customizable Global Kanban. This board
aggregates data from all active projects and proposals. When it is built it is a read-only board
over the same Workload Intensity sums the claim check uses:

- **Proposals Sent:** Track open bids and active negotiations.
- **Ready:** Projects/Stages where Escrow is locked and work can begin.
- **In-Progress:** Active tickets currently being worked on.
- **Complete:** Finalized work awaiting its review window and payout.

#### The "Board" Tab (Stage-Level)

Inside every Project Stage, next to the "Chat" and "Files" tabs, is the **Board**.

- This is a granular, internal Kanban specifically for that stage.
- **Purpose:** To break down a "Deliverable-Based" stage into micro-tasks (e.g., "Initial Sketch,"
  "Color Pass," "Exporting").
- **Client Visibility:** Clients can see the progress of the Board to maintain transparency without
  needing to interrupt via chat.

### Sessions & Scheduling

Projective’s Session engine functions as a high-integrity calendar, similar to enterprise tools like
MS Teams or Google Calendar, but with integrated financial protection.

#### The Proactive Calendar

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

#### Cancellation & Escrow Protection

- **Freelancer Cancellation:** If a Freelancer cancels a session, the system triggers an **Immediate
  Full Refund** of the escrowed amount to the attendee(s).
- **Attendee Protection:** If an attendee cancels more than 24 hours in advance, they are refunded.
  Within the 24-hour window, the Escrow is forfeited to the Freelancer to compensate for the lost
  time slot. The reschedule window and the late-booking grace are in §Stage Formats 2C.
