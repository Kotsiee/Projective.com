# Backend services: messaging, leakage prevention and moderation

Messaging, the contact and payment masks, and the Two-Zone content model.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Messaging services

The global inbox (`/messages`) is a READ-heavy implementation of the contract: `MessagingService`
(client) → `/api/messaging/{conversations,conversation,messages,contacts,settings}` (thin) →
`services/messaging/MessagingBackendService.ts` (fat) → `ServiceResult<T>`. Cross-boundary shapes —
the conversation list / detail / contact-picker / settings projections — are the Zod SSOT at
**`@projective/types/messaging`**; message BODIES reuse `@projective/types/projects`'
`MessagePage`/`ChatMessage` because a project channel and the inbox are one thread, **unified by
`chatId`** (`PRODUCT_SPEC.md` §Unified Messaging) — so the fixtures derive the `dm-{handle}`
conversation ids to match the project DM ids. Stub-first behind **`MESSAGING_BACKEND_LIVE`**
(default off), gated by `isMessagingBackendLive()`; the live path (the RLS-scoped `comms` tables
`dm_threads` / `dm_messages` and `project_channels` / `project_messages`, #339 (k)) slots in behind
that guard with zero shape churn. Full feature detail (the floating pop-out chat with navigation
memory, the role-specific advanced filters, the profile quick-message popover, the `messagingRole`
dev-context axis) is logged in the root `CLAUDE.md` §8 Decision #49.

**Conversation writes and the ranked picker (Decision #102).** The inbox's two writes — starting a
conversation (`POST /api/messaging/conversations`, one pick → the pair's DM, several or a named
pick → a group, with an optional opening message posted in the same act) and adding members
(`POST /api/messaging/conversations/members`, a DM with a third person becomes a group) — go
through `ContactsService` (client) → the thin routes → `MessagingBackendService.{createConversation,
addMembers}` (fat). On the live path every write is a `SECURITY DEFINER` RPC
(`comms.get_or_create_dm_thread` · `comms.create_group_thread` · `comms.add_dm_thread_members`):
`comms.dm_threads`/`dm_participants` carry NO client `INSERT` policy on purpose, so the membership
decision is made in one place and the thread's uuid is the id every `/messages` route addresses. On
the stub path a per-process **conversation store** (`services/messaging/conversation-store.ts`, the
sibling of the message write store) holds created rows, which the fixture summary lookup consults
FIRST so a created group resolves through detail, messages and send exactly as a live one. The
people picker (`GET /api/messaging/suggestions`) is **ranked by relationship, then recency** — the
rule lives ONCE in the SSOT (`@projective/types/messaging` `deriveContactRank`) and both branches
feed it EVIDENCE: the live path from `org.*_members`, `org.profile_follows` (both directions),
`projects.projects`/`project_participants` and the viewer's threads; the stub from the same casts
the rest of the app renders. The same ranked read (`useContactSearch`) feeds the messaging picker
(`ContactList`), the platform-wide **share surface**'s "Send to…" picker (`ShareContactGrid`, the
ranked read as cards a press chooses; Send then opens or reopens each person's own DM through
`POST /api/messaging/conversations`, whose DM insert masks a note's PII like any message —
Decision #406; one `ShareHost` island per shell, driven by the `share-request` bridge, opening as a
popover anchored to the Share button that asked or as a modal from a menu, Decision #405) and the
**Invite modal**'s suggestions (`InviteBar`, Decision #318),
so "send this to somebody", "invite somebody" and "start a conversation" cannot disagree about who
comes first.

**Sending a message, and the profile-side Hire (Decision #103).** The inbox's send is
`SendConversationMessageSchema` (`@projective/types/messaging/send.ts`, one field apart from the
project send: a conversation is addressed by its own id) → `POST /api/messaging/messages/send` (thin)
→ `MessagingBackendService.sendMessage` (fat) → `{ message: ChatMessage }`. The shared `ChatComposer`
posts here in its `conversation` scope and announces the SERVER's row on `MESSAGE_SENT_EVENT`, so the
profile's floating messenger, the pop-out chat and `/messages/[conversationId]` all send through one
door and every feed on the page appends what was actually stored. Live, the thread is resolved (a
`comms.dm_threads` uuid verbatim; a unified `dm-{handle}` through `org.users_public` +
`comms.get_or_create_dm_thread`, so a first message CREATES the conversation in the same act) and the
row is inserted under the new `send_dm_messages_if_participant` policy (`00002012`, `sender_user_id`
pinned to `auth.uid()`); on the stub path a per-process **message write store**
(`services/messaging/write-store.ts`) folds sent rows onto the latest page, and a first message to a
synthesised `dm-{handle}` is remembered in the conversation store so it joins the inbox list. The
global messenger itself is the existing `ChatPopoutHost` (sessionStorage-persisted), now mounted by
EVERY authenticated layout and docked into the bottom-end corner for a profile-started conversation.
The profile-side **Hire** is a projects read+write: `GET /api/projects/hire?projectId=` composes
`HireBrief` (`@projective/types/projects/hire.ts`, built by the pure `buildHireBrief` from the owner's
`ProjectSetup` + the `MemberRosterPage`, with the pricing model DERIVED from the engagement's shape:
pipeline → per-ticket per stage, multi-stage one-off → per stage, single-stage one-off → one task
price) and `POST /api/projects/hire` validates a `HireInvitation` against that brief through the SAME
`hireInvitationRefusal` the modal gates its Send with. Persistence is the per-process store on both
sides of the gate, deliberately: `projects.project_invitations` addresses an invitee by email (which
the inviter cannot resolve for another user under RLS) and carries neither the compensation nor the
message, so a live insert would record a success the row does not describe — flagged for a schema
decision rather than papered over.

**Copies and link shares (Decision #401).** Both send schemas, and `CreateConversationSchema`'s
opening message, carry `attachmentIds` (copies) and `linkedFileIds` (the sender's own files shared as
a link), at most 20 together and none in both (`sendFilesAgree`). Before the message is written,
`files/link-shares.ts` checks every link share under the sender's JWT (an upload in their own personal
library, never a team's, a project room's, a mount or a saved web link; else `422` on `linkedFileIds`)
and raises a private one to `restricted`; the rows then land in `comms.message_attachments` with
`mode = 'link'`, and the loader hands `MessageAttachment.mode` and `sizeBytes` to the bubble, which
draws a link share as a `FileLinkCard`. `/inspect/fil-…` and `/share/{slug}` links in a body unfurl
into the same card through `POST /api/links/preview` (`LinkPreview` kind `file`, read under the
reader's own access).

**Formatting and replies.** Both send schemas — `SendProjectMessageSchema`
(`@projective/types/projects/messages.ts`) and `SendConversationMessageSchema` — carry, besides
`text` · `attachmentIds` · `audio`, two optional fields that default to "plain, not a reply":
`delta`, the body's inline formatting (Bold · Italic · Underline · Strikethrough) as a normalised
Quill Delta (`MessageDeltaSchema`, `@projective/types/projects/message-rich.ts`), and `replyToId`, the
message this one answers. A Delta must spell `text` exactly (`sendDeltaAgrees`, a schema refine) —
it is never a second source of words. Both tables store the plain body in `body` (which search,
previews and the PII mask keep reading) and the Delta in `body_delta`, with the reply as a
self-referencing `reply_to_id` (`00000016`); `ChatMessage` gains `delta` and `replyTo` (a
`MessageReply` quote: sender, `isOwn`, a one-line excerpt, a `media` label, `available`). Three rules
hold on every path: (1) a READ shows a Delta only when it spells the body being shown
(`messageDeltaFor`), so a clamped or PII-masked body renders plain — the mask triggers also null
`body_delta` when they rewrite; (2) a reply's original must sit in the reply's own channel / thread —
refused as `422` on `replyToId` with "That message can't be replied to here." by the fat services'
pre-check (`services/projects/message-replies.ts#replyRefusal`) and, as the backstop, by
`comms.tg_guard_message_reply` / `tg_guard_dm_message_reply`, whose raise `refusalFrom` maps onto the
same refusal; (3) a deleted or unreadable original renders as an `available: false` quote rather
than disappearing. The live writes map their echo from the STORED row, so the sender sees the masked
body exactly as everyone else will. On the stub path the original is looked up in the conversation's
whole fixture history plus the viewer's own sent overlay, under the same refusal.

**Inbox folders, hiring requests and the context panel (Decision #128).** A conversation's folder
(`primary` · `requests` · `archived`) is the VIEWER's: it lives on `comms.dm_participants`, and every
read projects it as `ConversationSummary.folder` (with `archived` derived from it). The lane
partitions the loaded set by folder client-side; a move is optimistic (`folder-moves.ts`) and
confirmed by `MessagingBackendService.setFolder` → `comms.set_dm_inbox_folder`. A hiring request's
message — an invitation's intro, an application's cover note — is posted by the PROJECTS service
after the request is recorded, through `MessagingBackendService.requestMessage` →
`comms.send_request_message` (live) or the stub `sendMessage` (fixtures); the folder routing and the
reply promotion are database rules (`comms.fn_promote_thread_on_reply`), mirrored for the stub by
`folderAfterSend` / `requestRouting` and a per-process folder store. The context panel reads
`MessagingBackendService.context` → `projects.get_engagement_context`, and `context-model.ts`
DERIVES the actions server-side, so a control renders only when its write would be accepted. The
stub corpus is frozen at one instant (`CORPUS_NOW`), and everything the stub dates — labels, request
expiry, the protected-phase check — reads that clock rather than `Date.now()`. A live `dm-{handle}`
with no thread yet resolves to a VIRTUAL conversation (an empty page), never a minted thread.

**Links in messages (Decision #128).** `POST /api/links/preview` → `LinkPreviewBackendService`: an
INTERNAL link (the serving origin, `APP_URL`, or a canonical product host) becomes a card read
through the service that owns it, under the reader's identity (`ProfileBackendService`,
`ProjectBackendService`, `ExploreBackendService`); an EXTERNAL one gets the link-scan verdict and,
only when `safe`, the page's title, description and re-hosted icon (an `unscannable` link gets Google's re-hosted icon alone, Decision #682 (a)). Signed-in readers only, 30 per
minute, cards cached 60 s per reader. The browser batches every bubble's links into one request
(`features/links/core/link-previews.ts`) and routes any external link whose verdict is not `safe`
— including one not yet answered — through `/exit` (`exitHref`), whose verdict comes from
`LinkPreviewBackendService.exitCheck`: a signed-in visit scans (rate-limited), a guest only ever
sees a remembered verdict plus the URL's own shape, so the page is never an anonymous fetch proxy.

## Contact & financial leakage prevention (Decision #147)

The protected-phase contact filter (`PRODUCT_SPEC.md` §Messaging 1 "Platform Integrity" and §3 "The
Handover State") is a three-tier, edge-to-database pipeline. **Tier 2 is the authority**; Tiers 1
and 3 may add detection but never relax it. For contact details none of the three runs once
`projects.handover_unlocked_at` is set. Financial details (`PII_FINANCIAL_CATEGORIES`: payment links
and handles, crypto, IBANs, bank details, cards) are refused by Tier 1 and masked by Tier 2 in every
phase (Decision #683).

```text
send ─▶ Tier 1  in-process pre-filter (fat service, sync, <2 ms) ──refuse──▶ 422 to the composer
          │ pass
          ▼
        Tier 2  BEFORE INSERT trigger → comms.mask_pii (authoritative) ──▶ row stored, pii_masked
          │ after commit, candidates only
          ▼
        Tier 3  self-hosted Presidio (async worker) ──▶ review queue → Consequences ladder
```

**Tier 1 — in-process pre-filter (shipped, T&S P1d).** `packages/types/comms/pii-detect.ts`
(`detectPii`), run by `packages/backend/services/messaging/send-screen.ts` inside the one send door
(`MessagingBackendService.sendMessage`, both stores) and before a hiring request's intro is recorded
(`ProjectBackendService.hire` / `apply`, whose text `comms.send_request_message` posts), in the same
Deno process — no network hop, well under 2 ms. Pipeline: (1) the shared categoriser
(`packages/types/comms/pii.ts`), which `comms.mask_pii` runs too: NFKC, format characters (`p{Cf}`)
stripped, Arabic-Indic digits and a vendored confusables subset folded (Cyrillic `а` → `a` inside a
token that carries ASCII), `at` / `dot` spellings collapsed, then emails, payment links, messaging /
social / booking / other-marketplace links, a handle beside its platform's name, `$cashtags`, crypto
addresses, IBANs (mod-97), cards (Luhn on 13–19 digits, so a long reference is not one) and phones of
9–15 digits (an ISO date, an IP, an amount or a range is not one); (2) every link (`segmentLinks`) and
bare domain resolved to its registrable domain with `tldts` (pinned exactly) and matched against the
same host lists. Only on a hit does the screen ask the database whether the conversation is protected
(`comms.fn_send_is_protected`, the predicate the mask triggers read; the phase is never derived in
TypeScript). Inside the phase the send is refused as `422` naming the categories in plain words, shown
in the composer's own error slot, nothing is stored, and the refusal is counted
(`ops.fn_count_refusal` → `ops.refusal_counts`: person, UTC day, surface, category; never the text;
ruling T4). Tier 1 fails open: a failed phase lookup lets the insert proceed, where Tier 2 masks. Every
category Tier 1 refuses is a Tier 2 category: one corpus (`pii.fixtures.ts`) runs against both
TypeScript functions and, through the generated `supabase/probes/pii_corpus.sql`, against
`comms.mask_pii`, which must answer exactly as its twin `maskPii` does. A bare domain is matched
through `tldts` rather than `linkify-it`, whose fuzzy-link TLD list misses `.app` (`cash.app`). Hot
paths may move into the `WASM` package (§Packages → WASM) when profiling warrants; the contract is
unchanged.

**The financial kind and the profanity mask (Decision #683).** The verdict is one pure function,
`inspectOutboundMessage` (`packages/types/comms/outbound.ts`). The composer runs it before a send
with no phase (`PREFLIGHT_CONTEXT`), so only a financial detail can be refused there: shake + toast,
draft kept. The send door runs it with `detectPii`'s link-aware categories.
- A financial detail (a UK sort code and account number, US routing and account, SWIFT/BIC, IBAN,
  card, payment link or handle, crypto address) is refused in every phase without a lookup
  (`errors.text = "bank_details"`), and both mask triggers mask it outside the phase too
  (`comms.mask_pii_financial`).
- A message sent while the conversation is pre-engagement (`comms.fn_send_is_pre_engagement`: no
  escrow yet between the sender and someone there they are not connected to) has its profanity
  masked before the insert, never refused (`send-screen.ts#maskSendProfanity`). The mask uses the
  word list (`profanity.ts`, twin of `comms.mask_profanity`, which both triggers run as the floor).
  While `HOSTED_MODERATION_LIVE` is on with usable credentials, it also uses Sightengine's rules-mode
  profanity matches. Sightengine is sent that text under a `PreEngagementChatTarget`, the one private
  material `sightengine.ts` admits, with a 2.5 s timeout, failing open to the list.
- The mask keeps every code-point length, so the Delta is respelt over it (`respellRuns` /
  `comms.fn_delta_respell`) and the formatting survives.
- Between the text screen and the mask, a message's pictures and videos are screened on the safety
  node (`attachment-screen.ts#screenAttachments`, Decision #684) when its conversation is pre-hire
  (exposed labels), a pre-hire first contact (covered labels too) or reaches a minor
  (`comms.fn_send_reaches_minor`: both tiers in any conversation, a project room included). It fails
  closed: a scope lookup that throws screens, a node that does not answer is a `503` with nothing
  written, and production without `MODERATION_BACKEND_LIVE` refuses every screened send.
- Probes: `pii_corpus.sql` (the twins), `pre_engagement_mask.sql` (the triggers).

**Tier 2 — database enforcement (shipped).** `trg_mask_message_pii` (`comms.project_messages`) and
`trg_dm_messages_mask_pii` (`comms.dm_messages`), both
`BEFORE INSERT OR UPDATE OF body, body_delta`, `SECURITY DEFINER` (`00001300` / `00001840`). Each
first drops a `body_delta` that does not spell the stored `body` exactly (`comms.fn_delta_text`, in
every phase), so a Delta cannot smuggle what the body hides (#340, SEC L2). Each then resolves the
protected engagement (`projects.is_protected_phase` for a channel's project;
`comms.fn_dm_is_protected` for a DM: an engagement, the marketplace window or a cooling-off, T&S
P2b), runs the `STABLE` `comms.mask_pii(text)` (no client role
executes it, SEC L9), and on any hit rewrites `body`, nulls `body_delta`, and sets `pii_masked` /
`pii_categories`. It fires on every
insert path, so a client that skips the services is still masked. A sender's edit
(`edit_own_messages`, column grant `UPDATE (body, body_delta, edited_at, deleted_at)`) is masked the
same way, and `pii_masked` / `pii_categories` are not client-writable, so an edit cannot clear an
earlier hit (closes Decision #147 flag (c)). `comms.dm_messages` has no `UPDATE` policy. The phase
cannot be lifted by a client: `handover_unlocked_at` is a derived column and `status` moves only
through `set_project_status` (`00001895`).

**Beyond messages (T&S P2c, Decision #742).** Every other text one side of an engagement writes for
the other is masked as its messages are, by one `BEFORE` trigger per table
(`comms.tg_mask_protected_surface`) asking one scope (`comms.fn_surface_mask_scope`): every contact
and financial detail while the phase holds (`comms.fn_surface_is_protected`, the one predicate), and
the financial ones in every other phase, the Unlock included (Decision #742 (a), extending #683;
PRD-D20). The surfaces are a group's name, a ticket's title, descriptions, checklist and due-date note,
a submission's words and its review feedback, a revision request's reason, a cohort sitting's title and
a calendar entry (an engagement's, or one on someone's own schedule once a counterparty is seated on
it, asked about the pair: `comms.fn_pair_mask_scope`; PRD-D19). Since PRD-D21 (Decision #750) they
include the text around the work: an entry's location and notes, a workload report's and a status
change's reason, the terms' addendum, a service's brief and answers, an application's and an
invitation's words, a sale request, and a quote or a discovery call between a buyer and a seller never
connected. The rest of a brief (its stages, staffing roles, open seats, budget notes, a cohort's name,
a curriculum) is public copy, refused at the floor. A personal project's text and an entity channel's
name are never masked. Markup is read as shown and a checklist keeps its ids. A shared file's name is masked in what
its reader sees (`comms.attachment_names`), never in its owner's library row. Each surface's write
service runs Tier 1 first (`services/messaging/surface-screen.ts` over `comms.fn_write_mask_scope`: a
financial detail refused in every phase, a contact detail inside the phase), and
`comms.create_group_thread` refuses a group's name its mask changed itself.

**Tier 3 — asynchronous deep NLP (built, gated off; T&S SN6, #653).** The **Microsoft Presidio**
analyzer (spaCy NER + Presidio pattern/context recognisers) on the self-hosted safety node
(`Projective-Safety`, Decision #345): one private 4 vCPU / 8 GB VM it shares with the upload malware
scan and the publication gate (Decision #340, ruling T5; EPI §6.1). It runs **after commit**, off the
send path. `comms.tg_enqueue_tier3` (`AFTER INSERT OR UPDATE OF body` on both message tables,
`00001300` / `00001840`) queues a message with a body wherever the one protected predicate holds
(`projects.is_protected_phase` for a room, `comms.fn_dm_is_protected` for a DM) into
`ops.moderation_queue`: its id, its kind and why, `unmasked` or, when Tier 2 masked part of it,
`near_miss` (SEC T3-4); an edit that changes the body queues it again (T3-1). Every minute the
`moderation-drain` job (`POST /api/ops/cron/moderation?limit=100`, `MODERATION_CRON_SECRET`) runs
`ModerationBackendService.drainQueue`: it leases rows (`ops.lease_moderation_queue`,
`FOR UPDATE SKIP LOCKED`, two minutes), reads each stored message and its sender's fragmentation
window (`ops.tier3_window`: the same sender's messages into the same room or conversation in the last
`moderation_fragment_window` minutes, at most its count, read at drain time so no second copy of a
body exists; ruling T2.2), normalises with P1d's `normalizePii`, and posts
`/presidio/analyzer/analyze` with Projective's six recognisers (`packages/types/comms/pii-recognizers.ts`,
ported from the corpus the node was tuned with, sent as `ad_hoc_recognizers`). Leakage is the highest
score times its entity's weight (`moderation_tier3_category_weights`); at or over
`moderation_tier3_review_threshold` (0.65: a phone number with no context word scores 0.4 and stays
under it) one automated finding is filed (`ReportsBackendService.fileAutomatedFinding`, detector
`presidio`, reason `contact_leakage`). The window is joined with a fragment's whitespace and
punctuation dropped where it holds no letter, so split digits rejoin as one run, and an offset map
keeps each character's message: a finding that spans two or more messages, the newest among them,
files one `evasion_fragmentation` finding (detector `fragmentation`; ruling T2.3). Evidence is ids,
categories and scores, never text, and a message a pending finding already names is not filed again.
Tier 3 never writes `comms.*_messages`, nothing restricts or tells the sender, and a penalty follows
only a reviewer's action in `/admin/reports` (R3; the **Consequences** ladder, `PRODUCT_SPEC.md`
§Messaging 1). **It fails open** (EPI §3.2): with `MODERATION_BACKEND_LIVE` off or the node
unconfigured the drain leases nothing, and with the node down a row backs off (2^attempts minutes, at
most an hour) while Tier 2's mask holds. The analyzer keeps no payload after scoring and is not a
sub-processor (message bodies never leave Projective's own infrastructure). **Known gap: the analyzer
is English only.** A message in another language is scored by the pattern recognisers alone, and its
context words lift no score (EPI §6.2, Languages). The two message tables are queued, and since T&S
P2c (#742) every other counterparty-visible text (SEC T3-3) and a shared file's name too, each
scored alone, with no fragmentation window.
**One thing does leave: a URL a message carries.** When a reader previews it
(`POST /api/links/preview`) or opens it through `/exit`, `files/link-scan.ts` sends the URL alone,
never the message, to Google Web Risk (`files/link-reputation.ts`) (#340 (j)), which replaced Safe
Browsing v4 because that licence is non-commercial (Decision #340, ruling T5).

**Why self-hosted, zero-SaaS.** Enterprise trust & safety APIs (Sift, Hive Moderation and peers) were
rejected: per-message pricing scales with the busiest surface on the platform, every protected-phase
message would be shipped to a third-party processor, and their synchronous review would sit on the
send path. The chosen split puts the cheap, deterministic checks where they cost nothing (in-process
Tier 1), the guarantee where it cannot be bypassed (Postgres Tier 2), and the expensive judgement
where latency does not matter (self-hosted Tier 3), for one small container's compute.

**Public surfaces (T&S P2a, Decision #634).** The permanent prohibition on contact and payment
details in public copy (`PRODUCT_SPEC.md` §Messaging 1.B) is a database floor, and the doors
translate it. A `BEFORE INSERT OR UPDATE OF` trigger on each public table (`00001895`:
`security.tg_refuse_public_pii` for free text, `security.tg_refuse_public_link` for structured
links, both `00001001`) categorises every changed column with Tier 2's own categoriser
(`comms.fn_pii_categories`, #628), every string of a `jsonb` column and every link in its markup
included, and **refuses** with `22023`, DETAIL the column, HINT `public_copy`. It never masks and
ignores `handover_unlocked_at`. Clients write several of these tables directly, so only a trigger
holds every path. The write services (the catalogue writes, `org.save_profile`'s service, the
project setup writes, the review doors' service, enterprise signup) answer it as a `422` on the
form's field (`publicCopyRefusal`, `packages/backend/core/public-copy.ts`). Since PRD-D17 and
PRD-D18 (Decision #737) the floor covers the whole public profile (names, skills, every ledger row,
portfolio pieces, showcase alt text) and a listing's tags and collections, 22 triggers in all; a
door writing a list judges each row first so the `422` lands on the row's own field
(`experience.2.orgName`), and tags and collections, like a listing's other copy, have no client
write (#621 (C)).

## Content moderation — the Two-Zone model (Decision #148)

`PRODUCT_SPEC.md` §Messaging 1.C. **Public Glass Front** surfaces are screened proactively before
publication; the **Private Collaborative Workspace** is moderated reactively, from user reports.
The reactive loop is built: the report route and its entry points (T&S R2, #635), the sink (R1,
#533), the penalty writer and the Standing link (R4, #625; R5, #629) and the reviewer (R3, #632). The
classifiers below are **planned**.

| Zone | Buckets | Tables | Automated explicit-content screening |
| :-- | :-- | :-- | :-- |
| Public | `avatars` · `showcase` · `catalogue` · `public_assets` | `org.users_public` (`headline`, `bio`, avatar/banner), `catalogue.*`, `marketplace.service_blueprints`, published `projects.projects` copy | **Required** before publication |
| Private | `project` · `messages` · `personal` · `workspace` | `comms.project_messages`, `comms.dm_messages`, `projects.stage_submissions`, `files.items` in private buckets | **None** (the Decision #147 contact filter still runs) |

**Known illegal imagery is matched in both zones (T&S H1, Decision #731; ruling T5 ⚖️).** It is
platform integrity, not screening, so the Private zone's "None" does not exempt it (`PRODUCT_SPEC.md`
§Messaging 1.C). Every picture an upload admits (a still, a video's poster) meets
`services/files/known-image-match.ts` `knownImageMatch` in the one admission sequence, after the
decode and before the envelope, in every purpose (`library_any`, `library_media`, `contact`,
`intake`); a PDF, an archive or any other file is not a picture and is not matched. `HASH_MATCH_LIVE`
(default `false`) stays off until counsel names the provider, the reporting body and who may open
held material, and the `none` matcher is the only one wired: off, the matcher is never called and no
picture or hash leaves the platform. A match is never promoted: `settleAdmission` calls
`files.hold_known_image`, which parks the row `quarantined` with its quarantine object kept for
preservation, records why in `files.item_holds` (RLS on, no policy: no client reads it), and writes
one `files.hash_match` error row to `ops.log_entries` naming the file's id and the matcher; the
uploader gets the same generic 422 as a hostile file. A matcher that throws fails closed (503, nothing
promoted). `files.fn_item_bytes_held` counts a hold, so neither the 30-day purge nor an account
erasure takes the bytes, and the `/contact` sweep and Remove leave a held upload alone. Not matched
yet: a sale original over 50 MiB (`large-uploads.ts` checks it on its own path, not this sequence) and
a video's frames beyond its poster.

**The publication gate (`@server/services/media`, built by T&S SN3, Decision #645).** Quarantine
admits every upload into a private library (`personal` / `workspace`, §Storage Lifecycle); a public
object only ever comes from a later **publish** step: the rendition cut `writeRendition`
(`media/showcase-rendition.ts`) into `avatars` / `showcase`, which every avatar, showcase slot,
listing picture (`cutShowcaseRendition`) and group photo (ruling T3 (b)) goes through, and the copy a
library picture made Public is served as (`files/public-copy.ts`, ruling T3 (a)). Each calls
`publication-gate.ts` `screenForPublication` once, on the decoded pixels, **before** the WebP tiers
are cut; re-hosted favicons — a link card's, and a profile directory institution's logo
(`directory-logo.ts`, Decision #694), both raster-sniffed and capped at 64 KiB — are the one
`public_assets` write it skips (EPI §6.3):

1. Decode the library original (the Worker's `stills` job, fit within 1280 px) and send it to the
   safety node's `POST /screen/image`; an animated GIF also goes to `POST /screen/video`, which
   samples one frame every 2 s, at most 30, the first and last always (ruling T2). The
   `moderation_image_thresholds` platform param rides each request (Decision #345 (e)), and the
   node's `ocr_text` runs through Tier 1 (`piiCategories`) in memory, never kept.
2. **Clean** → cut tiers, write the public object, attach (`org.set_profile_avatar`,
   `org.save_showcase`, the catalogue write) as today.
3. **Flagged** → no public object is written and nothing is attached; the publish answers `422`
   with the category, and the owner receives the mandatory `publication.refused` correction notice,
   with one automated finding per detector that fired (`nudenet`, `ocr`; ids and scores only,
   `ReportsBackendService.fileAutomatedFinding`). The library original keeps `status = 'uploaded'` —
   it is the owner's private file and stays usable privately. `quarantined` remains reserved for
   hostile bytes found by the sniff.
4. **Classifier unavailable** → fail closed: the publish answers `503` and is retryable; nothing is
   published unscreened. Production with `MODERATION_BACKEND_LIVE` off, or without a usable node,
   refuses every publication the same way; development publishes unscreened after one log line, and
   `pj.dev.moderation` simulates each verdict there.
5. Every verdict is kept in `files.publication_screenings` (`files.record_publication_screening`,
   service role, which also sends the notice). Only pictures may be made Public, and a Public library
   picture is served as its screened, metadata-stripped copy (`files.fn_reads_public_copy`).
6. **Suggestive** (Decision #686) → the node is also sent NudeNet's covered labels
   (`SUGGESTIVE_IMAGE_THRESHOLDS`, never the param), which never refuse: the verdict is kept clean
   and `suggestive`, and `files.fn_is_suggestive` marks the picture and everything cut from it. A
   publisher under 18 is refused instead, with a `child_safety` finding. A marked picture is withheld
   from a signed-in viewer who is not provably 18 by their stored date of birth
   (`files.fn_withholds_suggestive`): in SQL by `files.fn_public_media_ref` and `org.profiles_index`
   under the viewer's own JWT, and, for reads shared across viewers (the explore catalogue, an
   anonymous retry, the media proxy), by `services/files/suggestive-media.ts`, whose request scope
   the global middleware opens beside `runWithCurrency`.

A picture the node passed is then screened by **Sightengine** (T&S SN4, Decision #651), the
violence and hate-symbol models, on the same still and the frames the node sampled; one verdict is
NudeNet ∪ OCR ∪ Sightengine, and a picture the node refused is not sent.

**Public text** (a headline and a bio, every other word of a public profile and every team's,
business's and organisation's name (PRD-D23, Decision #748), listing, product, article and service
copy, a project's brief)
is screened for hate, abuse and threats by Sightengine's text model before it is saved
(`services/moderation/public-text-screen.ts`), and refused with a 422 on the field, never masked. The
write services are the only writers of public copy (Decision #621 (C), Option A′; #650): each screens,
then calls its door (`org.save_profile`, `org.update_workspace`, `org.create_workspace`,
`org.save_portfolio_piece`, `org.save_showcase`, `org.update_enterprise`, `catalogue.create_listing` /
`save_listing` / `duplicate_listing` / `request_sale`, `projects.create_project` /
`save_project_brief`, `marketplace.instantiate_service_blueprint`) as `service_role` with the acting
user, proven from their own token (`core/acting-user.ts`). The doors are definers that act for the user
they are passed (`security.fn_assume_actor`); no client role executes them or holds a write grant on
those columns (00002510, 00002520). The contact and payment ban (Decision #147 §1.B) stays the
database's own floor under them.

**The classifier stack — self-hosted first.**

- **Primary:** the self-hosted safety node (`Projective-Safety`, Decision #345): **NudeNet** 320n
  (image nudity/exposure detection) and **Tesseract** OCR whose text Microsoft Presidio, the Decision
  #147 Tier 3 service, scores for contact and payment details written into an image.
  CPU inference only, no GPU, reachable only from the media service on a private network, no payload
  retained after scoring.
- **Hosted (ruled, T2 (b), (c); built gated off, T&S SN4):** Sightengine, for what the node does not
  cover: violence and hate symbols in public pictures, hate, abuse and threats in public text. Never
  NudeNet's fallback. A sub-processor of **Glass Front** material only (EPI §3.4); private content
  cannot be sent to it (a request is built from a Glass Front target alone). `HOSTED_MODERATION_LIVE`
  stays off until a human signs its data-processing terms; until then production refuses each
  publication and public-copy write with a 503.
- Thresholds per category are tunable configuration, not code (`moderation_image_thresholds`); every
  verdict (category scores, model versions, decision) is kept in `files.publication_screenings` so a
  disputed refusal can be audited.

**The reactive reporting workflow (private and public zones alike).**

1. **File** — `POST /api/reports` (thin: Zod + auth; T&S R2, #635) →
   `ReportsBackendService.fileReport` (`packages/backend/services/moderation/`, built by T&S R1). The
   client sends only the subject (`subject_type`, `subject_id`) and a `reason`; the service reads the
   subject **under the reporter's own JWT** (a subject they cannot read answers 404 and nothing is
   filed: a report is never a way to read something), then builds the **evidence snapshot
   server-side** from the stored row — body, author, room/thread, timestamps, and for a file its id,
   `content_hash` and a copy of the bytes at `evidence/{report_id}/{file_id}` — never from
   client-supplied text, and files it through `ops.file_report` as the service role. Detectors file
   through `fileAutomatedFinding` → `ops.file_automated_finding` (ids, categories and scores only).
2. **Store** — one `ops.reports` row, `status = 'pending'`. The snapshot is immutable for every role
   (`ops.fn_guard_report`), and deleting or editing the original afterwards leaves it intact.
3. **Review** — an `ops.admin_users` reviewer works the queue at `/admin/reports` (T&S R3,
   Decision #632): `ops.list_reports_for_review` (pending reports `child_safety` first, each with its
   evidence, its author's refusal counts and penalties), `ops.read_report_subject` (the rows a report
   names, read now and audited) and `ops.resolve_report`, which moves a `pending` report to
   `dismissed` or `actioned` once, with `resolution_notes`, `resolved_by` and `resolved_at` in one
   statement. All three are operator doors (`security.is_admin()` inside); the reporter's identity is
   never projected to the reported party.
4. **Penalise** — `actioned` calls `security.fn_issue_content_penalty` (T&S R4, #625): one
   `trust_score` row on the author (as the freelancer they work as, else as a person), sized by the
   reason's dial or the reviewer within a ceiling, `source_id` = the report. The penalties trigger
   writes the one Standing sum to `org.entity_standing.penalty_severity` and recomputes (T&S R5, #629);
   a lower score can demote the rung (`org.standing_events` records `demoted`). The author is told
   through the mandatory `moderation.action` notice — what was upheld and the penalty's effect, never
   who reported — and a person who reported is told only that it was reviewed (`report.reviewed`).

**The `ops.reports` shape** (migrated by T&S R1 in `00000013_tables_ops`; columns, CHECKs and
indexes in [`database/ops/Tables.md`](../../database/ops/Tables.md), Zod SSOT
`@projective/types/ops` `reports.ts`). One sink for three sources (Decision #340 T4, #496 (A)):
`source` `user` · `automated` · `notice`, with `reporter_user_id` set exactly on a `user` row
(checked on INSERT, so its `ON DELETE SET NULL` lets a report outlive its reporter, #496 (d)),
`detector` exactly on an `automated` row and a counsel-shaped `notice` block exactly on a `notice`
row. The subjects are the eight above plus `review` (#487 (d)) and `workload_report` (PROJECTS EX4);
`reported_user_id` is the author R4 penalises. The reason is a closed vocabulary (Decision #533):
`contact_leakage` · `evasion_fragmentation` (the fragmentation detector's alone) · `harassment` ·
`hate` · `sexual_content` · `child_safety` · `violence` · `illegal_content` · `spam_or_scam` ·
`impersonation` · `intellectual_property` · `other`. A reporter reads their own rows, operators read
all, the reported person reads none; no client role writes; one pending report per reporter and
subject, 20 per reporter per day (`PR429`).

**Copyright notices and the takedown hold** (MARKETPLACE SC8, Decision #496; [`database/ops/Functions.md`](../../database/ops/Functions.md)
§Copyright notices). A `notice` row's subject is always a `listing` (a `listing` or `service` report
may carry a claim too), its `notice` block is `CopyrightNoticeSchema` and its snapshot the listing's row
in a listing report's shape. It is filed only by `ops.file_copyright_notice` — service role, behind the
public form's per-client limit and Turnstile check (`CopyrightBackendService`), and refused `55000`
while `security.platform_params.copyright_notices_enabled` is off (⚖️ counsel; no build switches it on) —
never by `ops.file_report`. An operator's `ops.take_down_listing` pauses the listing through
`catalogue.fn_apply_listing_status` (the status door's own write) and sets the hold on
`catalogue.listings` (`takedown_*`; a CHECK keeps a held listing off `published` for every writer,
`set_listing_status` answers `PT423`); `ops.lift_listing_takedown` and a dismissed claim
(`ops.resolve_report`) lift it. A listing's manager answers once with `ops.file_counter_notice`
(recorded on the report). The service drops the public catalogue's cache when a hold is set or lifted,
and mails the complainant through the no-account transport; the complainant's address is never
answered to the seller.

**Why this split.** Proactive screening is spent only where content meets strangers — a small,
bounded volume of profile, showcase and listing media — so a CPU container covers it; the private
zone, where volume is unbounded and false positives would block legitimate creative work, costs
nothing until a person asks for review.
