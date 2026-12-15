# projects Schema: Tables

The `projects` schema is the functional core of the platform. It manages the lifecycle of work, from
project definition and stage-based modularity to staffing, execution, and revision tracking.

**30 tables**, all declared in `supabase/migrations/00000015_tables_projects.sql` (indexes in
`00004003_indexes_projects.sql`, triggers in `00001820`/`00001850`/`00001890`). Column lists below
follow the migration's own order. A column is **nullable with no default** unless its Notes say
otherwise; enum values are quoted from `00000003_enums_core.sql` / `00000004_enums_domains.sql`.

## 📑 Core Project Management

### `projects.projects`

The top-level container for all collaborative work. It defines global settings, legal requirements,
and high-level metadata.

| Column                      | Type                          | Notes                                                                                                   |
| :-------------------------- | :---------------------------- | :------------------------------------------------------------------------------------------------------ |
| `id`                        | uuid                          | PK, `DEFAULT gen_random_uuid()`. Internal only — it does **not** route.                                 |
| `client_business_id`        | uuid                          | FK → `org.business_profiles.id`. `NULL` = an individual client pays.                                    |
| `owner_user_id`             | uuid                          | NOT NULL. FK → `org.users_public.user_id` (the creator).                                                |
| `owner_team_id`             | uuid                          | FK → `org.teams.id`. Seller-side workspace the project is filed under.                                  |
| `owner_enterprise_id`     | uuid                          | FK → `org.enterprises.id`. Buyer-side workspace. Personal scope = no workspace column set; `owner_user_id` alone answers it. |
| `client_user_id`          | uuid                          | FK → `org.users_public.user_id`. **The buying person on an engagement its seller owns** (Decision #427): "Add to Projects" makes the freelancer `owner_user_id` and writes the buyer here. `NULL` wherever the owner is the client side (every hand-built project), so the **client person** — the payer, the reviewer, the ticket author — is always `COALESCE(client_user_id, owner_user_id)`. CHECK `ck_projects_client_not_owner`. Derived (`trg_projects_derived`): written only by `marketplace.instantiate_service_blueprint`, never by a client, so neither party can re-point the other. |
| `title`                     | text                          | NOT NULL.                                                                                               |
| `slug`                      | text UNIQUE                   | NOT NULL, no default. **The public address.** `prj-` + 10 symbols. Minted once, immutable.              |
| `description`               | jsonb                         | NOT NULL `DEFAULT '{}'`. Rich-text document.                                                            |
| `description_text`          | text                          | NOT NULL `DEFAULT ''`. Flattened text of `description`.                                                 |
| `format`                    | project_format                | NOT NULL `DEFAULT 'pipeline'`. `one_off`, `pipeline`, `session`.                                        |
| `structure_variation`       | projects.structure_variation  | NOT NULL `DEFAULT 'standard'`. `standard`, `one_off`, `single_task`, `single_stage`.                    |
| `session_kind`              | text                          | NOT NULL `DEFAULT 'none'`, CHECK `none` \| `normal` \| `group` \| `consultation`. `none` on any non-session format. |
| `status`                    | project_status                | NOT NULL `DEFAULT 'draft'`. `draft`, `active`, `on_hold`, `completed`, `cancelled`, `archived`.         |
| `industry_category_id`      | uuid                          | No FK — there is no categories table (see Refactor Notes).                                              |
| `visibility`                | visibility                    | NOT NULL `DEFAULT 'public'`. Where the row sits NOW. **Server-derived**, never a client value.          |
| `publish_visibility`        | visibility                    | NOT NULL `DEFAULT 'public'`. Where the owner wants it once published — an INTENT.                       |
| `currency`                  | text                          | NOT NULL, no default: `projects.create_project` writes the payload's, else its owner's (`org.fn_entity_currency`, ruling M5 (b)). CHECK `^[A-Z]{3}$` (FINANCE DB8); `trg_projects_settlement_currency` refuses one outside `settlement_currencies` (22023, #423 (B), FINANCE DB9). |
| `budget_type`               | budget_type                   | NOT NULL `DEFAULT 'fixed_price'`. `fixed_price` or `hourly_cap`.                                        |
| `budget_amount_cents`       | bigint                        | CHECK `NULL` or `>= 0`. Minor units. `NULL` = not set, which is not the same as zero.                  |
| `timeline_preset`           | timeline_preset               | NOT NULL `DEFAULT 'sequential'`. `sequential`, `simultaneous`, `staggered`, `custom`.                   |
| `target_project_start_date` | timestamptz                   |                                                                                                         |
| `ip_ownership_mode`         | ip_option_mode                | NOT NULL `DEFAULT 'exclusive_transfer'`. Global default for the project.                                |
| `nda_required`              | boolean                       | NOT NULL `DEFAULT false`. Whether an NDA binds the parties. Says **that**, never **which**.             |
| `nda_source`                | text                          | NOT NULL `DEFAULT 'platform'`, CHECK `platform` \| `custom`.                                            |
| `nda_document_id`           | uuid                          | FK → `files.items.id`, `ON DELETE SET NULL`. `NULL` under `platform`.                                   |
| `portfolio_display_rights`  | portfolio_rights              | NOT NULL `DEFAULT 'allowed'`. `allowed`, `forbidden`, `embargoed`.                                      |
| `location_restriction`      | text[]                        | `DEFAULT '{}'` (nullable).                                                                              |
| `language_requirement`      | text[]                        | `DEFAULT '{}'` (nullable).                                                                              |
| `screening_questions`       | jsonb                         | `DEFAULT '[]'` (nullable).                                                                              |
| `allow_deadline_bonuses`    | boolean                       | NOT NULL `DEFAULT false`. A ticket `due_date` is refused unless this is true (`trg_enforce_ticket_due_date`). |
| `is_personal`               | boolean                       | NOT NULL `DEFAULT false`. A personal management project (Decision #192): set on insert whenever the owner is under 18, and permanent. One owner (no business, team or enterprise), `visibility`/`publish_visibility` pinned to `invite_only`, no sessions, budget, auto-fund or deadline bonuses, no prices on its stages or tickets, nobody joins it, and its tickets move without escrow — `trg_projects_personal_guard` and the triggers in [Functions.md](Functions.md#personal-projects-and-under-18-accounts-00001130-decisions-192-208). |
| `created_at`                | timestamptz                   | NOT NULL `DEFAULT now()`.                                                                               |
| `updated_at`                | timestamptz                   | NOT NULL `DEFAULT now()`.                                                                               |
| `handover_unlocked_at`      | timestamptz                   | Protected-phase handover; stamped by `trg_project_handover_on_complete` on entering `completed`. Derived (`trg_projects_derived`), and `status` is door-only (`trg_projects_immutable`, both `00001895`): a client can neither stamp it nor reach `completed` past `set_project_status`. |
| `source_blueprint_id`       | uuid                          | FK → `marketplace.service_blueprints.id`, `ON DELETE SET NULL`; `NULL` when hand-built.                 |
| `last_activity_at`          | timestamptz                   | NOT NULL `DEFAULT now()`. Last meaningful activity — what the draft sweep measures idleness by.         |
| `archived_at`               | timestamptz                   | Set iff `status = 'archived'` (`ck_projects_archived_at`).                                              |
| `source_project_id`         | uuid                          | The pipeline this project was born linked to (Decision #678), or `NULL`. FK → `projects.projects.id`, `ON DELETE SET NULL`. A peer, never a parent: nothing cascades, rolls up or settles through it. Written once by `projects.create_project` (checked by `projects.fn_assert_link_source`); no client grant, and `trg_projects_derived` refuses a client-role write. |
| `source_ticket_id`          | uuid                          | The pipeline ticket it was spun off from, or `NULL` (a project-level link, or none). FK → `projects.tickets.id`, `ON DELETE SET NULL`, declared in `00000035_tables_fk_projects_provenance.sql` (`tickets` is created after `projects`). Needs `source_project_id` (`ck_projects_source_ticket_project`); cleared with it by `trg_projects_provenance`. Archiving the ticket leaves it as it is. |

**Constraints:** `projects_slug_key` UNIQUE (`slug`) · `ck_projects_slug_shape` · `ck_projects_client_not_owner`
(`client_user_id IS DISTINCT FROM owner_user_id`) · `ck_projects_nda_document`
(`nda_source = 'custom' OR nda_document_id IS NULL`) · `ck_projects_archived_at`
(`(status = 'archived') = (archived_at IS NOT NULL)`) · `ck_projects_format_structure` (the shape
is a pair, and only these pairs are storable: `one_off` + `one_off` \| `single_task` \|
`single_stage`, `pipeline` + `standard` \| `single_stage`, `session` + `standard` — mirrors
`STORED_SHAPE_PAIRS` in `@projective/types/projects/setup.ts`) · `ck_projects_source_ticket_project`
(`source_ticket_id IS NULL OR source_project_id IS NOT NULL`) · `ck_projects_source_not_self`
(`source_project_id IS DISTINCT FROM id`) · `projects_source_project_id_fkey` /
`projects_source_ticket_id_fkey` (both `ON DELETE SET NULL`, Decision #678). **Indexes:** `idx_projects_source_blueprint`
(`source_blueprint_id, owner_user_id, status` WHERE `source_blueprint_id IS NOT NULL`) ·
`idx_projects_stale_drafts` (`last_activity_at` WHERE `status = 'draft' AND source_blueprint_id IS NOT
NULL`) · `idx_projects_client_business` (`client_business_id` WHERE NOT NULL — the business console
detail, its archive blockers and the bench) · `idx_projects_client_user` (`client_user_id, source_blueprint_id,
status` WHERE NOT NULL — the buyer's feed, every client-person policy arm and the listing's draft read) ·
`idx_projects_source_project` (`source_project_id` WHERE NOT NULL) · `idx_projects_source_ticket`
(`source_ticket_id` WHERE NOT NULL — the board's linked-project read and the FKs' `SET NULL`). **Triggers:** `trg_projects_slug`
(`security.fn_slug_guard('prj')`) · `trg_sync_project_search`
· `trg_update_project_counts` · `trg_project_handover_on_complete` · `trg_project_shape_lock` (freezes
`format`/`structure_variation` once a seat is taken) · `trg_enforce_structure_variation_switch`
(DEFERRED constraint trigger, AFTER UPDATE OF `structure_variation`: the switched-to shape's
stage/ticket caps, judged at commit) · `trg_check_public_project_footprint` ·
`trg_projects_touch_updated_at` (`projects.fn_touch_updated_at`, every `UPDATE` — `updated_at` is
what the Overview's "details changed" lane mark reads, Decision #146) · `trg_projects_provenance` (BEFORE
UPDATE OF `source_project_id`: a cleared pipeline pointer clears the ticket pointer, Decision #678).

**`slug` is the address; `id` does not route.** `/projects/:projectSlug` carries a `prj-` slug and
nothing else — not the uuid, and not the title-derived slug this column used to hold. Both of those
were tried and both were wrong in their own way. A title-derived slug moves on the first rename, so
every link built on it — a notification, a bookmark, another member's message — dies the moment the
owner edits the title, silently and with a clean 404. The uuid never moves, but 36 characters of
undifferentiated hex say nothing about what they address, so a segment pasted into the wrong route
resolves against the wrong table with no shape to refuse it.

An opaque prefixed slug has neither problem: it is derived from nothing, so no edit can change it,
and the prefix makes it self-describing. It stays globally `UNIQUE` because it is resolved from a
bare path with no scope segment to disambiguate two identical slugs.

The shape is `^prj-[23456789abcdefghjkmnopqrstuvwxyz]{10}$` (`ck_projects_slug_shape`), which is
**tight on purpose**. The previous CHECK allowed any lowercase URL-safe string, so a title-derived
slug was still storable and "immutable and title-independent" rested on every write path remembering
to be. Here the database refuses it, so the guarantee holds for paths nobody has written yet — and a
lowercase uuid, which satisfied the old permissive form, can no longer be confused for an address.

`NOT NULL` with **no** `DEFAULT`. `security.fn_slug_guard` (a `BEFORE INSERT OR UPDATE` trigger,
`00001890_triggers_slugs.sql`) fills the column before the `NOT NULL` is checked, so an insert that
supplies no slug still gets a canonical one; the same trigger **refuses any UPDATE that would move
an existing slug**, which is what makes the address permanent rather than merely conventional. A
`DEFAULT` could do neither job: a `DEFAULT` expression may not contain a subquery, so generating ten
uniform symbols inline would mean the same ten-line expression copied into all four slugged tables,
and column defaults are laid down in category 0, before any function exists to call.

The alphabet is the 36 lowercase alphanumerics minus `0`, `1`, `i` and `l` — one member of each
confusable group, so `o` stays legible precisely because `0` is gone. Exactly 32 symbols, which is
load-bearing: 256 is a whole multiple of 32, so `byte % 32` is uniform where a 31-symbol alphabet
would need rejection sampling and the naive modulo would be silently biased. It is
character-identical to `SLUG_ALPHABET` in `@projective/types/slugs`, and `slug.contract.test.ts`
reads these migrations and fails if the two ever drift.

**Which NDA binds the parties.** `nda_required` has always said only **that** an NDA applies, never
**which** — so everyone on a project could be told they were bound by an agreement with no way to
read it. `nda_source` closes that: `platform` is Projective's own standard mutual NDA (no upload, no
legal review, and therefore the default), `custom` names a document the client supplies by reference
into `files.items` — never a copy, because an asset on this platform is one row with one owner and
one privacy scope, and copying the bytes would give them two lifetimes and two access answers.

It is an enum-shaped column rather than "a nullable document id where `NULL` means platform" because
a client who **intended** to attach their own and has not uploaded it yet is a real state the setup
form holds and warns about — and under the nullable-id shape that state is indistinguishable from a
deliberate choice of the platform standard.

`ck_projects_nda_document` is therefore **one-directional** — a `custom` source, or no document —
unlike the bidirectional `ck_projects_archived_at`: a `platform` NDA may never carry a document, but
`custom` with no document yet is legitimate. Making it bidirectional would make the "meant to
upload, hasn't yet" state unrepresentable and force the form to silently record `platform` instead —
i.e. to bind the parties to an agreement nobody chose. Neither column is tied to `nda_required`;
when no NDA applies they are simply ignored, so an owner who turns the requirement off and back on
still has the document they uploaded. `ON DELETE SET NULL` on the document lands the row in exactly
that warnable state, where `RESTRICT` would stop an owner tidying their own library and `CASCADE`
would delete a **project** because somebody removed a file.

**The session kind.** `format` says an engagement is delivered as sessions; `session_kind` says
whether those sessions are 1-1 or a cohort, or a host's hidden **Consultations** engagement
(`consultation`, SCH-WP6; Decision #343, ruling C1): the one 1-1 rail per host that paid discovery
calls are held and settled on (`fn_consultation_engagement_for`). Nobody sees it as a project: the
three SELECT policies leave it out ([Policies.md](Policies.md)), it has no tickets (so no Workload
Intensity) and it is unlisted (so it takes no public-project slot). Two axes rather than two more `project_format` members,
because everything else about a session — its stages, its pricing, its channels — is identical
either way, and folding them in would grow a case in every exhaustive map over that enum that
changes nothing. It also has to be STORED rather than inferred: nothing else on the row
distinguishes the two, and the setup surface renders a different form for each, so a guess renders
the wrong one. Only `session` may carry a non-`none` value; the write normalises the column whenever
`format` changes, so a format switch cannot leave a cohort setting behind for the read to trip over.

**The project-level budget.** `CreateProjectSchema` has carried this pair since it shipped and
`projects.create_project` discarded both halves, so a figure the client typed had nowhere to live
and the setup ladder had nothing to measure "priced" against. The type is the existing `budget_type`
rather than a new enum because `projects.stage_staffing_roles` already models exactly this
`(type,
amount)` pair one level down — a second vocabulary for one concept inside one schema is how
two surfaces come to disagree about what `hourly_cap` means. `NULL` is _not set_ and zero is a
decision somebody took; a reader that cannot tell them apart renders "£0.00" over a project nobody
has priced.

**Visibility is two columns, and they answer two different questions.** `visibility` is where the
row sits right now; `publish_visibility` is where its owner wants it to sit once it goes live. One
column cannot hold both. A draft is minted `unlisted` so nothing half-written reaches Explore and it
must stay that way while it is a draft — but the setup form is only ever open WHILE the project is a
draft, so that is the only moment its owner can answer "and when it publishes, who sees it?".
Writing that answer to `visibility` publishes the draft; refusing to store it at all leaves the
form's dropdown reverting to a value nobody chose.

The promotion is one function — `liveVisibilityFor` in `@projective/types/projects`: a `draft` is
`unlisted` unconditionally, anything else takes the intent verbatim, including on the way back to
draft, which re-hides. It is applied server-side AFTER `projects.set_project_status` succeeds, so a
refused transition cannot leave a public row on a still-draft project, and it runs on every save, so
an already-published project's visibility change takes effect immediately. `visibility` is never
written from a client payload; `publish_visibility` is the only half the form can set.

**Service instantiation.** "Add to Projects" on a Pipeline listing copies the seller's blueprint
into the buyer's personal workspace as `status = 'draft'`, `visibility = 'unlisted'`, with
`source_blueprint_id` set — one `marketplace.instantiate_service_blueprint` transaction (Decision
#209; [`../marketplace/Functions.md`](../marketplace/Functions.md)) that also writes one stage per
`stage_template` entry, every room, and the request row — and no tickets, which the client
creates (Decision #409) — in
[`projects.service_instantiations`](#projectsservice_instantiations). No money moves, nothing is
reserved and **no seat is minted** — a seat only ever comes from an accepted invitation or
application, and a seat accepted on such a draft stays `pending_funding` until funded (Decision
#139). Idempotency is two-step: the request's own key first (`service_instantiations`), then the
buyer's live (`draft`/`active`, personal) project with this `source_blueprint_id`.

**`archived` is soft deletion, and it is distinct from `cancelled`.** Nothing is hard-deleted (root
`CLAUDE.md` §7). `cancelled` records a decision somebody made about live work; `archived` records
that nothing ever happened — a draft the buyer removed, or one
`projects.fn_archive_stale_service_drafts` reclaimed after `service_draft_idle_days` (default 30) of
inactivity with no funded stage. `last_activity_at` is deliberately NOT `updated_at`: any write
touches the latter, so a draft that was merely renamed would keep escaping a sweep that measured it.

### `projects.project_stages`

Zod row schema: `ProjectStageRowSchema` (`@projective/types/projects`, `rows.ts`); `status` is
`StageStatus`, 1:1 with the `stage_status` enum.

Atomic units of work. Each stage has its own status, schedule, pricing and delivery terms. There is
**no stage-archetype column**: every archetype's configuration columns (file, session) coexist on
one row, so a stage's kind is implicit in which columns the owner filled (see
`documentation/flows/project-creation.md` §6.0).

| Column                      | Type                             | Notes                                                                                     |
| :-------------------------- | :------------------------------- | :---------------------------------------------------------------------------------------- |
| `id`                        | uuid                             | PK, `DEFAULT gen_random_uuid()`. Internal only — it does **not** route.                   |
| `project_id`                | uuid                             | NOT NULL. FK → `projects.projects.id` (no cascade).                                       |
| `name`                      | text                             | NOT NULL.                                                                                 |
| `slug`                      | text UNIQUE                      | NOT NULL, no default. **The public address.** `stg-` + 10 symbols; minted once, immutable. |
| `description`               | jsonb                            | NOT NULL `DEFAULT '{}'`.                                                                  |
| `description_text`          | text                             | NOT NULL `DEFAULT ''`.                                                                    |
| `sort_order`                | integer                          | NOT NULL. Execution order; UNIQUE per project (`project_stages_project_sort_order_key`, archived stages keep their slot). Locked once the stage has started (`trg_stage_reorder_lock`). |
| `status`                    | stage_status                     | NOT NULL `DEFAULT 'open'`. `open`, `assigned`, `in_progress`, `submitted`, `approved`, `revisions`, `paid`, `cancelled`. The settlement record, the money doors' alone (PM-S3): only the definer doors that staff, fund, settle and cancel a stage write it (`trg_guard_stage_status`); `submitted`, `approved` and `revisions` are reserved, never written and never dropped. What a stage shows is derived from its work (`projects.get_stage_display_statuses`, [Functions.md](Functions.md)). |
| `file_upload_required`      | boolean                          | NOT NULL `DEFAULT false`.                                                                 |
| `allowed_file_kinds`        | text[]                           | NOT NULL `DEFAULT '{}'`. Submittable kinds. **Empty = any.**                              |
| `default_tasks`             | jsonb                            | NOT NULL `DEFAULT '[]'`. The task TEMPLATE a ticket's `tasks` list is seeded from.        |
| `skills`                    | text[]                           | `DEFAULT '{}'` (nullable). Freeform tags.                                                 |
| `seat_limit`                | integer                          | `DEFAULT 3`, CHECK `NULL` or `> 0`. `NULL` = unlimited.                                   |
| `parallel`                  | boolean                          | NOT NULL `DEFAULT false`. Runs alongside the stage above it rather than after it.         |
| `nda_override`              | boolean                          | NOT NULL `DEFAULT false`. Records intent only; no reader enforces it yet.                 |
| `allowed_file_categories`   | files.file_category[]            | `NULL`/empty = all.                                                                       |
| `allowed_file_extensions`   | text[]                           | NOT NULL `DEFAULT '{}'`. Empty = all.                                                     |
| `unit_price_cents`          | bigint                           | CHECK `NULL` or `>= 0`. Pipeline per-ticket price, and the one-off stage's fixed price.   |
| `default_intensity`         | text                             | NOT NULL `DEFAULT 'standard'`, CHECK `low` \| `standard` \| `high` (Decision #417). The tier a ticket starts at here; on a locked stage the tier every ticket runs at. Text with a CHECK, not an enum, because the same vocabulary rides as text in `tickets.required_stages`. Zod: `BoardStageRef.defaultIntensity`. |
| `intensity_locked`          | boolean                          | NOT NULL `DEFAULT false` (Decision #417). `true` only on a stage `marketplace.instantiate_service_blueprint` copied from a fixed-intensity service (`service_blueprints.allow_tiered_intensity = false`): every ticket runs at `default_intensity` and costs `unit_price_cents` exactly. Zod: `BoardStageRef.intensityLocked`. |
| `low_price_cents`           | bigint                           | CHECK `NULL` or `>= 0` (Decision #417). The seller's own Low-tier price on a stage instantiated from a tiered service; `NULL` = the platform's Low multiple of `unit_price_cents`. Always `NULL` on a locked or client-created stage. Zod: `BoardStageRef.lowPriceCents`. |
| `high_price_cents`          | bigint                           | CHECK `NULL` or `>= 0`. The High-tier counterpart of `low_price_cents`. Zod: `BoardStageRef.highPriceCents`. |
| `create_category`           | org.create_category              | Nullable. The stage's CREATE category (`PRODUCT_SPEC.md` §The CREATE Framework) — a label of the work, never a weight on $W_i$ (Decision #338, ruling P4). `NULL` while untyped; written by `projects.create_stage`, and by `marketplace.fn_write_blueprint_stages`, which gives an instantiated or bought stage its listing's `catalogue.listings.create_category` (untyped when the listing is; #417 (c)). Zod: `BoardStageRef.createCategory`. |
| `milestone`                 | text                             | NOT NULL `DEFAULT ''`. Free-text delivery note.                                           |
| `start_trigger_type`        | start_trigger_type               | NOT NULL `DEFAULT 'on_project_start'`. `fixed_date`, `on_project_start`, `on_hire_confirmed`, `dependent_on_stage`. |
| `fixed_start_date`          | timestamptz                      |                                                                                           |
| `start_dependency_stage_id` | uuid                             | FK → `projects.project_stages.id` (self). Required while `start_trigger_type = 'dependent_on_stage'` (`ck_project_stages_dependency_trigger`); "the stage above" is stored as that stage's id when written (Decision #593, #344 (d) Option A). Always a stage of the same project, never part of a loop (`trg_guard_stage_dependency`). |
| `start_dependency_lag_days` | integer                          | `DEFAULT 0`.                                                                              |
| `hire_trigger_active`       | boolean                          | NOT NULL `DEFAULT true`.                                                                  |
| `file_revisions_allowed`    | integer                          | CHECK `NULL` or ≥ 0. Free revision rounds; `NULL` = unlimited (Decision #167). On a blueprint engagement copied from the blueprint (else its listing) at insert and frozen (`trg_stage_revision_terms`). |
| `extra_revision_price_cents` | bigint                          | CHECK `NULL` or ≥ 0. One round past the free ones: `NULL` = not for sale, `0` = free. Copied and frozen like `file_revisions_allowed`. |
| `revisions_used`            | integer                          | NOT NULL `DEFAULT 0`, CHECK ≥ 0. Free rounds consumed; derived (`trg_project_stages_derived`), written only by `review_submission` under the stage's row lock. |
| `file_duration_mode`        | text                             | CHECK `NULL` or `fixed_deadline` \| `relative_duration` \| `no_due_date`.                 |
| `file_duration_days`        | integer                          |                                                                                           |
| `file_due_date`             | timestamptz                      |                                                                                           |
| `session_duration_minutes`  | integer                          |                                                                                           |
| `session_count`             | integer                          | `DEFAULT 1`.                                                                              |
| `session_preferred_days`    | text[]                           |                                                                                           |
| `session_end_date`          | timestamptz                      |                                                                                           |
| `ip_ownership_override`     | ip_option_mode                   |                                                                                           |
| `nda_required`              | boolean                          | Per-stage override; `NULL` inherits.                                                      |
| `created_at`                | timestamptz                      | NOT NULL `DEFAULT now()`.                                                                 |
| `completed_at`              | timestamptz                      |                                                                                           |
| `started_at`                | timestamptz                      | Nullable. The stage clock (PM-WP4a): when the first ticket on the stage entered work, stamped once by `fn_stamp_stage_started` (`trg_ticket_stamp_stage_started`) and never cleared; derived (`trg_project_stages_derived`). The Fair Exit floor measures elapsed time from it. |
| `opened_at`                 | timestamptz                      | Nullable. When the stage opened for work (PM-D7b, Decision #608), stamped once and never cleared: at publish (`set_project_status` draft → active) on every stage that waits for nothing, and on a stage that waits for another (`dependent_on_stage`) by `fn_open_due_stages` once its opening time comes, or by `open_stage`. A stage that waits for nothing is open with or without it (one added after publish is not stamped); one that waits and has none is closed to claims, assignments and work (`trg_ticket_stage_open_gate`). Derived (`trg_project_stages_derived`). |
| `archived_at`               | timestamptz                      | Nullable. Soft removal set by `projects.sanitize_single_room_topology` (Decision #163).   |
| `ip_mode`                   | ip_option_mode                   | `DEFAULT 'exclusive_transfer'` (nullable). Override for stage-specific IP terms.          |
| `assignment_mode`           | projects.assignment_routing_mode | NOT NULL `DEFAULT 'open_pull'`. `open_pull`, `round_robin`, `manual`, `parallel_stream`.  |
| `max_concurrent_intensity`  | numeric(6,2)                     | Project Hard Cap on summed $W_i$.                                                         |
| `chain_reaction`            | boolean                          | NOT NULL `DEFAULT true`. The Chain Reaction (Decision #210): a ticket arriving here by approval of its previous stage has this stage's escrow held at once (`force_complete_stage`); `false` = it waits here as Draft. Read on the RECEIVING stage. Zod: `StageSetup.chainReaction`, `BoardStageRef.chainReaction`. |
| `capacity`                  | text                             | NOT NULL `DEFAULT 'unlimited'`, CHECK `unlimited` \| `limited`.                           |
| `seat_count`                | integer                          | CHECK `NULL` or 1–99. Set iff `capacity = 'limited'`.                                     |

**Constraints:** `project_stages_slug_key` UNIQUE (`slug`) · `ck_project_stages_slug_shape`
(`^stg-[23456789abcdefghjkmnopqrstuvwxyz]{10}$`) · `ck_project_stages_seat_count`
(`(capacity = 'limited') = (seat_count IS NOT NULL)`) · `ck_project_stages_dependency_trigger`
(`start_trigger_type <> 'dependent_on_stage' OR start_dependency_stage_id IS NOT NULL`, audit C6,
Decision #593: a waiting stage names what it waits for; `create_project`, `create_stage` and the
setup save store "the stage above" by id, and a first stage starts with the project) ·
`project_stages_project_sort_order_key`
UNIQUE (`project_id`, `sort_order`) `DEFERRABLE INITIALLY DEFERRED` (audit X17: one stage per
position; archived stages keep their slot, so `create_stage` appends after the MAX over every stage
and `reorder_stages` permutes the live stages within the slots they already hold — deferred so a
reorder's intermediate collisions are judged at commit). **Index:** `idx_project_stages_project`
(`project_id`). **Triggers:** `trg_project_stages_slug` (`fn_slug_guard('stg')`) ·
`trg_stage_reorder_lock` (BEFORE UPDATE OF `sort_order`) · `trg_stage_mark_standing` (AFTER UPDATE WHEN
`completed_at` is first stamped: `org.fn_mark_stage_standing` appends the seat holders to the Standing
sweep's queue, PM-WP5b, Decision #609) · `trg_stage_delete_cascade` (BEFORE DELETE:
releases held escrow for its active tickets, scrubs the stage from other tickets' `required_stages`,
re-points dependants at what the deleted stage waited for, or starts them with the project when it
waited for nothing, so a direct DELETE of a depended-on stage no longer fails on the self-FK — audit
C4 — and the dependency CHECK still holds, Decision #593) · `trg_guard_stage_dependency` (BEFORE
INSERT OR UPDATE OF `start_dependency_stage_id`, `project_id`; `fn_guard_stage_dependency`: the
predecessor is a stage of the same project and closes no loop, directly or through other stages, on
every path, definers included; a per-project transaction lock makes two opposite edges written at
once commit one; 23514 with DETAIL `dependency_foreign` or `dependency_cycle` — audit C1, C2,
Decision #593) · `trg_guard_stage_status` (BEFORE INSERT OR UPDATE OF `status`;
`fn_guard_stage_status`: a client statement may neither change a stage's status nor insert one past
`open`, 42501; the definer doors pass — PM-S3, audit X19) · `trg_enforce_structure_variation_stages` (BEFORE
INSERT: `single_task`/`single_stage` projects hold one non-archived stage) ·
`trg_stage_revision_terms` (BEFORE INSERT OR UPDATE OF the two revision terms: copies / freezes the
seller's allotment on a blueprint engagement) · `trg_stage_intensity_terms` (BEFORE INSERT OR UPDATE
OF the four intensity terms, Decision #417: a client statement may never move them on a blueprint
engagement, and elsewhere may set `default_intensity` but never lock a stage or price its tiers) ·
`trg_project_stages_derived` (`revisions_used`, `started_at`, `opened_at`). In the `supabase_realtime` publication.

**`archived_at`: a retired stage that carries history (Decision #163).** When a save leaves the
project a Task, `projects.sanitize_single_room_topology` retires every stage but the root (lowest
`sort_order`): a stage with no history (`projects.fn_stage_has_history`) is hard-deleted, anything
else is archived here instead, together with its rooms. Product reads (lane, board, overview, feed
counts, members, submissions, setup, wallet funding queue, calendar) skip an archived stage, and the
structure-variation cap, `set_project_status`, `approve_stage` and `get_nav_activity` ignore it;
history (finance labels, profiles, search) keeps it. See [Functions](Functions.md).

**The stage's address.** Same contract as `projects.projects.slug` — opaque, derived from nothing,
minted by `security.fn_slug_guard` and refused by it on any later update. Globally unique rather
than unique per project, even though a stage is only ever reached beneath one: the prefix already
says what kind of thing it is, and global uniqueness means a stage segment appearing anywhere (a
deep link, a submission path, a log line) identifies exactly one row without needing its parent
alongside it.

`allowed_file_kinds`, `nda_required`, `capacity` and `seat_count` are what the Stage-2 configuration
surface collects per stage and the table previously could not hold.

**`allowed_file_kinds`: empty means ANY.** It sits beside `file_upload_required` because the two
answer adjacent halves of one question — that one says whether a deliverable must be a file at all,
this says what kind of file counts. Empty is the **permissive** answer, not an unanswered one: a
stage nobody configured must never silently refuse a deliverable, because the refusal lands on the
freelancer at submission time and reads as a broken product rather than a term of the engagement. It
is `NOT NULL DEFAULT '{}'` unlike the nullable `skills` array beside it, and that difference is not
cosmetic — with a nullable column `NULL` and `{}` would both have to mean "any" while looking like
different states, and a reader would eventually treat one of them as "none permitted".
`allowed_file_categories` / `allowed_file_extensions` are a second, coarse/fine pair answering the
same question (a file passes when it satisfies whichever lists are non-empty).

**`nda_required` is three-valued, and inherits on `NULL`.** `NULL` follows
`projects.projects.nda_required`; `true`/`false` override it for this stage alone. Nullable rather
than a boolean copied down at stage creation, because a copy goes stale the instant the
project-level term changes: after that nothing on the row says whether `false` means "deliberately
exempted" or "created back when the project required nothing". Three-valued, that question is
answerable. It is named for its SSOT field (`StageSetup.ndaRequired`) rather than following the
`ip_ownership_override` convention beside it, so the column and the shape the mapper reads it into
carry one name — a query joining both tables must alias, which is the price of the mapping being the
identity function. (`nda_override` is an older boolean that tightens confidentiality and is not read
by any enforcement path.)

**`capacity`/`seat_count` are a pair, because "unlimited" is an ANSWER.** Under a single
`seat_count integer NULL`, a client who deliberately opened a stage to everyone and one who has not
decided yet are the same row, and the seat meter has to draw the same thing for both.
`ck_project_stages_seat_count` is bidirectional — a `limited` stage carries a count and an
`unlimited` one does not — the same idiom as `ck_projects_archived_at`, so the two halves cannot
disagree. Without it an unlimited stage carrying a stale `3` would draw a meter over a stage that
has no ceiling.

⚠️ Several capacity-shaped things live near each other and mean different things.
`max_concurrent_intensity` is the Project Hard Cap on **summed $W_i$** — a workload ceiling, not a
headcount. `projects.stage_open_seats` rows are the concrete, individually-described **postings**
recruitment fills. `capacity`/`seat_count` is the stage's **declared shape**, which exists before any
seat has been posted and constrains how many may be. `seat_limit` (nullable = unlimited,
`DEFAULT 3`) is an older headcount column from the creation wizard that coexists with that pair.

### `projects.project_status_history`

The project lifecycle transition ledger — one row per status change, written by
`projects.set_project_status` in the same transaction as the change.

| Column          | Type           | Notes                                                        |
| :-------------- | :------------- | :----------------------------------------------------------- |
| `id`            | uuid           | PK, `DEFAULT gen_random_uuid()`.                             |
| `project_id`    | uuid           | NOT NULL. FK → `projects.projects.id`, `ON DELETE CASCADE`.  |
| `actor_user_id` | uuid           | NOT NULL. FK → `org.users_public.user_id`.                   |
| `from_status`   | project_status | `NULL` on the first recorded transition.                     |
| `to_status`     | project_status | NOT NULL.                                                    |
| `reason`        | text           |                                                              |
| `created_at`    | timestamptz    | NOT NULL `DEFAULT now()`.                                    |

**Index:** `idx_project_status_history_project` (`project_id, created_at DESC`).

### `projects.project_required_skills`

Link table from a project to the canonical `org.skills` vocabulary. Composite PK
(`project_id`, `skill_id`); nothing else on the row.

| Column       | Type | Notes                                  |
| :----------- | :--- | :------------------------------------- |
| `project_id` | uuid | NOT NULL, PK. FK → `projects.projects.id`. |
| `skill_id`   | uuid | NOT NULL, PK. FK → `org.skills.id`.    |

### `projects.service_instantiations`

The REQUEST behind a draft that "Add to Projects" minted (Decision #209): who asked, under which
client key, with which intake answers and brief, in which currency. One row per instantiated project, written
only by `marketplace.instantiate_service_blueprint`; never edited or deleted — an archived draft keeps
its row, so a replay of its key still resolves. A separate table rather than two more columns on
`projects.projects` because the key and the answers describe the request, not the engagement. Zod:
`ServiceInstantiationRowSchema` (`@projective/types/services`).

| Column            | Type        | Notes                                                                                                    |
| :---------------- | :---------- | :------------------------------------------------------------------------------------------------------- |
| `id`              | uuid        | PK, `DEFAULT gen_random_uuid()`.                                                                         |
| `project_id`      | uuid        | NOT NULL, UNIQUE. FK → `projects.projects.id`, `ON DELETE CASCADE`.                                      |
| `blueprint_id`    | uuid        | FK → `marketplace.service_blueprints.id`, `ON DELETE SET NULL`.                                          |
| `owner_user_id`   | uuid        | NOT NULL. FK → `org.users_public.user_id`. Always `auth.uid()` of the caller — the BUYER who made the request, not the project's owner (its seller, Decision #427). |
| `idempotency_key` | text        | NOT NULL, 8–120 chars. UNIQUE per owner (`service_instantiations_owner_key`): the client's own retry key. |
| `intake_answers`  | jsonb       | NOT NULL `DEFAULT '{}'`, an object (`IntakeAnswersSchema`), reduced to the listing's own field ids. A file answer's files are granted to the engagement's owner (team, else person) on insert (`trg_service_instantiations_answer_files`) and held from deletion until the engagement is completed, cancelled or archived ([files](../files/Functions.md#-files-a-buyers-answer-carries-to-a-seller-marketplace-sc13), SC13). |
| `brief`           | text        | The buyer's own description of what they need (`p_brief`, trimmed, 1–8000 chars, `ck_service_instantiations_brief`); NULL when none. A bought One-Off or Task records its required brief here too (Decision #520). |
| `currency`        | text        | NOT NULL, `^[A-Z]{3}$` — always the listing's (a different code is refused, `PC409`).                     |
| `created_at`      | timestamptz | NOT NULL `DEFAULT now()`.                                                                                |

**RLS:** the buyer reads their own rows (`"Owners view their service instantiations"`), and the
project's owner — the seller — reads the request that made their engagement (`"Engagement owners
view their service requests"`, Decision #427); no write policy — the definer door is the only writer. **Index:** `idx_service_instantiations_blueprint`
(partial, `blueprint_id IS NOT NULL`) for the FK.

---

## 👥 Staffing & Participation

### `projects.stage_assignments`

Zod row schema: `StageAssignmentRowSchema` (`@projective/types/projects`, `rows.ts`); `status` is
`StageAssignmentStatus`.

Maps a specific freelancer or team to a project stage.

| Column                  | Type            | Notes                                                                    |
| :---------------------- | :-------------- | :----------------------------------------------------------------------- |
| `id`                    | uuid            | PK, `DEFAULT gen_random_uuid()`.                                         |
| `project_stage_id`      | uuid            | NOT NULL. FK → `projects.project_stages.id`.                             |
| `assignee_type`         | assignment_type | NOT NULL. `freelancer` or `team`.                                        |
| `freelancer_profile_id` | uuid            | FK → `org.freelancer_profiles.user_id` (optional).                       |
| `team_id`               | uuid            | FK → `org.teams.id` (optional).                                          |
| `assigned_by`           | uuid            | NOT NULL. FK → `org.users_public.user_id`.                               |
| `is_client_managed`     | boolean         | NOT NULL `DEFAULT false`.                                                |
| `status`                | text            | NOT NULL. CHECK `ck_stage_assignments_status` (audit X8): `pending_funding` (parked on an unpublished draft), `assigned`/`accepted` (live), `completed`/`released`/`cancelled` (ended after work began), `declined` (never taken). `released`/`cancelled`/`declined`/`completed` are the inactive set. |
| `mastery_recorded_at`   | timestamptz     | _(PM-WP5b)_ When the Standing sweep recorded this seat's completed stage against its CREATE category (`org.fn_record_settled_mastery`, Decisions #416, #417): once per seat; NULL until then and on an untyped stage. |
| `ended_at`              | timestamptz     | When the seat ended (`completed`, `released`, `cancelled`), stamped by `projects.trg_stage_assignment_ended_at` (`00001670`, trigger `00001850`) on the move; an update that leaves the status alone keeps it, so the owner's assignment policy cannot backdate it. A review of a provider who left mid-engagement opens here (Decision #487). |
| `created_at`            | timestamptz     | NOT NULL `DEFAULT now()`.                                                |

**Indexes:** `uq_stage_assignment_active_assignee` — UNIQUE on (`project_stage_id`, `assignee_type`,
`COALESCE(freelancer_profile_id, team_id)`) WHERE `status NOT IN ('released', 'cancelled',
'declined', 'completed')`: one active seat per assignee per stage · `idx_stage_assignments_stage`
(`project_stage_id`, every status — the business bench reads completed seats too, Decision #241).
**Trigger:** `trg_stage_assignment_lock_guard` (BEFORE UPDATE OR DELETE,
`projects.fn_stage_assignment_lock_guard`): a taken seat — any status but `declined`/`pending_funding`
— cannot be deleted, returned to `declined`/`pending_funding`, or re-pointed at another stage or
holder, so the shape and price locks that read this table cannot be lifted by a direct owner write.
In the `supabase_realtime` publication.

### `projects.project_participants`

A registry of all profiles (Business or Freelancer) with access to the project workspace.

| Column         | Type         | Notes                                                       |
| :------------- | :----------- | :---------------------------------------------------------- |
| `id`           | uuid         | PK, `DEFAULT gen_random_uuid()`.                            |
| `project_id`   | uuid         | NOT NULL. FK → `projects.projects.id`.                      |
| `profile_type` | profile_type | NOT NULL. `freelancer` or `business`.                       |
| `profile_id`   | uuid         | NOT NULL. Polymorphic on `profile_type` — no FK.            |
| `role`         | text         | NOT NULL, no CHECK.                                         |
| `created_at`   | timestamptz  | NOT NULL `DEFAULT now()`.                                   |
| `can_manage_tickets` | boolean | NOT NULL `DEFAULT false`. The business client's explicit grant to this delegated project manager to compose and edit tickets on its behalf (Decision #294). `ck_project_participants_ticket_manager_seat`: only a `freelancer` seat with `role` `admin` / `manager` can hold it. Derived (`trg_project_participants_derived`): written only by `projects.set_ticket_manager` (review authority + `hire`, audited), and cleared by `projects.set_member_role` when the seat leaves admin/manager. Read by `projects.is_ticket_manager`, which also requires a business-billed project. |

### `projects.stage_staffing_roles`

Used during the recruitment/staffing phase to define the named roles a stage needs.

| Column                    | Type        | Notes                                                         |
| :------------------------ | :---------- | :------------------------------------------------------------ |
| `id`                      | uuid        | PK, `DEFAULT gen_random_uuid()`.                              |
| `project_stage_id`        | uuid        | NOT NULL. FK → `projects.project_stages.id`. A role hangs off a STAGE. |
| `role_title`              | text        | NOT NULL. The seat's name.                                    |
| `quantity`                | integer     | NOT NULL `DEFAULT 1`.                                         |
| `budget_type`             | budget_type | NOT NULL `DEFAULT 'fixed_price'`.                             |
| `budget_amount_cents`     | bigint      | CHECK `NULL` or `>= 0`. `NULL` = not priced yet; zero would say it is free. |
| `skills`                  | text\[]     | NOT NULL `DEFAULT '{}'`. Freeform tags.                       |
| `additional_instructions` | text        | NOT NULL `DEFAULT ''`. One line of guidance beyond the title. |
| `allow_proposals`         | boolean     | NOT NULL `DEFAULT true`.                                      |
| `created_at`              | timestamptz | NOT NULL `DEFAULT now()`.                                     |

**Nullable budget, and a skills column.** Both exist because the Create-Project modal collects a
role's name and skills but no budget — "quick to onboard, slow to set up". A `NOT NULL` budget
forced the write to invent a `0`, which the sibling `projects.budget_amount_cents` comment already
calls a lie: zero is a decision somebody took. The setup form's own save still refuses a budget-less
role, so the AMBER gate is enforced where the owner can act on it rather than at the moment of
naming.

`skills` mirrors `project_stages.skills` rather than joining `org.skills`: these are freeform tags
on one row, not entities. Without it `CreateProjectRoleSchema.skills` had nowhere to land and the
write silently discarded it.

### `projects.stage_open_seats`

The concrete, individually-described postings recruitment fills.

| Column                 | Type        | Notes                                                                      |
| :--------------------- | :---------- | :------------------------------------------------------------------------- |
| `id`                   | uuid        | PK, `DEFAULT gen_random_uuid()`.                                           |
| `project_stage_id`     | uuid        | NOT NULL. FK → `projects.project_stages.id`.                               |
| `description_of_need`  | text        | NOT NULL.                                                                  |
| `budget_min_cents`     | bigint      |                                                                            |
| `budget_max_cents`     | bigint      |                                                                            |
| `require_proposals`    | boolean     | NOT NULL `DEFAULT true`.                                                   |
| `created_at`           | timestamptz | NOT NULL `DEFAULT now()`.                                                  |
| `status`               | text        | NOT NULL `DEFAULT 'open'`, CHECK `open` \| `filled` \| `closed` (`stage_open_seats_status_check`). |
| `filled_assignment_id` | uuid        | FK → `projects.stage_assignments.id`, `ON DELETE SET NULL`.                |

### `projects.stage_open_seat_skills`

The canonical skills an open seat requires (written by `projects.create_stage_open_seat`, which
skips unknown skill ids).

| Column     | Type | Notes                                                                  |
| :--------- | :--- | :--------------------------------------------------------------------- |
| `seat_id`  | uuid | NOT NULL, PK. FK → `projects.stage_open_seats.id`, `ON DELETE CASCADE`. |
| `skill_id` | uuid | NOT NULL, PK. FK → `org.skills.id`.                                    |

**Index:** `idx_stage_open_seat_skills_seat` (`seat_id`).

### `projects.project_applications`

A seller's application to work on a project, written by `projects.apply_to_project` /
`projects.apply_to_seat` / `projects.redeem_invite_link` (a stage invite link, Decision #145) and
resolved by `projects.assign_from_application` or `projects.reject_application` — both open to the
project's staffing authority (`can_manage_project_members`). What it applies to lives in
`project_application_targets`.

| Column                 | Type                         | Notes                                                                 |
| :--------------------- | :--------------------------- | :-------------------------------------------------------------------- |
| `id`                   | uuid                         | PK, `DEFAULT gen_random_uuid()`.                                      |
| `project_id`           | uuid                         | NOT NULL. FK → `projects.projects.id`.                                |
| `applicant_user_id`    | uuid                         | NOT NULL. FK → `org.users_public.user_id` (`project_applications_user_id_fkey`). |
| `applicant_type`       | text                         | NOT NULL, no CHECK (e.g. `freelancer`).                               |
| `applicant_profile_id` | uuid                         | NOT NULL. Polymorphic on `applicant_type` — no FK.                    |
| `message`              | text                         | PII-masked by `apply_to_project`.                                     |
| `status`               | projects.application_status | NOT NULL `DEFAULT 'pending'`. `pending`, `accepted`, `rejected`, `withdrawn`. |
| `invite_link_id`       | uuid                         | FK → `projects.stage_invite_links.id`. The link the request arrived through; NULL for a listing application. Provenance only (Decision #145). |
| `created_at`           | timestamptz                  | NOT NULL `DEFAULT now()`.                                             |
| `updated_at`           | timestamptz                  | NOT NULL `DEFAULT now()`.                                             |
| `decided_at`           | timestamptz                  | When the application was answered (rejected, withdrawn or accepted); NULL exactly while `pending` (`ck_project_applications_decided_at`). Stamped by `projects.tg_stamp_request_decision` (`trg_project_applications_decided`), never by a client. A rejected or withdrawn application's cooling-off counts from it (T&S P2b). Zod: `ApplicationDecisionRowSchema`. |

**Triggers:** `trg_meter_application_allowance` (AFTER INSERT: meters the applicant's entitlement
allowance) · `trg_refund_withdrawn_application` (AFTER UPDATE OF `status`: refunds it on withdrawal)
· `trg_project_applications_decided` (BEFORE INSERT OR UPDATE: stamps `decided_at`). **Constraints:**
`ck_project_applications_decided_at`.
**Indexes:** `idx_project_applications_invite_link` (`invite_link_id` WHERE NOT NULL).

### `projects.project_application_targets`

What one application targets — a stage, a staffing role or an open seat.

| Column           | Type                              | Notes                                                                       |
| :--------------- | :-------------------------------- | :-------------------------------------------------------------------------- |
| `id`             | uuid                              | PK, `DEFAULT gen_random_uuid()`.                                            |
| `application_id` | uuid                              | NOT NULL. FK → `projects.project_applications.id`, `ON DELETE CASCADE` (`pat_application_id_fkey`). |
| `target_type`    | projects.application_target_type | NOT NULL. `stage`, `role`, `seat`.                                          |
| `target_id`      | uuid                              | NOT NULL. Polymorphic on `target_type` — no FK.                             |

### `projects.project_invitations`

Project-scoped invitations, deliberately **not** `org.org_invitations` (which is org-scoped, has no
`project_id`/`project_stage_id`, and whose `check_invitation_target` CHECK requires exactly one of
`team_id`/`business_id` — so a stage-targeted project invite is structurally inexpressible in it).

| Column             | Type        | Notes                                                                 |
| :----------------- | :---------- | :-------------------------------------------------------------------- |
| `id`               | uuid        | PK, `DEFAULT gen_random_uuid()`.                                      |
| `project_id`       | uuid        | NOT NULL. FK → `projects.projects.id`, `ON DELETE CASCADE`.           |
| `project_stage_id` | uuid        | FK → `projects.project_stages.id`, `ON DELETE CASCADE`. `NULL` = whole-project invite; set = stage-targeted. |
| `target_email`     | text        | The invitee may have no account yet — a participant reference that    |
|                    |             | cannot be a `user_id`. Acceptance is what turns it into one.          |
| `target_user_id`   | uuid        | FK → `org.users_public.user_id` (CASCADE). A hire FROM A PROFILE names |
|                    |             | a person the platform already knows (Decision #108).                  |
| `message`          | text        | NOT NULL `DEFAULT ''`. The client's intro.                            |
| `offer_price_cents`| bigint      | The compensation for the stage this row names, in the project's       |
|                    |             | currency; NULL = the stage's configured rate applies. `CHECK >= 0`.   |
| `answers`          | jsonb       | NOT NULL `DEFAULT '{}'`, `CHECK` object. The client's answers to the  |
|                    |             | seller's `hire_intake`, keyed by field id.                            |
| `placeholder`      | boolean     | NOT NULL `DEFAULT false`. A seat on an UNPUBLISHED project whose terms |
|                    |             | are settled at publish. An attribute, never a status.                 |
| `role`             | text        | NOT NULL. CHECK `client`, `owner`, `admin`, `manager`, `freelancer`, `member`, `guest` — the roles the accept path can actually grant. |
| `inviter_user_id`  | uuid        | NOT NULL. FK → `org.users_public.user_id`.                            |
| `token`            | text UNIQUE | NOT NULL. **The capability.** Whoever holds it can accept.            |
| `status`           | text        | NOT NULL `DEFAULT 'pending'`. CHECK `pending`, `accepted`, `declined`, `expired`, `revoked`. |
| `created_at`       | timestamptz | NOT NULL `DEFAULT now()`.                                             |
| `expires_at`       | timestamptz | `NULL` = never expires; `status = 'expired'` is the sweep's record that it noticed. |
| `accepted_at`      | timestamptz | Set iff `status = 'accepted'` (`ck_project_invitations_accepted_at`). |
| `declined_at`      | timestamptz | Set iff `status = 'declined'` (`ck_project_invitations_declined_at`). The invitee's refusal; the instant the **48-day re-invitation cooldown** counts from. |
| `dismissed_at`     | timestamptz | The CLIENT took the record off their Invitations list (`ck_project_invitations_dismissed`: never on a `pending` row). Set by the client's "Dismiss" on a declined/expired record, and by `remove_project_member` retiring an accepted record whose member was removed. The answer underneath is kept — a dismissed decline still starts the cooldown (the cooldown read consults `declined_at`, never this column). An attribute, never a status. |
| `revoked_at`       | timestamptz | When the inviter withdrew the offer: set iff `status = 'revoked'` (`ck_project_invitations_revoked_at`), stamped by `projects.tg_stamp_request_decision` (`trg_project_invitations_revoked`), never by a client. A withdrawn invitation's cooling-off counts from it (T&S P2b); a declined one counts from `declined_at`, an expired one from `expires_at`. Zod: `InvitationRevokedRowSchema`. |
| `wrong_recipient_at` | timestamptz | The reader of the invitation email reported that it reached the wrong person (PJ-17, Decision #753). Only on a `revoked` or `expired` row still addressed by email (`ck_project_invitations_wrong_recipient`). Set only by `projects.act_on_invitation_mail`, which withdraws the open offer in the same statement; a client can neither set nor clear it (`tg_stamp_request_decision`). The Invitations list reads such a row as **Wrong address** (`InviteStatus` `wrong_recipient`) until it is dismissed. An attribute, never a status. Zod: `InvitationWrongRecipientRowSchema`. |

**Constraints:** `ck_project_invitations_addressee` · `ck_project_invitations_offer_price` ·
`ck_project_invitations_answers_shape` · `project_invitations_role_check` ·
`project_invitations_status_check` · `ck_project_invitations_accepted_at` ·
`ck_project_invitations_declined_at` · `ck_project_invitations_dismissed` ·
`ck_project_invitations_revoked_at` · `ck_project_invitations_wrong_recipient`. **Triggers:**
`trg_project_invitations_revoked` stamps `revoked_at` when the inviter withdraws an offer (T&S P2b,
Decision #636), and keeps `wrong_recipient_at` out of a client's hands (#753). **Indexes:**
`idx_project_invitations_target_user` (`target_user_id, status` WHERE `target_user_id IS NOT NULL`)
· `uq_project_invitations_open_seat` · `uq_project_invitations_open_email` (both below).

A file question's answer (SC13, #639, #648) is granted to `target_user_id` when a `pending` invitation is written and revoked when it is `revoked` (`trg_project_invitations_answer_files`); the inviter cannot delete it while the invitation is pending ([files](../files/Functions.md#-files-a-buyers-answer-carries-to-a-seller-marketplace-sc13)).

**Exactly one addressee** — `ck_project_invitations_addressee` requires `target_email` XOR
`target_user_id`. Email-addressed rows are the pre-existing "invite someone who may have no
account" path; identity-addressed rows are the profile Hire / Add-to-project flow, which cannot
address by email because `org.user_emails` is own-rows-only and the inviter may not read the
invitee's address. `placeholder` is DERIVED by the fat service (`resolveHireOffer`: any draft
project, or any unpriced selected stage) and never trusted from a caller — a caller who could mark a
live project's invitation "placeholder" could invite somebody onto a priced stage while stating no
price. One OPEN offer per seat: `uq_project_invitations_open_seat` is a partial unique index on
`(project_id, project_stage_id, target_user_id) NULLS NOT DISTINCT WHERE status = 'pending' AND
target_user_id IS NOT NULL`, so a double-press cannot stack a second pending offer under the first,
and two whole-project offers (`project_stage_id` NULL) collide too.
`uq_project_invitations_open_email` — the email-addressed twin: a partial unique index on
(project_id, project_stage_id, lower(target_email)) NULLS NOT DISTINCT WHERE status = 'pending' AND
target_email IS NOT NULL; `projects.invite_by_email` re-raises it as a readable unique_violation
(Decision #141).

**Re-invitation cooldown.** A `declined` row locks the `(project, invitee)` pair for
`INVITE_COOLDOWN_DAYS` (48) days from `declined_at` — the fat service refuses a new invitation to
that person on that project until it lifts (`activeInviteCooldown` / `hireInvitationRefusal`,
`packages/types/projects/hire.ts`), the profile's Add-to-project rows are disabled with the date,
and `projects.invite_to_project` refuses it a second time in the database (the SQL's `interval '48
days'` is pinned to the TypeScript constant by `hire.contract.test.ts`). `revoked` is the INVITER's
act and starts no cooldown. Outbound invitations are additionally rate-limited per acting identity
(`HIRE_RATE_LIMIT`: 10 per sliding 10 minutes, in-process).

**The client's three acts on a record** (2026-09-21) are decided by its status alone
(`inviteActionFor`, `packages/types/projects/members.ts`): a `pending` offer is **cancelled**
(`status → revoked`) and a `declined`/`expired`/Wrong address record is **dismissed** (`dismissed_at`, the answer
kept), both through `projects.act_on_invitation` so an admin or manager can perform them without a
direct-write grant (Decision #145); an `accepted` record's action is to **remove the
freelancer it brought in** (`projects.remove_project_member`, see [Functions.md](Functions.md)),
which retires the record with `dismissed_at`. A stage-scoped Members page lists only the
invitations addressed to that stage (`invitesForScope`); a whole-project invitation appears in
project scope alone.

⚠️ Because `token` is the capability and RLS is row-level, **any policy that admits a row admits its
token**. The SELECT policy is therefore limited to the project's staffing authority
(`can_manage_project_members` — the owner, the client business, an appointed admin or manager) and to
the invited identity — see [Policies.md](Policies.md) before widening it.

**An email-addressed row is answered by its link** (PROJECTS NO1, Decision #566): `/invite/<token>`,
through `projects.answer_email_invitation`, by an account holding `target_email` verified. Answering
an open one first binds it to that account (`target_user_id` set, `target_email` cleared, as the
addressee CHECK requires exactly one), so the acceptance body, the roster and the decline cooldown
all read one identity.

### `projects.invitation_mail`

The one email an email invitation owes an address no verified account holds (PROJECTS NO1, Decision
#566). Written by `projects.invite_by_email` in the invitation's own transaction, only while
`security.platform_params.project_invite_mail_enabled` is on (seeded on, Decision #753), never for an
address that stopped invitation email or is suppressed (`comms.fn_invite_mail_blocked`), and at most
once per (project, address) in 14 days. Its `id` is what the mail's stop and wrong-recipient links
sign: they name this row, never the address. Sent by the service role:
`projects.claim_invitation_mail` leases rows and drops, unsent, any whose invitation is no longer an
open offer to an address; `projects.finish_invitation_mail` records the outcome. It names the
invitation and copies neither its address nor its token. RLS is on with no policy, and `00002520`
revokes the schema's default grant from `anon` and `authenticated`: only the definer doors read or
write it. Zod: `InvitationMailRowSchema`.

| Column          | Type        | Notes                                                                                       |
| :-------------- | :---------- | :------------------------------------------------------------------------------------------ |
| `id`            | uuid PK     | `gen_random_uuid()`.                                                                        |
| `invitation_id` | uuid UNIQUE | NOT NULL. FK → `projects.project_invitations.id` ON DELETE CASCADE. One mail per invitation (`uq_invitation_mail_invitation`): never a reminder. |
| `attempts`      | smallint    | NOT NULL, default 0, ≥ 0. Claims taken.                                                     |
| `claimed_at`    | timestamptz | The sender's lease; a claim older than five minutes is taken again.                         |
| `sent_at`       | timestamptz | The transport accepted it (or, in development, logged it).                                  |
| `failed_at`     | timestamptz | Set at the fifth refused attempt; not tried again.                                          |
| `created_at`    | timestamptz | NOT NULL, default `now()`. The 14-day once-per-address window counts from it.              |

### `projects.fair_exit_windows`

A Fair Exit's contest window, one row per escrow a stage, ticket or project exit ended (PM-WP4a; Decision
#338 ruling P1, Decision #594). The work stops at once, but the escrow stays `held` for
`fair_exit_contest_hours` (48) so the payee can contest the tier while there is money to rule on. Written
in `00000017_tables_finance.sql`, because it names `finance.escrows` and `finance.disputes`, which the
projects tables file is applied before. Lifecycle `open → settled` (the sweep, once `ends_at` passes
uncontested) · `open → contested → settled` (the payee contests; the dispute's ruling or an accepted offer
settles it) · `open → settled` by fact (the escrow left `held` on another path). Written only by the
projects definers (`fn_fair_exit_open_ticket`, `contest_fair_exit`, `fn_settle_fair_exit_ticket`,
`finance.fn_settle_ticket_dispute`); RLS is on with no policy, and `00002520` revokes the schema's default
grant from `anon` and `authenticated`: both sides read theirs through `projects.ticket_fair_exit_state`.
Never deleted. Zod: `FairExitWindowRowSchema`.

| Column         | Type        | Notes                                                                                                   |
| :------------- | :---------- | :------------------------------------------------------------------------------------------------------ |
| `id`           | uuid PK     | `gen_random_uuid()`.                                                                                    |
| `escrow_id`    | uuid UNIQUE | NOT NULL. FK → `finance.escrows.id` ON DELETE RESTRICT. One window per escrow, ever (`uq_fair_exit_windows_escrow`). |
| `ticket_id`    | uuid        | NOT NULL. FK → `projects.tickets.id` ON DELETE RESTRICT.                                                 |
| `stage_id`     | uuid        | NOT NULL. FK → `projects.project_stages.id` ON DELETE RESTRICT. The stage the exit ended the work on.    |
| `exit_kind`    | text        | NOT NULL, `stage` · `ticket` · `project`.                                                               |
| `chosen_tier`  | integer     | NOT NULL, one of 0 · 25 · 50 · 75 · 100: the client's pick.                                             |
| `floor_tier`   | integer     | NOT NULL, one of 0 · 50 · 100: `projects.fn_fair_exit_floor` when the window opened.                   |
| `basis`        | text        | NOT NULL, the floor's reason (`elapsed_under_25` · `elapsed_mid` · `elapsed_over_75` · `final_submission` · `accepted_submission` · `submission_on_file` · `nothing_delivered`). |
| `tier`         | integer     | NOT NULL, `= GREATEST(chosen_tier, floor_tier)` (`ck_fair_exit_windows_tier`): what it settles at.       |
| `opened_by`    | uuid        | FK → `auth.users.id`. Who ended the work; NULL for the platform.                                         |
| `opened_at`    | timestamptz | NOT NULL, default `now()`.                                                                              |
| `ends_at`      | timestamptz | NOT NULL, after `opened_at`. When the contest window closes.                                            |
| `status`       | text        | NOT NULL, default `open`: `open` · `contested` · `settled`.                                             |
| `dispute_id`   | uuid        | FK → `finance.disputes.id` ON DELETE RESTRICT. The ticket dispute a contest opened; set with `contested_at`, and required while `contested`. |
| `contested_at` | timestamptz | When the payee contested.                                                                               |
| `settled_at`   | timestamptz | Set exactly when `status = 'settled'`, with `settled_by`.                                               |
| `settled_by`   | text        | `window` · `dispute` · `fact`.                                                                          |

Indexes (`00004003`): `idx_fair_exit_windows_open` (`ends_at`, open ones), `idx_fair_exit_windows_ticket`
(live ones), `idx_fair_exit_windows_dispute`.

### `projects.ip_transfer_deeds`

The signed transfer record (LEGAL LG4; Decisions #530, #643): one row per ticket escrow whose money has
finally cleared to its payee. Written in `00000017_tables_finance.sql`, after `finance.pending_releases`,
because it names `finance.escrows` and `finance.pending_releases`. Lifecycle (PRODUCT_MANAGEMENT §3.12)
`requested → issued`, or `requested → withdrawn`; never deleted, and final once issued or withdrawn
(`projects.trg_ip_transfer_deeds_guard`, `00001820`: a request changes only in the issue job's bookkeeping
and its one move; what it is about never changes; DELETE and TRUNCATE refused for every role). Recorded by
`projects.fn_record_ip_transfer_request` from the two money doors (`00001240`), issued by
`projects.issue_ip_transfer_deed` for the `legal-issue-deeds` job (Functions.md § The signed transfer
record). Read by its parties under RLS (Policies.md); the public check answers only valid or not. Code says
"deed"; the UI says "Transfer record" until counsel rules (#530 (d)). HOLD under erasure (org
Functions.md § Account lifecycle). Zod: `IpTransferDeedRowSchema` (`@projective/types/legal`), the payload
`TransferRecordPayloadSchema`; `transfer-record.contract.test.ts` holds the columns to zero drift.

| Column                 | Type        | Notes |
| :--------------------- | :---------- | :---- |
| `id`                   | uuid PK     | `gen_random_uuid()`. |
| `slug`                 | text UNIQUE | NOT NULL, `ipt-` + 10 symbols (`ck_ip_transfer_deeds_slug_shape`), minted by `security.fn_slug_guard('ipt')` (`00001890`, Decision #88). The record's address: its PDF and the public check name it. |
| `escrow_id`            | uuid UNIQUE | NOT NULL. FK → `finance.escrows.id` ON DELETE RESTRICT. One record per escrow (`uq_ip_transfer_deeds_escrow`), however many clearing rows it paid out as. |
| `ticket_id`            | uuid        | NOT NULL. FK → `projects.tickets.id` ON DELETE RESTRICT. |
| `stage_id`             | uuid        | NOT NULL. FK → `projects.project_stages.id` ON DELETE RESTRICT. The escrow's stage. |
| `project_id`           | uuid        | NOT NULL. FK → `projects.projects.id` ON DELETE RESTRICT. |
| `pending_release_id`   | uuid        | FK → `finance.pending_releases.id` ON DELETE RESTRICT. The clearing row whose maturity recorded the request; NULL for the zero-day immediate credit. |
| `assignor_user_id`     | uuid        | FK → `org.users_public.user_id` ON DELETE RESTRICT. The payee, when a person. |
| `assignor_team_id`     | uuid        | FK → `org.teams.id` ON DELETE RESTRICT. The payee, when a team. Exactly one assignor (`ck_ip_transfer_deeds_assignor`). |
| `assignee_user_id`     | uuid        | FK → `org.users_public.user_id` ON DELETE RESTRICT. The payer, when a person. |
| `assignee_business_id` | uuid        | FK → `org.business_profiles.id` ON DELETE RESTRICT. The payer, when a business. Exactly one assignee (`ck_ip_transfer_deeds_assignee`). |
| `state`                | text        | NOT NULL, default `requested`: `requested` · `issued` · `withdrawn`. |
| `requested_at`         | timestamptz | NOT NULL, default `now()`. |
| `attempts`             | integer     | NOT NULL, default 0. The issue job's attempts so far. |
| `claimed_until`        | timestamptz | The job's 15-minute lease, then the backoff after a failure (5 minutes doubling, at most 12 hours). |
| `last_error`           | text        | The last failed attempt's reason (a file that could not be read, a refused issue). Never granted to a client. |
| `withdrawn_at`         | timestamptz | Set exactly when `state = 'withdrawn'`, with `withdrawn_reason` (`not_finally_released`). |
| `withdrawn_reason`     | text        | `not_finally_released`: the job's claim found the escrow did not finally release (a split at the zero-day credit). |
| `ip_mode`              | ip_option_mode | As at issue: the effective setting, COALESCE(stage `ip_ownership_override`, project `ip_ownership_mode`) (#530 (f)). |
| `portfolio_rights`     | portfolio_rights | As at issue: the project's `portfolio_display_rights`. |
| `document_slug`        | text        | NOT NULL, always `ip-transfer-deed`; with `document_version`, FK → `org.legal_document_versions` ON DELETE RESTRICT. |
| `document_version`     | text        | The IP Transfer Deed's version in effect at issue (`org.fn_current_legal_version`). |
| `acceptance_ids`       | uuid[]      | NOT NULL, default `{}`. The assignor's acceptances, by reference (#530 (g)): the acting person's newest IP Transfer Deed acceptance (LG3's), else their newest Terms acceptance. |
| `manifest`             | jsonb       | As at issue, equal to the payload's `files`: each delivered file's id, name, MIME type, size, whether its bytes are stored here, and for a stored one the SHA-256 of its stored bytes, read on the server. Never a storage path. |
| `payload_canonical`    | text        | The exact text signed: the record's RFC 8785 canonical JSON. |
| `payload_sha256`       | text        | SHA-256 of `payload_canonical`'s UTF-8 bytes, 64 lowercase hex. |
| `signature`            | text        | Ed25519 over the same bytes, base64url. |
| `key_id`               | text        | The first 16 hex of SHA-256 of the signing key's raw public key. |
| `public_key`           | text        | The raw 32-byte Ed25519 public key, base64url, so a record verifies after the key is rotated. |
| `issued_at`            | timestamptz | Set exactly when `state = 'issued'` (the payload's `issuedAt`), with every column above (`ck_ip_transfer_deeds_issued`). |

Indexes (`00004003`): `idx_ip_transfer_deeds_requested` (open requests, oldest first), one per party
column over issued records (`…_assignor_user`, `…_assignor_team`, `…_assignee_user`, `…_assignee_business`),
`idx_ip_transfer_deeds_project`.

### `projects.audit_packs`

A project's audit pack (LEGAL LG5, Decisions #530 (B), #646; written in `00000017` after
`projects.ip_transfer_deeds`, whose records it bundles, and because it names `finance.disputes`). One
row per request: the person's own (`projects.request_audit_pack`) or an operator's for a dispute
(`projects.produce_audit_pack`). The `legal-audit-packs` job builds it into one ZIP in the
service-only `audit_packs` bucket: the pack's files, a `manifest.json` listing each with its SHA-256
and size (RFC 8785 canonical JSON), and a `signature.json` with the Ed25519 signature of the
manifest's bytes under the transfer records' key. Lifecycle `pending → building → ready → expired`, or
`failed` (PRODUCT_MANAGEMENT §3.13), on the data export's pattern (#450). RLS on with **no policy** and
no client grant: every read and write is a `00001181` definer. Never deleted; KEEP under erasure.

| Column             | Type        | Notes |
| :----------------- | :---------- | :---- |
| `id`               | uuid PK     | |
| `slug`             | text UNIQUE | NOT NULL, `apk-` + 10 symbols (`ck_audit_packs_slug_shape`), minted by `security.fn_slug_guard('apk')` (`00001890`). The download names it. |
| `project_id`       | uuid        | NOT NULL. FK → `projects.projects.id` ON DELETE RESTRICT. |
| `side`             | text        | NOT NULL, `client` \| `payee`. Which pack (#530 (B)). |
| `subject_user_id`  | uuid        | FK → `org.users_public.user_id` ON DELETE RESTRICT. The payee whose material a `payee` pack holds; set exactly when `side = 'payee'` (`ck_audit_packs_subject`). |
| `requested_by`     | uuid        | NOT NULL. FK → `org.users_public.user_id` ON DELETE RESTRICT. The person who asked, or the operator; the only reader. |
| `dispute_id`       | uuid        | FK → `finance.disputes.id` ON DELETE RESTRICT. An operator's pack only, with `operator_reason` (`ck_audit_packs_operator`). |
| `operator_reason`  | text        | Why the operator produced it; non-blank. |
| `status`           | text        | NOT NULL DEFAULT `pending`; `pending` · `building` · `ready` · `expired` · `failed`. |
| `requested_at`     | timestamptz | NOT NULL DEFAULT now(). |
| `started_at`       | timestamptz | The job's last claim. |
| `attempts`         | integer     | NOT NULL DEFAULT 0. A pack fails after its third attempt. |
| `ready_at`, `expires_at` | timestamptz | Set when built; `expires_at` 7 days on (brought forward to now by an erasure). |
| `expired_at`, `failed_at` | timestamptz | The two ends. |
| `failure_reason`   | text        | `build_failed` · `too_large` · `account_erased`. |
| `storage_path`     | text        | `{project_id}/{id}.zip` in `audit_packs`, enforced by the completion door. |
| `byte_size`, `file_count` | bigint, integer | The ZIP's size and its file count (manifest and signature included). |
| `manifest_sha256`  | text        | SHA-256 of `manifest.json`'s bytes (64 hex). |
| `key_id`, `public_key` | text | The key that signed the manifest, kept so `projects.list_ip_deed_keys` lists it. |

`ck_audit_packs_state` holds each status's columns, as `org.data_export_requests`'s check does.
Indexes (`00004003`): `uq_audit_packs_one_open` (one open pack per requester and project),
`idx_audit_packs_requester`, `idx_audit_packs_open`, `idx_audit_packs_expiry`, `idx_audit_packs_project`.

### `projects.stage_invite_links`

A stage's shareable invite link (Decision #145). Holding it lets a signed-in person **ask** to join
the stage — `projects.redeem_invite_link` files a pending `project_applications` row carrying
`invite_link_id` — and nothing more: no seat, ticket or escrow moves until the request is accepted
from the Requests section. Lifecycle `active → revoked` (terminal); a reset revokes the active row
and mints a new one in one transaction, so the old URL dies first. Nothing is deleted.

| Column             | Type        | Notes                                                                 |
| :----------------- | :---------- | :-------------------------------------------------------------------- |
| `id`               | uuid        | PK, `DEFAULT gen_random_uuid()`.                                      |
| `project_id`       | uuid        | NOT NULL. FK → `projects.projects.id`, `ON DELETE CASCADE`.           |
| `project_stage_id` | uuid        | NOT NULL. FK → `projects.project_stages.id`, `ON DELETE CASCADE`.     |
| `token`            | text UNIQUE | NOT NULL. **The capability to ask.** 18 random bytes as unpadded base64url (`ck_stage_invite_links_token`: 24 chars of `[A-Za-z0-9_-]`). |
| `status`           | text        | NOT NULL `DEFAULT 'active'`. CHECK `active`, `revoked`.               |
| `created_by`       | uuid        | NOT NULL. FK → `org.users_public.user_id`. Shown as "shared by".      |
| `created_at`       | timestamptz | NOT NULL `DEFAULT now()`.                                             |
| `revoked_at`       | timestamptz | Set iff `status = 'revoked'` (`ck_stage_invite_links_revoked`).       |
| `revoked_by`       | uuid        | FK → `org.users_public.user_id`. Who reset or turned the link off.    |

**Constraints:** `stage_invite_links_status_check` · `ck_stage_invite_links_revoked` ·
`ck_stage_invite_links_token`. **Indexes:** `uq_stage_invite_links_active` — one ACTIVE link per
stage (partial unique on `project_stage_id` WHERE `status = 'active'`). RLS: staffing authority
reads; no write policy — every write is a definer door (`get_stage_invite_link` ·
`revoke_stage_invite_link` · `redeem_invite_link`, see [Functions.md](Functions.md)).

---

## 🎫 Tickets & Workload

### `projects.tickets`

Zod row schema: `TicketRowSchema` (`@projective/types/projects`, `rows.ts`). `workload_intensity` is a
number there (strictly positive, at most 99.99), not the `TicketIntensity` enum the composer offers.

The unit of work a client commissions and a freelancer claims. Its lifecycle columns (`status`,
`current_stage_id`, `claimed_at`, `payment_status`, `unit_price_cents`) are written only by the
`SECURITY DEFINER` ticket RPCs; the board's commit writes the client-owned content.

| Column                | Type                     | Null     | Default                  | Meaning                                                                                                                      |
| :-------------------- | :----------------------- | :------- | :----------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | uuid                     | NOT NULL | `gen_random_uuid()`      | PK.                                                                                                                          |
| `project_id`          | uuid                     | NOT NULL | —                        | FK → `projects.projects.id`, `ON DELETE CASCADE`.                                                                            |
| `current_stage_id`    | uuid                     | null     | —                        | FK → `projects.project_stages.id`, `ON DELETE SET NULL`. The stage the ticket is in; `NULL` in the New/Completed bookends.  |
| `current_assignee_id` | uuid                     | null     | —                        | FK → `auth.users.id`, `ON DELETE SET NULL`. The provider-side freelancer who claimed it.                                    |
| `pinned_assignee_id`  | uuid                     | null     | —                        | FK → `auth.users.id`, `ON DELETE SET NULL`. The live-seat holder a Manual stage's client pinned the ticket to (Decision #547): a reservation that binds nothing until they accept it by claiming (which clears it). Named only by `assign_ticket_manual`; cleared by `decline_ticket_pin`, a stage move, or the stage leaving Manual; a client statement may never name it (`fn_ticket_immutability_guard`). |
| `slug`                | text UNIQUE              | NOT NULL | — (minted by trigger)    | **The public address.** `tkt-` + 10 symbols. Minted once, immutable.                                                         |
| `owner_user_id`       | uuid                     | null     | —                        | FK → `org.users_public.user_id`, `ON DELETE SET NULL` (`tickets_owner_user_id_fkey`). The CLIENT-side member accountable for the ticket in a multi-member workspace; `NULL` in personal scope. |
| `title`               | text                     | NOT NULL | —                        | A title-only ticket is a valid draft.                                                                                        |
| `description`         | jsonb                    | NOT NULL | `'{}'`                   | Rich-text brief. Required (with `text_description`) before purchase/claim (`trg_enforce_ticket_checkout_desc`).              |
| `text_description`    | text                     | NOT NULL | `''`                     | Flattened rich text, for search.                                                                                             |
| `status`              | ticket_status            | NOT NULL | `'backlog'`              | `backlog`, `todo`, `claimed`, `in_progress`, `in_review`, `completed`, `cancelled`, `reported_hidden`.                       |
| `priority`            | projects.ticket_priority | NOT NULL | `'normal'`               | `low`, `normal`, `high`, `urgent`. Triage rank only — moves neither escrow nor $W_i$.                                        |
| `attachment_count`    | smallint                 | NOT NULL | `0`                      | How many files the ticket holds: recounted from `projects.ticket_attachments` by `trg_ticket_attachment_count` (`projects.fn_ticket_attachment_count`, capped at 32767) whichever door or cascade moved a link, and never written by a client statement (`trg_tickets_derived`, Decision #679). A recount bumps `updated_at` through `trg_ticket_touch_updated_at`. |
| `required_stages`     | jsonb                    | NOT NULL | `'[]'`                   | The stages this ticket must pass, in order: `[{"stage_id": "uuid", "order": 1, "intensity": "low"\|"standard"\|"high", "due_at": "YYYY-MM-DD"}]` (Decision #414). `intensity` (absent = `standard`) is what `fn_ticket_stage_price` prices the stage by — a stage with `intensity_locked` ignores it; `due_at` (absent = undated) is the ticket's due date in that stage, the latest of which derives `due_date`. Frozen with the other terms once claimed (`trg_ticket_immutability_guard`). |
| `tasks`               | jsonb                    | NOT NULL | `'[]'`                   | The ticket's own checklist: `[{"id", "text", "done", "completed_by": [...]}]`, order-significant. Seeded from the stage's `default_tasks`; distinct from `stage_submissions.checked_item_ids`. |
| `due_date`            | timestamptz              | null     | —                        | DERIVED as the latest `required_stages[].due_at` whenever any element carries one (midnight UTC), else the ticket's own date. A date that is set or moves is refused unless the project has `allow_deadline_bonuses = true` (`trg_enforce_ticket_due_date`, which also fires on `required_stages`). |
| `workload_intensity`  | numeric(4,2)             | NOT NULL | `1.00`                   | CHECK `> 0` (`ck_tickets_workload_intensity`, audit X4: a zero or negative figure would lower a load). The agreed capacity cost $W_i$ (the multiplier's RESULT, not the multiplier). Summed into the assignee's `org.freelancer_profiles.current_workload_intensity`. |
| `payment_status`      | payment_status           | NOT NULL | `'unpaid'`               | `unpaid`, `needs_funding` (a lock trigger fired and the hold was refused — Decision #165), `escrow_funded`, `partially_released`, `released`, `refunded`. |
| `unit_price_cents`    | bigint                   | null     | —                        | Kept by the Additive Rule; prices nothing since Decision #598 (every hold is at the stage's own price, `projects.fn_ticket_stage_price`), and the composer writes none. Older rows keep the stage rate they copied. CHECK `NULL` or `>= 0` (`ck_tickets_unit_price_cents`). |
| `total_amount_paid`   | bigint                   | NOT NULL | `0`                      | CHECK `>= 0`. Running total paid, minor units.                                                                               |
| `sort_order`          | integer                  | null     | —                        | Manual order — valid only while `status = 'backlog'` (`trg_ticket_ordering_guard`); other lanes order by `updated_at DESC`. |
| `claimed_at`          | timestamptz              | null     | —                        | Stamped on claim, cleared on unassignment (`trg_ticket_claim_before`).                                                       |
| `estimated_delivery_at` | timestamptz            | null     | —                        | _(PM-WP5b, Decision #597 (B))_ The claimant's optional estimate of when they will deliver, after the claim: written only by `claim_ticket`'s `p_estimated_delivery_at`, shown to the client and fixed (`fn_ticket_immutability_guard` refuses a client statement naming one; the date agreement, PM-WP6, moves a stage's date, never the estimate); a new holder or a removal clears it (`trg_ticket_claim_before`). Read by `org.fn_refresh_delivery_inputs`'s estimate accuracy; a claim without one counts neither way. |
| `due_date_proposed`   | date                     | null     | —                        | _(PM-WP6; Decision #338 ruling P5 (c), #596 (b), (c))_ The date one side of a claimed ticket proposes; the other side accepts or declines it. Written only by `projects.propose_ticket_due_date`, cleared by `projects.answer_ticket_due_date`, or when the ticket leaves To do, Claimed, In progress and In review or changes hands (`trg_ticket_claim_before`); a client statement never names, edits or clears one (`42501`, `fn_ticket_immutability_guard`). Whole or absent with `due_date_proposed_at` (`ck_tickets_due_date_proposal_whole`). |
| `due_date_proposed_stage_id` | uuid → `projects.project_stages` | null | ON DELETE SET NULL | The stage whose `required_stages[].due_at` the proposal moves; NULL on a ticket dated only as a whole, whose `due_date` it moves. |
| `due_date_proposed_by` | uuid → `auth.users`     | null     | ON DELETE SET NULL       | Who proposed it: the assignee or a member of the client side that manages the project. Its side decides who answers. Erasure: KEEP (`account_erasure_scope.sql`). |
| `due_date_proposed_at` | timestamptz             | null     | —                        | When it was proposed. |
| `due_date_proposed_note` | text                  | null     | —                        | The proposer's optional reason, 500 characters at most (`ck_tickets_due_date_proposed_note`). |
| `hidden_until`        | timestamptz              | null     | —                        | End of the workload-report response window while the ticket is hidden (set by `fn_open_workload_report`).                    |
| `workload_report_id`  | uuid                     | null     | —                        | The open `ticket_workload_reports.id`. FK `tickets_workload_report_id_fkey` → `ticket_workload_reports.id`, `ON DELETE SET NULL`, declared in the trailing `00000034_tables_fk_projects_workload.sql` (the two tables reference each other). |
| `archived_at`         | timestamptz              | null     | —                        | When a ticket with history left the board (Decision #338 ruling P2 (b); Decision #605): Delete, or its stage's archive, settles its money and stamps this instead of deleting it. Written only by `projects.fn_archive_ticket` (a client statement writing or holding it is refused `42501` by `fn_ticket_immutability_guard`); every board reader filters `archived_at IS NULL`. CHECK `ck_tickets_archived_terminal`. |
| `created_at`          | timestamptz              | NOT NULL | `now()`                  |                                                                                                                              |
| `updated_at`          | timestamptz              | NOT NULL | `now()`                  | Refreshed on every UPDATE (`trg_ticket_touch_updated_at`).                                                                   |

**Constraints:** PK (`id`) · `tickets_slug_key` UNIQUE (`slug`) · `ck_tickets_slug_shape`
(`^tkt-[23456789abcdefghjkmnopqrstuvwxyz]{10}$`) · CHECK `total_amount_paid >= 0` ·
`ck_tickets_workload_intensity` · `ck_tickets_unit_price_cents` · `ck_tickets_archived_terminal` · `ck_tickets_due_date_proposal_whole` · `ck_tickets_due_date_proposed_note`
(`archived_at IS NULL OR status IN ('completed', 'cancelled')`: an archived ticket is terminal; one-directional,
unlike `ck_projects_archived_at`). Outbound FKs are the four above
(inline, default-named except `tickets_owner_user_id_fkey`) plus `tickets_workload_report_id_fkey`
(trailing, `00000034`). **Inbound FKs:**
`ticket_history.ticket_id`, `ticket_workload_reports.ticket_id` and `ticket_attachments.ticket_id` (`ON DELETE CASCADE`);
`project_attachments.carried_from_ticket_id` (`ON DELETE SET NULL`, Decision #679);
`stage_submissions.ticket_id` and `stage_revision_requests.ticket_id` (no action); `finance.escrows.ticket_id`
(`ON DELETE SET NULL`). None of them is reached any more: a ticket with any of these rows has history and
is archived, never deleted (`trg_ticket_delete_protocol` refuses its DELETE for every role, Decision #605).

**Indexes:** `idx_tickets_project` (`project_id`) · `idx_tickets_stage` (`current_stage_id`) ·
`idx_tickets_assignee` (`current_assignee_id`) · `idx_tickets_stage_sort` (`current_stage_id,
sort_order`) · `idx_tickets_stage_recent` (`current_stage_id, updated_at DESC`) ·
`idx_tickets_project_status` (`project_id, status`) · `idx_tickets_project_sort` (`project_id,
sort_order`), both partial `WHERE archived_at IS NULL` (the board reads only live tickets, Decision #605).

**Triggers** (`00001850` unless noted; trigger functions in `00001110`/`00001120`/`00001130`/`00001140`):

| Trigger                                  | Timing / event                                                  | Effect                                                                                                                       |
| :--------------------------------------- | :-------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| `trg_tickets_slug` (`00001890`)          | BEFORE INSERT OR UPDATE                                         | `security.fn_slug_guard('tkt')`: mints a missing slug, refuses a moved one.                                                  |
| `trg_enforce_structure_variation_tickets`| BEFORE INSERT                                                   | `one_off` / `single_task` projects hold one ticket.                                                                          |
| `trg_enforce_ticket_due_date`            | BEFORE INSERT OR UPDATE OF `due_date`                           | Refuses a due date unless `projects.allow_deadline_bonuses`.                                                                 |
| `trg_ticket_touch_updated_at`            | BEFORE UPDATE                                                   | `updated_at := now()`.                                                                                                       |
| `trg_enforce_ticket_checkout_desc`       | BEFORE UPDATE                                                   | Entering `escrow_funded` or `claimed`/`in_progress` requires a description.                                                  |
| `trg_ticket_ordering_guard`              | BEFORE UPDATE OF `sort_order`                                   | Refuses a manual reorder outside `backlog`.                                                                                  |
| `trg_ticket_immutability_guard`          | BEFORE INSERT OR UPDATE                                         | Once claimed, `title`/`description`/`text_description`/`unit_price_cents`/`required_stages`/`workload_intensity` are locked to both parties, and `current_stage_id` to all but review authority; an assigned INSERT needs review authority; `payment_status`/`total_amount_paid` are written by the escrow functions only (Decision #291); a delegated ticket manager's own statement changes only the composer's columns of an unclaimed ticket, and its INSERT starts unclaimed in `backlog` (Decision #294). |
| `trg_ticket_route_guard`                 | BEFORE INSERT OR UPDATE OF `required_stages`, `current_stage_id`, `project_id` | `fn_guard_ticket_route` (Decision #593; audit C5, S11): a route the write sets is an array naming stages of the ticket's own project, each once, at distinct integer `order`s; every stage it brings onto the route, and a current stage it moves to, is live (`archived_at IS NULL`); a stage already on the route may since be archived. Each half is judged only when the write changes it. Every path, definers included; 23514, DETAIL `route_foreign`. |
| `trg_ticket_authority_guard`             | BEFORE UPDATE OF `status` OR DELETE                             | `fn_ticket_settlement_guard`: only review authority (`can_review_project`) may complete or delete; service role ungated.      |
| `trg_ticket_claim_before`                | BEFORE UPDATE OF `current_assignee_id`, `status`                | Stamps `claimed_at`; a change of holder clears `estimated_delivery_at`; unassignment resets to `backlog`.                  |
| `trg_ticket_mark_standing`               | AFTER UPDATE WHEN `status`, `current_assignee_id` or `archived_at` changes | `org.fn_mark_ticket_standing` (PM-WP5b, Decision #609): appends the holder before and after, and every team seated on the stage, to `org.standing_refresh_queue`; no Standing math runs in the statement (#489). A personal project marks nothing. |
| `trg_ticket_delete_protocol`             | BEFORE DELETE                                                   | Releases held escrow before the row goes.                                                                                    |
| `trg_ticket_escrow_sync`                 | AFTER UPDATE OF `current_assignee_id`, `status`                 | Claim → `finance.fn_hold_ticket_escrow`; `completed` or unassignment → `finance.fn_release_ticket_escrow`.                     |
| `trg_sync_workload_intensity`            | AFTER INSERT OR DELETE OR UPDATE OF `current_assignee_id`, `status`, `workload_intensity` | Recomputes the old/new assignee's `current_workload_intensity` over `claimed`/`in_progress`/`in_review`/`reported_hidden` tickets, and re-sums the search row of every team either one actively sits on (Decision #235). |
| `trg_ticket_review_submission` (`00001820`) | AFTER UPDATE OF `status`                                     | Entering `in_review` files a placeholder `stage_submissions` row unless a `pending_review` one already exists; leaving `in_review` closes any still-`pending_review` row — `accepted` into `completed`, else `revisions_requested` (DL S4). |

**The slug is the deep link, not a path.** A ticket is opened by `?tkv=<slug>` on whichever page the
viewer is already on (the modal is global — `apps/web/features/projects/islands/TicketDeepLinkHost`),
so unlike a project or stage it has no route segment of its own. It is globally unique for the same
reason a stage's is: the link arrives with no project alongside it and must name exactly one row.
Same contract as `projects.projects.slug` — `NOT NULL` with **no** `DEFAULT`, filled and pinned by
`security.fn_slug_guard('tkt')` (`00001890_triggers_slugs.sql`), shaped by `ck_tickets_slug_shape`
(`^tkt-[23456789abcdefghjkmnopqrstuvwxyz]{10}$`), cross-checked against `@projective/types/slugs` by
`slug.contract.test.ts`. Because every insert passes through the trigger, a ticket created by any
path — the board's PostgREST insert, `projects.create_project`'s seeding, a future RPC — is
addressable from the moment it exists, and there is no backfill to run on a reset-driven schema.

Read by `/api/projects/ticket?slug=` (`ProjectBackendService.ticket`), which resolves the ticket's
project under the caller's own JWT and then performs the ordinary board read — so RLS on this table
and the board's participant scoping make the access decision, and a ticket the viewer may not open
is reported with the same words as one that does not exist.

### `projects.ticket_history`

The ticket audit log: who moved what, when, and out of which status. Every row is written by a
`SECURITY DEFINER` RPC (`projects.move_ticket`, `projects.fn_assign_ticket_core`, …), never by a
client — there is no write policy at all, deliberately. See [Policies.md](Policies.md).

| Column              | Type          | Notes                                                                  |
| :------------------ | :------------ | :--------------------------------------------------------------------- |
| `id`                | uuid          | PK, `DEFAULT gen_random_uuid()`.                                       |
| `ticket_id`         | uuid          | NOT NULL. FK → `projects.tickets.id`, `ON DELETE CASCADE`.             |
| `actor_id`          | uuid          | NOT NULL. FK → `auth.users.id`, `ON DELETE RESTRICT`.                  |
| `action_type`       | text          | NOT NULL, no CHECK (e.g. `created`, `stage_moved`, `status_changed`, `reassigned`, `metadata_updated`, `spawned_project` — a linked project was created from the ticket, `changes` = `{project_id, format, structure_variation, carried_files}` and never its title, Decision #678; `carried_files` counts the ticket's files it started with, Decision #679; `attachment_added` / `attachment_removed` — `changes` = `{count, file_ids}`, written by `projects.change_ticket_attachments`; `deliverables_copied` — `changes` = `{project_id, submission_id, count}`, written by `projects.copy_deliverables_to_source`, Decision #679). |
| `previous_stage_id` | uuid          | FK → `projects.project_stages.id`, `ON DELETE SET NULL`.               |
| `new_stage_id`      | uuid          | FK → `projects.project_stages.id`, `ON DELETE SET NULL`.               |
| `previous_status`   | ticket_status |                                                                        |
| `new_status`        | ticket_status |                                                                        |
| `changes`           | jsonb         | NOT NULL `DEFAULT '{}'`. Any other modified attributes, as a diff.     |
| `created_at`        | timestamptz   | NOT NULL `DEFAULT clock_timestamp()` — the real instant, not the transaction's start, so rows one transaction writes (a move and its trigger's auto-fund row) keep their order. |

**Indexes:** `idx_ticket_history_ticket` (`ticket_id`) · `idx_ticket_history_timeline` (`ticket_id,
created_at DESC`). The board reads newest first by `created_at`, then `id` for an exact tie.

### `projects.ticket_attachments`

Zod row schema: `TicketAttachmentRowSchema` (`@projective/types/projects`, `ticket-files.ts`); the
Inspector's card shape is `TicketAttachmentSchema` (the hub's `AssetItem` plus `sender` and `origin`).

A ticket's own files (Decision #679): the briefs, references and source files its client side hangs on
it, and the approved deliverables of a linked project copied back onto the ticket it was spun off from
(Decision #678). Carried **by reference**, like `project_attachments`: one `files.items` row, one owner,
and this row a second surface onto it. Detaching deletes the link, never the file. Written only by the
two `SECURITY DEFINER` doors in `00001125` (`projects.change_ticket_attachments`,
`projects.copy_deliverables_to_source`); there is no client write policy or grant. Read by the ticket's
parties through `projects.fn_can_read_ticket_files`, which also opens the file behind the row (the ticket
arm of `files.fn_can_read`). See [Policies.md](Policies.md).

| Column                 | Type        | Null     | Default      | Meaning                                                                                                   |
| :--------------------- | :---------- | :------- | :----------- | :-------------------------------------------------------------------------------------------------------- |
| `ticket_id`            | uuid        | NOT NULL | —            | PK part. FK `ticket_attachments_ticket_fkey` → `projects.tickets.id`, `ON DELETE CASCADE`.                |
| `file_id`              | uuid        | NOT NULL | —            | PK part. FK `ticket_attachments_file_fkey` → `files.items.id`, `ON DELETE CASCADE` (a purged file leaves). |
| `added_by`             | uuid        | NOT NULL | —            | FK → `auth.users.id`. Who attached it, or the client who copied a deliverable back; shown as its sender, so a copied deliverable never names the linked project's freelancer. Erasure: KEEP (`account_erasure_scope.sql`). |
| `origin`               | text        | NOT NULL | `'attached'` | CHECK `attached` · `deliverable`.                                                                          |
| `source_submission_id` | uuid        | null     | —            | FK → `projects.stage_submissions.id`, `ON DELETE SET NULL`. The accepted submission a `deliverable` came from; `NULL` for an `attached` file (CHECK `ticket_attachments_source_check`). |
| `created_at`           | timestamptz | NOT NULL | `now()`      | When it reached the ticket; the Inspector dates the file by it.                                           |

**Constraints:** PK (`ticket_id`, `file_id`): a file attached twice is one attachment ·
`ticket_attachments_origin_check` · `ticket_attachments_source_check`. A ticket holds at most 50 files,
checked by both doors (`MAX_TICKET_ATTACHMENTS`).

**Indexes:** the PK serves the board's per-ticket read · `idx_ticket_attachments_file` (`file_id`), for
`files.fn_can_read`'s reverse question · `idx_ticket_attachments_submission` (`source_submission_id`,
partial `WHERE source_submission_id IS NOT NULL`).

**Trigger:** `trg_ticket_attachment_count` (`00001850`), AFTER INSERT OR DELETE, recounts
`tickets.attachment_count`.

⚠️ A ticket's links cascade with the ticket. A ticket whose only history is its files is still
hard-deletable while pristine (`projects.fn_ticket_has_history` does not count attachment rows), so its
links go with it; the files themselves stay in their owners' libraries.

### `projects.ticket_workload_reports`

A freelancer's report that a ticket's workload was mis-stated, filed by
`projects.file_workload_report` (granted to `authenticated`, PM-WP5a) or inserted by the assignee
under the _File workload report_ policy. Inserting one suspends the ticket for the response window and
moves no money. Mirrored 1:1 by `WorkloadReportSchema` (`@projective/types/projects` `workload.ts`,
under `projects-tables.contract.test.ts`).

| Column               | Type                            | Notes                                                       |
| :------------------- | :------------------------------ | :---------------------------------------------------------- |
| `id`                 | uuid                            | PK, `DEFAULT gen_random_uuid()`.                            |
| `ticket_id`          | uuid                            | NOT NULL. FK → `projects.tickets.id`, `ON DELETE CASCADE`.  |
| `reporter_user_id`   | uuid                            | NOT NULL. FK → `org.users_public.user_id`.                  |
| `claimed_intensity`  | numeric(4,2)                    | The ticket's `workload_intensity` at filing.                |
| `reported_intensity` | numeric(4,2)                    | What the reporter says it should be.                        |
| `reason`             | text                            | NOT NULL.                                                   |
| `status`             | projects.workload_report_status | NOT NULL `DEFAULT 'open'`. `open`, `acknowledged`, `adjusted`, `expired_penalized`, `dismissed_bad_faith`. |
| `hidden_until`       | timestamptz                     | End of the response window, stamped at filing; the expiry sweep's clock. |
| `created_at`         | timestamptz                     | NOT NULL `DEFAULT now()`.                                   |
| `resolved_at`        | timestamptz                     |                                                             |

**Indexes:** `idx_workload_reports_ticket` (`ticket_id`) · `idx_workload_reports_sweep` (`status,
hidden_until`) · **`uq_workload_reports_open`** (`UNIQUE (ticket_id) WHERE status = 'open'`, PM-WP5a,
DL §3 W10): one open report per ticket on every path (`23505`; the filing door says so first, `55000`).
**Trigger:** `trg_open_workload_report` (AFTER INSERT) suspends the ticket —
refused unless it is `claimed` / `in_progress`; it becomes `reported_hidden` with its assignee and
held escrow kept, nothing paid (Decision #290) — sets its `hidden_until`, and this row's, to now +
`workload_report_window_hours` (default 48), and points `tickets.workload_report_id` at the report.
The report closes `adjusted` when a client reviewer raises the ticket's W_i
(`projects.answer_workload_report`, or the client person's own statement; `trg_adjust_workload_report`
on `tickets`), `expired_penalized` by the expiry sweep, which penalises both sides (Decision #597 (A)),
or `dismissed_bad_faith` by an audit; each resumes the work, an unfunded ticket to `todo` (PRD-G11). A
settlement closes it `acknowledged` at once (`trg_close_settled_workload_report` on `tickets`,
PM-WP5a), "closed because the ticket was settled; nobody is penalised"; the expiry sweep does the same
for a lapsed report left open before that trigger (Decision #519).

---

## 🚀 Execution & Quality Control

### `projects.stage_submissions`

Zod row schema: `StageSubmissionRowSchema` (`@projective/types/projects`, `rows.ts`); `status` is
`StoredSubmissionStatus`, the stored spelling. All four are held to this file column for key by
`packages/types/projects/projects-tables.contract.test.ts`.

The formal handover of work for review — one row per delivery against a (stage, ticket).

| Column             | Type        | Null     | Default             | Meaning                                                                                                     |
| :----------------- | :---------- | :------- | :------------------ | :---------------------------------------------------------------------------------------------------------- |
| `id`               | uuid        | NOT NULL | `gen_random_uuid()` | PK (`stage_submissions_pkey`).                                                                              |
| `project_stage_id` | uuid        | NOT NULL | —                   | FK → `projects.project_stages.id` (`stage_submissions_project_stage_id_fkey`, no action).                  |
| `ticket_id`        | uuid        | NOT NULL | —                   | FK → `projects.tickets.id` (`stage_submissions_ticket_id_fkey`, no action). Every submission delivers against a ticket. |
| `submitted_by`     | uuid        | NOT NULL | —                   | FK → `org.users_public.user_id` (`stage_submissions_submitted_by_fkey`).                                    |
| `notes`            | text        | null     | —                   | Legacy plain note; `submit_deliverable` writes `NULL` (the brief lives in `description`).                   |
| `created_at`       | timestamptz | NOT NULL | `now()`             |                                                                                                             |
| `title`            | text        | NOT NULL | —                   | `submit_deliverable` falls back to `New Submission #<number>`; the Review trigger writes `Review: <ticket title>`. |
| `status`           | text        | NOT NULL | `'pending_review'`  | CHECK `draft` \| `pending_review` \| `accepted` \| `revisions_requested` (`stage_submissions_status_check`). Note the plural `revisions_requested`. |
| `description`      | jsonb       | NOT NULL | `'{}'`              | The delivery note (the app stores `{"html": …}`).                                                           |
| `checked_item_ids` | jsonb       | NOT NULL | `'[]'`              | The ticket `tasks` ids this delivery claims to satisfy.                                                     |
| `number`           | integer     | null     | —                   | Per-stage sequence, assigned at INSERT to every row, drafts included, by `trg_assign_submission_number` (`MAX(number) + 1` within `project_stage_id` under the stage's numbering lock; PM-WP9). The submission's address inside its stage (`…/submissions/stg-…/<handle>/<number>`, Decision #338 ruling P7), kept when a draft is sent. A number a client names is ignored; a session with no user (the seeds) keeps one it names. UNIQUE per stage (`stage_submissions_stage_number_key`). **Gaps are allowed**: an abandoned draft keeps its number, so a stage's numbers need not be consecutive. |
| `reviewed_by`      | uuid        | null     | —                   | FK → `org.users_public.user_id` (default-named). Set by `review_submission`.                                |
| `reviewed_at`      | timestamptz | null     | —                   | Set by `review_submission`.                                                                                 |
| `feedback`         | jsonb       | null     | —                   | The reviewer's feedback; only `review_submission` writes it (`feedback->>'global'` seeds the revision request's reason). |
| `revision_of`      | uuid        | null     | —                   | FK → `projects.stage_submissions.id` (self), `ON DELETE SET NULL`. The submission this one revises. No RPC writes it yet. |
| `updated_at`       | timestamptz | NOT NULL | `now()`             | No touch trigger — the writers set it explicitly.                                                           |
| `sent_at`          | timestamptz | null     | —                   | When it was SENT for review: stamped by `submit_deliverable`, `send_submission_draft` and the in-review placeholder (`00001120`); `NULL` while a draft. A deadline bonus is met when the submission later approved was sent before its escrow's `bonus_deadline_at` (Decision #468 (A), `finance.fn_escrow_bonus_met`); a row older than the column reads `created_at`. |

**Constraints:** `stage_submissions_pkey` · `stage_submissions_status_check` ·
`stage_submissions_stage_number_key` UNIQUE (`project_stage_id`, `number`) — "Submission 3" names one
row · the four FKs above.
**Inbound FK:** `submission_files.submission_id` (`ON DELETE CASCADE`). **Indexes:**
`idx_stage_submissions_stage` (`project_stage_id, created_at DESC`) · `idx_stage_submissions_ticket`
(`ticket_id, created_at DESC`). Two triggers fire **on** this table, both in `00001820`:
`trg_assign_submission_number` (`BEFORE INSERT`) numbers the row
([Functions.md](Functions.md#the-review-door--submit_deliverable--send_submission_draft); PM-WP9), and
`trg_submission_review_clock` (`AFTER INSERT OR UPDATE OF status`) arms a row's ghosting reminders when
it enters `pending_review` and cancels them when it leaves (PM-GH1, Decision #599;
[Functions.md](Functions.md#the-ghosting-auto-approve--fn_auto_approve_stale_submissions)). It is in the
`supabase_realtime` publication, which applies the "View submissions" policy, so a subscriber reads no
other person's draft ([Policies.md](Policies.md#projectsstage_submissions)).

**Writers.** The review door ([Functions.md](Functions.md#the-review-door--submit_deliverable--send_submission_draft))
is the only path to `pending_review`: `projects.submit_deliverable` inserts a row (numbered at
insert), `projects.send_submission_draft` promotes the caller's own `draft` and keeps its number. A
client saves a `draft` with a plain INSERT under "Insert own submissions" (its ticket's current stage,
by its assignee or the stage seat's team, no review fields), the draft and its `submission_files` links
in one `projects.apply_write_batch` call (PM-WP9). Both doors refuse a caller who is not the ticket's assignee (or on the stage's accepted team) and a
ticket outside the stage, refuse unknown or foreign files rather than skip them, set `revision_of`
from the open revision round they resolve, and move the ticket to `in_review`.
`trg_ticket_review_submission` (on `projects.tickets`) files a placeholder `pending_review` row when a
ticket enters `in_review` with none pending — idempotent with the door, which writes first — and,
when the ticket leaves `in_review` by a move, `complete_ticket` or a stage settlement, closes any row
still `pending_review` (`accepted` into `completed`, else `revisions_requested`; `reviewed_by`/
`reviewed_at` stamped if unset; DL S4), so no row awaits a review that will never come. The fat
service inserts `draft` rows directly under RLS, and the _Insert own submissions_ policy admits only
an unsent draft (`status = 'draft'`, `sent_at IS NULL`); there is no client `UPDATE`. The ghosting
auto-approve (`projects.fn_auto_approve_stale_submissions`, Decision #599) accepts a row still
`pending_review` 14 days after `COALESCE(sent_at, created_at)` with `reviewed_by` left `NULL`.
`projects.review_submission` (review authority only,
`pending_review` rows only) sets `accepted` or `revisions_requested` with `reviewed_by`/`reviewed_at`/
`feedback`; a revision request also inserts a `stage_revision_requests` row and bounces the ticket
from `in_review` to `in_progress`. The Zod `SubmissionStatus` spells the last state
`revision_requested` — `toSubmissionStatus` (`live-support.ts`) maps between them.

### `projects.submission_files`

The submission → `files.items` link. Carried by reference, like every asset link on the platform.

| Column          | Type | Notes                                                                                 |
| :-------------- | :--- | :------------------------------------------------------------------------------------ |
| `id`            | uuid | PK, `DEFAULT gen_random_uuid()`.                                                      |
| `submission_id` | uuid | NOT NULL. FK → `projects.stage_submissions.id`, `ON DELETE CASCADE` (`fk_sub_file_submission`). |
| `file_id`       | uuid | NOT NULL. FK → `files.items.id`, `ON DELETE CASCADE` (`fk_sub_file_item`).            |

**Index:** `idx_submission_files_submission` (`submission_id`). No UNIQUE on the pair.

### `projects.stage_revision_requests`

One revision round a client sends back on a submission (Decision #167; lifecycle in
`PRODUCT_MANAGEMENT.md` §3.7). A `paid_revision` round is what a `paid_revision` basket line pays for
(`finance.basket_items.revision_id`).

| Column             | Type        | Notes                                                                       |
| :----------------- | :---------- | :-------------------------------------------------------------------------- |
| `id`               | uuid        | PK, `DEFAULT gen_random_uuid()`.                                            |
| `project_stage_id` | uuid        | NOT NULL. FK → `projects.project_stages.id` (`stage_revision_requests_stage_fkey`). |
| `ticket_id`        | uuid        | NOT NULL. FK → `projects.tickets.id` (no action).                           |
| `requested_by`     | uuid        | NOT NULL. FK → `org.users_public.user_id`.                                  |
| `request_type`     | text        | NOT NULL, CHECK `revision` \| `paid_revision`.                              |
| `reason`           | text        | NOT NULL. The client's feedback (`feedback->>'global'`).                    |
| `status`           | text        | NOT NULL `DEFAULT 'open'`, CHECK `awaiting_payment` \| `open` \| `resolved` \| `cancelled`. |
| `created_at`       | timestamptz | NOT NULL `DEFAULT now()`.                                                   |
| `resolved_at`      | timestamptz | Set exactly when `status = 'resolved'` (by the review door's `fn_enter_review`). |
| `submission_id`    | uuid        | FK → `projects.stage_submissions.id`. The submission the round was raised on — the resubmission's `revision_of`. |
| `price_cents`      | bigint      | CHECK `NULL` or > 0. A paid round's price, snapshotted from the stage when raised; set exactly on `paid_revision`. |

**Constraints:** `stage_revision_requests_status_check` · `stage_revision_requests_type_check` ·
`stage_revision_requests_paid_price` (`(request_type = 'paid_revision') = (price_cents IS NOT NULL)`) ·
`stage_revision_requests_resolved_at` (`(status = 'resolved') = (resolved_at IS NOT NULL)`).

---

## 🎓 Sessions & Cohorts

### `projects.cohorts`

A group of attendees on a `session` engagement. A 1-1 booking is a cohort of one seat
(`fn_book_session_slot`); a group cohort is opened by its seller (`projects.open_cohort`, Decision
#498), whose terms below are each disclosed to the buyer before purchase. No client role writes it
(`00002520`). Lifecycle: `PRODUCT_MANAGEMENT.md` §3.5 (Group cohort).

| Column                | Type                   | Notes                                                       |
| :-------------------- | :--------------------- | :---------------------------------------------------------- |
| `id`                  | uuid                   | PK, `DEFAULT gen_random_uuid()`.                            |
| `project_id`          | uuid                   | NOT NULL. FK → `projects.projects.id`.                      |
| `project_stage_id`    | uuid                   | NOT NULL. FK → `projects.project_stages.id` (an escrow is always held against a stage). |
| `name`                | text                   | NOT NULL.                                                   |
| `max_seats`           | integer                | NOT NULL `DEFAULT 1`; `ck_cohorts_max_seats` 1–500.         |
| `status`              | projects.cohort_status | NOT NULL `DEFAULT 'enrolling'`. `enrolling`, `active`, `completed`, `cancelled`. |
| `created_at`          | timestamptz            | NOT NULL `DEFAULT now()`.                                   |
| `min_seats`           | integer                | The fewest paid seats it runs with; below it at the close the seller may cancel it. `ck_cohorts_min_seats`: NULL or 1–`max_seats`. NULL on a 1-1. |
| `enrolment_closes_at` | timestamptz            | When it stops taking bookings — at or before its first sitting, before it with a minimum (`open_cohort`). The instant is the state: `reserve_seat`, `fn_confirm_seat`, `get_cohort_offer` and the waitlist refuse it from then on; `fn_close_cohort_enrolment` writes `active`. NULL = no close (a 1-1). |
| `cadence`             | text                   | `ck_cohorts_cadence`: NULL (one sitting, or a 1-1), `weekly`, `fortnightly`, `fixed`. |
| `opened_by`           | uuid                   | FK → `org.users_public.user_id`. The seller who opened it.  |
| `cancelled_at`        | timestamptz            | Set by `cancel_cohort`.                                     |
| `cancel_reason`       | text                   | `ck_cohorts_cancel_reason`: `under_filled` (the close passed below `min_seats`, or a generated chain closed with no paid seat) or `provider`. `ck_cohorts_cancelled`: both NULL unless `status = 'cancelled'` (a 1-1's one-seat cohort ending with its seat leaves both NULL). |
| `chain_start`         | timestamptz            | Set only on a chain a listing's rolling weekly templates opened (`fn_open_template_cohorts`, SC11): its session 1's start. `uq_cohorts_chain_start` (`project_stage_id, chain_start` WHERE set) makes the generator idempotent; a cancelled chain keeps it, so it is never reopened. NULL on a cohort opened by hand and on a 1-1's cohort. |

### `projects.cohort_memberships`

Who is enrolled in a cohort. One row per (cohort, user) — `cohort_memberships_unique_user`.

| Column                  | Type        | Notes                                              |
| :---------------------- | :---------- | :------------------------------------------------- |
| `id`                    | uuid        | PK, `DEFAULT gen_random_uuid()`.                   |
| `cohort_id`             | uuid        | NOT NULL. FK → `projects.cohorts.id`.              |
| `user_id`               | uuid        | NOT NULL. FK → `org.users_public.user_id`.         |
| `seats`                 | integer     | 1–500; occupancy sums it.                          |
| `status`                | text        | `active` · `cancelled` · `completed`.              |
| `order_line_id`         | uuid        | The line that paid for the seats (FK in 00000032). A paid, unsponsored seat grants the session's owner (team, else person) the files its line's `intake_answers` carry, and holds them from deletion while the seat is `active` (`trg_cohort_memberships_answer_files`, [files](../files/Functions.md#-files-a-buyers-answer-carries-to-a-seller-marketplace-sc13), SC13). |
| `sponsor_membership_id` | uuid        | **Decision #522.** A seat claimed through a buyer's seat link: the membership whose paid seats it draws on (self-FK). Exactly one seat, no escrow of its own (`ck_cohort_memberships_sponsored`); it ends with the sponsor's membership and returns to it when given up (`trg_cohort_sponsored_seats`). |
| `joined_at`             | timestamptz | NOT NULL `DEFAULT now()`.                          |

### `projects.cohort_seat_invites`

**Decision #522.** A buyer's seat link: how a booking of several seats hands its spare ones out. One
open link per membership (`uq_cohort_seat_invites_open`); `code` is `s-` + 24 base64url characters
(unique) and lands on `/invite/:token`. `status` `open` · `revoked` (`revoked_at` with it). RLS on and no
client policy: the code is a capability, written and read only through the doors in `00001155` §16, and
no client role holds any privilege on the table (`00002520` revokes them all).

### `projects.cohort_seat_mail`

**Decision #752** (MK-61's email half). Each address a buyer sent their seat link to, on PROJECTS NO1's
pattern (`projects.invitation_mail`). Written only by `projects.mail_cohort_seat_link`, while
`security.platform_params.project_invite_mail_enabled` is on (⚖️ NO1's switch, seeded on by #753).
One row per address the link was sent to, so the cap of ten a link counts each: `email` is a mail
waiting for the sender (an address no verified account holds); `in_app` an address whose verified holder
was told in-app (`sent_at`), or told nothing because they host the session, hold a seat on the cohort
already or read as under 18 (`failed_at`). An address that was sent the cohort's link in the last 14
days, or is suppressed, writes no row. The address itself is kept only while its mail waits
(`ck_cohort_seat_mail_held`) and cleared when it is sent, refused a fifth time or dropped;
`email_hash` (`comms.fn_invite_mail_hash`, the opt-out list's form) carries the 14-day rule and the
mail's stop and wrong-recipient links without it. Sent by the
service role: `projects.claim_seat_link_mail` leases rows and drops, unsent, any whose link can no longer
take a claim or whose address is now suppressed; `projects.finish_seat_link_mail` records the outcome.
A pressed link acts through `projects.act_on_seat_link_mail` (Decision #753's footer, #752 (G)).
RLS is on with no policy, and `00002520` revokes every privilege from `anon` and `authenticated`: only
the definer doors read or write it. Never deleted. Zod: `CohortSeatMailRowSchema`.

| Column       | Type        | Notes                                                                                         |
| :----------- | :---------- | :-------------------------------------------------------------------------------------------- |
| `id`         | uuid PK     | `gen_random_uuid()`.                                                                          |
| `invite_id`  | uuid        | NOT NULL. FK → `projects.cohort_seat_invites.id`. The link sent (`idx_cohort_seat_mail_invite`). |
| `cohort_id`  | uuid        | NOT NULL. FK → `projects.cohorts.id`. The 14-day rule is per cohort and address (`idx_cohort_seat_mail_address`). |
| `channel`    | text        | NOT NULL. `email` · `in_app` (`ck_cohort_seat_mail_channel`).                                 |
| `email`      | text        | Lower-cased and trimmed, at most 160 characters. Set exactly while an `email` row waits to be sent (`ck_cohort_seat_mail_held`). |
| `email_hash` | text        | NOT NULL. 64 lower-case hex characters (`ck_cohort_seat_mail_hash`).                          |
| `attempts`   | smallint    | NOT NULL, default 0, ≥ 0. Claims taken.                                                       |
| `claimed_at` | timestamptz | The sender's lease; a claim older than five minutes is taken again.                           |
| `sent_at`    | timestamptz | Mailed (or, in development, logged), or the holder told in-app.                               |
| `failed_at`  | timestamptz | Not sent: refused a fifth time, dropped at its claim, or an address told nothing.             |
| `created_at` | timestamptz | NOT NULL, default `now()`. The 14-day window counts from it.                                  |

### `projects.session_events`

One scheduled sitting of a cohort. Written by definers only: `fn_book_session_slot` (a 1-1's
sittings), `projects.schedule_sitting` / `retitle_sitting` (the provider's doors for a group
cohort), and the cancel and payout paths. Each sitting has a `scheduling.events` mirror
(`source_session_event_id`) on its provider's calendar.

| Column              | Type                          | Notes                                                                |
| :------------------ | :---------------------------- | :------------------------------------------------------------------- |
| `id`                | uuid                          | PK, `DEFAULT gen_random_uuid()`.                                     |
| `cohort_id`         | uuid                          | NOT NULL. FK → `projects.cohorts.id`.                                |
| `title`             | text                          | NOT NULL.                                                            |
| `slug`              | text UNIQUE                   | NOT NULL, no default. **The public address.** `ssn-` + 10 symbols. Minted once, immutable. |
| `start_time`        | timestamptz                   | NOT NULL.                                                            |
| `end_time`          | timestamptz                   | NOT NULL.                                                            |
| `host_join_url`     | text                          | https only (`ck_session_events_join_urls_https`): it is handed out as a join link. |
| `attendee_join_url` | text                          | https only (`ck_session_events_join_urls_https`).                    |
| `status`            | projects.session_event_status | NOT NULL `DEFAULT 'scheduled'`. `scheduled`, `completed`, `cancelled_by_freelancer`, `cancelled_by_client`. |
| `review_asked_at`   | timestamptz                   | When the sweep asked the attendee about a sitting with no record (Decision #383, ruling R6). Asked once. |
| `created_at`        | timestamptz                   | NOT NULL `DEFAULT now()`.                                            |
| `updated_at`        | timestamptz                   | NOT NULL `DEFAULT now()`.                                            |

Same contract as `projects.projects.slug` — filled and pinned by `security.fn_slug_guard`
(`trg_session_events_slug`), shaped by `ck_session_events_slug_shape`. A session is the one entity
here whose natural-looking identifier would be its **time**, and a time is exactly what a reschedule
changes: an address derived from it would break on the event this table exists to record.

### `projects.session_attendance`

Who joined a sitting, and when: one row per person, first join to last leave, kept in line with
`scheduling.presence_events`, which is the record of time in the room (Decision #383 (b)). `source` is
`webhook`, `webhook_email` (known only by a reported email, weaker evidence), `host` (attested, never
evidence against the attendee) or `confirmed` (an attendee answered that a sitting with no record
happened, Decision #383, ruling R6).

| Column             | Type        | Notes                                                                            |
| :----------------- | :---------- | :------------------------------------------------------------------------------- |
| `id`               | uuid        | PK, `DEFAULT gen_random_uuid()`.                                                 |
| `session_event_id` | uuid        | NOT NULL. FK → `projects.session_events.id` (`session_attendance_event_id_fkey`). |
| `user_id`          | uuid        | NOT NULL. FK → `org.users_public.user_id`.                                       |
| `joined_at`        | timestamptz | NOT NULL `DEFAULT now()`. First join.                                            |
| `left_at`          | timestamptz | Last leave. Empty while they are in the room, or if no leave ever arrived.       |
| `source`           | text        | NOT NULL `DEFAULT 'webhook'` (`ck_session_attendance_source`).                   |
| `provider_event_id` | text       | The provider's id for the event that last wrote the row.                         |
| `ip_address`       | inet        |                                                                                  |

### `projects.session_file_reveals`

A host's **Reveal now** on one sitting (MARKETPLACE SC12, Decision #638 (2)): every plan file at that
sitting's position with the Manual policy opens to the sitting's attendees, in whichever frozen
version each booked. One row per sitting, written once by `projects.reveal_session_files` and never
undone; a refund still closes the files (`projects.fn_session_file_visible`). RLS on, no client
policy and no client privilege (`00002520`): it is read through the session-file doors only.

| Column             | Type        | Notes |
| :----------------- | :---------- | :---- |
| `id`               | uuid        | PK, `DEFAULT gen_random_uuid()`. |
| `session_event_id` | uuid        | NOT NULL UNIQUE (`session_file_reveals_event_key`). FK → `projects.session_events.id`. |
| `revealed_by`      | uuid        | NOT NULL. FK → `org.users_public.user_id`: the host who pressed it (KEEP in an erasure). |
| `revealed_at`      | timestamptz | NOT NULL `DEFAULT now()`. |

### `projects.waitlists`

A buyer queued on a group-session listing (Decisions #424, #455). Keyed on the blueprint, not a
project. One row per (blueprint, user) — `waitlists_unique_user`.

**Definer-written only.** `projects.join_waitlist` (the `/view` control: `POST /api/services/waitlist`
→ `BookingBackendService.joinWaitlist` → `SessionBackendService.joinWaitlist`) inserts a place, or
re-queues an `expired` one at the back; the `cohort-waitlist-invites` job
(`projects.fn_waitlist_dispatch`) writes `invited` and `expired`; `projects.fn_confirm_seat` writes
`converted`. No client role holds INSERT or UPDATE (00002520), and no policy grants them, because the
queue is first in, first out by `queued_at`. Lifecycle: `PRODUCT_MANAGEMENT.md` §3.5 (Cohort waitlist
place). Zod: `WaitlistRowSchema` / `WaitlistStatusSchema` / `ViewerWaitlistPlaceSchema` /
`ListingWaitlistSchema` in `packages/types/projects/sessions.ts`. Indexes:
`idx_waitlists_queue (service_blueprint_id, queued_at, id) WHERE status = 'waiting'`,
`idx_waitlists_invited (invite_expires_at) WHERE status = 'invited'`.

| Column                 | Type                     | Notes                                                       |
| :--------------------- | :----------------------- | :---------------------------------------------------------- |
| `id`                   | uuid                     | PK, `DEFAULT gen_random_uuid()`.                            |
| `service_blueprint_id` | uuid                     | NOT NULL. FK → `marketplace.service_blueprints.id`.         |
| `user_id`              | uuid                     | NOT NULL. FK → `org.users_public.user_id`.                  |
| `status`               | projects.waitlist_status | NOT NULL `DEFAULT 'waiting'`. `waiting`, `invited`, `expired`, `converted`. |
| `created_at`           | timestamptz              | NOT NULL `DEFAULT now()`. When the place was first made.    |
| `queued_at`            | timestamptz              | NOT NULL `DEFAULT now()`. The queue order, with `id` as the tie-break; reset by a rejoin, so a rejoin goes last. |
| `cohort_id`            | uuid                     | FK → `projects.cohorts.id`. The cohort the invite seats into. |
| `hold_id`              | uuid                     | FK → `projects.cohort_seat_holds.id`. The one-seat hold that keeps the invited seat. |
| `invited_at`           | timestamptz              | When the invite went out.                                   |
| `invite_expires_at`    | timestamptz              | `invited_at` + `waitlist_invite_hold_hours` (48); the hold's own end decides the lapse. |
| `resolved_at`          | timestamptz              | When the place became `converted` or `expired`.             |

`ck_waitlists_invite`: an `invited` place names its cohort, hold, `invited_at` and
`invite_expires_at` (kept after the invite ends, cleared by a rejoin). `ck_waitlists_resolved`:
`resolved_at` is set exactly when the status is `converted` or `expired`.

---

## 💷 Commercial Terms

### `projects.stage_budget_rules`

A stage's budget rule, read by `projects.get_stage_details` as the stage's `budget` object.

| Column             | Type   | Notes                                       |
| :----------------- | :----- | :------------------------------------------ |
| `id`               | uuid   | PK, `DEFAULT gen_random_uuid()`.            |
| `project_stage_id` | uuid   | NOT NULL. **No FK, no UNIQUE.**             |
| `rule_type`        | text   | NOT NULL, no CHECK.                         |
| `amount_currency`  | text   | NOT NULL, CHECK `^[A-Z]{3}$`.               |
| `amount_cents`     | bigint | NOT NULL, CHECK `>= 0`.                     |
| `notes`            | text   |                                             |

⚠️ `get_stage_details` reads this table as a scalar subquery, so a second rule on one stage would
raise rather than be ignored — nothing in the schema prevents one.

### `projects.maintenance_contracts`

A recurring-billing agreement between a client business and a freelancer on a project. It is
project-level — nothing links it to a stage.

| Column                  | Type        | Notes                                                |
| :---------------------- | :---------- | :--------------------------------------------------- |
| `id`                    | uuid        | PK, `DEFAULT gen_random_uuid()`.                     |
| `project_id`            | uuid        | NOT NULL. **No FK.**                                 |
| `freelancer_profile_id` | uuid        | NOT NULL. FK → `org.freelancer_profiles.user_id`.    |
| `business_profile_id`   | uuid        | NOT NULL. FK → `org.business_profiles.id`.           |
| `amount_cents`          | bigint      | NOT NULL, CHECK `>= 0`.                              |
| `currency`              | text        | NOT NULL, CHECK `^[A-Z]{3}$`.                        |
| `billing_interval`      | text        | NOT NULL, no CHECK.                                  |
| `status`                | text        | NOT NULL `DEFAULT 'active'`, no CHECK.               |
| `created_at`            | timestamptz | NOT NULL `DEFAULT now()`.                            |

---

## 🛠 Project Infrastructure

### `projects.project_activity`

A unified ledger of events occurring within a project (e.g., status changes, file uploads). Written
by the projects RPCs alongside the change they record; in the `supabase_realtime` publication.

| Column          | Type        | Notes                                                              |
| :-------------- | :---------- | :----------------------------------------------------------------- |
| `id`            | uuid        | PK, `DEFAULT gen_random_uuid()`.                                   |
| `project_id`    | uuid        | NOT NULL. **No FK.**                                               |
| `actor_user_id` | uuid        | NOT NULL. FK → `org.users_public.user_id`.                         |
| `kind`          | text        | NOT NULL, no CHECK (e.g. `submission_reviewed`, `application_submitted`). |
| `payload`       | jsonb       | NOT NULL `DEFAULT '{}'`.                                           |
| `entity_table`  | text        | NOT NULL. The qualified table the event concerns.                  |
| `entity_id`     | uuid        | NOT NULL. Polymorphic on `entity_table` — no FK.                   |
| `created_at`    | timestamptz | NOT NULL `DEFAULT now()`.                                          |

### `projects.user_preferences`

Per-user metadata for UI customization (e.g., starring or archiving projects). Own-rows-only under
RLS — see [Policies.md](Policies.md). Composite PK (`user_id`, `project_id`).

| Column           | Type        | Notes                                       |
| :--------------- | :---------- | :------------------------------------------ |
| `user_id`        | uuid        | NOT NULL, PK. FK → `org.users_public.user_id`. |
| `project_id`     | uuid        | NOT NULL, PK. FK → `projects.projects.id`.  |
| `is_starred`     | boolean     | `DEFAULT false` (nullable). **The project's save** (Decision #180): written by `SavedBackendService` (an upsert under the own-row policy), read into every summary's `starred` by `live-queries.ts` `fetchStarredProjectIds`, so the `/projects` Starred filter and `/saved` agree. |
| `starred_at`     | timestamptz | When the star was set; NULL while unstarred. Written with `is_starred` by the same upsert. Orders starred projects newest-first on `/saved` and in the rail's Projects preview (Decision #370). |
| `is_archived`    | boolean     | `DEFAULT false` (nullable).                 |
| `last_viewed_at` | timestamptz | `DEFAULT now()` (nullable).                 |

### `projects.view_reads`

When one person last opened one of an engagement's lane views (Decision #146). `projects.get_nav_activity`
counts what changed after `seen_at`; `projects.mark_view_seen` upserts it. Never deleted. Own-rows RLS
— see [Policies.md](Policies.md). Composite PK (`user_id`, `project_id`, `lane_view`).

| Column       | Type        | Notes                                                                                     |
| :----------- | :---------- | :---------------------------------------------------------------------------------------- |
| `user_id`    | uuid        | NOT NULL, PK. FK → `org.users_public.user_id`, `ON DELETE CASCADE`.                         |
| `project_id` | uuid        | NOT NULL, PK. FK → `projects.projects.id`, `ON DELETE CASCADE`.                            |
| `lane_view`  | text        | NOT NULL, PK. CHECK `overview · discussion · board · timeline · files · submissions · members`. |
| `seen_at`    | timestamptz | NOT NULL `DEFAULT now()`.                                                                 |

### `projects.project_attachments`

The link table between a project and its reference files — the brief, the brand sheet, the spec.
Both columns are the composite primary key (`project_id` → `projects.projects.id`, `attachment_id` →
`files.items.id` `ON DELETE CASCADE`), so there is nothing on the row to update: re-pointing a
reference is a `DELETE` and an `INSERT`.

Carried **by reference**, never by copy: an asset on this platform is one `files.items` row with one
owner and one privacy scope, and a project attachment is a second surface onto an asset that may
also be a submission deliverable or a profile banner.

**Carried files (Decision #679).** Two more columns mark a file carried in from the source ticket when a
linked project was created: `carried_from_ticket_id` (FK `project_attachments_carried_from_fkey` →
`projects.tickets.id`, `ON DELETE SET NULL`) and `carried_by` (FK `project_attachments_carried_by_fkey` →
`auth.users.id`; erasure KEEP). CHECK `project_attachments_carried_check`: a ticket is named only beside
the person who carried the file. Only `projects.create_project` (step 10b) writes them, after checking
the file is on that ticket and the creator can read it: `trg_project_attachments_derived` refuses a
client write, and the client's INSERT grant covers `(project_id, attachment_id)` only (`00002520`). A
carried mark is what opens the file to the linked project's team (the carried arm of
`files.fn_can_read`), so the new team sees only the files the client ticked. Index
`idx_project_attachments_carried` (`attachment_id`, partial `WHERE carried_by IS NOT NULL`).

⚠️ This table had RLS enabled in `00002001` and **zero policies** for its whole life, which is
default deny — and default deny on a `SELECT` is silent, returning `200 []` rather than an error.
The attachments list therefore rendered as an empty list rather than a failure, the one shape nobody
investigates because it is indistinguishable from a project with no attachments. Policies now exist:
read via `projects.has_project_access` or `projects.can_review_project` (the brief is what a
participant works against), write review authority only — the owner or an active client-business
member (Decision #163). See [Policies.md](Policies.md). Note that admitting a **link** never admits a **file** —
the bytes are governed separately by `files.fn_can_read`.

### `projects.project_terms`

Which agreement governs the work on an engagement (Decision #671): Projective's standard terms, or a
contract the client supplies as a PDF, plus an optional addendum in the client's words. At most one
row per project, written by [`projects.save_project_terms`](Functions.md) on the first save that
touches the contract and never deleted. **No row reads as the standard terms with no addendum**,
which is what every seeded project is: the seeds load with triggers off, so a row a trigger made on
insert would be missing for them.

A table of its own rather than columns on `projects.projects`, because that row is readable by `anon`
for every active public listing, and RLS filters rows, not columns. Which contract binds the parties,
and the terms the client added, are for the parties and the people applying (see
[Policies.md](Policies.md)).

| Column                 | Type        | Notes                                                                                                              |
| :--------------------- | :---------- | :----------------------------------------------------------------------------------------------------------------- |
| `project_id`           | uuid        | NOT NULL, PK. FK → `projects.projects.id`, `ON DELETE CASCADE`.                                                    |
| `contract_source`      | text        | NOT NULL `DEFAULT 'platform'`. CHECK `ck_project_terms_source`: `platform` · `custom`.                              |
| `contract_document_id` | uuid        | The custom contract, by reference. FK → `files.items.id`, `ON DELETE SET NULL`. CHECK `ck_project_terms_document`: NULL unless `custom`. |
| `contract_addendum`    | text        | Additional terms; NULL when none. CHECK `ck_project_terms_addendum`: at most 4,000 characters.                      |
| `updated_at`           | timestamptz | NOT NULL `DEFAULT now()`; stamped by every save.                                                                   |

`custom` with no document is a real state: the client chose their own contract and has not attached it
yet. Publishing refuses it (`contractPublishBlocker`, `packages/types/projects/setup.ts`; the project
service answers `422` `contract_missing`). `ON DELETE SET NULL` on the document follows `nda_document_id`:
removing a file must not delete a project, and it returns the row to that refused state. While a row
names a file, account erasure holds the file (`org.fn_erasure_file_held`).

No door reads this row to move money: escrow holds, payouts and Fair Exit run on Projective's Escrow
Terms whatever a custom contract says.

---

## 🚩 Refactor Notes & Suggestions

- **Industry Categories**: `projects.projects.industry_category_id` exists with no FK, and no
  `industry_categories` table is defined in any migration.
- **JSONB Consistency**: `description` in `projects.projects` and `project_stages` uses `jsonb`. We
  should define a standardized schema (e.g., Tiptap JSON or Markdown) to avoid rendering issues in
  the Fresh frontend.
- **Circular Dependencies** (resolved, Decision #593): `project_stages.start_dependency_stage_id`
  references its own table. The setup form offers no choice that closes a loop (`wouldCycle`,
  `packages/types/projects/setup.ts`), and the database refuses one on every path
  (`trg_guard_stage_dependency`), together with a predecessor from another project.
