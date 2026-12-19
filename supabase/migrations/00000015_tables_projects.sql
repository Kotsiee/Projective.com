-- =============================================================================================
-- 00000015_tables_projects.sql — projects schema tables (Category 0), final folded form.
-- Base: 0007_projects_tables.sql. Also: 0119 (project_status_history), 0307 (stage_open_seat_skills).
-- Folded ALTERs:
--   * projects.projects        += handover_unlocked_at                              (0311)
--   * projects.projects        += nda_source, nda_document_id — WHICH NDA binds the parties, not
--       merely that one does
--   * projects.project_stages  += allowed_file_kinds, nda_required (override), capacity/seat_count
--       — the Stage-2 configuration surface's per-stage terms
--   * projects.project_stages  += assignment_mode                                   (0310)
--   * projects.stage_submissions += description/checked_item_ids/number/reviewed_by/
--       reviewed_at/feedback/revision_of/updated_at + status CHECK                  (0120)
--   * projects.stage_open_seats += status, filled_assignment_id + status CHECK      (0307)
-- =============================================================================================

CREATE TABLE projects.projects (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  client_business_id uuid,
  owner_user_id uuid NOT NULL,

-- The workspace an engagement is filed under — together these resolve `ProjectSummary.scopeType`
-- / `scopeId`, which the feed groups and filters on. Personal scope is the ABSENCE of all three:
-- `owner_user_id` alone answers it, so there is no fourth column and no sentinel row to keep in
-- step. A Team is the seller-side workspace (a Team is a Freelancer with multiple members); an
-- Enterprise is a buyer-side one (Enterprises are client-only). They are separate typed
-- columns rather than one polymorphic (scope_type, scope_id) pair because a pair cannot carry a
-- foreign key, and an owning workspace that has been deleted is exactly the dangling reference
-- this schema should refuse rather than discover at read time.
owner_team_id uuid,
owner_enterprise_id uuid,

-- The BUYING PERSON on an engagement its seller owns (Decision #427): "Add to Projects" on a Pipeline
-- listing makes the freelancer `owner_user_id` and writes the buyer here. NULL on every engagement
-- whose owner is the client side (a hand-built project), so "the client person" is always
-- `COALESCE(client_user_id, owner_user_id)` — the payer, the reviewer and the ticket author. Written
-- only by the definer doors (`trg_projects_derived`), never by a client.
client_user_id uuid,
title text NOT NULL,

-- The CANONICAL public address. `/projects/[projectSlug]` carries this and nothing else: the row's
-- uuid does not route, and neither does any older title-derived form.
--
-- Opaque and derived from NOTHING, which is the whole point. A title-derived slug moves on the first
-- rename, so every link built on it — a notification, a bookmark, another member's message — dies the
-- moment the owner edits the title, silently and with a clean 404. Deriving an address from mutable
-- content is the defect; shortening it is not the fix. The uuid had the opposite problem: it never
-- moves, but 36 characters of undifferentiated hex say nothing about what they address, so a segment
-- pasted into the wrong route resolves against the wrong table with no shape to refuse it.
--
-- Globally UNIQUE rather than unique per owner, because it is resolved from a bare path: the URL
-- carries no scope segment with which to disambiguate two identical slugs.
--
-- NOT NULL with NO DEFAULT. `security.fn_slug_guard` fills it BEFORE the NOT NULL is checked, so an
-- insert that supplies none still gets a canonical address, and the same trigger refuses any UPDATE
-- that tries to move one — which is what makes this permanent rather than merely conventional. A
-- DEFAULT could not do either job: a DEFAULT expression may not contain a subquery, so generating ten
-- uniform symbols inline would mean a ten-line expression copied into all four slugged tables, and
-- column defaults are laid down in category 0, before any function exists to call.
slug text NOT NULL,
  description jsonb NOT NULL DEFAULT '{}'::jsonb,
  description_text text NOT NULL DEFAULT ''::text,
  format project_format NOT NULL DEFAULT 'pipeline'::project_format,
  structure_variation projects.structure_variation NOT NULL DEFAULT 'standard'::projects.structure_variation,
  -- 1-1 versus cohort, for a `session` engagement. A separate axis from `format` rather than two more
  -- enum members, because everything else about a session -- its stages, its pricing, its channels --
  -- is identical either way, and folding the two into `project_format` would make every exhaustive
  -- map over that enum grow a case that changes nothing. `none` on any non-session format.
  -- `consultation` is a host's ONE hidden engagement for paid discovery calls (Decision #343, ruling
  -- C1; projects.fn_consultation_engagement_for): a 1-1 rail nobody sees as a project — the row
  -- policies leave it out of every list (00002011) — so a paid call settles as a 1-1 sitting does.
  session_kind text NOT NULL DEFAULT 'none'
    CHECK (session_kind IN ('none', 'normal', 'group', 'consultation')),
  status project_status NOT NULL DEFAULT 'draft'::project_status,
  industry_category_id uuid,
  -- Where the row sits RIGHT NOW. Server-derived from `status` and `publish_visibility` below; never
  -- written straight from a client payload, because that is the difference between stating an intent
  -- and publishing an unfinished engagement.
  visibility visibility NOT NULL DEFAULT 'public'::visibility,

-- Where the owner wants it to sit once it publishes -- an INTENT, and a different fact from the
-- column above.
--
-- Two columns rather than one, because one cannot hold both answers. A draft is minted `unlisted`
-- so nothing half-written reaches Explore, and it has to stay that way while it is a draft; but the
-- owner is only ever looking at the setup form WHILE it is a draft, so that is the only moment they
-- can answer "and when it goes live, who sees it?". Writing that answer to `visibility` publishes
-- the draft; refusing to store it leaves the form's dropdown reverting to a value nobody chose.
--
-- The promotion is one function, `liveVisibilityFor` in `@projective/types/projects` -- draft is
-- `unlisted` unconditionally, anything else takes the intent verbatim -- applied on the status
-- transition. `public` by default because somebody creating a project to hire against is asking to
-- be found, which is safe to default precisely because it is intent and not state.
publish_visibility visibility NOT NULL DEFAULT 'public'::visibility,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- This project's auto-funding, overriding its client business's `auto_fund_mode`; NULL inherits it.
  -- Meaningless (and ignored) on a project with no client business: an individual is never auto-funded.
  auto_fund_override text CHECK (auto_fund_override IS NULL OR auto_fund_override IN ('off', 'add_to_basket', 'from_wallet')),

-- The project-level budget. `CreateProjectSchema` has carried this pair since it shipped and
-- `projects.create_project` discarded both halves, so a figure the client typed had nowhere to
-- live and the setup ladder had nothing to measure "priced" against.
--
-- The type is the existing `budget_type` rather than a new enum because
-- `projects.stage_staffing_roles` already models exactly this (type, amount) pair one level down.
-- A second vocabulary for one concept inside one schema is how two surfaces come to disagree
-- about what `hourly_cap` means.
--
-- NULL is "not set", which is a different fact from zero: zero is a decision somebody took, and a
-- reader that cannot tell them apart will render "£0.00" over a project nobody has priced.
budget_type budget_type NOT NULL DEFAULT 'fixed_price'::budget_type,
  budget_amount_cents bigint CHECK (budget_amount_cents IS NULL OR budget_amount_cents >= 0),

  timeline_preset timeline_preset NOT NULL DEFAULT 'sequential'::timeline_preset,
  target_project_start_date timestamp with time zone,

  ip_ownership_mode ip_option_mode NOT NULL DEFAULT 'exclusive_transfer'::ip_option_mode,

-- WHETHER an NDA governs the engagement, and WHICH one. The boolean predates the enum and is kept
-- because several readers already ask it; it is not a second opinion, because `create_project`
-- derives it as `nda_mode <> 'none'` and the setup write keeps the pair in step. Two columns that
-- can disagree about whether work is confidential is the failure this pairing exists to avoid, so
-- the enum is authoritative and the boolean is its shadow.
nda_required boolean NOT NULL DEFAULT false,

-- WHICH non-disclosure agreement the engagement is offered under. `nda_required` has always said
-- THAT one applies and never WHICH, so every party to a project could be told an NDA was in force
-- with no way to read the document they were bound by.
--
-- `platform` is Projective's own standard mutual NDA: the answer that needs no upload and no legal
-- review, and therefore the default. `custom` names a document the client supplies.
--
-- An enum-shaped text column rather than "a nullable document id where NULL means platform",
-- because a client who INTENDED to attach their own and has not uploaded it yet is a real state
-- the setup form has to hold and warn about — and under the nullable-id shape that state is
-- indistinguishable from a deliberate choice of the platform standard. Text + CHECK rather than a
-- new enum type, matching `session_kind` above: the vocabulary is two members owned entirely by
-- this column, and a type in `00000004` would be a dependency for no reader.
nda_source text NOT NULL DEFAULT 'platform' CHECK (
    nda_source IN ('platform', 'custom')
),

-- The custom NDA itself, by reference. An asset on this platform is ONE `files.items` row with one
-- owner and one privacy scope; a project's NDA is a second surface onto that asset, never a copy,
-- so copying the bytes would give them two lifetimes and two access answers.
--
-- ON DELETE SET NULL, deliberately, and it is the only coherent option of the three. RESTRICT
-- would let a project block its owner from ever tidying their own library; CASCADE would delete a
-- PROJECT because somebody removed a file. SET NULL lands the row in `custom` with no document —
-- which is exactly the "meant to upload, has not yet" state above, the one the form already knows
-- how to warn about.
nda_document_id uuid,

  portfolio_display_rights portfolio_rights NOT NULL DEFAULT 'allowed'::portfolio_rights,
  location_restriction text[] DEFAULT '{}'::text[],
  language_requirement text[] DEFAULT '{}'::text[],
  screening_questions jsonb DEFAULT '[]'::jsonb,
  allow_deadline_bonuses boolean NOT NULL DEFAULT false,
  -- A personal management project (Decision #192): one person, no money, never listed. Set on insert
  -- whenever the owner is under 18, and permanent — projects.trg_projects_personal_guard (00001130).
  is_personal boolean NOT NULL DEFAULT false,

  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  -- Folded (0311): protected-phase / Projective Unlock handover state.
  handover_unlocked_at timestamptz,

-- Service instantiation ("Add to Projects" on a Pipeline listing).
--
-- The blueprint this project was copied from, or NULL for one created from scratch. It is what
-- makes a repeated press idempotent — the app resolves an existing draft by (owner, blueprint)
-- rather than creating a second identical pipeline — and it is what the 30-day sweep scopes on, so
-- a project somebody built by hand is never in its reach.
source_blueprint_id uuid,

-- Last meaningful activity. Distinct from `updated_at`, which any write touches (a title fix, a
-- description tweak, a trigger): idleness has to mean "nothing has HAPPENED here", or the sweep
-- measures the wrong thing and spares a draft that was merely renamed.
last_activity_at timestamptz NOT NULL DEFAULT now(),

-- When the project was soft-archived. Nothing is hard-deleted (root CLAUDE.md §7), so this is the
-- audit half of `status = 'archived'`: the status says what, this says when.
archived_at timestamptz,

-- Provenance (Decision #678): the pipeline this engagement was spun off from, and optionally the one
-- ticket of it that asked for the work. A PEER of that pipeline, never a part of it: the linked
-- project keeps its own status, escrows, rooms, roster and handover, and nothing on the source
-- side reads these columns to decide anything about itself, so the source's money, its stage
-- openings and its RLS are untouched by the link. Who may read the linked project is still decided
-- by the linked project's own policies, and the same holds the other way round.
--
-- Written ONCE, at birth, by projects.create_project, which checks that the creator reviews the
-- source pipeline (projects.fn_assert_link_source). No client role writes either column: there is no
-- UPDATE grant on them (00002520, closed by default) and `trg_projects_derived` refuses an anon or
-- authenticated write (00001895), so a link is never re-pointed after the fact.
--
-- SET NULL, never CASCADE, on both: archiving or deleting the source ticket or pipeline must not
-- take a standalone engagement with it. Only the pointer goes, and `trg_projects_provenance` clears
-- the ticket with its pipeline so `ck_projects_source_ticket_project` survives the cascade.
source_project_id uuid,
-- The ticket's FOREIGN KEY is declared in the trailing `00000035_tables_fk_projects_provenance.sql`:
-- `projects.tickets` references this table, so the pair is circular and cannot both be inline.
source_ticket_id uuid,

  CONSTRAINT projects_pkey PRIMARY KEY (id),
  CONSTRAINT projects_source_project_id_fkey FOREIGN KEY (source_project_id) REFERENCES projects.projects(id) ON DELETE SET NULL,
  -- A ticket link always names its pipeline too, so "spun off from which pipeline?" has one answer
  -- without a join through a ticket that may since have gone.
  CONSTRAINT ck_projects_source_ticket_project CHECK (source_ticket_id IS NULL OR source_project_id IS NOT NULL),
  -- A project is never its own source.
  CONSTRAINT ck_projects_source_not_self CHECK (source_project_id IS DISTINCT FROM id),
  CONSTRAINT projects_client_business_id_fkey FOREIGN KEY (client_business_id) REFERENCES org.business_profiles(id),
  CONSTRAINT projects_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES org.users_public(user_id),
  CONSTRAINT projects_owner_team_id_fkey FOREIGN KEY (owner_team_id) REFERENCES org.teams(id),
  CONSTRAINT projects_owner_enterprise_id_fkey FOREIGN KEY (owner_enterprise_id) REFERENCES org.enterprises(id),
  CONSTRAINT projects_client_user_id_fkey FOREIGN KEY (client_user_id) REFERENCES org.users_public(user_id),
  CONSTRAINT ck_projects_client_not_owner CHECK (client_user_id IS DISTINCT FROM owner_user_id),
  CONSTRAINT projects_slug_key UNIQUE (slug),
  CONSTRAINT projects_source_blueprint_id_fkey FOREIGN KEY (source_blueprint_id) REFERENCES marketplace.service_blueprints(id) ON DELETE SET NULL,
  CONSTRAINT projects_nda_document_id_fkey FOREIGN KEY (nda_document_id) REFERENCES files.items(id) ON DELETE SET NULL,
  -- A `platform` NDA carries no document, because Projective's standard mutual NDA is not a file the
  -- client uploaded — a row claiming both would leave a reader with two answers and no rule for
  -- which one binds.
  --
  -- DELIBERATELY ONE-DIRECTIONAL, unlike `ck_projects_archived_at` beside it. `custom` with a NULL
  -- document is legitimate and load-bearing: it is the client who has chosen to supply their own and
  -- has not uploaded it yet, which is the state the setup form warns on. Making the pairing
  -- bidirectional would make that state unrepresentable and force the form to silently record
  -- `platform` instead — i.e. to bind the parties to an agreement nobody chose.
  --
  -- Nothing here ties either column to `nda_required`. When no NDA applies these two are simply
  -- ignored, so an owner who turns the requirement off and back on again still has the document they
  -- uploaded rather than a blanked field.
  CONSTRAINT ck_projects_nda_document CHECK (nda_source = 'custom' OR nda_document_id IS NULL),
  -- An archived project carries its timestamp, and a live one does not. Without this the two halves
  -- can disagree, and the row then answers "is this archived?" differently depending on which column
  -- the reader happens to look at.
  CONSTRAINT ck_projects_archived_at CHECK ((status = 'archived') = (archived_at IS NOT NULL)),
  -- The screening questions (Decision #779) are a list, read as the listing's IntakeField[]: the apply
  -- door snapshots them onto an application and reads each one by its id.
  CONSTRAINT ck_projects_screening_questions CHECK (
    screening_questions IS NULL OR jsonb_typeof(screening_questions) = 'array'
  ),
  -- The engagement's shape is a PAIR, and only these pairs mean anything (PROJECT_MANAGEMENT
  -- §Project types; `STORED_SHAPE_PAIRS` in @projective/types/projects/setup.ts): a Task is
  -- `one_off` + `single_task`, a milestone One-off `one_off` + `one_off`, a Pipeline `pipeline` +
  -- `standard`, a Session `session` + `standard`, and `single_stage` is the legacy flat form of
  -- either work format. Without it `pipeline` + `one_off` is storable and every reader resolves it
  -- differently.
  CONSTRAINT ck_projects_format_structure CHECK (
    (format = 'one_off' AND structure_variation IN ('one_off', 'single_task', 'single_stage'))
    OR (format = 'pipeline' AND structure_variation IN ('standard', 'single_stage'))
    OR (format = 'session' AND structure_variation = 'standard')
  ),
  -- The exact shape `security.mint_slug('prj')` produces, and nothing else.
  --
  -- Tight rather than permissive, deliberately. The previous form allowed any lowercase URL-safe
  -- string, which meant a title-derived slug was still STORABLE — so "immutable and title-independent"
  -- rested on every write path remembering to be, and one that forgot would be found by a reader
  -- months later wondering why an old link 404s. Here the database refuses it, so the guarantee holds
  -- for paths nobody has written yet.
  --
  -- The alphabet is the 36 lowercase alphanumerics minus `0`, `1`, `i` and `l` — one member of each
  -- confusable group, so `o` stays legible precisely because `0` is gone, and nothing is left to be
  -- misread aloud or mistyped from a screenshot. It is character-identical to SLUG_ALPHABET in
  -- `@projective/types/slugs`, and `slug.contract.test.ts` fails if the two ever drift.
  CONSTRAINT ck_projects_slug_shape CHECK (slug ~ '^prj-[23456789abcdefghjkmnopqrstuvwxyz]{10}$')
);


CREATE TABLE projects.project_stages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  name text NOT NULL,

-- The stage's own public address, on the same contract as `projects.projects.slug`: opaque, derived
-- from nothing, minted once and refused by `security.fn_slug_guard` on any later update.
--
-- Globally unique rather than unique per project, even though a stage is only ever reached beneath
-- one. The prefix already tells a reader what kind of thing this is; making it globally resolvable
-- means a stage segment appearing anywhere — a deep link, a submission path, a log line — identifies
-- exactly one row without needing its parent alongside it to disambiguate.
slug text NOT NULL,
  description jsonb NOT NULL DEFAULT '{}'::jsonb,
  description_text text NOT NULL DEFAULT ''::text,
  sort_order integer NOT NULL,
  status stage_status NOT NULL DEFAULT 'open'::stage_status,

  file_upload_required boolean NOT NULL DEFAULT false,

-- Which file kinds a submission to this stage may carry. Sits beside `file_upload_required`
-- because the two answer adjacent halves of one question: that one says whether a deliverable must
-- be a file at all, this one says what kind of file counts.
--
-- EMPTY MEANS ANY. That is the permissive answer, not an unanswered one — a stage nobody has
-- configured must never silently refuse a deliverable, because the refusal lands on the
-- freelancer at submission time and reads as a broken product rather than as a term of the
-- engagement.
--
-- NOT NULL, unlike the nullable `skills` array immediately below it, and the difference is not
-- cosmetic: with a nullable column, NULL and `{}` would BOTH have to mean "any" while looking like
-- different states, and a reader would eventually treat one of them as "none permitted". Making
-- `{}` the only representation of the permissive answer removes that fork.
allowed_file_kinds text[] NOT NULL DEFAULT '{}'::text[],

  default_tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
  skills text[] DEFAULT '{}'::text[],

-- How many people may work this stage at once. NULL is UNLIMITED, matching
-- `finance.plan_entitlements`' own nullable-as-unbounded convention, and deliberately not modelled
-- as `stage_staffing_roles.quantity` (which establishes one named role, not the stage's headcount).
-- `> 0` rather than `>= 0`: a stage capped at zero seats is a stage nobody can be assigned to,
-- which is what `hire_trigger_active = false` already says without pretending to be a number.
seat_limit integer DEFAULT 3 CHECK (
    seat_limit IS NULL
    OR seat_limit > 0
),

-- Runs alongside the stage above it rather than after it. A property of THIS stage's entry into the
-- run, not of the pair, so reordering cannot leave a dangling half; `start_dependency_stage_id`
-- still answers "after which one", and this answers "or at the same time as it".
parallel boolean NOT NULL DEFAULT false,

-- Confidentiality tightened for this stage beyond the project's own `nda_mode`. Storing it is
-- deliberately NOT enforcing it: the no-download, watermark and owner-only rules live in three
-- separate readers that consult no stage flag today, so this column records the owner's intent and
-- changes no behaviour until those readers are taught to ask.
nda_override boolean NOT NULL DEFAULT false,

-- What a submission to this stage may carry. NULL or empty means ALL -- an empty allow-list that
-- meant "nothing" would make an unconfigured stage unsubmittable, and every stage starts
-- unconfigured. Categories are the coarse taxonomy (`files.file_category`, the Zod `FileCategory`
-- literals verbatim); extensions are the fine one, for a stage that wants `.fig` but not every
-- Vector file. Both may be set: a file passes when it satisfies whichever lists are non-empty.
allowed_file_categories files.file_category[],
  allowed_file_extensions text[] NOT NULL DEFAULT '{}'::text[],

-- Pipeline per-ticket unit price (minor units); source amount for ticket escrow holds. It is also
-- the ONE-OFF stage's fixed price -- a one-off stage is a one-ticket stage, so a second price
-- column would create two answers to "what does this stage cost" while
-- `finance.fn_hold_ticket_escrow` silently reads only this one.
--
-- The CHECK is not decorative: without it a negative price is storable and flows straight into an
-- escrow hold, where it inverts the direction the money moves.
unit_price_cents bigint CHECK (unit_price_cents IS NULL OR unit_price_cents >= 0),

-- A PERSONAL stage (Decision #779): work the client side does itself inside a hired project. It carries
-- no price, no escrow, no service fee and no commission; only the client side (the client person and the
-- paying business's members) holds its tickets, and no freelancer is hired onto it
-- (`projects.trg_stages_personal_money_guard`, `projects.trg_tickets_personal_guard`,
-- `projects.trg_personal_project_closed`). It settles by itself once its tickets are done
-- (`projects.fn_settle_personal_stage_if_done`). Fixed once the stage has history. A personal PROJECT
-- (Decision #192) is money-free through `projects.is_personal`, whatever this says.
is_personal boolean NOT NULL DEFAULT false,

-- The stage's CREATE category (PRODUCT_SPEC §The CREATE Framework): a label of the work, never a weight
-- on it (Decision #338, ruling P4). NULL while untyped; written by `projects.create_stage`.
create_category org.create_category,
  -- The delivery this stage owes, in the owner's own words: "Homepage + 3 inner pages, in Figma".
  -- Deliberately free text and NOT a schedule -- `due_date` and the duration modes below answer WHEN,
  -- and a sentence describing WHAT cannot be reconstructed from either.
  milestone text NOT NULL DEFAULT ''::text,

  start_trigger_type start_trigger_type NOT NULL DEFAULT 'on_project_start'::start_trigger_type,
  fixed_start_date timestamp with time zone,
  start_dependency_stage_id uuid,
  start_dependency_lag_days integer DEFAULT 0,
  hire_trigger_active boolean NOT NULL DEFAULT true,

  -- Revision allotment (Decision #167). `file_revisions_allowed` is the number of FREE revision rounds
  -- the stage carries; NULL is unlimited (an owner-authored stage, today's behaviour). On a project
  -- with a `source_blueprint_id` both terms are the seller's commitment, copied from the blueprint
  -- (else its listing) at insert and frozen afterwards by `projects.fn_stage_revision_terms`.
  -- `extra_revision_price_cents` prices one round past the free ones: NULL = not for sale, 0 = extra
  -- rounds are free. `revisions_used` counts free rounds consumed; only `review_submission` writes it,
  -- under a row lock, so two concurrent requests cannot both take the last free round.
  file_revisions_allowed integer CHECK (file_revisions_allowed IS NULL OR file_revisions_allowed >= 0),
  extra_revision_price_cents bigint CHECK (extra_revision_price_cents IS NULL OR extra_revision_price_cents >= 0),
  revisions_used integer NOT NULL DEFAULT 0 CHECK (revisions_used >= 0),
  -- Which of `file_due_date` / `file_duration_days` / neither actually governs the deadline. Free
  -- text with a constrained vocabulary rather than an enum only because it predates the enum
  -- convention here; the CHECK is what makes it a vocabulary rather than a suggestion, and it is
  -- NULL-tolerant because "the owner has not chosen a timing model" is a real state that
  -- `no_due_date` (a choice somebody made) does not describe.
  file_duration_mode text
    CHECK (file_duration_mode IS NULL OR file_duration_mode IN ('fixed_deadline', 'relative_duration', 'no_due_date')),
  file_duration_days integer,
  file_due_date timestamp with time zone,

  session_duration_minutes integer,
  session_count integer DEFAULT 1,
  session_preferred_days text[],
  session_end_date timestamp with time zone,

  ip_ownership_override ip_option_mode,

-- Per-stage NDA override. NULL INHERITS `projects.projects.nda_required`; true and false each
-- override it for this stage alone.
--
-- Nullable rather than a boolean copied down from the project at stage creation, because a copy
-- goes stale the instant the project-level term changes: after that, nothing on the row says
-- whether `false` means "this stage was deliberately exempted" or "this stage was created back
-- when the project required nothing". Three-valued, that question is answerable — NULL is
-- "follow the project", and a written value is a decision somebody took about this stage.
--
-- Named for its SSOT field (`StageSetup.ndaRequired`) rather than following the
-- `ip_ownership_override` convention beside it, so the column and the shape the mapper reads it
-- into carry one name. The project-level column of the same name lives on a different table; a
-- query joining both must alias, which is the price of the mapping being the identity function.
nda_required boolean,

  created_at timestamp with time zone NOT NULL DEFAULT now(),
  completed_at timestamp with time zone,
  -- The stage clock (PM-WP4a; Decision #338, ruling P1): when the first ticket on the stage entered work
  -- (`in_progress`, or straight into `in_review`). Stamped once by projects.fn_stamp_stage_started and
  -- never cleared, and derived (security.fn_guard_derived_columns, 00001895), so no client write moves
  -- it. A Fair Exit's floor measures elapsed time from it to the stage's deadline
  -- (projects.fn_stage_deadline; `finance-model.md` §3).
  started_at timestamp with time zone,
  -- When the stage opened for work (PM-D7b; Decision #338 ruling P3, #608). A stage that waits for
  -- another (`dependent_on_stage`) is closed to claims, assignments and any entry into work until this is
  -- set: by projects.fn_open_due_stages once its predecessor has completed and its delay has run, or by
  -- review authority opening it by hand (projects.open_stage). Every other stage is open from publish,
  -- and projects.set_project_status stamps it then. Set once, never cleared, and derived
  -- (security.fn_guard_derived_columns, 00001895), so no client write moves it.
  opened_at timestamp with time zone,
  -- Soft removal (root CLAUDE.md §5). Set by projects.sanitize_single_room_topology when a stage that
  -- carries history (tickets, submissions, seats, money) is retired by a switch to a Task; a stage with
  -- nothing hanging off it is deleted instead. Product reads skip an archived stage; history keeps it.
  archived_at timestamp with time zone,
  ip_mode ip_option_mode DEFAULT 'exclusive_transfer'::ip_option_mode,
  -- Folded (0310): per-stage assignment routing mode.
  assignment_mode projects.assignment_routing_mode NOT NULL DEFAULT 'open_pull',
  -- The Chain Reaction (PRODUCT_MANAGEMENT §3.6): when a ticket arrives in THIS stage because its
  -- previous stage was approved, hold this stage's escrow for it at once, from the paying wallet's live
  -- balance (projects.force_complete_stage). Off, the ticket waits here as Draft for the client to fund.
  -- Read on the receiving stage because the hold is this stage's money and this stage's lock trigger.
  chain_reaction boolean NOT NULL DEFAULT true,

-- How many providers this stage takes: as many as apply, or a fixed number.
--
-- TWO columns rather than one nullable count, because "unlimited" is an ANSWER and not an absence.
-- Under a single `seat_count integer NULL`, a client who deliberately opened a stage to everyone
-- and a client who has not decided yet are the same row, and the seat meter has to draw the same
-- thing for both. The pairing is held by `ck_project_stages_seat_count` below, the same
-- bidirectional idiom `ck_projects_archived_at` uses.
--
-- Distinct from `projects.stage_open_seats`, whose rows are the concrete, individually-described
-- postings recruitment fills; this pair is the stage's DECLARED shape, which exists before any seat has been posted and constrains how many may be.
capacity text NOT NULL DEFAULT 'unlimited'
    CHECK (capacity IN ('unlimited', 'limited')),
  seat_count integer CHECK (seat_count IS NULL OR seat_count BETWEEN 1 AND 99),

  CONSTRAINT project_stages_pkey PRIMARY KEY (id),
  CONSTRAINT project_stages_slug_key UNIQUE (slug),
  -- The exact shape `security.mint_slug('stg')` produces, and nothing else — the same contract, the
  -- same alphabet and the same cross-check as `ck_projects_slug_shape`. See the slug column above.
  CONSTRAINT ck_project_stages_slug_shape
    CHECK (slug ~ '^stg-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
  CONSTRAINT project_stages_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects(id),
  CONSTRAINT project_stages_start_dependency_stage_id_fkey FOREIGN KEY (start_dependency_stage_id) REFERENCES projects.project_stages(id),
  -- One stage per position (audit X17). Stage order IS the execution sequence, so two stages at one
  -- position leave "which runs first" to the planner. Archived stages keep their slot, which is why
  -- `create_stage` appends after MAX over every stage and `reorder_stages` permutes the live stages
  -- within the slots they already hold. DEFERRABLE so a reorder can pass through a collision inside
  -- its own transaction and is judged at commit.
  CONSTRAINT project_stages_project_sort_order_key UNIQUE (project_id, sort_order)
    DEFERRABLE INITIALLY DEFERRED,
  -- A `limited` stage carries a count and an `unlimited` one does not. Bidirectional, so the two
  -- halves cannot disagree — without it the row answers "how many seats?" differently depending on
  -- which column the reader happens to look at, and an unlimited stage carrying a stale 3 would draw
  -- a meter over a stage that has no ceiling.
  CONSTRAINT ck_project_stages_seat_count CHECK ((capacity = 'limited') = (seat_count IS NOT NULL)),
  -- A stage that waits for another names it (audit C6; Decision #593, #344 (d) Option A). "The stage
  -- above" is stored as that stage's id when it is written (`create_project`, `create_stage`, the setup
  -- save), so a reorder never changes what a stage waits for, and a first stage, with nothing above
  -- it, starts with the project. `projects.fn_guard_stage_dependency` keeps the id inside the project
  -- and out of a loop; deleting a stage re-points its dependants (`fn_stage_delete_cascade`).
  CONSTRAINT ck_project_stages_dependency_trigger CHECK (
    start_trigger_type <> 'dependent_on_stage'::start_trigger_type
    OR start_dependency_stage_id IS NOT NULL
  )
);

CREATE TABLE projects.tickets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES projects.projects(id) ON DELETE CASCADE,
    current_stage_id uuid REFERENCES projects.project_stages(id) ON DELETE SET NULL,
    current_assignee_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,

-- The live-seat holder a manual stage's client pinned this ticket to (Decision #547, PROJECTS ST3): a
-- reservation, never an assignment. Nothing is held until that person accepts, and accepting is their own claim (projects.claim_ticket), which consumes it; declining clears it
-- (projects.decline_ticket_pin). Named only by projects.assign_ticket_manual; cleared when the ticket
-- leaves its stage or the stage leaves manual routing.
pinned_assignee_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,

-- The ticket's own public address, on the same contract as `projects.projects.slug`: opaque, derived
-- from nothing, minted once by `security.fn_slug_guard('tkt')` when the insert supplies none, and
-- refused by that same guard on any later update. It is what the `?tkv=` deep link carries, so a
-- copied link to a ticket survives every rename, every move between stages and every re-pricing.
--
-- Globally unique rather than unique per project, like a stage's: the prefix already says what kind
-- of thing it addresses, and a `tkt-` segment appearing anywhere — a notification, a chat message,
-- a query string on an unrelated page — must identify exactly one row without its project alongside
-- it, because the deep link is opened from pages that do not know the project.
--
-- NOT NULL with NO DEFAULT, deliberately. The BEFORE INSERT trigger fills a missing slug before the
-- NOT NULL is checked; a DEFAULT would be a second, inline copy of the minter to keep in step.
slug text NOT NULL,

-- The CLIENT-side member accountable for this ticket inside a multi-member workspace. Kept
-- distinct from `current_assignee_id`, the provider-side freelancer who claimed it: one is who
-- commissioned the work and answers for it, the other is who is doing it, and only in a
-- workspace of one do they coincide. Stored rather than derived from ticket_history because it
-- is directly settable — the ticket modal renders a Select over the workspace's client members —
-- so a history scan would be reconstructing a value somebody chose. Nullable: a personal-scope
-- project has nobody to name that the project owner does not already answer for.
owner_user_id uuid CONSTRAINT tickets_owner_user_id_fkey REFERENCES org.users_public(user_id) ON DELETE SET NULL,

    title text NOT NULL,
    description jsonb NOT NULL DEFAULT '{}'::jsonb,
    text_description text NOT NULL DEFAULT '', -- Flattened rich text for search functionality

    status ticket_status NOT NULL DEFAULT 'backlog'::ticket_status,

-- Triage rank, and deliberately not the thing it sits beside: `status` says where the ticket IS, and
-- this says only which of two equally-available tickets a reader should look at first. It never moves
-- the escrow figure. NOT NULL with a default rather than nullable so every board sort has a
-- total order without a COALESCE, and so "nobody set a priority" and "normal" are the same
-- state rather than two that render identically and sort differently.
priority projects.ticket_priority NOT NULL DEFAULT 'normal'::projects.ticket_priority,
    attachment_count smallint NOT NULL DEFAULT 0,
    required_stages jsonb NOT NULL DEFAULT '[]'::jsonb, -- Format: [{"stage_id": "uuid", "order": 1}]

-- This ticket's own checklist. Format: [{"id": "uuid", "text": "...", "done": bool,
-- "completed_by": ["user_id", ...]}].
--
-- jsonb rather than a child table because the list is always read, written and reordered as one
-- whole with its ticket, is never queried or aggregated across tickets, and its ORDER is part of
-- its meaning — a child table would buy a join and a sort_order column to serve no query this
-- product makes. It is also three things at once that already exist separately and must not be
-- conflated: projects.project_stages.default_tasks is the stage TEMPLATE a ticket's list is
-- seeded from, and projects.stage_submissions.checked_item_ids records which items one
-- submission ticked. Neither is the ticket's own list, which is what the card's
-- checklistDone/checklistTotal counts.
tasks jsonb NOT NULL DEFAULT '[]'::jsonb,

    due_date timestamp with time zone NULL,
    payment_status payment_status NOT NULL DEFAULT 'unpaid'::payment_status,

-- Escrow / installment tracking (minor units, e.g. cents). NULL inherits the stage price; a set price
-- is never negative, matching `project_stages.unit_price_cents`.
unit_price_cents bigint
    CONSTRAINT ck_tickets_unit_price_cents CHECK (unit_price_cents IS NULL OR unit_price_cents >= 0),
total_amount_paid bigint NOT NULL DEFAULT 0 CHECK (total_amount_paid >= 0),

-- Ordering: manual only while in the backlog ("New") stage; else ordered by updated_at DESC
sort_order integer,

-- Lifecycle markers
claimed_at timestamp with time zone,
-- The claimant's own estimate of when they will deliver (Decision #597 (B), PM-WP5b): an optional date
-- given at claim (projects.claim_ticket), after the claim, and shown to the client. It is fixed at claim
-- until PM-WP6's due-date agreement door (projects.fn_ticket_immutability_guard refuses a client
-- statement that names one); a new claim or the claimant's removal clears it
-- (projects.fn_ticket_claim_before). The Reliability Index's estimate accuracy compares it with the
-- first sent submission (org.fn_refresh_delivery_inputs); a ticket claimed without one counts neither way.
estimated_delivery_at timestamp with time zone,
-- A due-date change the two sides of a claimed ticket agree on (Decision #338, ruling P5 (c); Decision
-- #596 (b), (c); PM-WP6). Once claimed, a ticket's dates are its terms, so neither side moves one alone:
-- one side proposes, the other accepts or declines. At most one live proposal per ticket, held here:
-- the date, the stage whose date it moves (NULL on a ticket dated only as a whole, whose `due_date` it
-- moves), who proposed it, when, and their note. Written only by projects.propose_ticket_due_date and
-- cleared by projects.answer_ticket_due_date; it lapses (cleared by projects.fn_ticket_claim_before)
-- when the ticket leaves To do, Claimed, In progress and In review or changes hands. An agreed date is written
-- to the stage's `required_stages[].due_at` (or to `due_date`), so the ticket's own date stays derived.
    due_date_proposed date,
    due_date_proposed_stage_id uuid REFERENCES projects.project_stages(id) ON DELETE SET NULL,
    due_date_proposed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    due_date_proposed_at timestamp with time zone,
    due_date_proposed_note text
        CONSTRAINT ck_tickets_due_date_proposed_note
        CHECK (due_date_proposed_note IS NULL OR char_length(due_date_proposed_note) <= 500),

-- When a ticket with history left the board (Decision #338, ruling P2 (b); PM-WP4b). A ticket that was
-- claimed, funded or submitted against (projects.fn_ticket_has_history) is never deleted: Delete on it,
-- or the archive of its stage, settles its money (refunded before work started, split at its floor under
-- its own Fair Exit after) and stamps this, so its history and the evidence the Reliability Index
-- reads survive. Written only by the doors (projects.fn_archive_ticket); every board
-- reader filters `archived_at IS NULL`. An archived ticket is terminal: `ck_tickets_archived_terminal`.
    archived_at timestamp with time zone,

    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),

    CONSTRAINT tickets_slug_key UNIQUE (slug),
    -- One-directional, unlike `ck_projects_archived_at`: a cancelled or completed ticket is not
    -- necessarily archived, but an archived one is always one or the other.
    CONSTRAINT ck_tickets_archived_terminal
      CHECK (archived_at IS NULL OR status IN ('completed'::ticket_status, 'cancelled'::ticket_status)),
    -- A proposal is whole or absent: its date and its time stand or fall together (PM-WP6).
    CONSTRAINT ck_tickets_due_date_proposal_whole
      CHECK ((due_date_proposed IS NULL) = (due_date_proposed_at IS NULL)),
    -- The minted shape and nothing else: prefix, hyphen, ten symbols of the confusable-free alphabet —
    -- same alphabet and the same cross-check as `ck_projects_slug_shape`. See the slug column above.
    CONSTRAINT ck_tickets_slug_shape
      CHECK (slug ~ '^tkt-[23456789abcdefghjkmnopqrstuvwxyz]{10}$')
);


CREATE TABLE projects.ticket_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id uuid NOT NULL REFERENCES projects.tickets(id) ON DELETE CASCADE,
    actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,

    action_type text NOT NULL, -- e.g., 'created', 'stage_moved', 'status_changed', 'reassigned', 'metadata_updated'

    previous_stage_id uuid REFERENCES projects.project_stages(id) ON DELETE SET NULL,
    new_stage_id uuid REFERENCES projects.project_stages(id) ON DELETE SET NULL,

    previous_status ticket_status NULL,
    new_status ticket_status NULL,

    changes jsonb NOT NULL DEFAULT '{}'::jsonb, -- Captures any other modified attributes as a diff patch
    -- clock_timestamp(), not now(): rows one transaction writes (a move and its trigger's row) must keep their order.
    created_at timestamp with time zone NOT NULL DEFAULT clock_timestamp()
);


CREATE TABLE projects.maintenance_contracts (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  freelancer_profile_id uuid NOT NULL,
  business_profile_id uuid NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  billing_interval text NOT NULL,
  status text NOT NULL DEFAULT 'active'::text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),

  CONSTRAINT maintenance_contracts_pkey PRIMARY KEY (id),
  CONSTRAINT maintenance_contracts_freelancer_profile_id_fkey FOREIGN KEY (freelancer_profile_id) REFERENCES org.freelancer_profiles(user_id),
  CONSTRAINT maintenance_contracts_business_profile_id_fkey FOREIGN KEY (business_profile_id) REFERENCES org.business_profiles(id)
);

CREATE TABLE projects.project_activity (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  entity_table text NOT NULL,
  entity_id uuid NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT project_activity_pkey PRIMARY KEY (id),
  CONSTRAINT project_activity_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES org.users_public(user_id)
);

CREATE TABLE projects.project_participants (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    project_id uuid NOT NULL,
    profile_type profile_type NOT NULL,
    profile_id uuid NOT NULL,
    role text NOT NULL,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),

-- The business client's explicit grant to a delegated project manager to compose and edit tickets on
-- its behalf (Decision #294). A seat, not a capability of the person: it lives on the participant row
-- of ONE project, and only an `admin` / `manager` person seat can hold it, so a role change off those
-- seats must clear it in the same write (projects.set_member_role does). Written only through
-- projects.set_ticket_manager, which records who granted it (trg_project_participants_derived refuses
-- a client role's own write).
    can_manage_tickets boolean NOT NULL DEFAULT false,
        CONSTRAINT project_participants_pkey PRIMARY KEY (id),
        CONSTRAINT project_participants_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id),
        CONSTRAINT ck_project_participants_ticket_manager_seat
            CHECK (NOT can_manage_tickets OR (profile_type = 'freelancer' AND role IN ('admin', 'manager')))
);

CREATE TABLE projects.stage_assignments (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    project_stage_id uuid NOT NULL,
    assignee_type assignment_type NOT NULL,
    freelancer_profile_id uuid,
    team_id uuid,
    assigned_by uuid NOT NULL,
    is_client_managed boolean NOT NULL DEFAULT false,
    status text NOT NULL,
    -- When the seat ended (`completed`, `released` or `cancelled`), stamped by
    -- projects.trg_stage_assignment_ended_at (00001850) on the move, never written by a client. A
    -- review of a provider who left mid-engagement opens here (Decision #487).
    ended_at timestamptz,
    -- When this seat's delivery was recorded against its stage's CREATE category (org.create_mastery,
    -- Decisions #416, #417; PM-WP5b): stamped by org.fn_record_settled_mastery the first time the
    -- Standing sweep finds the stage completed, so a seat counts once. NULL until then, and always on a
    -- stage with no category, which records nothing.
    mastery_recorded_at timestamptz,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        CONSTRAINT stage_assignments_pkey PRIMARY KEY (id),
        -- The seat vocabulary every writer uses (audit X8; `StageAssignmentStatus` in
        -- @projective/types/projects/setup.ts). `pending_funding` is a seat parked on an unpublished
        -- draft; `assigned` and `accepted` are live; `completed`, `released` and `cancelled` are ended
        -- after work began; `declined` was never taken. The shape and price locks read this column,
        -- and `trg_stage_assignment_lock_guard` keeps a taken seat from being flipped back.
        CONSTRAINT ck_stage_assignments_status CHECK (status IN (
            'pending_funding', 'assigned', 'accepted', 'completed', 'released', 'cancelled', 'declined'
        )),
        CONSTRAINT stage_assignments_project_stage_id_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages (id),
        CONSTRAINT stage_assignments_freelancer_profile_id_fkey FOREIGN KEY (freelancer_profile_id) REFERENCES org.freelancer_profiles (user_id),
        CONSTRAINT stage_assignments_team_id_fkey FOREIGN KEY (team_id) REFERENCES org.teams (id),
        CONSTRAINT stage_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES org.users_public (user_id)
);


CREATE TABLE projects.stage_submissions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_stage_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  submitted_by uuid NOT NULL,
  notes text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  title text NOT NULL,
  status text NOT NULL DEFAULT 'pending_review'::text,
  -- Folded (0120): enrich stage_submissions into a real, reviewable ledger.
  description      jsonb NOT NULL DEFAULT '{}'::jsonb,
  checked_item_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  number           integer,
  reviewed_by      uuid REFERENCES org.users_public(user_id),
  reviewed_at      timestamptz,
  feedback         jsonb,
  revision_of      uuid REFERENCES projects.stage_submissions(id) ON DELETE SET NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- When the submission was SENT for review: stamped by projects.submit_deliverable and
  -- projects.send_submission_draft, NULL while it is a draft. A deadline bonus is met when the
  -- submission later approved was sent before its escrow's `bonus_deadline_at` (Decision #468 (A));
  -- a row sent before this column existed reads its `created_at`.
  sent_at          timestamptz,

  CONSTRAINT stage_submissions_pkey PRIMARY KEY (id),
  CONSTRAINT stage_submissions_project_stage_id_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages(id),
  CONSTRAINT stage_submissions_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES projects.tickets(id),
  CONSTRAINT stage_submissions_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES org.users_public(user_id),
  -- Folded (0120): constrain the status vocabulary to the four frontend states.
  CONSTRAINT stage_submissions_status_check CHECK (status IN ('draft', 'pending_review', 'accepted', 'revisions_requested')),
  -- A submission's per-stage ordinal is its address inside the stage ("Submission 3"), so it names
  -- one row. NULL (an unnumbered row) stays repeatable.
  CONSTRAINT stage_submissions_stage_number_key UNIQUE (project_stage_id, number)
);

CREATE TABLE projects.project_attachments (
    project_id uuid NOT NULL,
    attachment_id uuid NOT NULL,
    -- A file CARRIED into a linked project from its source ticket when the project was created (Decision
    -- #679): which ticket it came from, and who carried it. Written only by projects.create_project
    -- (step 10b), after it checked that the file is on that ticket and that the creator can read it; the
    -- guard on derived columns (00001895) and the column grants (00002520) keep every client write off
    -- both. `carried_by` is what opens the file to the linked project's team (the carried arm of
    -- files.fn_can_read), so only that door may set it. The ticket pointer is SET NULL with the ticket,
    -- and the file stays the project's: a peer's files are its own (Decision #678 (C)).
    carried_from_ticket_id uuid,
    carried_by uuid,
    CONSTRAINT project_attachments_pkey PRIMARY KEY (project_id, attachment_id),
    CONSTRAINT project_attachments_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id),
    CONSTRAINT project_attachments_file_fkey FOREIGN KEY (attachment_id) REFERENCES files.items (id) ON DELETE CASCADE,
    CONSTRAINT project_attachments_carried_from_fkey FOREIGN KEY (carried_from_ticket_id)
        REFERENCES projects.tickets (id) ON DELETE SET NULL,
    CONSTRAINT project_attachments_carried_by_fkey FOREIGN KEY (carried_by) REFERENCES auth.users (id),
    -- A ticket is named only beside the person who carried the file from it.
    CONSTRAINT project_attachments_carried_check CHECK (carried_from_ticket_id IS NULL OR carried_by IS NOT NULL)
);

-- #region Engagement terms
-- WHICH agreement governs the work on an engagement (Decision #671): the platform's standard terms,
-- or a contract the client supplies as a PDF, plus an optional plain-text addendum. At most one row
-- per project, written by projects.save_project_terms (00001130) on the first save that touches the
-- contract and never deleted; a project with no row is on the standard terms with no addendum, which
-- is also what every seeded project reads as (the seeds load with triggers off, so a row created by
-- trigger would be missing for them).
--
-- A table of its own rather than columns on `projects.projects`, because that row is readable by
-- `anon` for every active public listing (00002520 grants SELECT to anon; the "Public can view
-- active published projects" policy). Which contract binds the parties, and any extra terms the
-- client wrote, are for the parties and the people applying, never for an anonymous reader; RLS
-- filters rows, not columns, so the only way to keep them off the listing read is a second table
-- with its own policies (00002011).
--
-- Escrow holds, payouts and Fair Exit always run on Projective's Escrow Terms, whatever the custom
-- contract says: this row records the agreement the parties chose for the work itself, and no
-- door reads it to move money.
CREATE TABLE projects.project_terms (
    project_id uuid NOT NULL,
    -- `platform`: Projective's standard terms (Terms, Escrow Terms, IP Transfer Deed, by version).
    -- `custom`: the client's own contract, attached below. Text + CHECK, as `nda_source` is: a
    -- custom choice with nothing attached yet is a real state the form holds and warns about.
    contract_source text NOT NULL DEFAULT 'platform',
    -- The custom contract, by reference to the owner's asset, never a copy. ON DELETE SET NULL for
    -- the reason `nda_document_id` gives: removing a file must not delete a project, and a custom
    -- choice with no document is the "meant to attach" state publishing already refuses.
    contract_document_id uuid,
    -- Extra terms in the client's words, on top of whichever agreement governs. NULL when none.
    contract_addendum text,
    -- Who confirmed, and when, that the custom contract attached above cannot override the law that
    -- applies, Projective's Terms and Escrow Terms, human rights, or working-time and labour
    -- standards (Decision #778). Stamped by save_project_terms when a document is attached with the
    -- statement confirmed, kept while that document stays, and cleared when it is removed or
    -- replaced or the project goes back to the standard terms, so a stamp always names the document
    -- in place when it was made. A record that the statement was shown and confirmed, not a review:
    -- Projective does not approve or certify the contract. Publishing a custom contract needs one.
    -- No CHECK ties it to the document, because removing the file nulls `contract_document_id`
    -- through the foreign key and a CHECK would refuse that delete; a stamp left beside no document
    -- is never read as cover for the next one, which the door makes the client confirm again.
    contract_acknowledged_at timestamptz,
    -- The person, by auth id. HOLD through account erasure with the other acceptances
    -- (`org.legal_acceptances`): the record says who confirmed the statement on this engagement.
    contract_acknowledged_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT project_terms_pkey PRIMARY KEY (project_id),
    CONSTRAINT project_terms_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id) ON DELETE CASCADE,
    CONSTRAINT project_terms_contract_document_id_fkey FOREIGN KEY (contract_document_id) REFERENCES files.items (id) ON DELETE SET NULL,
    CONSTRAINT project_terms_contract_acknowledged_by_fkey FOREIGN KEY (contract_acknowledged_by) REFERENCES auth.users (id),
    CONSTRAINT ck_project_terms_source CHECK (contract_source IN ('platform', 'custom')),
    CONSTRAINT ck_project_terms_document CHECK (contract_source = 'custom' OR contract_document_id IS NULL),
    CONSTRAINT ck_project_terms_addendum CHECK (contract_addendum IS NULL OR char_length(contract_addendum) <= 4000),
    -- A stamp is a pair, and only a custom contract carries one.
    CONSTRAINT ck_project_terms_acknowledged_pair CHECK ((contract_acknowledged_at IS NULL) = (contract_acknowledged_by IS NULL)),
    CONSTRAINT ck_project_terms_acknowledged_custom CHECK (contract_source = 'custom' OR contract_acknowledged_at IS NULL)
);
-- #endregion

CREATE TABLE projects.project_required_skills (
    project_id uuid NOT NULL,
    skill_id uuid NOT NULL,
    CONSTRAINT project_required_skills_pkey PRIMARY KEY (project_id, skill_id),
    CONSTRAINT project_required_skills_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id),
    CONSTRAINT project_required_skills_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES org.skills (id)
);

CREATE TABLE projects.user_preferences (
    user_id uuid NOT NULL,
    project_id uuid NOT NULL,
    is_starred boolean DEFAULT false,
    -- When the star was set; NULL while unstarred. Orders starred projects newest-first on /saved and
    -- in the rail's Projects preview (written with is_starred by the saved service).
    starred_at timestamptz,
    is_archived boolean DEFAULT false,
    last_viewed_at timestamp
    with
        time zone DEFAULT now(),
        CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id, project_id),
        CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id),
        CONSTRAINT user_preferences_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id)
);

-- #region Lane view read marks
-- When one person last opened one of an engagement's lane views. `projects.get_nav_activity` counts
-- what changed after this instant and `projects.mark_view_seen` moves it; one row per (person,
-- engagement, view), upserted and never deleted. A separate table rather than columns on
-- `user_preferences` because the view set grows with the lane, and a column per view would turn every
-- new view into a schema change on a table it has nothing else to do with.
CREATE TABLE projects.view_reads (
  user_id uuid NOT NULL,
  project_id uuid NOT NULL,
  lane_view text NOT NULL,
  seen_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT view_reads_pkey PRIMARY KEY (user_id, project_id, lane_view),
  CONSTRAINT view_reads_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
  CONSTRAINT view_reads_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id) ON DELETE CASCADE,
  CONSTRAINT view_reads_lane_view_check
    CHECK (lane_view IN ('overview', 'discussion', 'board', 'timeline', 'files', 'submissions', 'members'))
);
-- #endregion

CREATE TABLE projects.stage_open_seats (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    project_stage_id uuid NOT NULL,
    description_of_need text NOT NULL,
    budget_min_cents bigint,
    budget_max_cents bigint,
    require_proposals boolean NOT NULL DEFAULT true,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        -- Folded (0307): seat fill-state.
        status text NOT NULL DEFAULT 'open',
        filled_assignment_id uuid REFERENCES projects.stage_assignments (id) ON DELETE SET NULL,
        CONSTRAINT stage_open_seats_pkey PRIMARY KEY (id),
        CONSTRAINT stage_open_seats_project_stage_id_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages (id),
        CONSTRAINT stage_open_seats_status_check CHECK (
            status IN ('open', 'filled', 'closed')
        )
);


CREATE TABLE projects.stage_staffing_roles (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_stage_id uuid NOT NULL,
  role_title text NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  budget_type budget_type NOT NULL DEFAULT 'fixed_price'::budget_type,
  -- Nullable, matching `projects.projects.budget_amount_cents` and for the same reason: NULL is "not
  -- priced yet", which is a different fact from zero, and zero is a decision somebody took. The
  -- create modal collects a role's NAME and skills but no budget on purpose (quick to onboard, slow
  -- to set up), so a role has to be storable before it is priced -- while `reconcileStages`'
  -- sibling check still refuses to SAVE the setup form until every role carries one. The CHECK is
  -- NULL-tolerant, so an unpriced role is representable and a negative one is not.
  budget_amount_cents bigint CHECK (budget_amount_cents IS NULL OR budget_amount_cents >= 0),
  -- The skills this seat needs. Mirrors `project_stages.skills` rather than inventing a join table:
  -- these are freeform tags on one row, not entities. Without it `CreateProjectRoleSchema.skills` had
  -- nowhere to land and was silently dropped by the write -- the same defect class as the stage
  -- milestone.
  skills text[] NOT NULL DEFAULT '{}'::text[],
  -- What this seat is expected to do, beyond its title: "attends the Tuesday standup", "owns the
  -- component library". Plain text, because it is one line of guidance on a row in a list and not a
  -- document -- a brief that needs headings belongs in `project_stages.description`, where a
  -- freelancer reading the engagement will actually find it.
  --
  -- `NOT NULL DEFAULT ''` rather than nullable, following `milestone` above and for the same reason:
  -- with a nullable column, NULL and '' would both mean "nothing extra" while looking like different
  -- states, and the write would have to decide which one an emptied field produces. One
  -- representation removes the fork.
  additional_instructions text NOT NULL DEFAULT ''::text,
  allow_proposals boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),

  CONSTRAINT stage_staffing_roles_pkey PRIMARY KEY (id),
  CONSTRAINT stage_staffing_roles_project_stage_id_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages(id)
);

CREATE TABLE projects.submission_files (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    submission_id uuid NOT NULL,
    file_id uuid NOT NULL,
    CONSTRAINT submission_files_pkey PRIMARY KEY (id),
    CONSTRAINT fk_sub_file_submission FOREIGN KEY (submission_id) REFERENCES projects.stage_submissions (id) ON DELETE CASCADE,
    CONSTRAINT fk_sub_file_item FOREIGN KEY (file_id) REFERENCES files.items (id) ON DELETE CASCADE
);

-- #region Ticket attachments (Decision #679)
-- A ticket's files: the briefs, references and source files its client hangs on it, and the approved
-- deliverables of a linked project copied back onto the ticket it was spun off from (Decision #678).
-- Carried BY REFERENCE, like every engagement attachment table: an asset is one files.items row with
-- one owner, and this row is a second surface onto it. Readable by the ticket's parties
-- (projects.fn_can_read_ticket_files, 00001125), who then read the file through the ticket arm of
-- files.fn_can_read (00001160); written only by the two definer doors in 00001125, with no client
-- write policy (00002011) or grant (00002520).
--
-- One row per (ticket, file): a file attached twice is the same attachment. Detaching deletes the
-- LINK, never the file, which stays in its owner's library (root CLAUDE.md §5); the ticket's history
-- records both moves (`attachment_added` / `attachment_removed`). `projects.tickets.attachment_count`
-- is recounted from these rows by projects.fn_ticket_attachment_count.
CREATE TABLE projects.ticket_attachments (
    ticket_id uuid NOT NULL,
    file_id uuid NOT NULL,
    -- Who attached it, or who copied the deliverable back. Shown as the attachment's sender, so a copied
    -- deliverable names the client who copied it and never the linked project's freelancer.
    added_by uuid NOT NULL,
    -- `attached`: hung on the ticket by its client side (projects.change_ticket_attachments).
    -- `deliverable`: copied from an approved submission of a linked project
    -- (projects.copy_deliverables_to_source). Text + CHECK, like stage_submissions.status.
    origin text NOT NULL DEFAULT 'attached',
    -- The approved submission a `deliverable` came from. SET NULL only if that submission is ever
    -- purged; the copy stays, as the ticket's own.
    source_submission_id uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT ticket_attachments_pkey PRIMARY KEY (ticket_id, file_id),
    CONSTRAINT ticket_attachments_ticket_fkey FOREIGN KEY (ticket_id) REFERENCES projects.tickets (id) ON DELETE CASCADE,
    CONSTRAINT ticket_attachments_file_fkey FOREIGN KEY (file_id) REFERENCES files.items (id) ON DELETE CASCADE,
    CONSTRAINT ticket_attachments_added_by_fkey FOREIGN KEY (added_by) REFERENCES auth.users (id),
    CONSTRAINT ticket_attachments_submission_fkey FOREIGN KEY (source_submission_id)
        REFERENCES projects.stage_submissions (id) ON DELETE SET NULL,
    CONSTRAINT ticket_attachments_origin_check CHECK (origin IN ('attached', 'deliverable')),
    -- Only a copied deliverable names a submission.
    CONSTRAINT ticket_attachments_source_check CHECK (origin = 'deliverable' OR source_submission_id IS NULL)
);
-- #endregion

CREATE TABLE projects.stage_budget_rules (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    project_stage_id uuid NOT NULL,
    rule_type text NOT NULL,
    amount_currency text NOT NULL CHECK (amount_currency ~ '^[A-Z]{3}$'),
    amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
    notes text,
    CONSTRAINT stage_budget_rules_pkey PRIMARY KEY (id)
);


CREATE TABLE projects.stage_revision_requests (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_stage_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  request_type text NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open'::text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  -- Set when the freelancer resubmits against the round (`submit_deliverable`).
  resolved_at timestamp with time zone,
  -- The submission the round was raised on; the resubmission's `stage_submissions.revision_of`.
  submission_id uuid,
  -- What a paid round costs, snapshotted from `project_stages.extra_revision_price_cents` when it is
  -- raised, so the basket prices exactly what the client was shown. NULL on a free round.
  price_cents bigint CHECK (price_cents IS NULL OR price_cents > 0),

  CONSTRAINT stage_revision_requests_pkey PRIMARY KEY (id),
  CONSTRAINT stage_revision_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES org.users_public(user_id),
  CONSTRAINT stage_revision_requests_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES projects.tickets(id),
  CONSTRAINT stage_revision_requests_stage_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages(id),
  CONSTRAINT stage_revision_requests_submission_fkey FOREIGN KEY (submission_id) REFERENCES projects.stage_submissions(id),
  -- awaiting_payment (a paid round raised, not yet funded) → open (being worked) → resolved
  -- (resubmitted); cancelled for a paid round abandoned before payment. Decision #167.
  CONSTRAINT stage_revision_requests_status_check
    CHECK (status IN ('awaiting_payment', 'open', 'resolved', 'cancelled')),
  CONSTRAINT stage_revision_requests_type_check CHECK (request_type IN ('revision', 'paid_revision')),
  -- A paid round always carries its price; a free one never does.
  CONSTRAINT stage_revision_requests_paid_price CHECK ((request_type = 'paid_revision') = (price_cents IS NOT NULL)),
  CONSTRAINT stage_revision_requests_resolved_at CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);


-- A seated, scheduled group (Decision #171). A 1-1 session is a cohort of one seat, so both session
-- kinds share one machinery. The cohort hangs off a STAGE, not just the project: a session's escrow is
-- a `finance.escrows` row, and an escrow is always held against a stage (`project_stage_id NOT NULL`).
-- That link is also how a stage is known to be session-based — there is no `stage_type` column
-- (`flows/Projects.md` §6.0): a stage some cohort points at is a session stage.
CREATE TABLE projects.cohorts (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	project_id uuid NOT NULL,
	project_stage_id uuid NOT NULL,
	name text NOT NULL,
	-- Bounded by the same 500 the basket's `seats` CHECK uses, so any seat count a line can carry fits.
	max_seats integer NOT NULL DEFAULT 1,
	status projects.cohort_status NOT NULL DEFAULT 'enrolling'::projects.cohort_status,
	created_at timestamp with time zone NOT NULL DEFAULT now(),

	-- The terms a GROUP cohort was opened on (`projects.open_cohort`, Decision #498), each one disclosed
	-- to the buyer before they pay. All NULL on a 1-1's one-seat cohort (`fn_book_session_slot`).
	--   min_seats            the fewest paid seats it runs with; below it at the close, the seller may
	--                        cancel the cohort and every seat is refunded in full (`cancel_cohort`).
	--   enrolment_closes_at  when it stops taking bookings — at or before its first sitting. The instant
	--                        is the state: every door refuses a seat from then on, whether or not the
	--                        sweep (`fn_close_cohort_enrolment`) has written `active` yet.
	--   cadence              how its sittings repeat: weekly · fortnightly · fixed (dates the seller
	--                        picked); NULL for a one-sitting cohort.
	min_seats integer,
	enrolment_closes_at timestamp with time zone,
	cadence text,
	opened_by uuid,
	-- Set only by `projects.cancel_cohort`: `under_filled` when the close passed below `min_seats`,
	-- `provider` for any other cancel before the first sitting. A 1-1 cohort ending with its one seat
	-- (`cancel_cohort_membership`) leaves both NULL.
	cancelled_at timestamp with time zone,
	cancel_reason text,
	-- Set only on a cohort a listing's rolling weekly templates opened (`fn_open_template_cohorts`, SC11):
	-- the instant its session 1 starts, which is what the generator is idempotent on
	-- (`uq_cohorts_chain_start`). A cancelled chain keeps it, so a cancelled week is never reopened. NULL on
	-- a cohort its seller opened by hand and on a 1-1's one-seat cohort.
	chain_start timestamp with time zone,

	CONSTRAINT cohorts_pkey PRIMARY KEY (id),
	CONSTRAINT cohorts_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects(id),
	CONSTRAINT cohorts_project_stage_id_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages(id),
	CONSTRAINT cohorts_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES org.users_public(user_id),
	CONSTRAINT ck_cohorts_max_seats CHECK (max_seats BETWEEN 1 AND 500),
	CONSTRAINT ck_cohorts_min_seats CHECK (min_seats IS NULL OR min_seats BETWEEN 1 AND max_seats),
	CONSTRAINT ck_cohorts_cadence CHECK (cadence IS NULL OR cadence IN ('weekly', 'fortnightly', 'fixed')),
	CONSTRAINT ck_cohorts_cancel_reason CHECK (cancel_reason IS NULL OR cancel_reason IN ('under_filled', 'provider')),
	CONSTRAINT ck_cohorts_cancelled CHECK (
		(cancelled_at IS NULL AND cancel_reason IS NULL) OR status = 'cancelled'::projects.cohort_status
	)
);


-- A confirmed seat. Written only by definers — `projects.fn_confirm_seat` when the order that paid
-- for it settles, `fn_book_session_slot` for a 1-1, and the cancel and payout paths (no client role
-- holds a write grant, 00002520); a hold that was never paid for is `cohort_seat_holds`, never a
-- membership.
CREATE TABLE projects.cohort_memberships (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	cohort_id uuid NOT NULL,
	user_id uuid NOT NULL,
	-- One person may buy several seats in one order (`basket_items.seats`); occupancy sums this.
	seats integer NOT NULL DEFAULT 1,
	status text NOT NULL DEFAULT 'active'::text,
	-- The order line that paid for the seat. FK in 00000032 (finance is created after projects).
	order_line_id uuid,
	-- A seat claimed through the buyer's seat link (Decision #522): the membership whose paid seats this
	-- one draws on, and whose order line it carries. The seat moves out of the sponsor's count when it is
	-- claimed, so occupancy is unchanged; it holds exactly one seat and no escrow of its own, and it ends
	-- with the sponsor's membership (projects.tg_cohort_sponsored_seats). NULL on a seat its holder paid for.
	sponsor_membership_id uuid,
	joined_at timestamp with time zone NOT NULL DEFAULT now(),
	cancelled_at timestamp with time zone,

	CONSTRAINT cohort_memberships_pkey PRIMARY KEY (id),
	CONSTRAINT cohort_memberships_sponsor_fkey FOREIGN KEY (sponsor_membership_id) REFERENCES projects.cohort_memberships(id),
	CONSTRAINT ck_cohort_memberships_sponsored CHECK (
		sponsor_membership_id IS NULL OR (seats = 1 AND sponsor_membership_id <> id)
	),
	CONSTRAINT cohort_memberships_cohort_id_fkey FOREIGN KEY (cohort_id) REFERENCES projects.cohorts(id),
	CONSTRAINT cohort_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public(user_id),
	CONSTRAINT cohort_memberships_unique_user UNIQUE (cohort_id, user_id),
	-- active (seat held, escrow held) → cancelled (left: refunded, or forfeited inside 24h) | completed
	-- (escrow released after the last session).
	CONSTRAINT ck_cohort_memberships_status CHECK (status IN ('active', 'cancelled', 'completed')),
	CONSTRAINT ck_cohort_memberships_seats CHECK (seats BETWEEN 1 AND 500),
	CONSTRAINT ck_cohort_memberships_cancelled_at CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

-- A buyer's seat link (Decision #522): how a multi-seat booking hands its spare seats to other people.
-- Anyone signed in who holds the code may claim one seat while the buyer has more than their own, first
-- come first served (projects.claim_cohort_seat locks the buyer's membership, so two claims for the last
-- seat queue), until the cohort's first sitting starts. One open link per membership; revoking it stops
-- new claims and leaves claimed seats seated. The code is a capability: written and read only through
-- the doors in 00001155, so the table has no client policy at all.
CREATE TABLE projects.cohort_seat_invites (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	membership_id uuid NOT NULL,
	code text NOT NULL,
	status text NOT NULL DEFAULT 'open'::text,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	revoked_at timestamp with time zone,

	CONSTRAINT cohort_seat_invites_pkey PRIMARY KEY (id),
	CONSTRAINT cohort_seat_invites_code_key UNIQUE (code),
	CONSTRAINT cohort_seat_invites_membership_fkey FOREIGN KEY (membership_id) REFERENCES projects.cohort_memberships(id),
	CONSTRAINT ck_cohort_seat_invites_code CHECK (code ~ '^s-[A-Za-z0-9_-]{24}$'),
	CONSTRAINT ck_cohort_seat_invites_status CHECK (status IN ('open', 'revoked')),
	CONSTRAINT ck_cohort_seat_invites_revoked CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);


-- Each address a buyer sent their seat link to (MK-61, Decision #752), written by
-- `projects.mail_cohort_seat_link` only while the ⚖️ switch every invitation email shares,
-- `project_invite_mail_enabled`, is on (seeded on by the owner's ruling, PJ-17, Decision #753, because
-- each mail carries a stop link and a wrong-recipient report: projects.act_on_seat_link_mail acts on
-- `email_hash`). The holder of a VERIFIED address is
-- told in-app (`channel = 'in_app'`, sent at once, no address kept); any other address is mailed by the
-- service role (`claim_seat_link_mail`, then `finish_seat_link_mail`). The address is kept only until
-- its mail is finished (sent, refused five times, or dropped because the link or the address can no
-- longer take it), then cleared; `email_hash` (comms.fn_invite_mail_hash, the form the invitation-mail
-- opt-out list keeps) carries the links' stop and report after it is cleared, the 14-day
-- rule, once per (cohort, address), and the cap of ten per link, without it. RLS on with no policy
-- (00002001): only the definer doors read or write it.
CREATE TABLE projects.cohort_seat_mail (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	invite_id uuid NOT NULL,
	cohort_id uuid NOT NULL,
	channel text NOT NULL,
	email text,
	email_hash text NOT NULL,
	attempts smallint NOT NULL DEFAULT 0,
	-- A claim's lease: one older than five minutes is taken again, so a sender that died mid-send does
	-- not strand the message.
	claimed_at timestamp with time zone,
	sent_at timestamp with time zone,
	-- It will not be sent: refused five times in a row, or dropped at its claim.
	failed_at timestamp with time zone,
	created_at timestamp with time zone NOT NULL DEFAULT now(),

	CONSTRAINT cohort_seat_mail_pkey PRIMARY KEY (id),
	CONSTRAINT cohort_seat_mail_invite_fkey FOREIGN KEY (invite_id) REFERENCES projects.cohort_seat_invites(id),
	CONSTRAINT cohort_seat_mail_cohort_fkey FOREIGN KEY (cohort_id) REFERENCES projects.cohorts(id),
	CONSTRAINT ck_cohort_seat_mail_channel CHECK (channel IN ('email', 'in_app')),
	CONSTRAINT ck_cohort_seat_mail_attempts CHECK (attempts >= 0),
	CONSTRAINT ck_cohort_seat_mail_hash CHECK (email_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT ck_cohort_seat_mail_email CHECK (email IS NULL OR (email = lower(btrim(email)) AND length(email) <= 160)),
	-- An address is held only while its mail is still to go, and an in-app notice never holds one.
	CONSTRAINT ck_cohort_seat_mail_held CHECK (
		(email IS NOT NULL) = (channel = 'email' AND sent_at IS NULL AND failed_at IS NULL)
	)
);


-- A seat reserved while the buyer pays (Decision #171). `projects.reserve_seat` writes it under a row
-- lock on the cohort, so two buyers racing for the last seat cannot both get one; `fn_confirm_seat`
-- turns it into a membership when the order settles. A hold past `expires_at` stops counting toward
-- occupancy without anything having to sweep it — the instant is the state, so a stalled job can never
-- leave seats blocked. Nothing is deleted: a released or converted hold stays as the record.
CREATE TABLE projects.cohort_seat_holds (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	cohort_id uuid NOT NULL,
	user_id uuid NOT NULL,
	seats integer NOT NULL DEFAULT 1,
	status text NOT NULL DEFAULT 'held'::text,
	expires_at timestamp with time zone NOT NULL,
	membership_id uuid,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	updated_at timestamp with time zone NOT NULL DEFAULT now(),

	CONSTRAINT cohort_seat_holds_pkey PRIMARY KEY (id),
	CONSTRAINT cohort_seat_holds_cohort_id_fkey FOREIGN KEY (cohort_id) REFERENCES projects.cohorts(id),
	CONSTRAINT cohort_seat_holds_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public(user_id),
	CONSTRAINT cohort_seat_holds_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES projects.cohort_memberships(id),
	CONSTRAINT ck_cohort_seat_holds_status CHECK (status IN ('held', 'converted', 'released')),
	CONSTRAINT ck_cohort_seat_holds_seats CHECK (seats BETWEEN 1 AND 500),
	CONSTRAINT ck_cohort_seat_holds_converted CHECK ((status = 'converted') = (membership_id IS NOT NULL))
);


CREATE TABLE projects.session_events (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	cohort_id uuid NOT NULL,
	title text NOT NULL,

	-- A sitting's own public address, on the same contract as `projects.projects.slug`: opaque, minted
	-- once, refused by `security.fn_slug_guard` on any later update. A session is the one entity here
	-- whose natural-looking identifier would be its time — and a time is exactly what a reschedule
	-- changes, so an address derived from it would break on the event this table exists to record.
	slug text NOT NULL,

	start_time timestamp with time zone NOT NULL,
	end_time timestamp with time zone NOT NULL,

	-- Neither URL is client-readable (00002520 grants every other column): `projects.session_join_link`
	-- hands the caller THEIR link, and only once the seat is funded and the join window is open.
	host_join_url text,
	attendee_join_url text,

	-- The conferencing room behind the URLs, as the provider names it — what a presence webhook carries
	-- to find this sitting (`scheduling.record_presence`). Same vocabulary as
	-- `scheduling.events.meeting_provider`. NULL for a room nothing reports presence from (a custom
	-- link), where the 15-minute rule cannot be judged and is not.
	meeting_provider text,
	provider_meeting_id text,

	status projects.session_event_status NOT NULL DEFAULT 'scheduled'::projects.session_event_status,
	-- When the attendees of a sitting with no evidence were asked whether it happened, so they are
	-- asked once (Decision #383, ruling R6).
	review_asked_at timestamp with time zone,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	updated_at timestamp with time zone NOT NULL DEFAULT now(),

	CONSTRAINT session_events_pkey PRIMARY KEY (id),
	CONSTRAINT session_events_slug_key UNIQUE (slug),
	-- The exact shape `security.mint_slug('ssn')` produces, and nothing else — the same contract, the
	-- same alphabet and the same cross-check as `ck_projects_slug_shape`.
	CONSTRAINT ck_session_events_slug_shape
		CHECK (slug ~ '^ssn-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
	CONSTRAINT session_events_cohort_id_fkey FOREIGN KEY (cohort_id) REFERENCES projects.cohorts(id),
	-- Strict, unlike `scheduling.events`' `>=`: a sitting is a meeting with a length, never a deadline.
	CONSTRAINT ck_session_events_span CHECK (end_time > start_time),
	CONSTRAINT ck_session_events_meeting_provider CHECK (
		meeting_provider IS NULL
		OR meeting_provider IN ('google', 'outlook', 'zoom', 'microsoft_teams', 'discord', 'custom')
	),
	CONSTRAINT ck_session_events_provider_room CHECK (
		provider_meeting_id IS NULL OR meeting_provider IS NOT NULL
	),
	-- Each is handed to its party as a join link (`session_join_link`), so only an https address.
	CONSTRAINT ck_session_events_join_urls_https CHECK (
		host_join_url ~ '^https://[^[:space:]]+$' AND attendee_join_url ~ '^https://[^[:space:]]+$'
	),
	CONSTRAINT uq_session_events_provider_room UNIQUE (meeting_provider, provider_meeting_id)
);

-- Presence evidence, one row per person per sitting: `joined_at` is the FIRST join, `left_at` the
-- latest leave (NULL while they are in the room), kept in line with scheduling.presence_events by
-- fn_sync_attendance_row from the provider's signed webhook (`webhook`), `record_host_attendance` when the host vouches for
-- someone the room could not report (`host`). A dispute audits these rows, so no client verb writes
-- them (00002520).
CREATE TABLE projects.session_attendance (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    session_event_id uuid NOT NULL,
    user_id uuid NOT NULL,
    joined_at timestamp with time zone NOT NULL DEFAULT now(),
    left_at timestamp with time zone,
    source text NOT NULL DEFAULT 'webhook'::text,
    -- The provider's id for the event that last wrote this row, so a redelivered webhook is a replay
    -- rather than a second join.
    provider_event_id text,
    ip_address inet,
    CONSTRAINT session_attendance_pkey PRIMARY KEY (id),
    CONSTRAINT session_attendance_event_id_fkey FOREIGN KEY (session_event_id) REFERENCES projects.session_events (id),
    CONSTRAINT session_attendance_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id),
    CONSTRAINT uq_session_attendance_event_user UNIQUE (session_event_id, user_id),
    -- `webhook_email`: known only by the email a provider reported, which is weaker evidence.
    -- `confirmed`: the attendee answered that a sitting with no evidence happened (Decision #383, R6).
    CONSTRAINT ck_session_attendance_source CHECK (
        source IN ('webhook', 'webhook_email', 'host', 'confirmed')
    ),
    CONSTRAINT ck_session_attendance_span CHECK (left_at IS NULL OR left_at >= joined_at)
);

-- A seller's Reveal now on one sitting (MARKETPLACE SC12, Decision #638 (2)): every plan file at that
-- sitting's position with the Manual policy opens to the sitting's attendees, in whichever frozen
-- version each of them booked (catalogue.session_plan_versions). One row per sitting, written once by
-- projects.reveal_session_files and never undone, so a revealed file cannot be taken back by a later
-- press; a refund still closes it (projects.fn_session_file_visible). No client writes it (00002520).
CREATE TABLE projects.session_file_reveals (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	session_event_id uuid NOT NULL,
	revealed_by uuid NOT NULL,
	revealed_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT session_file_reveals_pkey PRIMARY KEY (id),
	CONSTRAINT session_file_reveals_event_key UNIQUE (session_event_id),
	CONSTRAINT session_file_reveals_event_fkey FOREIGN KEY (session_event_id) REFERENCES projects.session_events(id),
	CONSTRAINT session_file_reveals_revealed_by_fkey FOREIGN KEY (revealed_by) REFERENCES org.users_public(user_id)
);

-- #region Curriculum (Decision #171)
-- What a session engagement teaches, in order. A module belongs to a STAGE (the listing's standing
-- lesson plan, which every cohort on that stage follows) or to one COHORT (a plan written for that
-- group), never both. `session_event_id` dates the module: the curriculum timeline (DESIGN_SYSTEM
-- §D.8.4) prints the sitting's date where a stage ledger prints a step number.
CREATE TABLE projects.curriculum_modules (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	project_stage_id uuid,
	cohort_id uuid,
	session_event_id uuid,
	title text NOT NULL,
	summary text NOT NULL DEFAULT ''::text,
	position integer NOT NULL DEFAULT 0,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	updated_at timestamp with time zone NOT NULL DEFAULT now(),

	CONSTRAINT curriculum_modules_pkey PRIMARY KEY (id),
	CONSTRAINT curriculum_modules_stage_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages(id),
	CONSTRAINT curriculum_modules_cohort_fkey FOREIGN KEY (cohort_id) REFERENCES projects.cohorts(id),
	CONSTRAINT curriculum_modules_event_fkey FOREIGN KEY (session_event_id) REFERENCES projects.session_events(id) ON DELETE SET NULL,
	CONSTRAINT ck_curriculum_modules_owner CHECK (num_nonnulls(project_stage_id, cohort_id) = 1),
	CONSTRAINT ck_curriculum_modules_title CHECK (char_length(title) BETWEEN 1 AND 160),
	CONSTRAINT ck_curriculum_modules_position CHECK (position >= 0)
);

CREATE TABLE projects.curriculum_lessons (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	module_id uuid NOT NULL,
	title text NOT NULL,
	summary text NOT NULL DEFAULT ''::text,
	duration_minutes integer,
	position integer NOT NULL DEFAULT 0,
	created_at timestamp with time zone NOT NULL DEFAULT now(),

	CONSTRAINT curriculum_lessons_pkey PRIMARY KEY (id),
	CONSTRAINT curriculum_lessons_module_fkey FOREIGN KEY (module_id) REFERENCES projects.curriculum_modules(id),
	CONSTRAINT ck_curriculum_lessons_title CHECK (char_length(title) BETWEEN 1 AND 160),
	CONSTRAINT ck_curriculum_lessons_duration CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 1440),
	CONSTRAINT ck_curriculum_lessons_position CHECK (position >= 0)
);

-- One row per member per lesson they have touched; `completed_at` set = done. Written only by
-- `projects.complete_lesson`, which holds the writer to a seat on a cohort that follows the lesson.
-- Un-ticking clears the instant rather than deleting the row (root CLAUDE.md §5).
CREATE TABLE projects.lesson_progress (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	lesson_id uuid NOT NULL,
	user_id uuid NOT NULL,
	completed_at timestamp with time zone,
	updated_at timestamp with time zone NOT NULL DEFAULT now(),

	CONSTRAINT lesson_progress_pkey PRIMARY KEY (id),
	CONSTRAINT lesson_progress_lesson_fkey FOREIGN KEY (lesson_id) REFERENCES projects.curriculum_lessons(id),
	CONSTRAINT lesson_progress_user_fkey FOREIGN KEY (user_id) REFERENCES org.users_public(user_id),
	CONSTRAINT uq_lesson_progress UNIQUE (lesson_id, user_id)
);
-- #endregion


-- #region Cohort waitlists (Decisions #424, #455)
-- One place per buyer per group-session listing. Written only by the definers in 00001155 §15
-- (join_waitlist, fn_waitlist_dispatch, fn_confirm_seat): a client never writes its status or its
-- place in the queue.
CREATE TABLE projects.waitlists (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	service_blueprint_id uuid NOT NULL,
	user_id uuid NOT NULL,
	status projects.waitlist_status NOT NULL DEFAULT 'waiting'::projects.waitlist_status,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	-- The place in the listing's queue, first in, first out by (queued_at, id). Set on joining and again
	-- on rejoining after an expired invite, so a rejoin goes to the back.
	queued_at timestamp with time zone NOT NULL DEFAULT now(),
	-- The invite: the cohort it seats into, the seat hold that keeps its seat, and when it went out and
	-- lapses (waitlist_invite_hold_hours after it went out). Kept once the invite ends, as its record,
	-- until a rejoin starts a fresh place.
	cohort_id uuid,
	hold_id uuid,
	invited_at timestamp with time zone,
	invite_expires_at timestamp with time zone,
	-- When the place reached `converted` (a seat was bought) or `expired` (an invite lapsed unused).
	resolved_at timestamp with time zone,

	CONSTRAINT waitlists_pkey PRIMARY KEY (id),
	CONSTRAINT waitlists_service_blueprint_id_fkey FOREIGN KEY (service_blueprint_id) REFERENCES marketplace.service_blueprints(id),
	CONSTRAINT waitlists_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public(user_id),
	CONSTRAINT waitlists_cohort_id_fkey FOREIGN KEY (cohort_id) REFERENCES projects.cohorts(id),
	CONSTRAINT waitlists_hold_id_fkey FOREIGN KEY (hold_id) REFERENCES projects.cohort_seat_holds(id),
	CONSTRAINT waitlists_unique_user UNIQUE (service_blueprint_id, user_id),
	CONSTRAINT ck_waitlists_invite CHECK (
		status <> 'invited'::projects.waitlist_status
		OR (cohort_id IS NOT NULL AND hold_id IS NOT NULL AND invited_at IS NOT NULL AND invite_expires_at IS NOT NULL)
	),
	CONSTRAINT ck_waitlists_resolved CHECK (
		(status IN ('converted'::projects.waitlist_status, 'expired'::projects.waitlist_status)) = (resolved_at IS NOT NULL)
	)
);
-- #endregion

-- #region Stage invite links (Decision #145)
-- A shareable link that lets anyone signed in ASK to join one stage. Holding it grants nothing:
-- redeeming it (`projects.redeem_invite_link`) files a pending application on the stage, which the
-- project's owner, admins and managers answer from the Members tab's Requests section like any other
-- request — so a leaked link costs a queue of requests, never a seat, a ticket or escrow.
--
-- At most ONE active link per stage (`uq_stage_invite_links_active`, 00004003). Resetting a link
-- revokes the active row and mints a new one, so an old URL stops working the moment it is replaced;
-- nothing is deleted (root CLAUDE.md §5), and every application a link produced keeps naming it.
CREATE TABLE projects.stage_invite_links (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  project_stage_id uuid NOT NULL,

-- The capability, minted server-side from 18 random bytes as unpadded base64url (24 characters).
-- UNIQUE because it is the lookup key on the redeem path.
token text NOT NULL UNIQUE,

  status text NOT NULL DEFAULT 'active'::text,
  created_by uuid NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),

-- The audit half of status = 'revoked': when the link stopped working, and who turned it off.
revoked_at timestamp with time zone,
revoked_by uuid,

  CONSTRAINT stage_invite_links_pkey PRIMARY KEY (id),
  CONSTRAINT stage_invite_links_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects(id) ON DELETE CASCADE,
  CONSTRAINT stage_invite_links_project_stage_id_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages(id) ON DELETE CASCADE,
  CONSTRAINT stage_invite_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES org.users_public(user_id),
  CONSTRAINT stage_invite_links_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES org.users_public(user_id),
  CONSTRAINT stage_invite_links_status_check CHECK (status IN ('active', 'revoked')),
  CONSTRAINT ck_stage_invite_links_revoked CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  CONSTRAINT ck_stage_invite_links_token CHECK (token ~ '^[A-Za-z0-9_-]{24}$')
);
-- #endregion

CREATE TABLE projects.project_applications (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    project_id uuid NOT NULL,
    applicant_user_id uuid NOT NULL,
    applicant_type text NOT NULL,
    applicant_profile_id uuid NOT NULL,
    message text,
    -- Screening (Decision #779): the project's questions as they stood when this application was made,
    -- and the applicant's answers keyed by question id. A later edit of the project's questions never
    -- rewrites what was asked. Both empty when the project asked none. Written by
    -- projects.apply_to_project only; a `file` answer's files are shared with the owner by
    -- files.fn_answer_files_trigger and withdrawn with a rejected or withdrawn application.
    screening_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
    screening_answers jsonb NOT NULL DEFAULT '{}'::jsonb,
    status projects.application_status NOT NULL DEFAULT 'pending',
    -- The stage invite link this request arrived through, or NULL for an application from the
    -- listing. Provenance only: a link-borne request is answered exactly like any other.
    invite_link_id uuid,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        updated_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
    -- When the application was answered: rejected, withdrawn or accepted. NULL exactly while it is
    -- `pending` (`ck_project_applications_decided_at`); stamped by projects.tg_stamp_request_decision
    -- (00001895), never by a client. The instant a rejected or withdrawn application's cooling-off
    -- counts from (T&S P2b, projects.fn_cooling_off_projects).
    decided_at timestamptz,
        CONSTRAINT project_applications_pkey PRIMARY KEY (id),
        CONSTRAINT project_applications_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id),
        CONSTRAINT project_applications_user_id_fkey FOREIGN KEY (applicant_user_id) REFERENCES org.users_public (user_id),
        CONSTRAINT project_applications_invite_link_id_fkey FOREIGN KEY (invite_link_id) REFERENCES projects.stage_invite_links (id),
        CONSTRAINT ck_project_applications_decided_at CHECK ((status = 'pending') = (decided_at IS NULL)),
        CONSTRAINT ck_project_applications_screening CHECK (
            jsonb_typeof(screening_questions) = 'array' AND jsonb_typeof(screening_answers) = 'object'
        )
);

CREATE TABLE projects.project_application_targets (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    application_id uuid NOT NULL,
    target_type projects.application_target_type NOT NULL,
    target_id uuid NOT NULL,
    CONSTRAINT project_application_targets_pkey PRIMARY KEY (id),
    CONSTRAINT pat_application_id_fkey FOREIGN KEY (application_id) REFERENCES projects.project_applications (id) ON DELETE CASCADE
);

-- #region Project Lifecycle transition ledger (0119_project_lifecycle.sql)
CREATE TABLE projects.project_status_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    project_id uuid NOT NULL REFERENCES projects.projects (id) ON DELETE CASCADE,
    actor_user_id uuid NOT NULL REFERENCES org.users_public (user_id),
    from_status project_status,
    to_status project_status NOT NULL,
    reason text,
    created_at timestamptz NOT NULL DEFAULT now()
);
-- #endregion

-- #region Stage staffing required-skills (0307_stage_staffing.sql)
CREATE TABLE projects.stage_open_seat_skills (
    seat_id uuid NOT NULL REFERENCES projects.stage_open_seats (id) ON DELETE CASCADE,
    skill_id uuid NOT NULL REFERENCES org.skills (id),
    CONSTRAINT stage_open_seat_skills_pkey PRIMARY KEY (seat_id, skill_id)
);
-- #endregion

-- #region Project-scoped invitations
-- Deliberately NOT org.org_invitations. That table is ORG-scoped: it has no project_id, no
-- project_stage_id, and its check_invitation_target CHECK requires exactly one of team_id /
-- business_id to be NOT NULL — so a project-scoped, stage-targeted invite is not merely absent from
-- it, it is structurally inexpressible in it. The shape below otherwise mirrors that sibling
-- (token / status / target_email) so the two accept paths stay recognisably the same flow.
CREATE TABLE projects.project_invitations (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,

-- The stage the invitee is assigned to on acceptance, or NULL for a whole-project invite. The
-- nullability IS the distinction the roster draws between the two kinds of invitation, which is
-- why there is no separate scope column that could disagree with it.
project_stage_id uuid,

-- The invitee is addressed ONE of two ways, and a CHECK below makes it exactly one. By email, because
-- at invite time they may have no account at all — turning that into a user is what ACCEPTANCE does.
-- Or by identity: a client hiring a seller FROM THEIR PROFILE names a person the platform already
-- knows (Decision #108), and addressing them by email would require the inviter to resolve an
-- address `org.user_emails` deliberately withholds from everyone but its owner.
target_email text,
target_user_id uuid,

-- What the invitation OFFERS — the hire terms the accept path binds the parties to. `message` is the
-- client's intro; `offer_price_cents` is the compensation for the stage this row names, in the
-- PROJECT's currency (a task-priced engagement carries it on its whole-project row, where
-- `project_stage_id` is NULL); `answers` is the client's response to the seller's own `hire_intake`,
-- keyed by field id and validated against it by the fat service (`intakeRefusal`). NULL means the
-- stage's configured rate applies — a caller-stated figure and an absent one are different claims.
message text NOT NULL DEFAULT ''::text,
offer_price_cents bigint,
answers jsonb NOT NULL DEFAULT '{}'::jsonb,

-- A PLACEHOLDER assignment: the seller is attached to an UNPUBLISHED project now and the terms are
-- settled when the client prices and publishes. An attribute of the invitation, never a status —
-- the row stays `pending` and expires like any other (PRODUCT_MANAGEMENT.md §3.5). The fat service
-- derives it (`resolveHireOffer`: any draft, or any unpriced selected stage); it is never trusted
-- from a caller, because a caller who could mark a live project's invitation "placeholder" could
-- invite somebody onto a priced stage while stating no price.
placeholder boolean NOT NULL DEFAULT false,

-- The role held once the invite is accepted. Constrained to the roles the acceptance path can
-- actually grant, so an invitation cannot promise a seat that does not exist.
role text NOT NULL, inviter_user_id uuid NOT NULL,

-- The capability: whoever holds this value can accept. UNIQUE because it is the lookup key on the
-- accept path, and a second row sharing it would make "which invitation is this?" ambiguous at the
-- exact moment access is granted.
token text NOT NULL UNIQUE,

  status text NOT NULL DEFAULT 'pending'::text,

  created_at timestamp with time zone NOT NULL DEFAULT now(),

-- NULL means the invitation does not expire. Expiry is a timestamp rather than a boolean so a
-- reader can tell "expires next Tuesday" from "expired last Tuesday" without a sweep having run;
-- `status = 'expired'` is the sweep's record that it noticed.
expires_at timestamp with time zone,

-- The audit half of status = 'accepted' (nothing here is hard-deleted, root CLAUDE.md §7): the
-- status says what, this says when — and when somebody joined is a question the roster asks.
accepted_at timestamp with time zone,

-- The audit half of status = 'declined' — the invitee's own refusal, which is what the RE-INVITATION
-- COOLDOWN counts from (48 days per (project, invitee); `INVITE_COOLDOWN_DAYS` in
-- `packages/types/projects/hire.ts`, the one implementation). A revoked row is the inviter's act
-- and starts no cooldown; a declined one is the invitee's, so the inviter waits.
declined_at timestamp with time zone,

-- The CLIENT took this record off their Invitations list. An ATTRIBUTE of the record, never a status —
-- the answer underneath is kept exactly as it was. Two paths set it: the client acknowledging a
-- declined or expired record ("Dismiss"), and `projects.remove_project_member` retiring an ACCEPTED
-- record whose member has just been removed — the acceptance stays on the row as history
-- (`accepted_at` is untouched), it simply no longer describes a current member. The decline underneath
-- a dismissed record still starts the re-invitation cooldown: the cooldown read consults `declined_at`
-- and never this column, so a client cannot re-invite a day early by dismissing the refusal. A CHECK
-- below keeps it off an OPEN offer — a pending invitation is cancelled (`revoked`), not dismissed,
-- because hiding a live offer from the one person who can withdraw it is not an acknowledgement.
dismissed_at timestamp with time zone,

-- When the INVITER withdrew the offer (`revoked`), stamped by projects.tg_stamp_request_decision
-- (00001895) and paired with the status by `ck_project_invitations_revoked_at`. The instant a
-- withdrawn invitation's cooling-off counts from (T&S P2b, projects.fn_cooling_off_projects); a
-- declined one counts from `declined_at`, an expired one from `expires_at`.
revoked_at timestamp with time zone,

-- The person at the mailed address said the invitation was not meant for them (PJ-17, Decision #753),
-- from the email's own link (projects.act_on_invitation_mail). An ATTRIBUTE, never a status: the
-- report withdraws a pending offer (`revoked`, so `revoked_at` is stamped too) and is noted on one
-- that had already lapsed or been withdrawn, and the client's Invitations list shows the row as
-- "Wrong address" until they dismiss it. Never set by a client.
wrong_recipient_at timestamp with time zone,

  CONSTRAINT project_invitations_pkey PRIMARY KEY (id),
  CONSTRAINT project_invitations_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects(id) ON DELETE CASCADE,
  CONSTRAINT project_invitations_project_stage_id_fkey FOREIGN KEY (project_stage_id) REFERENCES projects.project_stages(id) ON DELETE CASCADE,
  CONSTRAINT project_invitations_inviter_user_id_fkey FOREIGN KEY (inviter_user_id) REFERENCES org.users_public(user_id),
  CONSTRAINT project_invitations_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES org.users_public(user_id) ON DELETE CASCADE,
  -- Exactly one addressee. Both would be two claims about who may accept; neither is nobody.
  CONSTRAINT ck_project_invitations_addressee CHECK ((target_email IS NOT NULL) <> (target_user_id IS NOT NULL)),
  CONSTRAINT ck_project_invitations_offer_price CHECK (offer_price_cents IS NULL OR offer_price_cents >= 0),
  CONSTRAINT ck_project_invitations_answers_shape CHECK (jsonb_typeof(answers) = 'object'),
  CONSTRAINT project_invitations_role_check CHECK (role IN ('client', 'owner', 'admin', 'manager', 'freelancer', 'member', 'guest')),
  CONSTRAINT project_invitations_status_check CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'revoked')),
  -- An accepted invitation carries its timestamp and an outstanding one does not. Without this the
  -- two halves can disagree, and the row then answers "was this accepted?" differently depending on
  -- which column the reader happens to look at.
  CONSTRAINT ck_project_invitations_accepted_at CHECK ((status = 'accepted') = (accepted_at IS NOT NULL)),
  -- The same pairing for a decline: the cooldown reads `declined_at`, and a declined row with no
  -- instant would be a refusal the cooldown could not count from.
  CONSTRAINT ck_project_invitations_declined_at CHECK ((status = 'declined') = (declined_at IS NOT NULL)),
  -- A dismissal is only ever of a record that is no longer an open offer. Dismissing a pending one
  -- would hide a live invitation from the one person who can withdraw it.
  CONSTRAINT ck_project_invitations_dismissed CHECK (dismissed_at IS NULL OR status <> 'pending'),
  -- A withdrawn invitation carries the instant it was withdrawn, and no other does.
  CONSTRAINT ck_project_invitations_revoked_at CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  -- A wrong-recipient report ends the offer: it sits only on a withdrawn or lapsed record, and only on
  -- one still addressed by email (an account that took the invitation was the right person).
  CONSTRAINT ck_project_invitations_wrong_recipient CHECK (
    wrong_recipient_at IS NULL OR (status IN ('revoked', 'expired') AND target_email IS NOT NULL)
  )
);

-- What still has to reach an invited address that no verified account holds (PROJECTS NO1). Written by
-- `projects.invite_by_email` in the invitation's own transaction, only while the ⚖️ switch
-- `project_invite_mail_enabled` is on, and sent by the service role (`claim_invitation_mail`, then
-- `finish_invitation_mail`). It names the invitation rather than copying its address or token, so the
-- queue holds nothing a reader could use. ONE row per invitation: an invitation is mailed once and
-- never reminded. RLS on with no policy (00002001): only the definer doors read or write it.
CREATE TABLE projects.invitation_mail (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  invitation_id uuid NOT NULL,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  -- A claim's lease. A claim older than five minutes is taken again, so a sender that died mid-send
  -- does not strand the message.
  claimed_at timestamp with time zone,
  sent_at timestamp with time zone,
  -- The provider refused it five times in a row; it is not tried again.
  failed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT invitation_mail_pkey PRIMARY KEY (id),
  CONSTRAINT uq_invitation_mail_invitation UNIQUE (invitation_id),
  CONSTRAINT invitation_mail_invitation_id_fkey FOREIGN KEY (invitation_id) REFERENCES projects.project_invitations(id) ON DELETE CASCADE
);
-- #endregion
-- #region Service instantiations ("Add to Projects" on a Pipeline listing)
-- One row per project `marketplace.instantiate_service_blueprint` minted: the request that made it.
--
-- WHY A TABLE AND NOT TWO MORE COLUMNS ON `projects.projects`. The idempotency key and the buyer's
-- intake answers describe the REQUEST, not the engagement. `source_blueprint_id` already says what a
-- project was copied from; this says who asked, under which client key, with which answers — the
-- three facts a retry and a later reader of the brief need — without widening the hottest table in
-- the schema for a column only one write path ever fills.
--
-- `idempotency_key` is unique PER OWNER, because it is minted by the owner's own client: two buyers
-- whose tabs happened to produce the same key are two requests. A replay of a key returns the project
-- it created (whatever its status since), so a double-press or a retry after an unseen timeout can
-- never leave two identical pipelines in someone's workspace.
--
-- `intake_answers` are the buyer's answers to the listing's own intake (`IntakeAnswersSchema`, keyed
-- by `service_blueprints.intake_fields[].id`), reduced by the function to the ids the listing asks.
-- `brief` is the buyer's own description of what they need, as they wrote it (NULL when none).
-- `currency` is the one the engagement was priced in — always the listing's own (the function refuses
-- any other), recorded so a later reprice of the listing cannot make the history ambiguous.
--
-- Written only by the definer function; the owner reads their own rows (00002011). Never deleted:
-- an archived draft keeps its row, which is what lets a replay of its key still resolve.
CREATE TABLE projects.service_instantiations (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  blueprint_id uuid,
  owner_user_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  intake_answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  brief text,
  currency text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),

  CONSTRAINT service_instantiations_pkey PRIMARY KEY (id),
  CONSTRAINT service_instantiations_project_key UNIQUE (project_id),
  CONSTRAINT service_instantiations_owner_key UNIQUE (owner_user_id, idempotency_key),
  CONSTRAINT service_instantiations_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects(id) ON DELETE CASCADE,
  CONSTRAINT service_instantiations_blueprint_id_fkey FOREIGN KEY (blueprint_id) REFERENCES marketplace.service_blueprints(id) ON DELETE SET NULL,
  CONSTRAINT service_instantiations_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES org.users_public(user_id),
  -- The Zod SSOT's bounds (`InstantiateServiceInputSchema.idempotencyKey`), restated only as the
  -- outer limit no reader could interpret past.
  CONSTRAINT ck_service_instantiations_key CHECK (char_length(idempotency_key) BETWEEN 8 AND 120),
  CONSTRAINT ck_service_instantiations_answers CHECK (jsonb_typeof(intake_answers) = 'object'),
  CONSTRAINT ck_service_instantiations_brief CHECK (brief IS NULL OR char_length(brief) BETWEEN 1 AND 8000),
  CONSTRAINT ck_service_instantiations_currency CHECK (currency ~ '^[A-Z]{3}$')
);
-- #endregion
