# Messaging, collaboration and connections

Conversations, channels, calls, connections and sharing.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Messaging, Collaboration & Connections

Projective provides a multi-layered communication suite designed to facilitate high-velocity
collaboration while protecting the integrity of the marketplace.

### 1. Platform Integrity & Monitoring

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

#### A. The leakage-prevention pipeline (Decision #147)

Contact and payment leakage is caught by three tiers. Each has one job, and only the database tier
is authoritative: the other two may add checks but can never relax what the database enforces.

| Tier | Where it runs | When | What it does | Status |
| :-- | :-- | :-- | :-- | :-- |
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

#### B. Public surfaces are never unlocked (Decision #147)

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
| :-- | :-- |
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

#### C. Content safety & moderation — the Two-Zone model (Decision #148)

Content is moderated by **where it is seen**, not by what it is. Two zones, two regimes:

| | **Public Glass Front** | **Private Collaborative Workspace** |
| :-- | :-- | :-- |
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

#### D. Blocking between two people (Decision #749)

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

### 2. Channel Architecture
(Decision #629).

### 2. Channel Architecture

Communication is partitioned into specific channels to ensure that the right people have the right
context without "ping fatigue."

#### A. Stage Channels (Operational)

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

#### B. General Channel (Strategic)

- **Scope:** Project-wide.
- **Participants:** Everyone associated with the project (Client, Business members, and all
  Freelancers across all stages).
- **Purpose:** High-level announcements, project milestones, and general coordination.

#### C. Team Channels (Private - Freelancer Side)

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

#### D. Business Channels (Private - Client Side)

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

#### E. Direct & Group Conversations (the global inbox)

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

### 3. Technical Implementation: The "Handover" State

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

### Notifications — what we tell you, and what you can turn off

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
[`database/comms/`](../../database/comms/Tables.md) · `SYSTEM_ARCHITECTURE.md` §The Notification
Engine._

### Project lane activity marks — what changed since you last looked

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
