# Service Creation — the seller-side write contract

> **Catalogue rebuild — landed (Decision #217, 2026-10-14).** `/catalogue` is the seller console and
> `/catalogue/[id]` the per-listing workspace (Edit · Preview · Analytics · Clients), built from
> [`flows/catalogue.md`](catalogue.md) by its work orders C0–C17, all landed and
> now retired ([`moved-docs.md`](../reference/moved-docs.md)). The editor notes below
> describe that workspace: §1.1 is built, §1.4 records the per-listing provider and availability
> bindings, and §1.2 / §1.3 (the seller-level settings) remain open.

What the **service-creation pages** (the catalogue console at `/catalogue` and `/catalogue/[id]`, plus
the seller's booking settings) must write so that the buyer-side flows shipped by Decision #108 —
the profile's Hire menu, the Service Detail and Project Assignment modals, the Consultation modal and
the `/view/[id]` Contact menu — read real data instead of fixtures.

> **Status (2026-09-19).** Every column and table below **exists** in the consolidated schema and was
> verified by execution (`supabase db reset` + probes inside `BEGIN … ROLLBACK`; see root
> `CLAUDE.md` §8 Decision #109). At the time the **editors** that fill them did not exist. Since the
> catalogue rebuild (2026-10-14) the listing intake editor does (§1.1); no hire-intake settings
> surface and no call-platform picker exists yet. The reads are wired behind the existing gates
> (`CATALOGUE_BACKEND_LIVE` · `EXPLORE_BACKEND_LIVE`; the profile reads are always live, and their
> dead `PROFILE_BACKEND_LIVE` gate was retired by LD3), so the day an editor writes a row, the buyer
> surfaces show it with no shape change.
>
> **Status (2026-10-13) — pipeline instantiation is a real transaction (Decision #209).** "Add to
> Projects" is one `marketplace.instantiate_service_blueprint` call
> ([`../database/marketplace/Functions.md`](../database/marketplace/Functions.md)): project — owned
> by the seller, with the buyer as its `client_user_id` (Decision #427) — one stage per
> `stage_template` entry at its standard price with the seller seated on each, every room and the
> request record — and
> no tickets: the client creates them (Decision #409, amending #209), idempotent on the client's key and on the buyer's live draft. The
> listing's CTA reads `marketplace.get_service_draft`, and "Remove draft" is
> `marketplace.archive_service_draft`. Both services now resolve the listing they act on through
> `resolveListing` (`packages/backend/services/explore/listing-source.ts`). With
> `EXPLORE_BACKEND_LIVE` on, that is a fresh read of the published listing, blueprint, gallery and
> skills, not the shared catalogue snapshot. (`resolveListing(slug, { as: "owner", actor })` is the
> seller's own read of the same listing, draft included, for the workspace's buyer simulation.) The snapshot (and, with `PROJECTS_BACKEND_LIVE` off,
> the in-memory draft store) remains only behind the `*_BACKEND_LIVE=false` seam. Verified by
> `supabase/probes/service_instantiation.sql`, which runs 32 checks in a rolled-back transaction.
> **Applied to the shared local DB by the 2026-10-13 reset.** The probe also passes 32/32 against
> that live schema. The app → PostgREST → door path has not yet been run end to end with a real
> session.

## 1. The five things a listing must carry

| Buyer surface reads | Seller must write | Column | Zod SSOT |
| :-- | :-- | :-- | :-- |
| Service Detail modal → the intake questions | An ordered list of ≤ 12 `IntakeField`s per listing | `marketplace.service_blueprints.intake_fields` (jsonb) | `IntakeFieldSchema` · `ListingDetail.intake` · `UpdateListingInput.intake` |
| Project Assignment modal → the hire questions | An ordered list of ≤ 12 `IntakeField`s per seller | `org.freelancer_profiles.hire_intake` · `org.teams.hire_intake` | `IntakeFieldSchema` · `ProfileView.hireIntake` |
| Consultation modal → courtesy / paid, durations, fee | The call settings | `scheduling.call_settings` (pre-existing) | `CallSettingsSchema` · `UpdateCallSettingsSchema` |
| Consultation modal → the platform selector | The ordered allow-list of conferencing providers | `scheduling.call_platforms` (one row per provider) | `CallPlatformSchema` · `UpdateCallPlatformsSchema` |
| Hire menu → listings with price, rating, thumbnail | Publish the listing | `service_blueprints.is_published` + `catalogue.listings` | `SetListingStatusInput` (pre-existing) |

### 1.1 Intake editor (catalogue console) — BUILT (Decision #217)

- **Where:** the listing's own builder, `/catalogue/[id]/questions` (Decisions #525, #780;
  `components/questions/`), summarised by the Buyer questions Edit section at
  `/catalogue/[id]?tab=edit&section=questions` (`components/edit/IntakeSection.tsx`). The pure rules
  are in `core/intake-model.ts`. It is offered for every
  service archetype and never for a product (`sectionsFor`, `@projective/types/catalogue`). It
  edits `ListingDetail.intake` and sends it wholesale through `POST /api/catalogue/update` as
  `UpdateListingInput.intake` — **order is meaning**, so the patch is the whole list, never a diff.
- **The builder (Decision #780).** `QuestionsBuilder` is shared: a listing's Buyer questions mount it
  with audience `buyer`, a project's screening questions with audience `freelancer` (no pricing). The
  canvas holds only the questions; each is a card that folds to its head. The head is the drag grip
  (Alt+Arrow Up or Down moves the branch among its siblings, `stepBranch`), then the question's glyph,
  number and answer type as one control that opens the type menu (`withKind`), a small Required switch,
  fold and Remove. Unfolded, the card holds the wording, the hint and the example answer side by side,
  and what the kind needs (`QuestionFacets`). The right rail holds the question types (press one, or
  drag it onto the canvas) and, for the selected question, `QuestionInspector`: whether it must be
  answered, its guide price, when a follow-up is asked, its own follow-ups and its moves. The frame's
  listing card folds away on this page, because the rail stands where it stood. An empty list draws one
  call to action and a drop target. Preview opens the real answering form (`IntakeFields`) in a dialog,
  as Buyer checkout or Freelancer apply, with the required check checkout runs and the guide the
  answers move.
- **Saved by hand (Decision #780).** Edits stay in the builder until Save (Ctrl or Cmd+S), so a run
  of small changes is one version; Save waits until every question can be answered
  (`intakeProblems`), Discard returns to the saved list. Auto-save never sends questions. What the
  builder holds unsaved is kept in the workspace store (`heldIntake`) across a swap to another of the
  listing's pages, where the footer rig says Unsaved questions and offers Save now; leaving the site
  asks first.
- **Validation:** `IntakeFieldSchema` at the route (Zod) and `intakeRefusal`'s inverse on the
  seller side — every option-bearing kind needs ≥ 1 option, a `number` with a slider needs both
  bounds, ids are unique within the list. The database refuses only a non-array or > 12 elements.
- **Follow-ups, starting values and guide pricing (Decisions #522, #780).** A question below a yes/no or a
  choice may carry a `condition` (`fieldId`, `anyOf` answers, `effect` show or hide): the buyer is asked
  it only while that earlier answer matches (`visibleIntakeIds`), a hidden follow-up is never
  required, and its answer is dropped on the way in (`normaliseIntakeAnswers`). A condition may add up
  to four more rules (`also`, `INTAKE_EXTRA_RULES_MAX`), each on any yes/no, choice or number question
  above, combined by `match`: all of them (the default) or any one; a rule on a question the buyer is
  not asked is not met (`conditionRules`, `ruleMet`). In the builder a follow-up
  is added with Add follow-up in the inspector of the question it follows and drawn under it as a branch (Decision
  #525; `intakeNodes`, `toBranchOrder`); its inspector edits Ask or Skip, All or Any and each rule
  (`FollowUpRules`, `withRuleAdded`, `withRuleChanged`, `withRuleRemoved`). `intakeConditionRefusal` refuses a rule on
  nothing above it or on an answer the question no longer offers, and `UpdateListingInputSchema` holds
  the same rule at the route (`intakeListRefusal`). A `number` is followed on a range instead
  (MARKETPLACE SC13, Decision #639 (2)): `greaterThan` and / or `lessThan`, both strict, read against
  the buyer's figure or, when they left it untouched, its `defaultValue`, the reading the guide price
  uses; a rule is answers or a range, never both, and a range runs low to high. In the builder it is
  Above · Below · Between and the figure or the two (`withRangeMode`,
  `withRangeFigure`), and a new follow-up starts above the starting value (`firstLine`). A `number` may take a `defaultValue` (the form opens
  on it, the slider rests on it) and `pricing` (`linear` only: `perUnitMinor` per unit past
  `includedUnits`, in the listing's currency). A choice's option may carry `priceMinor` and a yes/no
  `yesPriceMinor` (Decision #780), each signed and at most `INTAKE_GUIDE_MINOR_MAX`; `intakePriceAdjustment` sums every priced
  answer into the guide the quote dialog states, or `null` when no question is priced. Pricing is a
  guide for a quote, never a checkout price: a fixed price, escrow and fees are untouched.
- **File questions (MARKETPLACE SC13, Decisions #639 (1), #648).** The palette's seventh tile, File
  upload (the `upload` glyph), is the `file` kind: the buyer sends one to `maxFiles` (at most five) of
  their own files, pictures, PDFs, text, Office documents or ZIPs, 10 MB each, and the answer is
  `[{ fileId, name }]`. The buyer's control is a `FileUpload` that files each one in their own library
  at the Link tier as it is chosen (`purpose: "intake"`, the `intake` admission policy); the fat
  service checks every id is the buyer's own finished upload and names it as the library does
  (`checkIntakeFiles`). Nothing reaches the seller from a basket: when the quote request, invitation,
  engagement request or seat reaches them, the database grants them each file
  (`files.fn_answer_files_trigger`), a withdrawn request or revoked invitation takes it back, and the
  buyer cannot delete the file while that work runs. The seller opens it from the quote card or the
  conversation drawer (`/inspect/fil-…`) and finds it in Shared with me. A file question is never a
  follow-up's source.
- **Live write:** `UPDATE marketplace.service_blueprints SET intake_fields = $1 WHERE id = $2` under
  the owner's RLS (`"Owners manage own blueprints"`). The `catalogue.listings` row points at the
  blueprint and restates nothing, so there is exactly one column to write.
- **Always editable, answers kept with what was asked (Decision #780, replacing #522's publish lock).**
  A seller may add, edit, reorder, retype or remove questions at any time, published or not. Answers
  already given are never rewritten; they are read against the questions as they were when given:
  - `marketplace.intake_revisions` keeps a replaced question list, written by the AFTER UPDATE trigger
    `trg_service_blueprints_intake_revision`, only when people answered it since the last kept version
    (`marketplace.fn_intake_answer_count` over quote requests, service instantiations and order lines).
    An unanswered version is overwritten in place, so a run of saves with nobody answering between
    them adds no history.
  - `marketplace.fn_intake_fields_at(blueprint, at)` gives the questions in force at an instant: the
    first version replaced after it, else the live list. The seller's quote read
    (`marketplace.get_quotes_with`) and the session host's answers read
    (`projects.get_session_answers`, per booking `questions`) use it, so every answer keeps its labels.
  - The builder says, without blocking, how many answer sets the questions hold
    (`catalogue.get_listing_intake_answers`, the seller only; `CatalogueBackendService.intakeAnswers`).
  - Probe: `supabase/probes/catalogue_publish_locks.sql` §3 and §3b.
- **The listing's currency is fixed once it has been published.** "Has been published" means
  `catalogue.listings.published_at` is set (`ListingDetail.publishedAt`, `hasBeenPublished`), which
  outlives a pause, an archive and a restore to draft (`catalogue.trg_published_locks`, Decision #494);
  a never-published draft may still change it in Pricing.

### 1.2 Hire intake editor (seller settings)

- **Where:** a settings surface that does not exist yet — the natural home is the profile owner's
  Settings (Decision #96's rig) or the workspace console for a team (Decision #61). It edits
  `ProfileView.hireIntake` for the acting seller.
- **Live write:** `UPDATE org.freelancer_profiles SET hire_intake = $1 WHERE user_id = auth.uid()` for
  an individual; `UPDATE org.teams SET hire_intake = $1 WHERE id = $2` for a team (team-lead gate).
  No route exists today; `PATCH /api/profile/hire-intake` is the obvious shape, thin over a fat
  `ProfileBackendService.updateHireIntake`.
- Answers land on `projects.project_invitations.answers`. Like §1.1 (Decision #780), a change must
  keep each answer readable against the questions it was asked.

### 1.3 Call platforms (booking settings)

- **Where:** beside the call settings (`/calendar` hub's Connect-Calendar surface, Decision #72, or
  a dedicated booking-settings page). A multi-select over the host's ACTIVE `conferencing`
  connections, reordered by drag; `preferred_provider_slug` picks the default within it.
- **Live write:** replace the set — `DELETE FROM scheduling.call_platforms WHERE schedule_id = $1`
  then one INSERT per slug with its `position` — in one RPC, because a partial replace leaves a
  platform offered that the host just removed. RLS: `fn_can_manage_schedule`.
- **The public offer is an intersection.** `PublicCallOffer.platforms` = `call_platforms` ∩ active
  `user_connections` with `conferencing`, ordered by `position`; an empty list means every connected
  provider. The booking write refuses a platform outside that set (`platform_not_offered`).

### 1.4 Per-listing provider and availability (catalogue workspace) — BUILT (Decision #217)

- **Room provider.** A Session or Group Session names the room it books into in its Offer section
  (`components/edit/offer/ConferencingSelect.tsx`): `ListingOffer.meetingProvider`, written to
  `marketplace.service_blueprints.meeting_provider` through `offer-columns.ts`. `null` defers to the
  seller's connected default (`integrations.fn_conferencing_provider`). **Stored, not yet consumed:**
  nothing that creates a booked session's room reads the listing's choice today (§4, item 5).
- **Availability binding.** A Session or Group Session books against one availability preset
  (Decision #217(c)), chosen in the Availability section (`components/edit/AvailabilitySection.tsx`,
  the rule editor `AvailabilityScheduler` in a dialog): the schedule's default (`mode: "default"`,
  `service_blueprints.availability_preset_id` NULL), a library preset (`"preset"`), or a copy forked
  for this listing alone (`"override"`). It is written through `POST /api/catalogue/availability` →
  `ScheduleBackendService.bindListing` (`ListingAvailabilityBindingSchema` /
  `BindListingAvailabilitySchema`); a trigger refuses binding an archived preset or one from another
  schedule. The session booking gate reads the bound preset's compiled occurrences, and publishing
  needs at least one bookable window in the next 30 days. Archiving a preset unbinds its listings
  back to the default (`scheduling.archive_availability_preset`, `PRODUCT_MANAGEMENT.md` §3.5).
  The retired `catalogue.listing_availability` weekly table is gone.

### 1.5 A Pipeline stage's price and delivery time (catalogue workspace) — BUILT (Decision #769)

- **Where:** the Offer section's Stages group of a Pipeline (`components/edit/offer/PipelineOffer.tsx`,
  each stage a `StageRow.tsx`; the copy and the price line in `core/offer-model.ts`).
- **Ticket price.** One optional money field per stage; blank means the listing's baseline ticket from
  Pricing. Every ticket in the stage costs it. The line under the field says what a buyer pays, the
  service fee included: "Buyers pay £X a ticket, every ticket."
- **Delivery time.** Optional whole days, 1 to 90, that one ticket takes in the stage
  (`turnaroundDays`). The stages add up to the delivery time search dates the service on
  (PRODUCT_SPEC §Predicting a delivery date).
- **Written:** each stage's `priceCents` and `turnaroundDays` inside `stage_template`, through
  `offer-columns.ts` and `POST /api/catalogue/update`.
- **What buyers read:** one price per stage on `/view`, and "From" the cheapest stage on the card and the
  lane when the stages differ (`ticketPriceOf`, `@projective/types/explore`).
- **Frozen once instantiated:** on a project with a `source_blueprint_id` no client statement may move a
  stage's price, as the revision allotment is frozen.

## 2. What the BUYER-side services write (already shaped, stub-first)

| Flow | Write | Live status |
| :-- | :-- | :-- |
| Service Detail → session booking | `finance.basket_items` with `scheduled_at`, `timezone`, `metadata.answers` | Stub (per-process store) — see `API_BACKLOG.md` P0 #12 |
| Service Detail → one-off / task brief | `finance.basket_items` with `metadata.answers` + the brief | Stub |
| Service Detail → pipeline instantiate | `projects.projects` (`source_blueprint_id`, `status='draft'`, `visibility='unlisted'`) + stages + rooms (no tickets — the client creates them, Decision #409) + `projects.service_instantiations` (key, `answers`, currency) | **Live** — `marketplace.instantiate_service_blueprint`, one transaction (Decision #209); stub (`draft-store` + `write-store`) only with `PROJECTS_BACKEND_LIVE` off |
| Project Assignment → hire invitation | `projects.project_invitations` with `target_user_id`, `message`, `offer_price_cents`, `answers`, `placeholder` | Stub — the live INSERT needs a token minter; `resolveHireOffer` derives `placeholder` server-side and it is never accepted from the payload |
| Consultation → discovery call | `scheduling.discovery_calls` with `proposed_start/_end`, `provider_slug`, `service_blueprint_id` (NULL from a profile) | Stub (`call-store.ts`, whose row already mirrors every column) |

## 3. Reads that resolve the seller's data

| Read | Live query |
| :-- | :-- |
| `ServiceView.intake` on `/view/[id]` | `service_blueprints.intake_fields` by slug |
| `ProfileView.hireIntake` on `/[handle]` | `freelancer_profiles.hire_intake` (user) or `teams.hire_intake` (team) by handle |
| `PublicCallOffer` (`/api/services/call-offer`) | `call_settings` ⨝ `call_platforms` ⨝ `integrations.v_my_connections`-equivalent for the HOST (service role; the caller is a stranger) |
| `MemberRosterPage.invites` | `project_invitations` incl. `target_user_id` → `org.users_public.username` for the `@handle` line, `placeholder` (wired: `live-members.ts`) |

## 4. Still open (needs a human)

1. **Token minting for an identity-addressed invitation.** `token` is `NOT NULL UNIQUE` and is the
   accept capability; for an invitee who already has an account the accept path could key on
   `target_user_id = auth.uid()` instead and the token becomes vestigial. Decide whether to keep
   minting one (uniform accept path) or relax `token` to nullable for identity rows.
2. **Per-role hire intake.** A Direct Deliverable's named roles (`stage_staffing_roles`) carry no
   intake of their own; the seller's `hire_intake` is asked regardless of the role. Fine until a
   seller wants role-specific questions.
3. **A session listing reaching the Hire menu** (Decision #108(c)) — sessions are booked, not hired
   into; the menu should probably filter them.
4. **Instantiation flags (Decision #209).** (a) A buyer currency other than the listing's is
   refused (`PC409`), not converted — whether a buyer may instantiate a seller's pipeline in another
   currency, and who carries the FX, is a business call. (b) Required intake answers are stored but
   not enforced at instantiation: the `/view` CTA collects none, and the draft commits nobody — decide
   whether the funding step (or the hire) should enforce them. (c) ~~The seller cannot read the
   instantiation's answers~~ — closed by Decision #427: the seller owns the engagement and reads its
   request (`"Engagement owners view their service requests"`). (d) A team or business
   workspace is refused (`workspaceId` → 422); only a personal workspace instantiates.
5. **The listing's room provider is not read at booking (Decision #217, §1.4).** A seller can pick a
   provider per Session listing and it is stored, but the session room is still created on the
   seller's connected default. Wire `service_blueprints.meeting_provider` into the room creation, or
   hide the picker until it is.
