# Service Creation — the seller-side write contract

> **Catalogue rebuild — landed (Decision #217, 2026-10-14).** `/catalogue` is the seller console and
> `/catalogue/[id]` the per-listing workspace (Edit · Preview · Analytics · Clients), built from
> [`CATALOGUE_REBUILD.md`](CATALOGUE_REBUILD.md) by its work orders C0–C17, all landed and
> now retired ([`build-prompts.md`](../reference/build-prompts.md) §4). The editor notes below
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

| Buyer surface reads                                    | Seller must write                                           | Column                                                       | Zod SSOT                                                                     |
| :----------------------------------------------------- | :---------------------------------------------------------- | :----------------------------------------------------------- | :--------------------------------------------------------------------------- |
| Service Detail modal → the intake questions            | An ordered list of ≤ 12 `IntakeField`s per listing         | `marketplace.service_blueprints.intake_fields` (jsonb)       | `IntakeFieldSchema` · `ListingDetail.intake` · `UpdateListingInput.intake`   |
| Project Assignment modal → the hire questions          | An ordered list of ≤ 12 `IntakeField`s per seller          | `org.freelancer_profiles.hire_intake` · `org.teams.hire_intake` | `IntakeFieldSchema` · `ProfileView.hireIntake`                              |
| Consultation modal → courtesy / paid, durations, fee   | The call settings                                           | `scheduling.call_settings` (pre-existing)                    | `CallSettingsSchema` · `UpdateCallSettingsSchema`                            |
| Consultation modal → the platform selector             | The ordered allow-list of conferencing providers            | `scheduling.call_platforms` (one row per provider)           | `CallPlatformSchema` · `UpdateCallPlatformsSchema`                           |
| Hire menu → listings with price, rating, thumbnail     | Publish the listing                                         | `service_blueprints.is_published` + `catalogue.listings`      | `SetListingStatusInput` (pre-existing)                                       |

### 1.1 Intake editor (catalogue console) — BUILT (Decision #217)

- **Where:** the listing's own builder, `/catalogue/[id]/questions` (Decision #525;
  `components/questions/`: a palette of question types beside the canvas, each follow-up drawn as a
  branch under the question it follows), summarised by the Buyer questions Edit section at
  `/catalogue/[id]?tab=edit&section=questions` (`components/edit/IntakeSection.tsx`). The pure rules
  are in `core/intake-model.ts`. It is offered for every
  service archetype and never for a product (`sectionsFor`, `@projective/types/catalogue`). It
  edits `ListingDetail.intake` and sends it wholesale through `POST /api/catalogue/update` as
  `UpdateListingInput.intake` — **order is meaning**, so the patch is the whole list, never a diff.
- **Validation:** `IntakeFieldSchema` at the route (Zod) and `intakeRefusal`'s inverse on the
  seller side — every option-bearing kind needs ≥ 1 option, a `number` with a slider needs both
  bounds, ids are unique within the list. The database refuses only a non-array or > 12 elements.
