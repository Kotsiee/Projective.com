# catalogue: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute none of them. The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

## The seller console's write doors — [`00001170_functions_catalogue.sql`](../../../supabase/migrations/00001170_functions_catalogue.sql)

A listing is **two rows that must agree**: the `catalogue.listings` row the console edits, and the
subject it points at — a `catalogue.products` row or a `marketplace.service_blueprints` row. The
subject is what the rest of the platform reads: checkout re-prices a product from
`products.price_cents` (`finance.place_wallet_order`), and booking and discovery read a service's
delivery terms from its blueprint. Written as separate PostgREST requests, a save that failed
halfway would leave the card and the charge disagreeing about the price. So each operation is **one
function, and therefore one transaction**.

The write doors are `SECURITY INVOKER` on purpose. The catalogue and marketplace policies
(`00002018`, `00002020`) already say who may write what, and running as the caller keeps them the
gate; a definer would have to restate them, and a restated rule can drift. The exception is the
publish door (Decision #494 (B)): a client write to `status`, `published_at`, `promoted` or
`is_published` is refused for every client role (`00001895`), the doors included, so
`set_listing_status` and `set_listings_status` are definers that keep their own ownership check.
Who may write a listing is one rule (Decision #500 (A)): `fn_manages_listing`, a personal listing's
owner or any active holder of `publish_listings` on the owning team, whoever created it. Every door,
both freeze hooks and the child policies ask it; a hard delete asks `fn_may_delete_listing`.
What a published listing keeps is held on the tables (`trg_published_locks`, below), so a direct
PATCH meets the refusal the editor gives. Under RLS an UPDATE the
caller may not make does not raise, it matches nothing — so every subject UPDATE checks its row
count and raises rather than letting a save update the listing but not its product.

| Function                                                          | Security | Does                                                                                                                                                                                                                                                                                                                     |
| :---------------------------------------------------------------- | :------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_listing(p_actor, p_kind, p_title, p_delivery_model?, p_team?, p_currency?, p_create_category?)` | DEFINER door, `service_role` (T&S SN4); INVOKER body `fn_create_listing` | A new **draft** and its subject, unpriced and unpublished, in `p_currency` (default: its owner's, `org.fn_entity_currency(p_team)`, ruling M5 (b); upper-cased, `^[A-Z]{3}$`, and a settlement currency, `org.trg_settlement_currency` 22023, FINANCE DB9) and optionally a CREATE category. Returns `{ listing_id, slug }`; the subject's `svc-`/`prd-` slug (minted by `security.fn_slug_guard`) is the listing's console AND public address. A service needs a delivery model and a `org.freelancer_profiles` row — a buyer account has nothing to deliver it from. `p_team` requires `publish_listings` on that team (`org.fn_member_can`, Decision #500 (A)), refused `42501` "Only a team member who can publish listings can list for this team". |
| `save_listing(p_actor, p_listing, p_patch jsonb)`                 | DEFINER door, `service_role` (T&S SN4); INVOKER body `fn_save_listing` | Applies an editor patch to a listing the caller manages (`fn_manages_listing`: a team's listing is any `publish_listings` holder's to edit, whoever created it, Decision #500 (A)) and returns `{ listing_id, updated_at }`. Only keys **present** change (absent keeps, JSON `null` clears), so a partial autosave cannot wipe what it did not send. The whole patch is validated before anything is written. Mirrors title, description, category, price and terms onto the subject in the same transaction, and decodes the `offer` / `seo` envelopes onto the flat keys (below). The tag, skill and collection sets are replaced whole. The showcase has its own door; availability is a preset binding. |
| `set_listing_status(p_listing, p_status)`                         | DEFINER  | The one door to a listing's lifecycle (Decision #494). Moves a listing through `draft · published · paused · archived` (archiving is the removal for any listing with buyer history; `delete_listing` is the one hard delete, for those without), by whoever manages it (`fn_manages_listing`, Decision #500 (A)). Publishing runs **the publish gate** — a title, a price, an **image in showcase slot 1**, for a Pipeline **at least one stage** and for a product **a file to deliver** (a `file_manifest` entry naming a library file, MK-60) — here as well as on the page, so a hand-built request cannot publish what the console would refuse. A service's `is_published` follows the listing; a product's publish (first or again) **freezes its files** through `fn_freeze_product_version` (Decision #488), and a session listing's freezes its plan's files through `fn_freeze_session_plan_version` (MARKETPLACE SC12, Decision #638). A **first** publish (`published_at` empty before it) emits `catalogue.listing_published` to the owning party's followers (`org.profile_follows`, `user` or `team`), never the publisher, through `comms.fn_notify` with the `listing_published:<party type>:<party id>` group key and `/view/<slug>`; the catalog's one-day window folds a day's publishes, a batch's included, into one notice per seller (#494 (C)). A resume, a re-publish from draft or an account restore tells no one. While an operator's **takedown hold** stands (`takedown_at`, MARKETPLACE SC8, Decision #496 (B)), `published` is refused `PT423`; draft, paused and archived stay the seller's. The status write itself is `fn_apply_listing_status`, shared with `ops.take_down_listing`. Returns `{ listing_id, status, version }` — `version` is that freeze's answer, NULL otherwise. |
| `fn_apply_listing_status(p_listing, p_status)`                     | DEFINER  | Internal (MARKETPLACE SC8): the status write `set_listing_status` makes after its checks — the listing's `status` and first-publish stamp, and a service's `is_published` with it (`42501` if the blueprint cannot follow) — shared with the operator's takedown, so a takedown pauses a listing exactly as its seller would. No role may execute it (`00002510`). |
| `fn_freeze_product_version(p_listing)`                            | DEFINER  | Decision #488, ruling A6. For whoever may publish the product listing (`fn_manages_listing`, Decision #500 flag (a)), writes the next `catalogue.product_versions` row from the draft `file_manifest`'s entries that name a library file (in order, one per file, `bytes` / `mime` from `files.items`, the same ownership rule as `fn_listing_file_ok`), locking the product so two publishes cannot both write N + 1. Unchanged files answer the newest version (`created: false`). Returns `{ version_id, version, created, ready }`, or NULL for a service or a draft naming no library file. Refusals: `42501` signed out / not one who manages it · `PB404` · `PG409` not published · `PG422` an attached file is gone from the library (DETAIL `every file it delivers`). Every file it freezes must hold an admitted `catalogue.sale_original_checks` row for its current `content_hash` (MARKETPLACE SC9 phase 2, Decision #658), else `PS422` naming the file. Reached only from `set_listing_status`, a definer since #535, so no client role may execute it (`00002510`); it still re-checks the seller and the status. |
| `mark_product_version_ready(p_version)`                           | DEFINER  | Decision #488. The catalogue service's word that every file of a version now sits in `originals` (it copies them as the service role on publish, and the download route retries the copy). Stamps `ready_at` once; returns it. **Service role only.** |
| `fn_freeze_session_plan_version(p_listing)`                       | DEFINER  | MARKETPLACE SC12, Decision #638 (1). For whoever may publish the Session or Group Session listing (`fn_manages_listing`, Decision #500 flag (a)), writes the next `catalogue.session_plan_versions` row from every plan entry's `attachments` the listing books (its `session_count`; a group session's all), by sitting then in order, one per file per sitting, `bytes` / `mime` from `files.items` under `fn_listing_file_ok`'s ownership rule and an unknown policy written as `manual`, locking the blueprint so two publishes cannot both write N + 1. Unchanged files answer the newest version (`created: false`); a first publish with no file answers NULL; a later one with none writes an empty version, ready at once. Returns `{ version_id, version, created, ready }`. Refusals: `42501` signed out / not one who manages it · `PB404` · `PG409` not published · `PG422` an attached file is gone from the library (DETAIL `every file a session hands over`). Reached only from `set_listing_status`; no client role may execute it (`00002510`). |
| `mark_session_plan_version_ready(p_version)`                      | DEFINER  | MARKETPLACE SC12, Decision #638. The session-files service's word that every file of a session plan version now sits in `originals/sessions/…` (it copies them on publish; the file route retries). Stamps `ready_at` once; returns it. **Service role only.** |
| `fn_record_delivery(p_entitlement, p_file, p_actor)`              | DEFINER  | Decision #488, ruling A8. One completed delivery (a response streamed the whole file to its last byte): stamps `entitlements.first_delivered_at` once and writes a `files.download_events` row (`via = 'purchase'`) while the seller's library row exists (its FK cascades; the entitlement stamp does not). `PB404` for a file outside the entitlement's version. **Service role only** — "downloaded" is never a browser's claim. |
| `fn_is_entitlement_holder(p_type, p_id)`                          | INVOKER  | MARKETPLACE SC9 phase 6, Decision #656. Whether the caller holds a purchase held by (`p_type`, `p_id`): the person, or an active member of the holding team, business or enterprise. The entitlements SELECT policy and both token doors ask it, so "who holds it" has one answer. Granted to `authenticated` (a policy calls it). |
| `create_licence_token(p_entitlement, p_label, p_token_hash)`     | DEFINER  | Decision #656. Mints a registry token on an active `source_code` purchase the caller holds; the service made the secret and passes only its SHA-256. Locks the purchase, so two requests cannot both take the tenth place. Returns `{ id, label, created_at, last_used_at, revoked_at }`. Refusals: `42501` signed out · `22023` a hash that is not 32 bytes, a label over 80 characters or with a control character, a product that is not source code (DETAIL `token_hash` · `label` · `format`) · `PB404` no such purchase the caller holds · `55000` refunded or withdrawn · `54000` 10 live tokens · `23505` a hash already stored. |
| `revoke_licence_token(p_entitlement, p_token)`                     | DEFINER  | Decision #656. Revokes one of the purchase's tokens (idempotent; the row kept), so the resolver ignores it from the next request. `42501` · `PB404` (no such token on that purchase, or a purchase the caller does not hold). A refunded purchase's tokens are still its holder's to revoke. |
| `fn_resolve_licence_token(p_token_hash)`                           | DEFINER  | Decision #656. **Service role only:** the registry's and the gateway's one lookup. A token's SHA-256 to `{ token_id, entitlement_id, entitlement_slug, licence, seats, purchased_at, product_id, product_slug, version_id, version, manifest, ready }`, or NULL (unknown, revoked, refunded or withdrawn, not source code, no version). Stamps `last_used_at` at most every 5 minutes. |
| `set_listings_status(p_listings uuid[], p_status)`                | DEFINER  | The console's batch action (a definer like the door it calls, #494 (B)): `set_listing_status` per listing, each in its own sub-transaction, so one refused listing leaves the rest applied. At most 100 ids, de-duplicated in order. Returns `jsonb[]` of `{ listing_id, ok, code, detail, message }` (`code` = the row's SQLSTATE, e.g. `PG422` with the gate's `detail`). |
| `apply_listing_media(p_listing, p_slots jsonb)`                   | INVOKER  | Replaces the six-slot showcase of a listing the caller manages (`fn_manages_listing`, Decision #500 (A)). It reads the row before it locks it, because under RLS a `FOR UPDATE` skips a row the caller may not update, so a teammate refused hears who may rather than "no such listing". `p_slots` = ≤ 6 `{ position 1–6, file_id, kind, rendition_file_id?, poster_file_id?, alt_text? }`; `[]` clears it. Every file must pass `fn_listing_file_ok` for its kind (a poster is an image). Slot 1 must be an image (`23514`); two items in one position are `22023`. Mirrors slot 1's `rendition_file_id ?? file_id` onto a service's `service_blueprints.cover_file_id` (NULL without a slot 1). A **published** listing keeps a cover: a transaction that leaves it without slot 1 is refused `PG422` DETAIL `a cover image` at commit (`listing_media_keeps_cover`, #494 (d)); pause it first. Returns `{ listing_id, slots, cover_file_id }`. |
| `duplicate_listing(p_actor, p_listing)`                           | DEFINER door, `service_role` (T&S SN4); INVOKER body `fn_duplicate_listing` | Copies the listing as a new **draft**: its subject (every column, through a row-to-json round trip), the showcase by file id, skills, tags and the seller's own collections, under a freshly minted `svc-`/`prd-` slug and a "(copy)" title, unpublished, unpromoted and with zeroed derived counters. A service bound to a `service`-scoped preset (forked for the original) falls back to the schedule default; a `library` binding is kept. Whoever manages the listing copies it (`fn_manages_listing`, Decision #500 (A)); the copy is the copier's (`owner_user_id`, and a service's `freelancer_profile_id`, so copying a service needs a freelancer profile), and a team's listing copies as the team's. A listing under a takedown hold is not copied (`PT423`): a copy would put the claimed work back on sale. Returns `{ listing_id, slug }`. |
| `delete_listing(p_listing)`                                       | DEFINER  | The one hard delete (Decision #221, the #163 carve-out from root §5 applied to listings): for a caller `fn_may_delete_listing` admits (a personal listing's owner; a team listing's creator while still a `publish_listings` holder, or a member at the admin or owner rank, Decision #500 (A); otherwise `42501` in those words), removes a listing **no buyer has engaged with** — locks its subject, counts `fn_listing_engagements`, refuses `PE409` on anything above zero — then deletes the listing (media, skills, tags and collection rows cascade), its product or service blueprint (minted for it alone; the blueprint's search row, auto-responses and service-scoped preset fork cascade), a product's `search.catalogue_index` row, and every `org.user_bookmarks` / `org.recent_views` row on the subject. Analytics rows (`daily_rollups`, `interest_events`) are soft references and stay. A definer because the engagement rows are buyers'. Returns `{ listing_id, kind }`. Anything with history is archived instead (`set_listing_status`), and so is a listing under a takedown hold (`PT423`): it is the record of a copyright claim (MARKETPLACE SC8). |
| `get_listing_engagement(p_listings uuid[])`                      | DEFINER  | `TABLE(listing_id, engagements)` for up to 200 listings the caller may delete (`fn_may_delete_listing`, Decision #500 (A); others are omitted, so an absent row means "archive only"); the console's `ListingSummary.deletable`. `22023` over 200 ids. |
| `fn_listing_engagements(p_listing)`                              | DEFINER  | Internal (granted to `service_role` only). The number of buyer-held rows against the listing or its subject: inquiry threads (`dm_threads.subject_listing_id`), and for a service quote requests, discovery calls, instantiated projects, `service_instantiations`, waitlist places, service-kind basket and order lines, `service_blueprint` reviews and paid placements; for a product its `digital_product` basket and order lines, reviews and placements. |
| `fn_listing_file_ok(p_file, p_team, p_mime_prefix?)`              | INVOKER  | May the caller put this file on a listing? Live, `status = 'uploaded'` (never quarantined), of the given MIME family, and the caller's own — or the listing team's while they are an active member. |
| `fn_form_archetype(kind, delivery_model)`, `fn_stage_shape_ok(jsonb)`, `fn_team_role_shape_ok(jsonb)` | INVOKER, IMMUTABLE | Pure helpers: the form archetype (`formArchetypeOf`, Decision #217(a)) and the element checks `save_listing` applies to `stage_template` and `team_roles`. |
| `fn_tier_price_ok(jsonb)`, `fn_tier_prices_ordered(jsonb)` | INVOKER, IMMUTABLE | Pure helpers (Decision #417): a stage's own tier price is absent, JSON `null` or a whole non-negative number; and on a tiered listing a stage's `lowPriceCents` is not above its `priceCents` nor its `highPriceCents` below it, nor Low above High, each compared only where both are set (`tierPriceProblem` in `@projective/types/catalogue`). |
| `get_listing_sales(p_listing_ids uuid[], p_since timestamptz?)`   | DEFINER  | Per listing, per currency, per week: completed (`confirmed` / `invoiced`) order lines and their gross. A definer because the order lines are the BUYERS' rows, which the seller's policies cannot read — and it answers only for listings the caller owns or whose owning team they actively belong to, so it discloses nothing about any other seller. `p_since` NULL is all time. |
| `get_listing_rollups(p_listing_ids uuid[], p_from date, p_to date)` | INVOKER  | `TABLE(day, metric, subject_id, dimensions, value, sample_count)`: the `subject_kind = 'listing'` rows of `analytics.daily_rollups` for those listings over `[p_from, p_to]` (nothing when the range exceeds 800 days), ordered for paging. The Analytics view and tab read the rollups through it because `analytics` is not a PostgREST-exposed schema; INVOKER, so the table's own policy (`fn_subject_visible('listing')`: the owner, or a `publish_listings` holder on the owning team) still decides each row. |

Recognised `save_listing` keys (Decision #217):

- **Listing:** `title` · `category` · `description_html` · `description_text` · `delivery_label` ·
  `amount_cents` · `ticket_price_cents` · `session_price_cents` · `seats_per_session` ·
  `free_revisions` · `extra_revision_price_cents` · `seo_title` · `seo_description` (blank → NULL) ·
  `create_category` · `currency` (an ISO-4217 code, upper-cased, mirrored onto the subject; changeable
  only while `published_at` is NULL, i.e. the listing has never been live — after that a different
  code is `22023` DETAIL `currency`, held by `trg_published_locks` on the listing, its product and its
  blueprint, so a direct write meets it too. The service sends it with the prices it re-states, in its minor
  units). On a One-Off, Direct Deliverable or Pipeline (the model after the save), a save carrying a
  price key refuses a positive `extra_revision_price_cents` above half the price it revises (the
  Pipeline's `ticket_price_cents`, else `amount_cents`, floored: `extra > base / 2`) or with no price
  to revise, `22023` DETAIL `extra_revision_price_cents` (Decision #525). `NULL` (unpriced) and `0`
  (free rounds, the editor's **Unlimited revisions**) always pass; Session, Group Session and product
  listings are not judged.
- **Service** (refused on a product, `22023` DETAIL `kind`): `delivery_model` (only while the listing
  is a **draft** — a live listing is archived and recreated instead, `22023` DETAIL `delivery_model`)
  · `intake` (a list; once `published_at` is set — even back in draft — the questions' ids, order and
  kinds must match the stored `intake_fields`, else `22023` DETAIL `intake`; wording and options may
  change, `flows/service-creation.md` §1.1; both locks are `trg_published_locks`'s, Decision #494) ·
  `stage_template` (a **published** Pipeline keeps at least one stage, else `PG422` DETAIL `at least
  one stage`, #494 (d))
  (≤ 12; each element a name of 1–80, ≤ 12 deliverables, `startTrigger` ∈ `on_project_start` ·
  `after_previous` · `fixed_offset`, `lagDays` an integer 0–90, `chainReaction` boolean, `intensity`
  ∈ `low` · `standard` · `high`, and `lowPriceCents` / `highPriceCents` whole non-negative numbers or
  `null`; on a listing the save leaves tiered, a Low price above the stage's price or a High price
  below it is `22023` DETAIL `stage_template.<i>`, Decision #417; a non-empty template on a Direct
  Deliverable, which instantiates as one Delivery stage, is `22023` DETAIL `stage_template`,
  Decision #525) · `allow_tiered_intensity` (a
  boolean, else `22023`; the Pipeline offer's `allowTieredIntensity`) ·
  `team_roles` (≤ 12, a name and a headcount of 1–20) · `deliverables` (≤ 24 lines of ≤ 140) ·
  `turnaround_days` · `session_minutes` · `session_count` · `session_plan` (≤ 52 objects, each an
  optional `title` string of ≤ 80 and `description` of ≤ 600, and an optional `durationMinutes`, a
  whole 15–600 in fives, else `22023` DETAIL `session_plan.<i>`; an optional `attachments` array of
  ≤ 8 `{ fileId, name, revealPolicy }`, each named once with a known policy, else `22023` DETAIL
  `session_plan.<i>.attachments.<j>`, and each the seller's own library file, else `42501` with the
  same DETAIL, MARKETPLACE SC12, Decision #638) ·
  `session_rolling` (a boolean, else `22023`; a rolling row must hold one sitting and no plan, else
  the table's `check_violation`, Decision #411) · `meeting_provider` · `max_seats_per_cohort` ·
  `allow_continuous_enrollment` · `pricing_unit` (`per_session` or `per_hour`, else `22023` DETAIL
  `pricing_unit`; the session and cohort offers' `pricingUnit`. Judged on the listing as the save
  leaves it, sittings with lengths of their own on a listing not priced per hour are `22023` DETAIL
  `pricing_unit`, the rule `ck_service_blueprints_session_lengths` also holds on the table; SC10,
  Decision #642).
- **Product** (refused on a service): `format` · `licence` · `attribution_required` · `file_manifest`.
- **Children:** `skills` (`org.skills` labels; an unknown label is dropped, not invented) · `tags`
  (at most 10) · `collections` (names).
- **Envelopes:** `offer` — a `ListingOfferSchema` value (camelCase, discriminated by `archetype`),
  decoded per archetype onto the keys above (`milestones`/`stages` → `stage_template`, `scope` →
  `deliverables`, `turnaroundDays`, `teamRoles`, `minutes`/`count`/`meetingProvider`, `plan` →
  `session_plan`, `rolling` → `session_rolling` (a cohort offer always writes `session_rolling` false),
  `maxSeatsPerCohort`/`continuousEnrollment`, `format`/`licence`/`attributionRequired`/
  `attachments` → `file_manifest`). The archetype must be the listing's (`22023` DETAIL
  `offer.archetype`), except that a session ↔ cohort offer is the solo/cohort toggle and sets
  `delivery_model`. `seo` — `{ seoTitle, seoDescription, createCategory, tags }`.
- **Guard:** `expected_updated_at` — the `updated_at` the editor loaded, compared to the millisecond.
  A mismatch is `PC409` with `DETAIL` `stale:<current updated_at>`.

The retired `media` and `availability` keys are no longer read.

**Refusal codes** (the thin route maps each to an HTTP status):

| SQLSTATE | Meaning                                                                                      | HTTP |
| :------- | :------------------------------------------------------------------------------------------- | :--- |
| `42501`  | Not signed in; not one who manages the listing (its owner, or for a team's a `publish_listings` holder; a delete: its creator while still a holder, or an admin or owner), each refusal saying who may (Decision #500 (A)); not a freelancer (services, a copy included); creating for a team without `publish_listings`; the subject could not be updated with the listing; a showcase or attachment file that is not the caller's (or not of its kind); a direct write to `status`, `published_at`, `promoted` or `is_published`, or an INSERT that is not a draft (Decision #494). | 403  |
| `22023`  | A malformed request — a blank title, an unknown kind, status, delivery model or currency, a malformed stage / role / scope / manifest / showcase, an offer for the wrong archetype, product keys on a service (or the reverse), a delivery-model change on a live listing, a currency change or a question id / order / kind change on a listing that has been published, a batch of more than 100. `DETAIL` names the key (`stage_template.2`, `slots.0`, …). | 422  |
| `PB404`  | No such listing (or one RLS hides from the caller).                                          | 404  |
| `PC409`  | `save_listing`'s `expected_updated_at` is stale; `DETAIL` `stale:<current updated_at>`.     | 409  |
| `PG422`  | The publish gate. `DETAIL` lists what is missing, separated by `\|` (`a price\|a cover image\|at least one stage\|a file to deliver`), which the console names back to the seller. Also the 11th tag (`DETAIL` `tags_max`), and a published listing losing its last cover (`a cover image`) or a Pipeline its last stage (`at least one stage`). | 422  |
| `PE409`  | `delete_listing` on a listing with buyer history; `DETAIL` is the count. The console says to archive it instead. | 409  |
| `55000`  | `create_licence_token` on a refunded or withdrawn purchase (Decision #656).                     | 409  |
| `54000`  | `create_licence_token` past 10 live tokens on one purchase; revoke one first (Decision #656).   | 409  |
| `PT423`  | An operator's takedown hold stands (MARKETPLACE SC8, Decision #496 (B); `DETAIL` `takedown`): `set_listing_status` refuses `published`, and `duplicate_listing` and `delete_listing` refuse the listing. The sentence says why; the editor shows the hold and its reason above the form. | 423  |
| `PS422`  | A file the product delivers hasn't passed the sale-original check for its current bytes (MARKETPLACE SC9 phase 2, Decision #658; `DETAIL` `sale_original`), raised by the publish freeze. The service checks at attach and before publishing, so this is a direct call's refusal. | 422  |
| `23514`  | A video in showcase slot 1, or a position outside 1–6.                                        | 422  |
| `PM403`  | The seller is under 18. Raised by `catalogue.trg_listings_publish_age_gate` (BEFORE INSERT / UPDATE OF `status` on `catalogue.listings`) on any move to `published`, so no write path publishes past it (Decision #190). | 403  |
| `PK403`  | `payout_not_ready: …` — the seller of a **product** or **session** listing (`session`, `group_session`) cannot be paid yet. Raised by `catalogue.trg_listings_publish_payout_gate` (BEFORE INSERT / UPDATE OF `status`, after the age gate) on any move to `published`, a resume from `paused` included, through `finance.fn_assert_payout_ready` for the owner — a team listing for the team, so every shareholder (Decision #337, ruling M4). HINT `self` (the publisher, linked to Settings → Verification) or `team`, with the unready shareholders' handles in DETAIL for a team lead. A Pipeline, one-off or direct-deliverable service binds no seller and publishes freely (FA K3); drafting is never gated. | 403  |

**Grants** ([`00002510_permissions_function_grants.sql`](../../../supabase/migrations/00002510_permissions_function_grants.sql)):
every door above and `fn_listing_file_ok` are `REVOKE`d from `public` and `anon` and
`EXECUTE`-granted to `authenticated` and `service_role` only — except `fn_listing_engagements`,
which is also revoked from `authenticated` (only the two definers that gate it call it), and
`fn_freeze_product_version`, reached only from the definer publish door (#535). Indexes added
for its count: `idx_discovery_calls_blueprint` (`00004007`) and `idx_promoted_placements_entity`
(`00004012`).

**Known limit, by design of the policies:** a team-owned listing is VISIBLE to every active member of
the team but editable only by the member who created it (`owner_user_id = auth.uid()` in both
functions and in the UPDATE policy). Letting any member edit needs a team-permission rule, which is
a product decision.

## Requests to sell — `00001170` §Requests to sell (MARKETPLACE SC7, Decision #493)

| Function | Door | What it does |
| :-- | :-- | :-- |
| `request_sale(p_actor, p_stage, p_title, p_file_ids, p_royalty_bp, p_note)` | DEFINER door, `service_role` (T&S SN4); body `fn_request_sale` | The maker asks to sell an asset made on a stage: the caller must have been paid on it (a released escrow to them, or to a team where they hold `publish_listings`), the stage `paid`, its mode not `projective_partner`, neither side 13–17, the caller not the client. 1–24 files they delivered on the stage, each with a whole-file SHA-256; a royalty within `sale_royalty_max_bp`. On `shared_ownership` it is approved at once with no royalty, its draft minted, and the client told (`sale_request.shared_listed`); otherwise the client is told (`sale_request.received`). One open request per stage and maker. Refusals: `42501` · `P0002` not paid on it · `PG409` the stage's refusal or an open request · `22023` title, note, royalty or files. Returns `{ request_id, status, listing_id?, product_id?, slug? }`. |
| `decide_sale_request(p_request, p_approve, p_file_ids, p_note)` | DEFINER, user | The client (the person, or a business member holding `manage_projects`; not 13–17) grants some or all of the files asked for, with their words for the scope, minting the maker's draft and telling them (`sale_request.approved`); or declines, saying why (`sale_request.declined`). ⚖️ A grant refuses `55000` while `sale_grants_enabled` is off. `P0002` to anyone else; `PG409` once decided. |
| `withdraw_sale_request(p_request)` | DEFINER, user | The maker withdraws an open request; the client is told (`sale_request.withdrawn`). |
| `project_sale_requests(p_project)` | DEFINER, read | The Overview's read: the released stages the caller may sell from (mode, refusal, open request, delivered files), every request they made or decide (role, `can_decide`, `can_withdraw`, the draft's slug for its maker), `grants_enabled` and `royalty_max_bp`. |
| `fn_sale_stage_party(p_stage)` / `fn_stage_delivered_files(p_stage, p_team)` / `fn_mint_sale_product(p_request)` | DEFINER, internal | The caller's standing on a stage as its maker; the files delivered on it by the maker (`sha256` only for a whole-file fingerprint); an approved request's draft product (owned by the maker and the selling team, priced 0 in the seller's currency, `sale_request_id` set, the granted files as its manifest) and draft listing. |

`fn_freeze_product_version` refuses (`PG422`) a minted product's file that is neither a granted file nor
one with a granted file's SHA-256, so a draft can deliver only what the client granted. The royalty
every sale pays is `finance.place_wallet_order`'s ([../finance/Functions.md](../finance/Functions.md)).

## Maintained by triggers elsewhere

| Trigger                                                          | Function                                 | Does                                                                                  |
| :--------------------------------------------------------------- | :--------------------------------------- | :------------------------------------------------------------------------------------ |
| `trg_products_slug` / `trg_articles_slug` (`00001890`)           | `security.fn_slug_guard('prd' \| 'art')` | Mints the permanent public address on insert; refuses any change to it.              |
| `trg_entitlements_slug` (`00001890`)                             | `security.fn_slug_guard('ent')`          | Mints a purchase's permanent delivery address (Decision #488).                        |

**Written elsewhere:** `catalogue.entitlements` rows are written only by `finance.place_wallet_order`
(every purchase reaches it; `place_on_account_order` pays through it), in the order line's own
transaction — see [../finance/Functions.md](../finance/Functions.md).
| `trg_products_derived` / `trg_listings_derived` (`00001895`)     | `security.fn_guard_derived_columns(...)` | Refuses client writes to ratings and console counters, and (listings) to `published_at` and `promoted` (Decision #494). |
| `trg_listings_immutable` / `trg_articles_immutable` (`00001895`) | `security.fn_guard_immutable_columns('status')` | A client UPDATE never moves `status`; `trg_articles_derived` holds an article's `published_at`. |
| `trg_service_blueprints_derived` (`00001895`)                    | `security.fn_guard_derived_columns(..., 'is_published')` | A blueprint's publication follows its listing's, through the door only. |
| `trg_*_published_locks` (`00001895`, BEFORE UPDATE on `listings`, `products`, `service_blueprints`) | `catalogue.trg_published_locks()` (INVOKER, client-only) | A published listing's currency (`22023 currency`), its questions' ids/order/kinds (`22023 intake`), a live listing's delivery model (`22023 delivery_model`), a published Pipeline's last stage (`PG422`). |
| `listing_media_keeps_cover` (`00001895`, deferred constraint trigger AFTER DELETE/UPDATE on `listing_media`) | `catalogue.trg_listing_keeps_cover()` (INVOKER, client-only) | A client transaction may not leave a published listing without a slot-1 image (`PG422 a cover image`). |
| `trg_update_ratings` (`00001800`, on `reviews.entity_reviews`)   | `reviews.recalculate_entity_rating()`    | Recomputes `catalogue.products.rating_*` when a `product` review changes.            |
| `trg_listing_tags_max` (`00001800`, BEFORE INSERT on `listing_tags`) | `catalogue.trg_listing_tags_max()` (DEFINER) | Locks the listing and refuses an 11th tag (`PG422` `tags_max`); it sees rows its own statement already inserted. |
| `trg_listing_tags_touch` (`00001800`, AFTER INSERT/UPDATE/DELETE on `listing_tags`) | `search.fn_listing_tags_touch()` | Re-syncs the listing's `services_index` / `catalogue_index` row (tags + fts). See [../search/Functions.md](../search/Functions.md). |

See [../security/Functions.md](../security/Functions.md) and
[../reviews/Functions.md](../reviews/Functions.md).

## The client pipeline — [`00001170_functions_catalogue.sql`](../../../supabase/migrations/00001170_functions_catalogue.sql) (Decision #217, C5)

One read of everyone buying, asking about or booking the caller's listings: one row per engagement,
each carrying its **source table's own status**. The pipeline's lanes
(`inquiries · active ·
action_required · closed`) are derived in TypeScript by `laneOf`
(`packages/types/catalogue/clients.ts`), never stored or returned, so the read invents no statuses
(root CLAUDE.md §5). Zod: `ClientEngagementRowSchema`, pinned column for column by
`client-pipeline.contract.test.ts`.

| Function                                                  | Security | Does                                                                                                                                                                                                                                                                                                |
| :-------------------------------------------------------- | :------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_client_pipeline(p_listing uuid?, p_limit int = 200)` | INVOKER  | `TABLE(engagement_kind, engagement_id, listing_id, buyer_user_id, buyer_kind, buyer_handle, buyer_contact_handle, status, opened_at, last_activity_at, amount_minor, currency, next_event_at, action_reasons text[], href)`, newest activity first, `p_limit` clamped to 1–500. `p_listing` NULL is every listing the caller manages. Every arm's buyer is a person (`buyer_kind` `user`) but an order's (below). No `href` carries a uuid but `?event=` (Decisions #88, #500 (B), SC6). |
| `fn_manages_listing(p_listing uuid)`                      | DEFINER  | True when the caller may manage the listing: its owner when personal, a holder of `publish_listings` on the owning team when a team's (`org.fn_member_can`, the permission twin). Also the `listing` arm of `analytics.fn_subject_visible`, and the write rule of every listing door, both freeze hooks and the child policies (Decision #500 (A)).                                                         |
| `fn_may_delete_listing(p_listing uuid)`                  | DEFINER  | Internal (no role may execute it, `00002510`; `delete_listing` and `get_listing_engagement` call it): whether the caller may hard-delete the listing (Decision #500 (A)). A personal listing's owner; a team listing's creator while they still hold `publish_listings`, or an active member at the admin or owner rank (`org.fn_preset_rank`; a custom role ranks as its base preset). |
| `fn_candidate_listings(p_listing uuid?)`                  | DEFINER  | The caller's personal listings by owner and their active teams' listings by membership, both by index, so neither reader scans the catalogue; `fn_manages_listing` then decides each.                                                                                                               |
| `fn_seller_order_lines(p_listing uuid?)`                  | DEFINER  | The order lines that bought the caller's managed listings, narrowed to the buyer, the order's status, `placed_at` / `updated_at`, the line's total, currency and `scheduled_at`. The buyer is the order's owner: `buyer_kind` is `finance.orders.owner_type` verbatim; `buyer_handle` a person's username or a team's or business's slug, with the entity's owner as `buyer_contact_handle` (`buyer_user_id` NULL), since a message is person-to-person (#422 (b), #500 (C)). An enterprise has no handle and stays unnamed. Never the payment method, card, promo, totals or other sellers' lines. |

**Arms** (the pipeline is INVOKER, so each answers under the caller's own policies):

| `engagement_kind`  | Source                                                             | `status` (verbatim)                         | `action_reasons`                                                                                     | `href`                                                     |
| :----------------- | :----------------------------------------------------------------- | :------------------------------------------ | :--------------------------------------------------------------------------------------------------- | :--------------------------------------------------------- |
| `inquiry`          | `comms.dm_threads` `service_inquiry` with `subject_listing_id`     | the seller's `dm_participants.inbox_folder` | `inquiry_unanswered` — the last message is not the seller's                                          | `/messages/dm-<buyer handle>` (303 to the pair's `cht-` thread); the buyer is the thread's `created_by_user_id` (an inquiry is opened by its buyer and holds no third person), since the participants policy shows only the caller's own row |
| `quote`            | `marketplace.quote_requests` on the listing's blueprint; the amount is the live (pending or accepted) offer's price, else the soft budget (Decision #458) | `sent · answered · accepted · declined · withdrawn` | `inquiry_unanswered` while `sent`                                                                    | `/messages/dm-<buyer handle>`                              |
| `discovery_call`   | `scheduling.discovery_calls.service_blueprint_id`                  | `scheduling.call_status`                    | `inquiry_unanswered` while `proposed`; `reschedule_open`                                             | `/calendar?event=<event id>`, else the DM                  |
| `order`            | `fn_seller_order_lines` (non-session lines)                        | `finance.order_status`                      | —                                                                                                    | `/messages/dm-<buyer handle>`; a team's or business's order `/messages/dm-<its owner>` |
| `session_booking`  | `projects.cohort_memberships` on the listing's session engagements | `active · cancelled · completed`            | `handshake_pending` (round 0 collecting); `reschedule_open`; `dispute_open`                          | `/calendar?event=<next sitting's event>`, else the project |
| `pipeline_project` | `projects.projects.source_blueprint_id`, `session_kind = 'none'`   | `project_status`                            | `revision_requested`; `reschedule_open`; `dispute_open`; `submission_pending` (a drafted submission) | `/projects/<prj- slug>`                                    |

`reschedule_open` is an open round (`collecting · awaiting_counterparty · voting`) the seller did
not open; `dispute_open` a dispute in `open · awaiting_response · under_review` on the engagement's
escrow. `amount_minor` is the line total (order, session), the quote's budget, the call's fee or the
project's budget. `next_event_at` is the next scheduled sitting, the pending call or the project's
next calendar event.

**Why the order arm is a definer.** `finance.orders` / `order_lines` are the buyer's rows
(`View own orders`), so an INVOKER read would show a seller none of their sales. Ruled 2026-10-14: a
narrow definer projection (like `get_listing_sales` above), not a seller policy on the buyer's whole
order row.

**What RLS leaves out, by design.** A buyer's instantiated pipeline project is visible only once the
seller is engaged on it (a participant row or a live stage assignment, `has_project_access`); a
quote request only to its host. The buyer, though a party to every one of these rows, gets no
pipeline for the seller's listings: every arm starts from `fn_manages_listing`.

**Grants** (`00002510`, region "Listing analytics and the client pipeline"): all four are `REVOKE`d
from `public` and `anon` and granted to `authenticated` and `service_role`.

**Indexes** (`00004012_indexes_catalogue_marketplace.sql`, and the C5 regions of `00004003` /
`00004005` / `00004007`): listings by owner and owning team, quote requests by blueprint, order
lines by item, open reschedule rounds, a sitting's calendar mirror, open revision requests. Checked
with `EXPLAIN` under `enable_seqscan = off` on the seeded database: no arm keeps a sequential scan.

Probe: [`supabase/probes/listing_analytics.sql`](../../../supabase/probes/listing_analytics.sql) §5
— one row per arm for the seller, none for the buyer or a stranger.

## Public copy refused at the floor (`00001895`, T&S P2a, Decision #634)

`security.tg_refuse_public_pii` holds every public column, on every write:
`trg_listings_public_copy` (`catalogue.listings`: `title`, `description`, `description_text`,
`seo_title`, `seo_description`, `delivery_label`), `trg_products_public_copy` (`catalogue.products`:
`title`, `description`, `description_text`, `specs`, `compatibility`, `file_manifest`) and
`trg_articles_public_copy` (`catalogue.articles`: `title`, `topic`, `summary`, `body`, `body_text`;
an article is public copy, #622 (A)). A listing's tags and its collections are a seller's words
too (PRD-D18, Decision #737): `trg_listing_tags_public_copy` (`catalogue.listing_tags.tag`) and
`trg_collections_public_copy` (`catalogue.collections`: `name`, `description_text`). `save_listing`
is their one writer (no client role holds a write grant on either table, #621 (C)); the catalogue
service screens the tags and collection names it sends (Sightengine) first, a batch "add to
collection" included. A refusal is `22023` naming the column (DETAIL) with HINT `public_copy`, which
the write service answers as a `422` on that field (a refused `tag` on `tags`, a refused collection
`name` on `collections`; a batch row reads the sentence alone); the functions are documented in
[security/Functions.md](../security/Functions.md#public-copy-refuses-contact-and-payment-details-00001001-ts-p2a-decision-634).
Probe:
[`supabase/probes/public_copy_refusal.sql`](../../../supabase/probes/public_copy_refusal.sql); tags
and collections column by column:
[`supabase/probes/public_profile_copy.sql`](../../../supabase/probes/public_profile_copy.sql).
