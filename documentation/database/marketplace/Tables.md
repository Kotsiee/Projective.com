# marketplace: Tables

_Not yet documented._ This file is scaffolded to match the domain/kind structure described in
[../README.md](../README.md), but no Tables content has been written for the `marketplace` schema
yet.

See `architecture/SYSTEM_ARCHITECTURE.md`'s Database section for the general migration-numbering and RLS conventions this
domain follows once populated.

## `marketplace.service_blueprints` — the public address

Documented ahead of the rest of the table because it is a routing contract shared with three other
schemas, not a detail of this one.

| Column | Type        | Notes                                                                |
| :----- | :---------- | :------------------------------------------------------------------- |
| `slug` | text UNIQUE | **The public address.** `svc-` + 10 symbols. Minted once, immutable. |

`NOT NULL` with no `DEFAULT`: `security.fn_slug_guard` (`00001890_triggers_slugs.sql`) fills it
before the `NOT NULL` is checked and refuses any UPDATE that would move it. The shape is
`^svc-[23456789abcdefghjkmnopqrstuvwxyz]{10}$` (`ck_service_blueprints_slug_shape`) — the same
alphabet and the same cross-checked contract as `projects.projects.slug`; see
[../projects/Tables.md](../projects/Tables.md) for the full reasoning.

It matters more here than anywhere else that the address is title-independent. A seller renames a
listing to reposition it — ordinary catalogue work, not a republication — and under a title-derived
address every card, share link and search result pointing at it would die on the edit, silently, at
exactly the moment the seller was trying to sell more of it.

## `marketplace.service_blueprints.intake_fields` — the seller's questions

| Column          | Type  | Notes                                                                                     |
| :-------------- | :---- | :---------------------------------------------------------------------------------------- |
| `intake_fields` | jsonb | NOT NULL `DEFAULT '[]'`. An ORDERED array of `IntakeField` documents. `CHECK` array, ≤ 12. |