- **Follow-ups, starting values and guide pricing (Decision #522).** A question below a yes/no or a
  choice may carry a `condition` (`fieldId`, `anyOf` answers, `effect` show or hide): the buyer is asked
  it only while that earlier answer matches (`visibleIntakeIds`), a hidden follow-up is never
  required, and its answer is dropped on the way in (`normaliseIntakeAnswers`). In the builder a follow-up
  is added with Add follow-up on the question it follows and drawn under it as a branch (Decision
  #525; `intakeNodes`, `toBranchOrder`), where Ask or Skip and the answers it follows are edited; `intakeConditionRefusal` refuses a follow-up of
  nothing above it or of an answer the question no longer offers, and `UpdateListingInputSchema` holds
  the same rule at the route (`intakeListRefusal`). A `number` is followed on a range instead
  (MARKETPLACE SC13, Decision #639 (2)): `greaterThan` and / or `lessThan`, both strict, read against
  the buyer's figure or, when they left it untouched, its `defaultValue`, the reading the guide price
  uses; a rule is answers or a range, never both, and a range runs low to high. In the builder it is
  Above · Below · Between and the figure or the two (`FollowUpRule`, `withRangeMode`,
  `withRangeFigure`), and a new follow-up starts above the starting value (`firstLine`). A `number` may take a `defaultValue` (the form opens
  on it, the slider rests on it) and `pricing` (`linear` only: `perUnitMinor` per unit past
  `includedUnits`, in the listing's currency); `intakePriceAdjustment` turns the answers into the guide
  the quote dialog states. Pricing is a guide for a quote, never a checkout price.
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
  follow-up's source; its cap is locked once the listing is published, like every setting that
  shapes a stored answer.
- **Live write:** `UPDATE marketplace.service_blueprints SET intake_fields = $1 WHERE id = $2` under
  the owner's RLS (`"Owners manage own blueprints"`). The `catalogue.listings` row points at the
  blueprint and restates nothing, so there is exactly one column to write.
- **Field ids are immutable once the listing has been published.** Renaming one after a listing has
  sold would orphan the stored `answers` under the old id on every basket line and invitation. "Has
  been published" means `catalogue.listings.published_at` is set (`ListingDetail.publishedAt`,
  `hasBeenPublished`), which outlives a pause, an archive and a restore to draft. From then on:
  - The builder lets only the wording (label, hint, placeholder), the options, a number's starting
    value and its guide pricing change (none of them changes the shape of a stored answer), and says
    why; a follow-up rule is locked with everything else, because it decides which answers exist
    (Decision #522). The pure guard is `intakeLockRefusal` (`@projective/types/services`).
  - `catalogue.save_listing` refuses any change to the questions' ids, order or kinds with 22023
    `DETAIL = 'intake'`, and so does a direct write to the blueprint: the lock is held on the table
    (`catalogue.trg_published_locks`, Decision #494; probe `supabase/probes/catalogue_publish_locks.sql`).
  - The same instant fixes the listing's currency, which a never-published draft may still change in
    Pricing.

### 1.2 Hire intake editor (seller settings)

- **Where:** a settings surface that does not exist yet — the natural home is the profile owner's
  Settings (Decision #96's rig) or the workspace console for a team (Decision #61). It edits
  `ProfileView.hireIntake` for the acting seller.
- **Live write:** `UPDATE org.freelancer_profiles SET hire_intake = $1 WHERE user_id = auth.uid()` for
  an individual; `UPDATE org.teams SET hire_intake = $1 WHERE id = $2` for a team (team-lead gate).
  No route exists today; `PATCH /api/profile/hire-intake` is the obvious shape, thin over a fat
  `ProfileBackendService.updateHireIntake`.
- Same field-id immutability rule as §1.1: answers land on `projects.project_invitations.answers`.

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

### 1.5 A Pipeline's intensity terms (catalogue workspace) — BUILT (Decision #417)

- **Where:** the Offer section's Stages group of a Pipeline (`components/edit/offer/PipelineOffer.tsx`,
  each stage a `StageRow.tsx`; the copy and the price lines in `core/offer-model.ts`). One
  service-level switch, **Tiered intensity pricing** (off by default, its meaning behind "?"), and per
  stage an intensity `SelectButton` (Low · Standard · High) under the price.
- **Off — one fixed intensity and price per stage.** The stage's intensity is the tier every ticket
  in it runs at, and its ticket price is THE price; the line under the price reads "Buyers pay £X a
  ticket, at High intensity". "Add to projects" copies the stages **locked**
  (`project_stages.intensity_locked`), so a client cannot change either on a ticket.
- **On — tiered.** The price field becomes the **Standard price**, the intensity becomes the
  **default** tier a client's pick starts at, and two optional money fields, **Low price** and **High
  price**, appear; blank means the platform's tier multiple of the Standard price (the placeholder
  shows it). A Low price above the stage's price, a High price below it, or Low above High holds the
  save with that sentence under the two fields (`tierPriceProblem`, `@projective/types/catalogue`), and
  `catalogue.save_listing` refuses the same (`22023`). The instantiated stages are unlocked and carry
  the seller's own prices as `low_price_cents` / `high_price_cents`.
- **Written:** `PipelineOffer.allowTieredIntensity` → `service_blueprints.allow_tiered_intensity`;
  each stage's `intensity` / `lowPriceCents` / `highPriceCents` inside `stage_template`, through
  `offer-columns.ts` and `POST /api/catalogue/update`. The workspace's "How buyers see it" preview
  quotes a fixed stage at its one price and a tiered one at its Low–High span (`stagePriceSpan`).
- **Frozen once instantiated:** on a project with a `source_blueprint_id` no client statement may move
  a stage's intensity terms (`trg_stage_intensity_terms`), as the revision allotment is frozen. A
  stage the client adds themselves stays unlocked with no tier prices of its own.
- **Not yet on the buyer pages:** `/view`'s price lane and stage track and the discovery card still
  quote every Pipeline as a tier range (Decision #417, flag (a)). One-Off milestones take no
  intensity control: nothing instantiates a One-Off's milestones into stages (flag (b)).

## 2. What the BUYER-side services write (already shaped, stub-first)

| Flow                                   | Write                                                                                                           | Live status                                                                                                                                  |
| :------------------------------------- | :-------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| Service Detail → session booking       | `finance.basket_items` with `scheduled_at`, `timezone`, `metadata.answers`                                    | Stub (per-process store) — see `API_BACKLOG.md` P0 #12                                                                                     |
| Service Detail → one-off / task brief  | `finance.basket_items` with `metadata.answers` + the brief                                                     | Stub                                                                                                                                         |
| Service Detail → pipeline instantiate  | `projects.projects` (`source_blueprint_id`, `status='draft'`, `visibility='unlisted'`) + stages + rooms (no tickets — the client creates them, Decision #409) + `projects.service_instantiations` (key, `answers`, currency) | **Live** — `marketplace.instantiate_service_blueprint`, one transaction (Decision #209); stub (`draft-store` + `write-store`) only with `PROJECTS_BACKEND_LIVE` off |
| Project Assignment → hire invitation   | `projects.project_invitations` with `target_user_id`, `message`, `offer_price_cents`, `answers`, `placeholder` | Stub — the live INSERT needs a token minter; `resolveHireOffer` derives `placeholder` server-side and it is never accepted from the payload |
| Consultation → discovery call          | `scheduling.discovery_calls` with `proposed_start/_end`, `provider_slug`, `service_blueprint_id` (NULL from a profile) | Stub (`call-store.ts`, whose row already mirrors every column)                                                                              |

## 3. Reads that resolve the seller's data

| Read                                          | Live query                                                                                                                              |
| :-------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `ServiceView.intake` on `/view/[id]`           | `service_blueprints.intake_fields` by slug                                                                                               |
| `ProfileView.hireIntake` on `/[handle]`        | `freelancer_profiles.hire_intake` (user) or `teams.hire_intake` (team) by handle                                                        |
| `PublicCallOffer` (`/api/services/call-offer`) | `call_settings` ⨝ `call_platforms` ⨝ `integrations.v_my_connections`-equivalent for the HOST (service role; the caller is a stranger) |
| `MemberRosterPage.invites`                     | `project_invitations` incl. `target_user_id` → `org.users_public.username` for the `@handle` line, `placeholder` (wired: `live-members.ts`) |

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
