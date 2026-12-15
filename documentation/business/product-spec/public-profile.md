# The public profile

The entity's editorial front page.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## The Public Profile — the entity's editorial front page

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