The questions a buyer answers in the Service Detail modal on the way to purchase (Decision #108).
The element shape is owned by the Zod SSOT — `IntakeFieldSchema` in
`packages/types/services/intake.ts`: nine kinds (text · textarea · number, optionally with a slider ·
boolean · select · multiselect · radio · pills · checkboxes), each with an `id`, a `label`, a
`required` flag and kind-specific bounds/options — and it is validated by every fat service that
writes or reads it. The database refuses only what no reader could interpret at all: a non-array,
or more than `INTAKE_FIELDS_MAX` (12) elements (`ck_service_blueprints_intake_shape`).

A jsonb document rather than a child table for the same reason `session_template_rules` is one: the
seller authors the list as one unit, every reader takes it whole, and nothing queries across
listings by field. **Answers never live here.** They travel keyed by field id on the purchase
(`finance.basket_items.metadata` under `answers`) or on the invitation
(`projects.project_invitations.answers`), and the buyer-side services re-run `intakeRefusal`
against the list on the way in, so the modal's gate and the server's cannot drift.

The seller-side EDITOR for this column is the catalogue console (`ListingDetail.intake` /
`UpdateListingInput.intake`); see [`flows/service-creation.md`](../../flows/service-creation.md)
for what that surface must write. The list stays editable after publishing (Decision #780); a
version people answered is kept in `marketplace.intake_revisions`, below.

## `marketplace.intake_revisions` — question lists people answered (Decision #780)

| Column         | Type          | Notes |
| :-- | :-- | :-- |
| `id`           | `bigint`      | PK, `GENERATED ALWAYS AS IDENTITY`. Orders two versions replaced in one instant. |
| `blueprint_id` | `uuid` FK     | `marketplace.service_blueprints(id)`, `ON DELETE CASCADE`. |
| `fields`       | `jsonb`       | NOT NULL. The `intake_fields` array as it was before the update that replaced it; `CHECK` array, ≤ 12, like the live column. |
| `replaced_at`  | `timestamptz` | NOT NULL `DEFAULT clock_timestamp()`. When it stopped being the live list. |

Written only by the AFTER UPDATE trigger `trg_service_blueprints_intake_revision`
(`marketplace.trg_intake_revision`, [Functions.md](Functions.md)), and only when someone answered the
replaced list since the last kept version (`marketplace.fn_intake_answer_count`): a run of saves with
nobody answering between them keeps nothing, and an unanswered version is overwritten in place. Read
through `marketplace.fn_intake_fields_at`, which resolves the questions in force when an answer was
given. Index `idx_intake_revisions_blueprint (blueprint_id, replaced_at, id)` (`00004012`). RLS on
with no policy; only `service_role` holds table privileges ([Policies.md](Policies.md)).

## `marketplace.service_blueprints` — what the listing page shows

The listing page (`/view/svc-…`) and every discovery card read these columns live
(`packages/backend/services/explore/live-catalog.ts` + `live-view.ts`). Each is seller-declared; an
empty value means the seller has not stated it, and the page omits that part rather than inventing
it.

**No contact or payment details in service copy (Decision #147).** Every seller-authored text on a
blueprint — `title`, `description`, the `stage_template` and `team_roles` entries, `deliverables`,
`intake_fields` labels — is public copy and permanently outside the Projective Unlock
(`PRODUCT_SPEC.md` §Messaging 1.B): no email, phone, messaging or off-platform payment link,
`$cashtag`, or bank/card detail. Refused at the database on every write, never masked
(`trg_service_blueprints_public_copy`, `00001895`; T&S P2a, Decision #634): `title`, `description`,
`description_text`, `deliverables` and every string of `stage_template`, `team_roles`,
`session_plan` and `intake_fields`, `22023` naming the column, answered by the catalogue write
service as a `422`.

| Column            | Type             | Notes                                                                                                   |
| :---------------- | :--------------- | :------------------------------------------------------------------------------------------------------ |
| `stage_template`  | jsonb            | NOT NULL `DEFAULT '[]'`. An ordered array of `BlueprintStage` (`@projective/types/explore` `stored.ts`: name, description, deliverables, `turnaroundDays` (the whole days the stage takes, 1–90, absent when unstated), `priceCents` (one price for every ticket in the stage, Decision #769), skills, and when the stage starts — `startTrigger` `on_project_start` · `after_previous` (default) · `fixed_offset`, `lagDays` 0–90, `chainReaction` (default true)). The stages a Pipeline or One-Off is delivered through — the showcase the view renders and what "Add to projects" instantiates. `ck_service_blueprints_stage_template_shape`: array, ≤ 12; `catalogue.save_listing` checks each element's shape on the way in. |
| `team_roles`      | jsonb            | NOT NULL `DEFAULT '[]'`. A Direct Deliverable's named roles (`BlueprintTeamRole`: name, summary, skills, count). Array, ≤ 12. |
| `deliverables`    | text[]           | NOT NULL `DEFAULT '{}'`. The flat "what you get" list for a Direct Deliverable, a Session or a stage-less listing. |
| `session_minutes` | integer, 5–600   | A Session's fixed sitting length. NULL on every non-session model, and NULL on a session whose seller has not stated one — the booking layer then says so instead of assuming an hour. |
| `session_count`   | integer, 1–52    | For a set-session block, how many sittings one purchase commits to.                                     |
| `session_plan`    | jsonb            | NOT NULL `DEFAULT '[]'`. What each sitting of a fixed-count Session or Group Session covers: an ordered array of `{ title, description, durationMinutes?, attachments? }` (`BlueprintSessionPlanEntrySchema`, `@projective/types/explore` `stored.ts`; title ≤ 80, description ≤ 600, either may be blank; `durationMinutes` the sitting's own length, 15–600 in fives, only on a per-hour row, see `pricing_unit`; `attachments` the files the sitting hands its buyer, ≤ 8 `{ fileId, name, revealPolicy }`, each the seller's own library file and `revealPolicy` one of `on_booking · at_session_start · on_session_complete · manual`, MARKETPLACE SC12, Decision #638: the seller's **draft**, frozen at publish into `catalogue.session_plan_versions`) read **by position** — entry 0 is session 1 — so a blank entry keeps the numbers after it. Readers take at most `session_count` entries. `ck_service_blueprints_session_plan_shape`: array, ≤ 52; `catalogue.save_listing` checks each element. Shown on `/view` as the sitting track, named in the booking modal, and used to title each booked sitting (Decision #411). |
| `session_rolling` | boolean          | NOT NULL `DEFAULT false`. A 1-on-1 Session sold as an **ongoing** relationship: every booking is one session and the buyer books again whenever they need another. `ck_service_blueprints_rolling_session`: a rolling row has `session_count` 1 (or NULL) and an empty `session_plan` (Decision #411). |
| `pricing_unit`    | text             | NOT NULL `DEFAULT 'per_session'`, `per_session` or `per_hour` (SC10, Decision #642). Per session, a Session's sitting sells at `session_price_cents`, and a Group Session seat at it once for its whole cohort (#171; #642 (a)). Per hour, that column is an hourly rate, and a sitting costs ⌊rate × its minutes ÷ 60⌋, floored per sitting (`projects.fn_sitting_price`). A sitting's length is its `session_plan` entry's `durationMinutes`, else `session_minutes` (`projects.fn_sitting_minutes`). `ck_service_blueprints_session_lengths`: only a per-hour row may carry a `durationMinutes`. The session and cohort offers' `pricingUnit`, written through `catalogue.save_listing`. |
| `group_schedule_mode` | text         | NOT NULL `DEFAULT 'fixed_cohorts'`, CHECK `fixed_cohorts` · `rolling_templates` (`GroupScheduleModeSchema`). How a Group Session's cohorts open: by hand (`projects.open_cohort`, Decision #498), or as chains its weekly templates generate (`projects.fn_open_template_cohorts`, SC11). Written only by `projects.save_group_schedule`. |
| `session_template_rules` | jsonb     | NOT NULL `DEFAULT '{}'`. A rolling Group Session's weekly templates: `{ "weekly": [{ "weekday", "startMinute" }, …] }` (`WeeklySessionTemplateSchema`), one per sitting **by position**, an ISO weekday (1 Monday … 7 Sunday) and minutes after midnight in the seller's calendar zone. Read only on `rolling_templates`; written only by `projects.save_group_schedule`, which refuses a malformed or overlapping week (`projects.fn_weekly_templates_refusal`) (SC11). |
| `currency`        | text             | NOT NULL, no default: `catalogue.create_listing` writes the listing's (the caller's, else its owner's, `org.fn_entity_currency`). `trg_service_blueprints_settlement_currency` refuses one outside `settlement_currencies` (22023, ruling M5 (a), #423 (B), FINANCE DB9). |
| `turnaround_days` | smallint, 1–90   | A One-Off's delivery time in days (Decision #217). NULL until the seller states it.                    |
| `meeting_provider` | text             | The room provider a Session or Group Session books into: `google` · `outlook` · `zoom` · `microsoft_teams` · `discord` · `custom` (the `scheduling.events` set). NULL defers to the seller's connected default (`scheduling.fn_conferencing_provider`). |
| `availability_preset_id` | uuid      | The scheduling preset a Session books against (Decision #217(c)); NULL means the owner schedule's default. Replaces the retired `catalogue.listing_availability`. Its FK (→ `scheduling.availability_presets`, SET NULL) is in `00000031`, because the presets table is created after this file. |
| `cover_file_id`   | uuid → `files.items` | The card hero. For a catalogue listing it mirrors showcase slot 1 (rendition, else original), written by `catalogue.apply_listing_media`. |
| `rating_average` / `rating_count` | numeric / integer | **Derived** from the visible `reviews.entity_reviews` that carry the listing in `service_blueprint_id` — its provider's reviews bought through it (`reviews.recalculate_entity_rating`, Decision #487). A client write is refused by `trg_service_blueprints_derived` (`security.fn_guard_derived_columns`). |

## `marketplace.promoted_placements` — the promoted-placement ledger

One row per promotion: `sponsor_user_id`, the promoted `entity_type`
(`service` · `product` · `freelancer` · `team` · `project`) and `entity_id`, the `surface`
(`explore_home` · `explore_results` · `view_rail`), the window `starts_at` → `ends_at`
(`ends_at > starts_at`), an optional `cancelled_at` not before `starts_at`, and `spend_cents` + `currency`.
`allocation` (text, NOT NULL `DEFAULT 'plan'`) is what pays for it: `plan` · `earned` · `paid` · `sale_share`
(a `sale_share` row is always a product). Zod: `PromotedPlacementRowSchema` (`@projective/types/catalogue`).

A promotion is metered in counted clicks, not days (Decision #770; numbers in `finance-model.md` §16.10):

| Column | Type | Notes |
| :-- | :-- | :-- |
| `niche` | `text` | `<kind>:<category>` (`marketplace.fn_promotion_niche`, mirrored by `promotionNicheOf`): what admission, the share cap and the posted price are worked out over. |
| `queued_at` / `admitted_at` | `timestamptz` | `admitted_at` NULL is still waiting for room in its niche; admission restarts the window. |
| `paused_at` / `paused_reason` | `timestamptz` / `text` | Both or neither. `click_rate` (the scan found too many clicks for the views) or `budget` (a recovery took the money set aside). |
| `clicks_quota` / `clicks_delivered` | `integer` / `numeric(10,2)` | What it must deliver and has. The quota is NULL exactly on `sale_share`. A related search's click counts a half. |
| `delivered_at` | `timestamptz` | When the quota was reached. |
| `price_per_click_cents` / `budget_cents` | `bigint` | Set exactly on `paid`: the price it started at and quota × price. |
| `pot_id` | `uuid` → `finance.wallet_pots` (`00000036`) | Where a `paid` budget is held. |
| `settled_at` | `timestamptz` | Every click charged or given back, and the unused budget released. |
| `spend_cents` | `bigint` | What has been charged so far; 0 on every other allocation. |

**Organic ranking is never for sale (Decision #454).** A live placement buys a separately labelled
"Promoted" slot at a fixed position, never a place in the ranked order, and never a mark on the listing's
organic card. The state is derived, never stored (`marketplace.fn_promotion_state`; PRODUCT_MANAGEMENT
§Domain lifecycles). Its writers are the `promote_listing` / `stop_listing_promotion` doors, the event
door and the jobs ([Functions.md](Functions.md)); a row is never deleted. `catalogue.listings.promoted` is
kept in step as a console hint, and every reader answers from this ledger instead. The seed writes one
live promotion per sponsored corpus listing, at most one per seller, on `explore_results`.

`view_rail` is not sold or rendered, and `explore_home` is refused while `promo_personal_enabled` is off.

## What promotions are measured in (Decision #770)

| Table | One row per | Holds |
| :-- | :-- | :-- |
| `marketplace.promotion_events` | a promoted card seen, clicked or hidden | `placement_id`, `kind` (`view` · `click` · `hide`), `viewer_user_id` (NULL for a guest), `session_id`, `tier` (`match` · `related` · `personal`), `surface`, the rail's `niche`, `similarity`, `position`, `nonce` (the signed token's, so one card is one view and one click), `counted` (0–1) or `uncounted_reason` (`ended` · `paused` · `guest` · `own` · `repeat`), `charge_cents`, `charge_id`, `reversed_at`. Views and hides are swept after `promo_view_retention_days` (90); clicks stay, because they are what was charged. |
| `marketplace.promotion_daily` | a promotion, a UTC day and a tier | `views`, `viewers`, `clicks`, `counted_clicks`, `hides`, `orders`, `charge_cents`: the totals that outlive the view rows, rebuilt nightly for the last four days. |
| `marketplace.promotion_slots` | a UTC day, surface, niche and outcome | `slots`: how every slot on offer was used. Filled (`match` · `related` · `personal`) or empty (`no_supply`, nobody relevant · `held`, a limit held them back · `suppressed`, the search found nothing close). No viewer is in it. Admission reads a niche's traffic here. |
| `marketplace.promotion_rate_cards` | a niche and a Monday | `price_cents` + `currency` a click, with the `demand_cents` and `weekly_clicks` it came from. |
| `marketplace.promotion_mutes` | a person and a listing | `reason` (`click` · `hide`) and `muted_until`: not shown to them as promoted until then. Organic results never read it. |

Nothing is recorded for a 13–17 account. Every one of these is written by the server's definer doors only,
and no client role reads any of them.

## `marketplace.quote_requests` — "Request a custom quote"

A buyer (`requester_user_id`) describes a `scope` against a published blueprint (`blueprint_id`) and
its seller (`host_user_id`), with an optional soft budget (`budget_cents` requires `currency`) and a
free-text `timeline`. Nothing is reserved, charged or escrowed. The parties and the blueprint cannot
change once written (`trg_quote_requests_parties`, `security.fn_guard_immutable_columns`).

| Column           | Type          | Notes                                                                                          |
| :--------------- | :------------ | :--------------------------------------------------------------------------------------------- |
| `status`         | `text`        | `sent` · `answered` · `accepted` · `declined` · `withdrawn` (Decision #458; PRODUCT_MANAGEMENT §3.5). |
| `answered_at`    | `timestamptz` | Set by the first offer. Required while `answered` or `accepted`.                              |
| `closed_at`      | `timestamptz` | Set exactly when `accepted`, `declined` or `withdrawn` (`quote_requests_closed_at_check`).      |
| `decline_reason` | `text`        | The host's reason, at most 280 characters, only on a `declined` row.                           |
| `answers`        | `jsonb`       | The buyer's answers to the listing's own questions, keyed by question id (an object, `quote_requests_answers_check`); `{}` when none. Decision #522. A file question's answer is `[{ fileId, name }]`: `trg_quote_requests_answer_files` grants the seller each file on the way in and revokes it on `withdrawn`, and the file cannot be deleted while the request is `sent` or `answered` ([files](../files/Functions.md#-files-a-buyers-answer-carries-to-a-seller-marketplace-sc13), SC13, #639, #648). |
| `origin`         | `text`        | `buyer` (`request_quote`) or `host` (a seller's own quote from a conversation, `issue_quote`, born `answered`). Decision #522. |

One open (`sent` / `answered`) request per buyer per blueprint: `uq_quote_requests_open` (00004012),
which `marketplace.request_quote` refuses ahead of as `already_open`. Indexed by blueprint for the
pipeline's quote arm and by requester for the pair read.

## `marketplace.quote_offers` — the host's priced answer (Decision #458)

One row per offer sent on a request; a revision is a new row, so history stays.

| Column             | Type          | Notes                                                                                    |
| :----------------- | :------------ | :--------------------------------------------------------------------------------------- |
| `id`               | `uuid` PK     |                                                                                          |
| `quote_request_id` | `uuid` FK     | `marketplace.quote_requests(id)`, `ON DELETE CASCADE`.                                   |
| `author_user_id`   | `uuid` FK     | The request's host when they priced it; `org.users_public`.                              |
| `scope`            | `text`        | 1–4000 characters; the engagement's brief once paid for.                                 |
| `deliverables`     | `text[]`      | A checklist inside one escrow, at most 12 items of 160 characters (the stage writer's bounds). |
| `price_cents`      | `bigint`      | `> 0`, in `currency`.                                                                    |
| `currency`         | `text`        | The blueprint's own currency, set by the door, never by the caller.                     |
| `turnaround_days`  | `smallint`    | 1–90, the blueprint's own range; the paid engagement's due date is payment + this.       |
| `expires_at`       | `timestamptz` | 3–30 days after `created_at` (`quote_offers_expiry_window_check`).                       |
| `terms_hash`       | `text`        | Hex SHA-256 of the offer's canonical terms (`fn_quote_terms`), stamped from the row on insert (`trg_quote_offers_stamp`); never written by a caller. Decision #522. |
| `status`           | `text`        | `pending` · `accepted` · `declined` · `withdrawn`. `expired` is derived: `pending` past `expires_at`. |
| `superseded_by`    | `uuid` FK     | Self-reference to the offer that replaced it; only on a `withdrawn` row; `ON DELETE SET NULL`. |
| `decided_at`       | `timestamptz` | Set exactly when it leaves `pending`.                                                    |

At most one `pending` and one `accepted` offer per request (`uq_quote_offers_one_pending`,
`uq_quote_offers_one_accepted`, 00004012). An accepted offer's basket line carries its id in
`finance.basket_items.metadata ->> 'quoteOfferId'` (and its `quoteTermsHash`), and
`uq_basket_items_live_quote_offer` (00004005) allows one live line per offer across every basket. The
paid line is `finance.order_lines.quote_offer_id` (one per offer, `uq_order_lines_quote_offer`).

**Frozen (Decision #522).** `trg_quote_offers_kept` (`fn_quote_record_kept`) refuses any UPDATE that
changes a column other than `status`, `superseded_by`, `decided_at` and `updated_at` (`terms_frozen`),
for every role including the owner: a revision is a new row with its own hash. A direct DELETE of an
offer or a request is refused (`record_kept`); the cascade of an erased account still passes.

## `marketplace.quote_events` — the quote record (Decision #522)

Append-only: one row per move on a request, written only by the doors in 00001177 and by
`finance.place_wallet_order` (the `paid` move). Never updated, never deleted directly
(`trg_quote_events_kept`). Each row also has a quote card in the pair's conversation
(`comms.dm_messages.quote_event_id`).

| Column             | Type          | Notes                                                                                     |
| :----------------- | :------------ | :---------------------------------------------------------------------------------------- |
| `id`               | `uuid` PK     |                                                                                           |
| `quote_request_id` | `uuid` FK     | `marketplace.quote_requests(id)`, `ON DELETE CASCADE`.                                    |
| `quote_offer_id`   | `uuid` FK     | The offer the move concerned; `NULL` for a request-only move (asked, declined, withdrawn). |
| `actor_user_id`    | `uuid` FK     | Who moved (the door's `auth.uid()`).                                                       |
| `kind`             | `text`        | `requested` · `issued` · `offer_sent` · `offer_revised` · `offer_withdrawn` · `request_declined` · `offer_accepted` · `offer_declined` · `request_withdrawn` · `paid`. |
| `terms`            | `jsonb`       | The offer's canonical terms as they stood at the move (`fn_quote_terms`); with `terms_hash`, both or neither. |
| `terms_hash`       | `text`        | Hex SHA-256 of `terms`; on `offer_accepted` it is the hash the buyer accepted.            |
| `detail`           | `jsonb`       | `{reason}` on a decline; `{order_line_id, project_id, escrow_id}` on `paid`.               |
| `created_at`       | `timestamptz` |                                                                                           |

Indexed by request (newest first) and by offer (00004012).
