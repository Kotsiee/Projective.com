-- ============================================================================
-- 00001130 functions projects stages
-- Consolidated verbatim from: 0007_projects_tables.sql, 0115_ticket_lifecycle_rpcs.sql, 0117_ticket_board_and_finance.sql, 0307_stage_staffing.sql
-- ============================================================================

-- #region Stage lifecycle & structural-variation enforcement

-- Reordering is locked once a stage has been started or claimed; inner ticket sequence is preserved
-- automatically since only project_stages.sort_order changes (ticket rows are untouched).
CREATE OR REPLACE FUNCTION projects.fn_stage_reorder_lock()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.sort_order IS DISTINCT FROM OLD.sort_order THEN
        IF OLD.status NOT IN ('open'::stage_status, 'assigned'::stage_status)
            OR EXISTS (
                SELECT 1 FROM projects.tickets t
                WHERE t.current_stage_id = OLD.id
                    AND t.status <> 'backlog'::ticket_status
            )
            OR EXISTS (
                SELECT 1 FROM projects.stage_assignments sa
                WHERE sa.project_stage_id = OLD.id
            ) THEN
            RAISE EXCEPTION 'Stages that have already been started or claimed cannot be reordered.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- The revision allotment of an engagement instantiated from a blueprint is the SELLER's commitment
-- (Decision #167): copied in at insert, frozen afterwards, so neither the buyer who owns the project nor
-- a later reprice rewrites the terms the purchase was made under. Every creation path — create_project,
-- create_stage, the hire and purchase paths — passes through this one trigger. The source is the
-- blueprint, else its published listing, with the listing page's own fallbacks (`revisionsOf`,
-- live-view.ts): once either term is declared, undeclared free rounds read as 0 and an undeclared price
-- as the stage's ticket price; with neither declared the stage stays unlimited. An owner-authored stage
-- (no blueprint) keeps what its owner set.
CREATE OR REPLACE FUNCTION projects.fn_stage_revision_terms()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_blueprint uuid;
    v_free integer;
    v_price bigint;
BEGIN
    SELECT p.source_blueprint_id INTO v_blueprint FROM projects.projects p WHERE p.id = NEW.project_id;
    IF v_blueprint IS NULL THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        NEW.file_revisions_allowed := OLD.file_revisions_allowed;
        NEW.extra_revision_price_cents := OLD.extra_revision_price_cents;
        RETURN NEW;
    END IF;

    SELECT COALESCE(b.free_revisions, l.free_revisions),
           COALESCE(b.extra_revision_price_cents, l.extra_revision_price_cents)
      INTO v_free, v_price
      FROM marketplace.service_blueprints b
      LEFT JOIN LATERAL (
          SELECT cl.free_revisions, cl.extra_revision_price_cents
            FROM catalogue.listings cl
           WHERE cl.service_blueprint_id = b.id AND cl.status = 'published'
           ORDER BY cl.updated_at DESC
           LIMIT 1
      ) l ON true
     WHERE b.id = v_blueprint;

    IF v_free IS NULL AND v_price IS NULL THEN
        NEW.file_revisions_allowed := NULL;
        NEW.extra_revision_price_cents := NULL;
    ELSE
        NEW.file_revisions_allowed := COALESCE(v_free, 0);
        NEW.extra_revision_price_cents := COALESCE(v_price, NEW.unit_price_cents);
    END IF;
    RETURN NEW;
END;
$$;

-- Deleting a stage scrubs the stage id from any other ticket that lists it as a required prerequisite,
-- and re-points every sibling stage that waited on it
-- (audit C4) at what the deleted stage itself waited for, so a chain closes over the gap. A dependant
-- left with nothing to wait for starts with the project: `ck_project_stages_dependency_trigger` admits
-- no waiting stage without a predecessor (Decision #593). The last step is what lets a direct DELETE of
-- a depended-on stage succeed rather than fail on `project_stages_start_dependency_stage_id_fkey`, and
-- it is the one place `delete_stage` and `sanitize_single_room_topology` rely on for it.
--
-- It moves no money and strands no ticket (audit X16, S5; PM-WP4b). Only a stage nothing has happened to
-- is deleted (projects.fn_stage_has_history, #163's predicate): such a stage holds no ticket and no
-- escrow, so there is nothing to settle. A DELETE of any other stage is refused for EVERY role, the table
-- owner included: delete_stage ARCHIVES it, settling each ticket on it first. The seeds load with
-- session_replication_role = replica, where no trigger fires. projects.delete_project (Decision #779)
-- is the one exception: inside it a stage no escrow row names is deleted whatever its history.
CREATE OR REPLACE FUNCTION projects.fn_stage_delete_cascade()
RETURNS TRIGGER AS $$
BEGIN
    IF projects.fn_stage_has_history(OLD.id)
       AND NOT (projects.fn_project_being_deleted(OLD.project_id)
                AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.project_stage_id = OLD.id)) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'This stage has work or money on it, so it is not deleted: archive it instead (delete_stage).',
            DETAIL = jsonb_build_object('reason', 'has_history', 'stage_id', OLD.id)::text;
    END IF;

    UPDATE projects.tickets t
    SET required_stages = COALESCE((
            SELECT jsonb_agg(elem)
            FROM jsonb_array_elements(t.required_stages) elem
            WHERE elem->>'stage_id' <> OLD.id::text
        ), '[]'::jsonb)
    WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(t.required_stages) e
        WHERE e->>'stage_id' = OLD.id::text
    );

    UPDATE projects.project_stages ps
    SET start_dependency_stage_id = OLD.start_dependency_stage_id,
        start_trigger_type = CASE
            WHEN OLD.start_dependency_stage_id IS NULL
                AND ps.start_trigger_type = 'dependent_on_stage'::start_trigger_type
            THEN 'on_project_start'::start_trigger_type
            ELSE ps.start_trigger_type
        END
    WHERE ps.start_dependency_stage_id = OLD.id;

    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, auth;

-- A stage's dependency stays inside its project and never closes a loop (audit C1, C2; Decision #593).
-- `project_stages_start_dependency_stage_id_fkey` names the table, not the project, so it admits
-- another project's stage, and nothing refused A -> B -> A however it was written: `create_project`'s
-- payload, a direct UPDATE under the stages FOR ALL policy, or two setup saves that each look harmless
-- alone. Every stored edge counts whatever the stage's `start_trigger_type`, so no edge a later write
-- re-activates can loop. The walk follows the edges upstream from the new predecessor; UNION, not UNION
-- ALL, is what makes it terminate even over a cycle stored before this guard existed. The per-project
-- transaction lock comes first, so two transactions adding opposite edges cannot both pass: the second
-- waits for the first to commit, and its walk (each statement takes a fresh snapshot under READ
-- COMMITTED) sees the first one's edge. A stage moved to another project cannot take its dependants'
-- edges with it. DEFINER, so the walk sees every stage of the project whatever the caller may read;
-- the trigger (`trg_guard_stage_dependency`, 00001850) binds every path, definers included. 23514, with
-- the refusal's code as DETAIL for the service: `dependency_foreign` or `dependency_cycle`.
CREATE OR REPLACE FUNCTION projects.fn_guard_stage_dependency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.project_id IS DISTINCT FROM OLD.project_id
        AND EXISTS (
            SELECT 1 FROM projects.project_stages ps
             WHERE ps.start_dependency_stage_id = NEW.id
               AND ps.project_id IS DISTINCT FROM NEW.project_id
        ) THEN
        RAISE EXCEPTION 'That stage is not part of this project.'
            USING ERRCODE = 'check_violation', DETAIL = 'dependency_foreign';
    END IF;

    IF NEW.start_dependency_stage_id IS NULL THEN
        RETURN NEW;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('stage_deps:' || NEW.project_id::text));

    IF NEW.start_dependency_stage_id = NEW.id THEN
        RAISE EXCEPTION 'A stage cannot wait for itself, directly or through another stage.'
            USING ERRCODE = 'check_violation', DETAIL = 'dependency_cycle';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM projects.project_stages ps
         WHERE ps.id = NEW.start_dependency_stage_id AND ps.project_id = NEW.project_id
    ) THEN
        RAISE EXCEPTION 'That stage is not part of this project.'
            USING ERRCODE = 'check_violation', DETAIL = 'dependency_foreign';
    END IF;

    IF EXISTS (
        WITH RECURSIVE upstream (stage_id) AS (
            SELECT NEW.start_dependency_stage_id
            UNION
            SELECT ps.start_dependency_stage_id
              FROM projects.project_stages ps
              JOIN upstream u ON ps.id = u.stage_id
             WHERE ps.start_dependency_stage_id IS NOT NULL
        )
        SELECT 1 FROM upstream WHERE upstream.stage_id = NEW.id
    ) THEN
        RAISE EXCEPTION 'A stage cannot wait for itself, directly or through another stage.'
            USING ERRCODE = 'check_violation', DETAIL = 'dependency_cycle';
    END IF;

    RETURN NEW;
END;
$$;

-- Structural project variations: enforce the ticket/stage cardinality caps at write time.
CREATE OR REPLACE FUNCTION projects.fn_enforce_structure_variation()
RETURNS TRIGGER AS $$
DECLARE
    v_variation projects.structure_variation;
    v_ticket_count integer;
    v_stage_count integer;
BEGIN
    SELECT structure_variation INTO v_variation
    FROM projects.projects WHERE id = NEW.project_id;

    IF v_variation IS NULL OR v_variation = 'standard'::projects.structure_variation THEN
        RETURN NEW;
    END IF;

    SELECT count(*) INTO v_ticket_count FROM projects.tickets WHERE project_id = NEW.project_id;
    -- An archived stage (sanitize_single_room_topology) no longer occupies the engagement's shape.
    SELECT count(*) INTO v_stage_count FROM projects.project_stages
    WHERE project_id = NEW.project_id AND archived_at IS NULL;

    IF TG_OP = 'INSERT' AND TG_TABLE_NAME = 'tickets' THEN
        v_ticket_count := v_ticket_count + 1;
    ELSIF TG_OP = 'INSERT' AND TG_TABLE_NAME = 'project_stages' THEN
        v_stage_count := v_stage_count + 1;
    END IF;

    IF v_variation = 'one_off'::projects.structure_variation AND v_ticket_count > 1 THEN
        RAISE EXCEPTION 'One-off projects are limited to a single ticket.';
    ELSIF v_variation = 'single_task'::projects.structure_variation
        AND (v_stage_count > 1 OR v_ticket_count > 1) THEN
        RAISE EXCEPTION 'Single-task projects are limited to exactly one stage and one ticket.';
    ELSIF v_variation = 'single_stage'::projects.structure_variation AND v_stage_count > 1 THEN
        RAISE EXCEPTION 'Single-stage pipelines are limited to exactly one lifecycle stage.';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- The same caps, held when the SHAPE changes rather than when a row is added (audit F2, DL S6). A
-- project switched to `single_task` while it still has two tickets would otherwise keep them, and
-- the invariant would hold at insert only. A DEFERRED constraint trigger, judged at commit, because
-- the setup save switches the shape first and retires the extra stages after it in the same
-- transaction (`sanitize_single_room_topology`, through `projects.apply_write_batch`): the rule is
-- about the state the save leaves, not the one it passes through. Tickets are never trimmed, so a
-- switch the remaining tickets would break is refused.
CREATE OR REPLACE FUNCTION projects.fn_enforce_structure_variation_switch()
RETURNS TRIGGER AS $$
DECLARE
    v_variation projects.structure_variation;
    v_ticket_count integer;
    v_stage_count integer;
BEGIN
    -- Re-read at commit: the row may have been switched again later in the same transaction.
    SELECT p.structure_variation INTO v_variation FROM projects.projects p WHERE p.id = NEW.id;
    IF v_variation IS NULL OR v_variation = 'standard'::projects.structure_variation THEN
        RETURN NULL;
    END IF;

    SELECT count(*) INTO v_ticket_count FROM projects.tickets t WHERE t.project_id = NEW.id;
    SELECT count(*) INTO v_stage_count FROM projects.project_stages ps
    WHERE ps.project_id = NEW.id AND ps.archived_at IS NULL;

    IF v_variation = 'one_off'::projects.structure_variation AND v_ticket_count > 1 THEN
        RAISE EXCEPTION 'One-off projects are limited to a single ticket.'
            USING ERRCODE = 'check_violation';
    ELSIF v_variation = 'single_task'::projects.structure_variation
        AND (v_stage_count > 1 OR v_ticket_count > 1) THEN
        RAISE EXCEPTION 'Single-task projects are limited to exactly one stage and one ticket.'
            USING ERRCODE = 'check_violation';
    ELSIF v_variation = 'single_stage'::projects.structure_variation AND v_stage_count > 1 THEN
        RAISE EXCEPTION 'Single-stage pipelines are limited to exactly one lifecycle stage.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects;

-- Post-onboarding shape lock (Decision #89 backstop): `format` and `structure_variation` freeze
-- project-wide once any seat was genuinely taken. "Taken" is the same deny-list as
-- `ONBOARDED_ASSIGNMENT_EXCLUDED` in packages/types/projects/setup.ts — only `declined` and
-- `pending_funding` leave the shape open.
CREATE OR REPLACE FUNCTION projects.fn_project_shape_lock()
RETURNS TRIGGER AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE ps.project_id = NEW.id
            AND sa.status NOT IN ('declined', 'pending_funding')
    ) THEN
        RAISE EXCEPTION 'Project type cannot be modified after freelancers have been onboarded.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects;

-- Post-onboarding price lock, the money half of the shape lock above (PRODUCT_SPEC §Post-Onboarding
-- Immutability). The setup service asks `lockedStagePriceIds` / `projectPriceLocked`
-- (packages/types/projects/setup.ts) first; these are the backstop for every other write path, on the
-- same deny-list. A staged run freezes each stage's ticket price as that stage is staffed. A flat
-- engagement (`single_task`, `single_stage`) is one price hired against project-wide, so it freezes at
-- the first onboarding anywhere on it — on its stage rows and, for a Task, on the project budget its
-- price lives in.
CREATE OR REPLACE FUNCTION projects.fn_stage_price_lock()
RETURNS TRIGGER AS $$
DECLARE
    v_flat boolean;
BEGIN
    SELECT p.structure_variation IN ('single_task', 'single_stage') INTO v_flat
    FROM projects.projects p WHERE p.id = OLD.project_id;

    IF EXISTS (
        SELECT 1
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE ps.project_id = OLD.project_id
            AND (ps.id = OLD.id OR v_flat)
            AND sa.status NOT IN ('declined', 'pending_funding')
    ) THEN
        RAISE EXCEPTION '%', CASE WHEN v_flat
                THEN 'Ticket price is locked — a freelancer has been onboarded onto this project.'
                ELSE 'Ticket price is locked — a freelancer has been onboarded onto this stage.' END
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects;

-- A stage's stored status is the money doors' settlement record (PM-S3; audit X19, DL S3): fund_stage
-- opens the work, the hire doors mark a staffed stage `assigned`, approve_stage (through
-- fn_settle_stage) and complete_project write `paid`, and the Fair Exit and the project cancel write
-- `cancelled`. Every one of them is a SECURITY DEFINER door. What a stage SAYS it is derives from its
-- work (projects.fn_stage_display_status), so no direct statement may write the column: the stages FOR
-- ALL policy keeps every other column, and a client's statement (a PostgREST role, `anon` or
-- `authenticated`, fn_ticket_immutability_guard's idiom) may neither change a stage's status nor insert
-- one born past `open`. INVOKER on purpose: inside a definer door `current_user` is its owner, so the
-- doors pass. `submitted`, `approved` and `revisions` stay in the enum, reserved: nothing writes them.
CREATE OR REPLACE FUNCTION projects.fn_guard_stage_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
        IF TG_OP = 'INSERT' AND NEW.status IS DISTINCT FROM 'open'::public.stage_status THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A new stage starts open; its status is kept by the doors that fund, settle and '
                    || 'cancel it.';
        ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A stage''s status is kept by the doors that fund, settle and cancel it, and '
                    || 'cannot be written directly.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- Only a Task prices on the project row; on a milestone run `budget_amount_cents` is the rolled-up sum
-- of stage fees the service rewrites, so locking it there would fight the derivation.
CREATE OR REPLACE FUNCTION projects.fn_project_price_lock()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD.structure_variation = 'single_task' AND EXISTS (
        SELECT 1
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE ps.project_id = OLD.id
            AND sa.status NOT IN ('declined', 'pending_funding')
    ) THEN
        RAISE EXCEPTION 'Ticket price is locked — a freelancer has been onboarded onto this project.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects;

-- The seat half of the three locks above (audit X8). Each of them asks "has a seat been taken?" over
-- `stage_assignments`, which only its definer doors write (no client role may, since ST5). Without
-- this, a door flipping a taken seat to `declined` or `pending_funding`, re-pointing it at another
-- stage or another person, or deleting it would lift the shape and price locks.
-- A taken seat therefore only moves forward through the taken states (`assigned` → `accepted` →
-- `completed` / `released` / `cancelled`) and is never deleted; a seat that was never taken
-- (`declined`, `pending_funding`) stays free to change. No caller is exempt: no RPC un-takes a seat.
CREATE OR REPLACE FUNCTION projects.fn_stage_assignment_lock_guard()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD.status IN ('declined', 'pending_funding') THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'A seat a freelancer has taken cannot be deleted; release it instead.'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.status IN ('declined', 'pending_funding') THEN
        RAISE EXCEPTION 'A seat a freelancer has taken cannot be returned to %.', NEW.status
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.project_stage_id IS DISTINCT FROM OLD.project_stage_id
        OR NEW.assignee_type IS DISTINCT FROM OLD.assignee_type
        OR NEW.freelancer_profile_id IS DISTINCT FROM OLD.freelancer_profile_id
        OR NEW.team_id IS DISTINCT FROM OLD.team_id THEN
        RAISE EXCEPTION 'A seat a freelancer has taken stays on its stage and with its holder.'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, projects;

-- Does this person hold a live seat on this stage — their own, or an accepted team's they are an
-- active member of? A released, completed or unfunded seat is not one. The roster rule behind both
-- the self-claim and the owner's pin (PRODUCT_SPEC §The Claim-and-Commit Protocol).
CREATE OR REPLACE FUNCTION projects.fn_holds_live_seat(p_stage_id uuid, p_user_id uuid)
RETURNS boolean AS $$
    SELECT p_stage_id IS NOT NULL AND p_user_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
        WHERE sa.project_stage_id = p_stage_id
          AND sa.status IN ('assigned', 'accepted')
          AND ((sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_user_id)
            OR (sa.assignee_type = 'team' AND sa.team_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM org.team_members tm
                WHERE tm.team_id = sa.team_id AND tm.user_id = p_user_id AND tm.status = 'active')))
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

-- Ownership guard. Review authority (projects.can_review_project) may update the project row, but
-- who owns the engagement and which business pays for it are the OWNER's to change — a business
-- member re-pointing `client_business_id` would otherwise grant themselves the authority they used.
-- A session with no user (the service role, seeds) is not a reviewer and passes through.
-- Re-pointing the project at a business bills it to that business, which is create_project's
-- `manage_projects` gate (BB2) — the owner must hold it there too, or the gate is one PATCH away.
-- DEFINER so it can ask org.fn_member_can, which no client role may call.
CREATE OR REPLACE FUNCTION projects.fn_guard_project_ownership()
RETURNS TRIGGER AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM OLD.owner_user_id THEN
        RAISE EXCEPTION 'Only the project owner may change who owns or pays for the project.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF auth.uid() IS NOT NULL
        AND NEW.client_business_id IS NOT NULL
        AND NEW.client_business_id IS DISTINCT FROM OLD.client_business_id
        AND NOT org.fn_member_can('business', NEW.client_business_id, 'manage_projects') THEN
        RAISE EXCEPTION 'missing_permission: manage_projects'
            USING ERRCODE = 'PK403',
                  HINT = 'Ask the business owner or an admin for the "manage_projects" permission.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ---------------------------------------------------------------------------------------------
-- projects.create_stage(p_project_id, p_name, p_description, p_description_text, p_unit_price_cents,
--                       p_payload)
-- Appends a stage to a project and provisions its room in the same transaction.
--
-- The channel call is not a convenience. `comms.get_stage_channels` provisions a stage's rooms
-- LAZILY, on first open, and the channel tree the app renders is built from the channels that
-- already exist — so a stage created without one is a stage nobody can see or navigate to. Opening
-- the General room here is what makes a newly-created stage reachable the moment it exists.
--
-- SECURITY DEFINER because it writes through `comms.project_channels`, whose RLS the caller does not
-- otherwise satisfy; the ownership check below is therefore the ONLY thing standing between a signed
-- in caller and somebody else's pipeline, and it is deliberately the first thing the body does.
--
-- WHY `p_payload` AND NOT TEN MORE NAMED PARAMETERS. A stage now carries a dozen configurable
-- fields — its task template, skills, seat cap, parallelism, NDA override, file policy, timing and
-- CREATE category (`create_category`, the board's Create stage popover, Decision #416) — and every
-- one added as a named argument is another signature this function can never again be
-- changed without. One jsonb bag keeps the signature stable while the stage grows, and it is the
-- SAME shape `projects.create_project` already reads a stage out of, so the create path and the
-- add-a-stage path cannot come to disagree about what a field is called. Everything in it is
-- optional; a caller that sends `{}` gets exactly the stage the five-argument form used to build.
--
-- The explicit arguments are kept rather than folded into the bag because they are the ones every
-- caller supplies, and because collapsing them would silently change what a five-argument call means.
-- Where both carry a value the explicit argument wins — it is the more specific statement.
--
-- Adding a defaulted parameter changes the signature, and Postgres will not `CREATE OR REPLACE`
-- across one, so this is DROP + CREATE. The old five-argument form is dropped by name; every
-- existing five-argument call still resolves against the new function, because `p_payload` defaults.
-- ---------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS projects.create_stage (uuid, text, jsonb, text, bigint);

CREATE FUNCTION projects.create_stage(
  p_project_id       uuid,
  p_name             text,
  p_description      jsonb DEFAULT '{}'::jsonb,
  p_description_text text DEFAULT '',
  p_unit_price_cents bigint DEFAULT NULL,
  p_payload          jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, auth
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_stage uuid;
  v_order integer;
  -- Resolved ONCE, because the stage row and its channel must be given the same name. Passing the raw
  -- argument to the channel meant an empty or blank name produced a stage called "Untitled stage" and
  -- a room called "" -- one thing under two names, in the two places a reader looks for it.
  v_name  text;
  v_bag   jsonb := COALESCE(p_payload, '{}'::jsonb);
  v_dependency uuid;
  v_trigger start_trigger_type;
  v_ip_override ip_option_mode;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to add a stage.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF jsonb_typeof(v_bag) <> 'object' THEN
    RAISE EXCEPTION 'Stage settings must be an object.' USING ERRCODE = '22023';
  END IF;

  v_name := COALESCE(NULLIF(btrim(p_name), ''), NULLIF(btrim(COALESCE(v_bag->>'name', '')), ''), 'Untitled stage');

  -- Who authors a stage (Decision #421). A client-architected project takes them from review
  -- authority: the owner, or an active member of the paying client business. A service the client
  -- bought (`source_blueprint_id` set) is the seller's template, so only a freelancer holding a live
  -- seat on one of its stages adds one, and its client never does.
  IF EXISTS (
    SELECT 1 FROM projects.projects p
    WHERE p.id = p_project_id AND p.source_blueprint_id IS NOT NULL
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM projects.project_stages ps
      WHERE ps.project_id = p_project_id AND projects.fn_holds_live_seat(ps.id, v_actor)
    ) THEN
      RAISE EXCEPTION 'This project runs on a freelancer''s service, so its stages are added by the freelancer working it.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NOT projects.can_review_project(p_project_id) THEN
    RAISE EXCEPTION 'Only the project owner or its client business may add a stage.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- A dependency has to be a stage of THIS project. Without the check a caller could point the new
  -- stage at a stage id from somebody else's pipeline: the FK is satisfied (it names the table, not
  -- the project), the schedule then reads a start trigger it cannot resolve, and the reference
  -- discloses that the foreign stage exists. `projects.fn_guard_stage_dependency` refuses the same row
  -- on every other path; this check answers first, in the same words and with the same DETAIL.
  v_dependency := NULLIF(v_bag->>'start_dependency_stage_id', '')::uuid;
  IF v_dependency IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM projects.project_stages ps
    WHERE ps.id = v_dependency AND ps.project_id = p_project_id
  ) THEN
    RAISE EXCEPTION 'That stage is not part of this project.'
      USING ERRCODE = 'check_violation', DETAIL = 'dependency_foreign';
  END IF;

  -- "The stage above" is stored as that stage's id (Decision #593, #344 (d) Option A): a new stage is
  -- appended, so a sequential one left without a predecessor waits for the last live stage, and the
  -- first stage of a project, with nothing above it, starts with the project.
  v_trigger := COALESCE(NULLIF(v_bag->>'start_trigger_type', '')::start_trigger_type, 'on_project_start'::start_trigger_type);
  IF v_trigger = 'dependent_on_stage'::start_trigger_type AND v_dependency IS NULL THEN
    SELECT ps.id INTO v_dependency
    FROM projects.project_stages ps
    WHERE ps.project_id = p_project_id AND ps.archived_at IS NULL
    ORDER BY ps.sort_order DESC
    LIMIT 1;
    IF v_dependency IS NULL THEN
      v_trigger := 'on_project_start'::start_trigger_type;
    END IF;
  END IF;

  v_ip_override := NULLIF(v_bag->>'ip_ownership_override', '')::ip_option_mode;

  -- Append. COALESCE covers the first stage, where MAX over an empty set is NULL and a bare +1 would
  -- make the whole expression NULL against a NOT NULL column.
  SELECT COALESCE(MAX(ps.sort_order) + 1, 0) INTO v_order
  FROM projects.project_stages ps
  WHERE ps.project_id = p_project_id;

  -- Every cast out of the bag goes through NULLIF, and every list through
  -- `projects.fn_payload_text_array`, for the reason spelled out on `projects.create_project`: this
  -- function keeps the default PUBLIC EXECUTE grant, so its arguments are caller-controlled and an
  -- empty string reaching an enum or numeric cast is a 22P02 crash rather than a refusal.
  INSERT INTO projects.project_stages (
    project_id, name, description, description_text, sort_order,
    unit_price_cents, milestone,
    file_upload_required, default_tasks, skills,
    seat_limit, parallel, nda_override,
    allowed_file_categories, allowed_file_extensions,
    start_trigger_type, fixed_start_date, start_dependency_stage_id, start_dependency_lag_days,
    hire_trigger_active, file_revisions_allowed,
    file_duration_mode, file_duration_days, file_due_date,
    ip_ownership_override, ip_mode, create_category
  )
  VALUES (
    p_project_id,
    v_name,
    COALESCE(p_description, v_bag->'description', '{}'::jsonb),
    COALESCE(NULLIF(p_description_text, ''), v_bag->>'description_text', ''),
    v_order,
    COALESCE(p_unit_price_cents, NULLIF(v_bag->>'unit_price_cents', '')::bigint),
    COALESCE(v_bag->>'milestone', ''),
    COALESCE(NULLIF(v_bag->>'file_upload_required', '')::boolean, true),
    CASE
      WHEN jsonb_typeof(v_bag->'default_tasks') = 'array' THEN v_bag->'default_tasks'
      ELSE '[]'::jsonb
    END,
    projects.fn_payload_text_array(v_bag->'skills'),
    -- Absent means the column default; an explicit null means Unlimited, which is a decision.
    CASE
      WHEN v_bag ? 'seat_limit' THEN NULLIF(v_bag->>'seat_limit', '')::integer
      ELSE 3
    END,
    COALESCE(NULLIF(v_bag->>'parallel', '')::boolean, false),
    COALESCE(NULLIF(v_bag->>'nda_override', '')::boolean, false),
    NULLIF(projects.fn_payload_text_array(v_bag->'allowed_file_categories'), '{}'::text[])::files.file_category[],
    projects.fn_payload_text_array(v_bag->'allowed_file_extensions'),
    v_trigger,
    NULLIF(v_bag->>'fixed_start_date', '')::timestamptz,
    v_dependency,
    COALESCE(NULLIF(v_bag->>'start_dependency_lag_days', '')::integer, 0),
    COALESCE(NULLIF(v_bag->>'hire_trigger_active', '')::boolean, true),
    -- NULL = unlimited free rounds; on a blueprint engagement fn_stage_revision_terms overwrites it.
    NULLIF(v_bag->>'file_revisions_allowed', '')::integer,
    NULLIF(v_bag->>'file_duration_mode', ''),
    NULLIF(v_bag->>'file_duration_days', '')::integer,
    NULLIF(v_bag->>'file_due_date', '')::timestamptz,
    v_ip_override,
    COALESCE(NULLIF(v_bag->>'ip_mode', '')::ip_option_mode, v_ip_override, 'exclusive_transfer'::ip_option_mode),
    -- A label of the work, never a weight on it (Decision #338, ruling P4). Absent leaves it untyped.
    NULLIF(v_bag->>'create_category', '')::org.create_category
  )
  RETURNING id INTO v_stage;

  -- The room is opened for the STAGE, not for its author, who was authorised above and may hold no
  -- seat on the stage they just added — a freelancer on a service (Decision #421) is seated only by
  -- an accepted invitation or application. comms.get_or_create_project_channel checks its caller's
  -- access to the room, which that freelancer does not have yet, so the row is written here.
  INSERT INTO comms.project_channels (project_id, stage_id, name, visibility)
  VALUES (p_project_id, v_stage, v_name, 'stage_all');

  -- A seller-owned service (Decision #427) seats its provider on every stage of it — the owner's
  -- freelancer seat, or the owning team's — so a stage added to it is staffed like the ones the
  -- listing brought, and its tickets are claimable by the people the client bought from.
  INSERT INTO projects.stage_assignments (
    project_stage_id, assignee_type, freelancer_profile_id, team_id, assigned_by, is_client_managed, status
  )
  SELECT v_stage,
         CASE WHEN p.owner_team_id IS NULL THEN 'freelancer' ELSE 'team' END::assignment_type,
         CASE WHEN p.owner_team_id IS NULL THEN p.owner_user_id END,
         p.owner_team_id, p.owner_user_id, false, 'accepted'
    FROM projects.projects p
   WHERE p.id = p_project_id AND p.client_user_id IS NOT NULL;
  IF FOUND THEN
    UPDATE projects.project_stages SET status = 'assigned'::stage_status WHERE id = v_stage;
  END IF;

  RETURN v_stage;
END;
$$;

COMMENT ON FUNCTION projects.create_stage (uuid, text, jsonb, text, bigint, jsonb) IS
'Appends a stage to a project and opens its General channel, so the new stage is immediately visible in the channel tree. A client project takes stages from its review authority; a service (source_blueprint_id set) only from a freelancer holding a live seat on it (Decision #421). p_payload carries the stage''s optional settings (tasks, skills, seat cap, parallelism, NDA override, file policy, timing, IP terms, CREATE category) in the same shape projects.create_project reads a stage from. Returns the new stage id.';

-- ---------------------------------------------------------------------------------------------
-- projects.delete_stage(p_project_id, p_stage_id) -> { outcome, tickets_closed, refunded_cents, … }
-- The setup form's Remove (Decision #338 P2 (b); PROJECTS ST2, Decision #553; PM-WP4b). A stage nobody
-- has claimed, funded or submitted against is hard-deleted (`deleted`). Every other stage is ARCHIVED
-- (`archived`, projects.fn_archive_stage): each ticket on it settles as a deleted ticket does —
-- refunded before work started, ended under its own Fair Exit at its floor after — and closes cancelled
-- and archived, never in progress with no stage (S5). projects.fn_stage_has_history is asked first, so
-- the branch is the door's own, whatever the client offered.
--
-- A pristine stage holds no ticket, no escrow and no room with history, so what goes with it is its
-- own definition: its empty rooms, its staffing roles and budget rules, and the start dependency of
-- any sibling that waited for it. The same steps sanitize_single_room_topology takes for a stage
-- with no history.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.delete_stage(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb AS $$
DECLARE
  v_room uuid;
BEGIN
  -- Review authority (the owner, or an active member of the paying client business), or a service's
  -- seller (can_edit_project_details), rather than has_project_access: an assigned freelancer reads
  -- the pipeline and must never be able to delete it.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to delete a stage.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT projects.can_edit_project_details(p_project_id) THEN
    RAISE EXCEPTION 'Only the side that configures this project may delete a stage.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- The stage must belong to the project named. Without this the ownership check above proves only
  -- that the caller owns SOME project, and a stage id from another one would still be deleted.
  IF NOT EXISTS (
    SELECT 1 FROM projects.project_stages ps
    WHERE ps.id = p_stage_id AND ps.project_id = p_project_id
  ) THEN
    RAISE EXCEPTION 'Stage % does not belong to project %.', p_stage_id, p_project_id
      USING ERRCODE = 'check_violation';
  END IF;

  IF projects.fn_stage_has_history(p_stage_id) THEN
    RETURN projects.fn_archive_stage(p_project_id, p_stage_id);
  END IF;

  FOR v_room IN SELECT c.id FROM comms.project_channels c WHERE c.stage_id = p_stage_id LOOP
    DELETE FROM comms.project_channel_participants WHERE channel_id = v_room;
    DELETE FROM comms.project_channels WHERE id = v_room;
  END LOOP;
  DELETE FROM projects.stage_staffing_roles WHERE project_stage_id = p_stage_id;
  DELETE FROM projects.stage_budget_rules WHERE project_stage_id = p_stage_id;
  -- The stages that waited for it are re-pointed by trg_stage_delete_cascade (Decision #593).
  DELETE FROM projects.project_stages WHERE id = p_stage_id AND project_id = p_project_id;
  RETURN pg_catalog.jsonb_build_object('stage_id', p_stage_id, 'outcome', 'deleted', 'tickets_closed', 0,
                                       'refunded_cents', 0, 'paid_cents', 0, 'currency', NULL);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- ---------------------------------------------------------------------------------------------
-- projects.fn_archive_stage(p_project_id, p_stage_id) -> jsonb
-- The archive delete_stage gives a stage with history (Decision #338 P2 (b); PRODUCT_SPEC §Stage
-- Deletion; PM-WP4b). The stage is locked, then:
--   • every live ticket on it settles and is archived (projects.fn_ticket_close_with_history 'archive'):
--     refunded before work started, ended under its own Fair Exit at its floor after, nothing moved
--     for a finished one; a live dispute refuses the archive (PD409) until it settles;
--   • a ticket still in New that holds escrow funded for this stage gets it back and stays on the board,
--     fundable again;
--   • its id leaves every other live ticket's required stages ("Dangling Requirements"), whose
--     prepayment for it comes back through fn_ticket_prepay_sync (`stage_removed`);
--   • the stages that waited for it wait for what it waited for, or start with the project, as a
--     deleted stage's dependants do (Decision #593): an archived stage never completes;
--   • its rooms are archived, and it is stamped `archived_at`; its submissions, seats and history stay.
-- Moving money is the paying side's decision: review authority (can_review_project) and, on a business
-- project, `hire` (BB2); a service's seller may archive a stage that holds nothing. Internal: delete_stage
-- has checked who configures the project and that the stage is its.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_archive_stage(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_stage record;
  t record;
  v_close jsonb;
  v_closed integer := 0;
  v_refunded bigint := 0;
  v_paid bigint := 0;
  v_windows integer := 0;
  v_currency text;
BEGIN
  SELECT ps.id, ps.archived_at, ps.start_dependency_stage_id INTO v_stage
    FROM projects.project_stages ps
   WHERE ps.id = p_stage_id AND ps.project_id = p_project_id
     FOR UPDATE;
  IF v_stage.id IS NULL THEN
    RAISE EXCEPTION 'Stage % does not belong to project %.', p_stage_id, p_project_id USING ERRCODE = 'check_violation';
  END IF;
  IF v_stage.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This stage is already archived.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  IF EXISTS (
    SELECT 1 FROM finance.escrows e JOIN projects.tickets tk ON tk.id = e.ticket_id
     WHERE e.status IN ('held', 'reserved') AND tk.archived_at IS NULL
       AND (tk.current_stage_id = p_stage_id OR e.project_stage_id = p_stage_id)
  ) THEN
    IF NOT projects.can_review_project(p_project_id) THEN
      RAISE EXCEPTION 'This stage holds funded work, so only the client can archive it.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
  END IF;

  FOR t IN
    SELECT tk.id FROM projects.tickets tk
     WHERE tk.current_stage_id = p_stage_id AND tk.archived_at IS NULL
     ORDER BY tk.id
       FOR UPDATE
  LOOP
    v_close := projects.fn_ticket_close_with_history(t.id, 'archive');
    v_closed := v_closed + 1;
    v_refunded := v_refunded + COALESCE((v_close->>'refunded_cents')::bigint, 0);
    v_paid := v_paid + COALESCE((v_close->>'paid_cents')::bigint, 0);
    v_windows := v_windows + CASE WHEN v_close->>'outcome' = 'fair_exit' THEN 1 ELSE 0 END;
    v_currency := COALESCE(v_currency, v_close->>'currency');
  END LOOP;

  FOR t IN
    SELECT DISTINCT tk.id FROM finance.escrows e JOIN projects.tickets tk ON tk.id = e.ticket_id
     WHERE e.project_stage_id = p_stage_id AND e.status = 'held'
       AND tk.current_stage_id IS NULL AND tk.archived_at IS NULL
     ORDER BY tk.id
  LOOP
    v_refunded := v_refunded + COALESCE((SELECT sum(e.hold_total_cents) FROM finance.escrows e
                                           WHERE e.ticket_id = t.id AND e.status = 'held'), 0);
    PERFORM finance.fn_refund_ticket_escrow(t.id);
  END LOOP;

  UPDATE projects.tickets tk
     SET required_stages = COALESCE((
           SELECT pg_catalog.jsonb_agg(elem)
             FROM pg_catalog.jsonb_array_elements(tk.required_stages) elem
            WHERE elem->>'stage_id' <> p_stage_id::text
         ), '[]'::jsonb)
   WHERE tk.project_id = p_project_id
     AND tk.archived_at IS NULL
     AND EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(tk.required_stages) x
                  WHERE x->>'stage_id' = p_stage_id::text);

  UPDATE projects.project_stages ps
     SET start_dependency_stage_id = v_stage.start_dependency_stage_id,
         start_trigger_type = CASE
             WHEN v_stage.start_dependency_stage_id IS NULL
                  AND ps.start_trigger_type = 'dependent_on_stage'::public.start_trigger_type
             THEN 'on_project_start'::public.start_trigger_type
             ELSE ps.start_trigger_type
         END
   WHERE ps.start_dependency_stage_id = p_stage_id AND ps.archived_at IS NULL;

  UPDATE comms.project_channels SET archived_at = pg_catalog.now()
   WHERE stage_id = p_stage_id AND archived_at IS NULL;
  UPDATE projects.project_stages SET archived_at = pg_catalog.now() WHERE id = p_stage_id;

  RETURN pg_catalog.jsonb_build_object(
    'stage_id', p_stage_id, 'outcome', 'archived', 'tickets_closed', v_closed, 'windows_opened', v_windows,
    'refunded_cents', v_refunded, 'paid_cents', v_paid, 'currency', v_currency,
    'contest_hours', projects.fn_fair_exit_contest_hours());
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- projects.fn_room_has_history(p_channel_id) / projects.fn_stage_has_history(p_stage_id)
-- Whether a room or a stage carries anything a person made or paid for. A room: messages, files,
-- scheduled events. A stage: tickets (current or required), submissions, seats, applications,
-- invitations and invite links, every finance row, ticket history — and the history of its rooms.
-- Pure configuration (staffing roles, budget rules) is not history: it is the stage's own definition.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_room_has_history(p_channel_id uuid)
RETURNS boolean AS $$
  SELECT EXISTS (SELECT 1 FROM comms.project_messages m WHERE m.channel_id = p_channel_id)
      OR EXISTS (
        SELECT 1 FROM comms.channel_files f
        WHERE f.channel_type = 'project' AND f.channel_id = p_channel_id
      )
      OR EXISTS (SELECT 1 FROM scheduling.events e WHERE e.channel_id = p_channel_id);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION projects.fn_stage_has_history(p_stage_id uuid)
RETURNS boolean AS $$
  SELECT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.current_stage_id = p_stage_id)
      OR EXISTS (
        SELECT 1 FROM projects.tickets t, jsonb_array_elements(t.required_stages) e
        WHERE e->>'stage_id' = p_stage_id::text
      )
      OR EXISTS (
        SELECT 1 FROM projects.ticket_history h
        WHERE h.previous_stage_id = p_stage_id OR h.new_stage_id = p_stage_id
      )
      OR EXISTS (SELECT 1 FROM projects.stage_submissions s WHERE s.project_stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM projects.stage_assignments a WHERE a.project_stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM projects.stage_open_seats o WHERE o.project_stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM projects.project_invitations i WHERE i.project_stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM projects.stage_invite_links l WHERE l.project_stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM finance.escrows x WHERE x.project_stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM finance.invoices x WHERE x.project_stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM finance.basket_items x WHERE x.stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM finance.order_lines x WHERE x.stage_id = p_stage_id)
      OR EXISTS (SELECT 1 FROM finance.inbound_payments x WHERE x.project_stage_id = p_stage_id)
      OR EXISTS (
        SELECT 1 FROM comms.project_channels c
        WHERE c.stage_id = p_stage_id AND projects.fn_room_has_history(c.id)
      );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- ---------------------------------------------------------------------------------------------
-- projects.fn_ticket_has_history(p_ticket)
-- Whether a ticket was ever claimed, funded or submitted against (Decision #338, ruling P2 (b);
-- PM-WP4b): a claim stamp, an escrow row in any status (held, reserved, released or refunded), a
-- submission, a history row that entered work or finished it (claimed, in progress,
-- in review, completed: a client's move between New and Ready does not count), or a basket line, order
-- line or inbound payment that names it. Only a ticket with none of these is ever deleted; every other
-- one is archived (`tickets.archived_at`). The stage's own predicate, fn_stage_has_history, stays #163's
-- and is stricter (any ticket at all is history for a stage), so a stage errs towards archiving.
-- `ticketHasHistory` (packages/types/projects/board.ts) is its TS mirror for the stub, pinned by
-- ticket_archive_and_removal.sql's parity block; the board's `deletable` flag is read from here.
-- Internal: delete_ticket, the delete backstop and the board read call it.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_ticket_has_history(p_ticket uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.id = p_ticket AND t.claimed_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = p_ticket)
      OR EXISTS (SELECT 1 FROM projects.stage_submissions s WHERE s.ticket_id = p_ticket)
      OR EXISTS (
        SELECT 1 FROM projects.ticket_history h
        WHERE h.ticket_id = p_ticket
          AND h.new_status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status,
                               'in_review'::public.ticket_status, 'completed'::public.ticket_status)
      )
      OR EXISTS (SELECT 1 FROM finance.basket_items b WHERE b.ticket_id = p_ticket)
      OR EXISTS (SELECT 1 FROM finance.order_lines o WHERE o.ticket_id = p_ticket)
      OR EXISTS (SELECT 1 FROM finance.inbound_payments i WHERE i.ticket_id = p_ticket);
$$;

-- ---------------------------------------------------------------------------------------------
-- projects.stage_removability(p_project_id)
-- The setup form's Remove control, answered for each live stage of a project: `removable` is true
-- for a stage delete_stage would hard-delete and false for one it refuses (Decision #338 P2 (b)).
-- fn_stage_has_history answers for any id and stays revoked, so this is the one way a caller reads
-- it: for a project it configures (can_edit_project_details), and no rows for anyone else
-- (PROJECTS ST2, Decision #553).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.stage_removability(p_project_id uuid)
RETURNS TABLE (stage_id uuid, removable boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ps.id, NOT projects.fn_stage_has_history(ps.id)
    FROM projects.project_stages ps
   WHERE ps.project_id = p_project_id
     AND ps.archived_at IS NULL
     AND projects.can_edit_project_details(p_project_id);
$$;

-- ---------------------------------------------------------------------------------------------
-- projects.sanitize_single_room_topology(p_project_id)
-- A Task (`one_off` + `single_stage`|`single_task`) or a Session presents ONE shared room, its
-- Discussion. When an engagement is configured or converted into one, the rooms and stages a
-- previous shape left behind are retired here:
--
--   • a Task keeps its root stage (lowest `sort_order`) — whose room IS its Discussion — and retires
--     every other stage with its rooms;
--   • a Session keeps its stages (they are its sessions) and retires their stage-bound rooms; its
--     Discussion is the project-wide room.
--
-- Retiring is a HARD delete only when the row carries no history at all (fn_stage_has_history /
-- fn_room_has_history); anything with history is ARCHIVED (`archived_at`), never destroyed (root
-- CLAUDE.md §5). The project-wide room is never touched: a Task keeps it for a later switch back to a
-- pipeline (Decision #135). Idempotent — a second call finds nothing left to retire.
--
-- Review authority only, re-asked here because this is SECURITY DEFINER and runs past RLS.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.sanitize_single_room_topology(p_project_id uuid)
RETURNS jsonb AS $$
DECLARE
  v_format          text;
  v_structure       text;
  v_task            boolean;
  v_root            uuid;
  v_stage           record;
  v_room            record;
  v_deleted_stages  integer := 0;
  v_archived_stages integer := 0;
  v_deleted_rooms   integer := 0;
  v_archived_rooms  integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT projects.can_edit_project_details(p_project_id) THEN
    RAISE EXCEPTION 'Only the side that configures this project may reshape it.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT p.format::text, p.structure_variation::text INTO v_format, v_structure
  FROM projects.projects p WHERE p.id = p_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
  END IF;

  v_task := v_format = 'one_off' AND v_structure IN ('single_stage', 'single_task');
  IF NOT v_task AND v_format <> 'session' THEN
    RETURN jsonb_build_object('sanitized', false);
  END IF;

  IF v_task THEN
    SELECT s.id INTO v_root
    FROM projects.project_stages s
    WHERE s.project_id = p_project_id AND s.archived_at IS NULL
    ORDER BY s.sort_order, s.created_at
    LIMIT 1;

    FOR v_stage IN
      SELECT s.id FROM projects.project_stages s
      WHERE s.project_id = p_project_id AND s.archived_at IS NULL AND s.id IS DISTINCT FROM v_root
    LOOP
      IF projects.fn_stage_has_history(v_stage.id) THEN
        UPDATE projects.project_stages SET archived_at = now() WHERE id = v_stage.id;
        UPDATE comms.project_channels SET archived_at = now()
        WHERE stage_id = v_stage.id AND archived_at IS NULL;
        v_archived_stages := v_archived_stages + 1;
      ELSE
        FOR v_room IN SELECT c.id FROM comms.project_channels c WHERE c.stage_id = v_stage.id LOOP
          DELETE FROM comms.project_channel_participants WHERE channel_id = v_room.id;
          DELETE FROM comms.project_channels WHERE id = v_room.id;
          v_deleted_rooms := v_deleted_rooms + 1;
        END LOOP;
        DELETE FROM projects.stage_staffing_roles WHERE project_stage_id = v_stage.id;
        DELETE FROM projects.stage_budget_rules WHERE project_stage_id = v_stage.id;
        -- Its dependants are re-pointed by trg_stage_delete_cascade (Decision #593).
        DELETE FROM projects.project_stages WHERE id = v_stage.id;
        v_deleted_stages := v_deleted_stages + 1;
      END IF;
    END LOOP;
  ELSE
    FOR v_room IN
      SELECT c.id FROM comms.project_channels c
      WHERE c.project_id = p_project_id AND c.stage_id IS NOT NULL AND c.archived_at IS NULL
    LOOP
      IF projects.fn_room_has_history(v_room.id) THEN
        UPDATE comms.project_channels SET archived_at = now() WHERE id = v_room.id;
        v_archived_rooms := v_archived_rooms + 1;
      ELSE
        DELETE FROM comms.project_channel_participants WHERE channel_id = v_room.id;
        DELETE FROM comms.project_channels WHERE id = v_room.id;
        v_deleted_rooms := v_deleted_rooms + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'sanitized', true,
    'deleted_stages', v_deleted_stages,
    'archived_stages', v_archived_stages,
    'deleted_rooms', v_deleted_rooms,
    'archived_rooms', v_archived_rooms
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, comms, finance, auth;

-- ---------------------------------------------------------------------------------------------
-- projects.reorder_stages(p_project_id, p_ordered_ids)
-- Atomic bulk reorder that preserves each column's internal ticket array/order (ticket
-- sort_order is independent of stage sort_order, so simply restamping stage order is safe).
--
-- 🚨 The authorisation block below is the whole security of this function. It is SECURITY DEFINER,
-- so the UPDATE inside runs as the owner and RLS never sees it, and it keeps the default PUBLIC
-- EXECUTE grant every other RPC in this file relies on. Without a caller check that combination
-- means any signed-in caller who knows a project id and its stage ids can reorder somebody else's
-- pipeline — and stage order is the execution sequence, so a reorder is a change to what gets built
-- when, not a cosmetic one.
--
-- Ownership rather than `has_project_access`: an assigned freelancer legitimately reads the pipeline
-- and must not be able to rewrite the client's sequencing.
-- ---------------------------------------------------------------------------------------------
--
-- A FULL permutation only (audit X17): the list must name every live (unarchived) stage of the
-- project exactly once and nothing else. A partial list used to renumber the named stages from 0 and
-- leave the rest where they were — two stages at one position — and a foreign id was skipped
-- silently. The live stages are permuted WITHIN the positions they already hold, so an archived
-- stage keeps its slot and `project_stages_project_sort_order_key` stays satisfied (it is deferred,
-- so the intermediate collisions of the loop are not judged until commit).
CREATE OR REPLACE FUNCTION projects.reorder_stages(p_project_id uuid, p_ordered_ids uuid[])
RETURNS void AS $$
DECLARE
  v_live  uuid[];
  v_slots integer[];
  i       integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to reorder stages.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT projects.can_edit_project_details(p_project_id) THEN
    RAISE EXCEPTION 'Only the side that configures this project may reorder its stages.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Locked first, so a concurrent create or reorder cannot change the set between the check and the
  -- writes.
  PERFORM 1 FROM projects.project_stages ps WHERE ps.project_id = p_project_id FOR UPDATE;
  SELECT COALESCE(array_agg(ps.id ORDER BY ps.id), '{}'), COALESCE(array_agg(ps.sort_order ORDER BY ps.sort_order), '{}')
    INTO v_live, v_slots
  FROM projects.project_stages ps
  WHERE ps.project_id = p_project_id AND ps.archived_at IS NULL;

  IF COALESCE(cardinality(p_ordered_ids), 0) <> cardinality(v_live)
    OR (SELECT count(DISTINCT x) FROM unnest(p_ordered_ids) x) <> cardinality(v_live)
    OR NOT (p_ordered_ids <@ v_live) THEN
    RAISE EXCEPTION 'A reorder must list every stage of this project exactly once.'
      USING ERRCODE = 'check_violation';
  END IF;

  FOR i IN 1 .. cardinality(p_ordered_ids) LOOP
    UPDATE projects.project_stages
    SET sort_order = v_slots[i]
    WHERE id = p_ordered_ids[i] AND project_id = p_project_id
      AND sort_order IS DISTINCT FROM v_slots[i];
  END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, auth;

-- ---------------------------------------------------------------------------------------------
-- 3. projects.force_complete_stage(p_ticket_id)
-- Client override that approves the current phase: release the held installment for the current
-- stage, then advance to the next required stage — or, on the final stage, complete the whole ticket.
-- Returns the new current_stage_id (NULL once the ticket is completed).
--
-- The Chain Reaction (PRODUCT_SPEC §Escrow, Wallets & Finance #2; PRODUCT_MANAGEMENT §3.6): the next
-- stage's escrow is held at once, from the paying wallet's live balance, when that stage's
-- `chain_reaction` is on (the default) — the payee is told "Funded — you can start" and work carries
-- on. No hold, no work (#165): when the hold is refused the approval still stands and the installment
-- already earned is still paid; the ticket waits in that stage as `todo`, Needs funding, and the
-- client is told (fn_mark_needs_funding, which also hands a business project to its auto-funding).
-- With `chain_reaction` off the ticket waits there as `todo`, Draft (`unpaid`), for the client to fund
-- when they choose. Either wait tells the payee (`ticket.awaiting_funding`). Each outcome is one
-- `ticket_history` row: `chain_held` · `chain_needs_funding` · `chain_off`.
--
-- The next stage is the next LIVE stage of the ticket's own project on its route, and the work goes on
-- there with the same freelancer only when they hold a live seat on that stage (PM §0.5 #9, Decision
-- #593). Without one the ticket enters that stage unassigned and in Ready, open to claim: with the Chain Reaction on its
-- escrow is held as a prepayment for whoever claims it (Decision #197), or it is Needs funding; off, it
-- waits unfunded. Both are told (`ticket.chain_unassigned`), and the history row carries `unassigned`
-- (`no_seat`) and the previous assignee.
--
-- A next stage still waiting for its predecessor (PM-D7b, #608) takes the ticket in Ready, its freelancer
-- kept when they could take it there, with nothing held (`chain_waiting`); its work starts, funded under
-- the Chain Reaction, when the stage opens (projects.fn_open_stage).
--
-- 🚨 A CLIENT override, so the door's guard is review authority (`can_review_project`), not
-- `has_project_access`: the assignee has project access, and under that guard could approve their
-- own installment and release its escrow. The ticket row is locked before the check.
--
-- The body is projects.fn_complete_ticket_stage, shared by the door and by
-- projects.fn_settle_ticket_stage, so a reviewer's Accept and the ghosting auto-approve (PM-GH1,
-- Decision #599) complete a stage, release its installment and run the Chain Reaction the same way.
-- It checks no authority: every caller has (or is the platform, with no auth.uid()). `p_actor` is
-- written to the ticket's history; with none, the client person stands in. Internal.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_complete_ticket_stage(p_ticket_id uuid, p_actor uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid;
    v_current uuid;
    v_stages jsonb;
    v_project_id uuid;
    v_next uuid;
    v_current_ord int;
    v_detail text;
    v_chain boolean;
    v_outcome text;
    v_assignee uuid;
    v_title text;
    v_ticket_slug text;
    v_project_slug text;
    v_next_name text;
    v_unfit text;
    v_client uuid;
    v_href text;
    v_waiting boolean;
BEGIN
    SELECT t.current_stage_id, t.required_stages, t.project_id
      INTO v_current, v_stages, v_project_id
      FROM projects.tickets t
     WHERE t.id = p_ticket_id
       FOR UPDATE;
    IF v_project_id IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
    END IF;
    v_actor := COALESCE(p_actor, (SELECT COALESCE(p.client_user_id, p.owner_user_id)
                                    FROM projects.projects p WHERE p.id = v_project_id));

    -- Resolve the next required stage after the current one (by declared order): the next LIVE stage of
    -- this ticket's own project on its route (Decision #593). `trg_ticket_route_guard` keeps every stage a
    -- route names inside the project; a stage archived since is retired, so the chain passes over it.
    SELECT COALESCE((e->>'order')::int, 0) INTO v_current_ord
    FROM jsonb_array_elements(COALESCE(v_stages, '[]'::jsonb)) e
    WHERE lower(e->>'stage_id') = v_current::text
    LIMIT 1;

    SELECT ps.id INTO v_next
    FROM jsonb_array_elements(COALESCE(v_stages, '[]'::jsonb)) e
    JOIN projects.project_stages ps
      ON ps.id::text = lower(e->>'stage_id') AND ps.project_id = v_project_id AND ps.archived_at IS NULL
    WHERE COALESCE((e->>'order')::int, 0) > COALESCE(v_current_ord, -1)
    ORDER BY COALESCE((e->>'order')::int, 0) ASC
    LIMIT 1;

    IF v_next IS NULL THEN
        -- Final stage: completing the ticket releases the last held installment via the escrow-sync
        -- trigger (status -> completed), which also stamps payment_status = 'released'.
        UPDATE projects.tickets
        SET status = 'completed'::public.ticket_status, updated_at = now()
        WHERE id = p_ticket_id;
        RETURN NULL;
    END IF;

    -- Intermediate stage: release the current installment and move to the next stage.
    PERFORM finance.fn_release_ticket_escrow(p_ticket_id);

    SELECT ps.chain_reaction, ps.name INTO v_chain, v_next_name
      FROM projects.project_stages ps WHERE ps.id = v_next;
    -- A next stage the client prepaid (Decision #430) carries on as the Chain Reaction does whatever its
    -- setting: its money is already in escrow, and arriving there holds it (fn_ticket_prepay_sync).
    v_chain := COALESCE(v_chain, true) OR EXISTS (
        SELECT 1 FROM finance.escrows e
         WHERE e.ticket_id = p_ticket_id AND e.project_stage_id = v_next AND e.status = 'reserved'
    );
    -- A next stage still waiting for its predecessor (PM-D7b step 3, #608): the ticket arrives and waits
    -- there, with its freelancer when they could take it (below), and nothing is held yet. Its work
    -- starts when the stage opens (projects.fn_open_stage), which funds it under the Chain Reaction then.
    v_waiting := NOT projects.fn_stage_is_open(v_next);

    -- The work carries on in the next stage only with someone who holds a live seat there (PM §0.5 #9,
    -- Decision #593), the claim door's own roster gate. Judged BEFORE the ticket moves, so a stage the
    -- client prepaid is never bound to someone who cannot work it. The next installment of a job is not a
    -- new claim, so it is never paused for late work. A personal project is its owner's alone and carries
    -- no money (Decisions #192, #208), so it is not asked.
    SELECT t.current_assignee_id INTO v_assignee
      FROM projects.tickets t WHERE t.id = p_ticket_id;
    -- A personal next stage (Decision #779) has no seats: the client side carries on there, anyone
    -- else leaves the ticket open for the client side to claim. It carries no money, so the Chain
    -- Reaction has nothing to hold and the ticket simply moves on.
    IF projects.fn_stage_is_personal(v_next) THEN
        v_chain := true;
        IF v_assignee IS NOT NULL AND NOT projects.fn_is_client_side(v_project_id, v_assignee) THEN
            v_unfit := 'personal_stage';
        END IF;
    ELSIF v_assignee IS NOT NULL AND NOT projects.fn_is_personal_project(v_project_id)
        AND NOT projects.fn_holds_live_seat(v_next, v_assignee) THEN
        v_unfit := 'no_seat';
    END IF;

    IF v_unfit IS NOT NULL THEN
        -- Unassigned and claimable there. Clearing the assignee sends the ticket to New
        -- (trg_ticket_claim_before) with nothing held to release, since the stage above was released just
        -- now, and arriving holds any prepayment unbound (fn_ticket_prepay_sync). With the Chain Reaction
        -- on, the next stage is held as a prepayment for whoever claims it (Decision #197), else marked
        -- Needs funding; off, it waits unfunded. Either way it goes on to Ready, open to claim.
        UPDATE projects.tickets
        SET current_stage_id = v_next,
            current_assignee_id = NULL,
            claimed_at = NULL,
            updated_at = now()
        WHERE id = p_ticket_id;

        IF v_waiting THEN
            v_outcome := 'chain_waiting';
        ELSIF v_chain THEN
            BEGIN
                PERFORM finance.fn_hold_ticket_escrow(p_ticket_id);
                v_outcome := 'chain_held';
            EXCEPTION WHEN SQLSTATE 'PF402' THEN
                GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
                PERFORM projects.fn_mark_needs_funding(
                    p_ticket_id,
                    COALESCE(NULLIF(v_detail, '')::jsonb, '{}'::jsonb) || jsonb_build_object('trigger', 'chain_reaction')
                );
                v_outcome := 'chain_needs_funding';
            END;
        ELSE
            UPDATE projects.tickets SET payment_status = 'unpaid'::public.payment_status WHERE id = p_ticket_id;
            v_outcome := 'chain_off';
        END IF;

        UPDATE projects.tickets
        SET status = 'todo'::public.ticket_status, updated_at = now()
        WHERE id = p_ticket_id AND status = 'backlog'::public.ticket_status;
    ELSIF v_waiting THEN
        -- Arrives and waits, its freelancer kept (PM-D7b step 3).
        UPDATE projects.tickets
        SET current_stage_id = v_next,
            status = 'todo'::public.ticket_status,
            updated_at = now()
        WHERE id = p_ticket_id;
        v_outcome := 'chain_waiting';
    ELSIF v_chain THEN
        -- Chain Reaction: carry on in the next stage on a fresh hold. A move between work states is
        -- not an entry into work, so the gate on trg_ticket_escrow_sync lets the write through and the
        -- hold below decides whether the work really continues.
        UPDATE projects.tickets
        SET current_stage_id = v_next,
            status = 'in_progress'::public.ticket_status,
            updated_at = now()
        WHERE id = p_ticket_id;

        BEGIN
            PERFORM finance.fn_hold_ticket_escrow(p_ticket_id);
            v_outcome := 'chain_held';
        EXCEPTION WHEN SQLSTATE 'PF402' THEN
            GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
            UPDATE projects.tickets SET status = 'todo'::public.ticket_status, updated_at = now() WHERE id = p_ticket_id;
            PERFORM projects.fn_mark_needs_funding(
                p_ticket_id,
                COALESCE(NULLIF(v_detail, '')::jsonb, '{}'::jsonb) || jsonb_build_object('trigger', 'chain_reaction')
            );
            v_outcome := 'chain_needs_funding';
        END;
    ELSE
        -- Chain off: nothing is owed in the next stage until the client funds it — Draft there.
        UPDATE projects.tickets
        SET current_stage_id = v_next,
            status = 'todo'::public.ticket_status,
            payment_status = 'unpaid'::public.payment_status,
            updated_at = now()
        WHERE id = p_ticket_id;
        v_outcome := 'chain_off';
    END IF;

    -- Into a personal stage nothing is held (Decision #779): the ticket moved on with no money.
    IF projects.fn_stage_is_personal(v_next) AND v_outcome = 'chain_held' THEN
        v_outcome := 'chain_personal';
    END IF;
    INSERT INTO projects.ticket_history
        (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, changes)
    VALUES
        (p_ticket_id, v_actor, v_outcome, v_current, v_next,
         jsonb_build_object('chain_reaction', COALESCE(v_chain, true), 'outcome', v_outcome)
         || CASE WHEN v_unfit IS NOT NULL
                 THEN jsonb_build_object('unassigned', v_unfit, 'previous_assignee_id', v_assignee)
                 ELSE '{}'::jsonb END);

    SELECT t.title, t.slug, p.slug, COALESCE(p.client_user_id, p.owner_user_id)
      INTO v_title, v_ticket_slug, v_project_slug, v_client
      FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id;
    v_href := '/projects/' || v_project_slug || '/board?tkv=' || v_ticket_slug;

    IF v_unfit IS NOT NULL THEN
        -- The freelancer who finished the stage above hears why the next one is open to others, and the
        -- client hears that it needs someone hired there (PM §0.5 #9, Decision #593).
        PERFORM comms.fn_notify(
            v_assignee, 'ticket.chain_unassigned', 'Approved — the next stage is open to claim',
            CASE WHEN v_unfit = 'personal_stage'
                 THEN format('"%s" moved on to %s, which the client works on themselves.',
                             v_title, COALESCE(v_next_name, 'its next stage'))
                 ELSE format('"%s" moved on to %s. You aren''t hired on that stage, so the ticket is open for someone who is to claim.',
                             v_title, COALESCE(v_next_name, 'its next stage')) END,
            'projects.tickets', p_ticket_id,
            jsonb_build_object('stage_id', v_next, 'outcome', v_outcome, 'reason', v_unfit),
            auth.uid(), 'project', v_project_id, NULL, v_href
        );
        IF v_client IS NOT NULL AND v_client IS DISTINCT FROM v_assignee THEN
            PERFORM comms.fn_notify(
                v_client, 'ticket.chain_unassigned',
                CASE WHEN v_unfit = 'personal_stage' THEN 'Approved — your stage is next'
                     ELSE 'Approved — the next stage needs a freelancer' END,
                CASE WHEN v_unfit = 'personal_stage'
                     THEN format('"%s" moved on to %s, a stage your side works on. Claim it to carry on.',
                                 v_title, COALESCE(v_next_name, 'its next stage'))
                     ELSE format('"%s" moved on to %s unassigned: its freelancer isn''t hired on that stage. Anyone hired there can claim it.',
                                 v_title, COALESCE(v_next_name, 'its next stage')) END,
                'projects.tickets', p_ticket_id,
                jsonb_build_object('stage_id', v_next, 'outcome', v_outcome, 'reason', v_unfit,
                                   'previous_assignee_id', v_assignee),
                auth.uid(), 'project', v_project_id, NULL, v_href
            );
        END IF;
    -- The payee whose work is waiting hears why; a hold already told them they can start.
    ELSIF v_outcome NOT IN ('chain_held', 'chain_waiting', 'chain_personal') AND v_assignee IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v_assignee, 'ticket.awaiting_funding', 'Approved — next stage awaits funding',
            format('"%s" moved on to %s. Its escrow isn''t held yet, so work there can''t start until the client funds it.',
                   v_title, COALESCE(v_next_name, 'its next stage')),
            'projects.tickets', p_ticket_id,
            jsonb_build_object('stage_id', v_next, 'outcome', v_outcome),
            auth.uid(), 'project', v_project_id, NULL, v_href
        );
    END IF;
    RETURN v_next;
END;
$$;

CREATE OR REPLACE FUNCTION projects.force_complete_stage(p_ticket_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project_id uuid;
    v_next uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to complete a stage.' USING ERRCODE = '42501';
    END IF;

    SELECT t.project_id INTO v_project_id
      FROM projects.tickets t
     WHERE t.id = p_ticket_id
       FOR UPDATE;
    IF v_project_id IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.can_review_project(v_project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may complete this stage.' USING ERRCODE = '42501';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project_id, 'hire');

    -- The client's own confirmation, so what it releases clears in the payee's Standing days.
    PERFORM finance.fn_open_client_approval();
    v_next := projects.fn_complete_ticket_stage(p_ticket_id, auth.uid());
    PERFORM finance.fn_close_client_approval();
    RETURN v_next;
END;
$$;

-- #endregion

-- #region 3. fn_stage_window — a stage's scheduled [start, end) slot
-- Lower bound = the fixed start (if any); upper bound = the file due-date, else the session end-date.
-- Unbounded ends become +/-infinity. A fully-open (all-null) stage is [-inf, inf), which overlaps
-- every other window — the conservative default when timing is unknown.
CREATE OR REPLACE FUNCTION projects.fn_stage_window(p_stage_id uuid)
RETURNS tstzrange
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects
AS $$
    SELECT tstzrange(
        COALESCE(ps.fixed_start_date, '-infinity'::timestamptz),
        COALESCE(ps.file_due_date, ps.session_end_date, 'infinity'::timestamptz),
        '[)'
    )
    FROM projects.project_stages ps
    WHERE ps.id = p_stage_id;
$$;

-- #endregion

-- #region 4. fn_assignee_slot_conflict — AC6 double-booking guard
-- TRUE when the candidate already holds a live assignment on a *different* stage whose scheduled
-- window overlaps this stage's window. Same-stage duplication is caught separately by the unique index.
-- A cancelled stage books nobody: cancelling an engagement (projects.cancel_project) or ending a stage
-- under Fair Exit closes the stage and keeps its seat as the record of who held it, which read access
-- and history still read, so the guard skips the stage rather than the seat.
CREATE OR REPLACE FUNCTION projects.fn_assignee_slot_conflict(
    p_stage_id      uuid,
    p_assignee_type assignment_type,
    p_freelancer_id uuid,
    p_team_id       uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects
AS $$
DECLARE
    v_window tstzrange := projects.fn_stage_window(p_stage_id);
BEGIN
    RETURN EXISTS (
        SELECT 1
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE sa.project_stage_id <> p_stage_id
            AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed')
            AND ps.status <> 'cancelled'::stage_status
            AND sa.assignee_type = p_assignee_type
            AND (
                (p_assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_freelancer_id)
                OR (p_assignee_type = 'team' AND sa.team_id = p_team_id)
            )
            AND projects.fn_stage_window(sa.project_stage_id) && v_window
    );
END;
$$;

-- #endregion

-- #region 5. create_stage_open_seat — AC1 open-seat definition + required skills
CREATE OR REPLACE FUNCTION projects.create_stage_open_seat(
    p_stage_id          uuid,
    p_description        text,
    p_budget_min_cents   bigint DEFAULT NULL,
    p_budget_max_cents   bigint DEFAULT NULL,
    p_require_proposals  boolean DEFAULT true,
    p_skill_ids          uuid[] DEFAULT '{}'::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_actor   uuid := auth.uid();
    v_project uuid;
    v_owner   uuid;
    v_seat    uuid;
    v_skill   uuid;
BEGIN
    SELECT ps.project_id, p.owner_user_id
        INTO v_project, v_owner
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Stage % not found.', p_stage_id USING ERRCODE = 'no_data_found';
    END IF;

    -- Only the configuring side may define seats on the stage: review authority, or a seller-owned
    -- service's provider (Decision #427), who staffs their own service.
    IF NOT projects.can_edit_project_details(v_project) THEN
        RAISE EXCEPTION 'Only the project owner may define open seats.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_budget_min_cents IS NOT NULL AND p_budget_max_cents IS NOT NULL
        AND p_budget_min_cents > p_budget_max_cents THEN
        RAISE EXCEPTION 'Seat budget minimum cannot exceed the maximum.' USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO projects.stage_open_seats
        (project_stage_id, description_of_need, budget_min_cents, budget_max_cents, require_proposals)
    VALUES
        (p_stage_id, COALESCE(NULLIF(btrim(p_description), ''), 'Open seat'),
         p_budget_min_cents, p_budget_max_cents, COALESCE(p_require_proposals, true))
    RETURNING id INTO v_seat;

    IF p_skill_ids IS NOT NULL THEN
        FOREACH v_skill IN ARRAY p_skill_ids LOOP
            IF EXISTS (SELECT 1 FROM org.skills sk WHERE sk.id = v_skill) THEN
                INSERT INTO projects.stage_open_seat_skills (seat_id, skill_id)
                VALUES (v_seat, v_skill)
                ON CONFLICT DO NOTHING;
            END IF;
        END LOOP;
    END IF;

    RAISE LOG '[STAFFING_RPC] create_stage_open_seat ok seat=% stage=% skills=% actor=%',
        v_seat, p_stage_id, COALESCE(array_length(p_skill_ids, 1), 0), v_actor;

    RETURN projects.fn_serialize_seat(v_seat);
END;
$$;

-- #endregion

-- #region 5b. fn_assert_team_can_apply — the one gate both team apply doors run (Decision #228 (E))
-- A team application seats the TEAM on acceptance, so the team is what must be able to work. In order:
-- the caller holds `bind_seat` (`org.is_team_lead`); the team is published (`active` — a draft or an
-- archived team sends nothing); it has two active members (PRODUCT_SPEC §Proposal allowances); and
-- every shareholder is payout-ready (Decision #196). `finance.get_proposal_allowance` reports the
-- same facts so the app's pre-flight refuses before the door does; this is the enforcement.
CREATE OR REPLACE FUNCTION projects.fn_assert_team_can_apply(p_team_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_status  text;
    v_members integer;
BEGIN
    IF NOT org.is_team_lead(p_team_id) THEN
        RAISE EXCEPTION 'Only a team member who can commit the team to work may apply on its behalf.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT t.status INTO v_status FROM org.teams t WHERE t.id = p_team_id;
    IF v_status IS DISTINCT FROM 'active' THEN
        RAISE EXCEPTION USING ERRCODE = 'check_violation',
            MESSAGE = 'team_not_active: only a published team can apply — publish it in Settings';
    END IF;

    SELECT count(*)::integer INTO v_members
      FROM org.team_members m
     WHERE m.team_id = p_team_id AND m.status = 'active';
    IF v_members < 2 THEN
        RAISE EXCEPTION 'Teams must have at least 2 members before applying to client projects.'
            USING ERRCODE = 'check_violation';
    END IF;

    PERFORM finance.fn_assert_payout_ready('team', p_team_id);
END;
$$;

COMMENT ON FUNCTION projects.fn_assert_team_can_apply(uuid) IS
'Refuses a team application unless the caller holds bind_seat (42501), the team is active (23514 team_not_active:), it has two active members (23514) and every shareholder is payout-ready (PK403). Shared by apply_to_seat and apply_to_project; not granted to any role.';

-- #endregion

-- #region 6. apply_to_seat — AC2 multi-type applications + AC3 team-lead gate
CREATE OR REPLACE FUNCTION projects.apply_to_seat(
    p_seat_id             uuid,
    p_applicant_type      text,
    p_applicant_profile_id uuid,
    p_message             text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_actor    uuid := auth.uid();
    v_project  uuid;
    v_stage    uuid;
    v_app      uuid;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Authentication required to apply.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_applicant_type NOT IN ('freelancer', 'team') THEN
        RAISE EXCEPTION 'Applicant type must be freelancer or team (got %).', p_applicant_type
            USING ERRCODE = 'check_violation';
    END IF;

    SELECT ps.project_id, ps.id
        INTO v_project, v_stage
    FROM projects.stage_open_seats s
    JOIN projects.project_stages ps ON ps.id = s.project_stage_id
    WHERE s.id = p_seat_id;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Open seat % not found.', p_seat_id USING ERRCODE = 'no_data_found';
    END IF;
    IF EXISTS (SELECT 1 FROM projects.stage_open_seats s WHERE s.id = p_seat_id AND s.status <> 'open') THEN
        RAISE EXCEPTION 'This seat is no longer open for applications.' USING ERRCODE = 'check_violation';
    END IF;
    -- No application to a seat on a project whose owner or client is in a block with the applicant (#749).
    PERFORM org.fn_refuse_if_blocked(v_actor, p.owner_user_id, 'apply'),
            org.fn_refuse_if_blocked(v_actor, p.client_user_id, 'apply')
      FROM projects.projects p WHERE p.id = v_project;

    -- AC3: a team application passes the shared team gate; a freelancer application must be filed for
    -- the caller's own freelancer profile.
    IF p_applicant_type = 'team' THEN
        PERFORM projects.fn_assert_team_can_apply(p_applicant_profile_id);
    ELSE
        IF p_applicant_profile_id <> v_actor THEN
            RAISE EXCEPTION 'You may only apply as yourself.' USING ERRCODE = 'insufficient_privilege';
        END IF;
        PERFORM finance.fn_assert_payout_ready('freelancer', v_actor);
    END IF;

    -- No duplicate live application from the same applicant to the same seat.
    IF EXISTS (
        SELECT 1
        FROM projects.project_applications pa
        JOIN projects.project_application_targets pat ON pat.application_id = pa.id
        WHERE pat.target_type = 'seat' AND pat.target_id = p_seat_id
            AND pa.applicant_type = p_applicant_type
            AND pa.applicant_profile_id = p_applicant_profile_id
            AND pa.status = 'pending'
    ) THEN
        RAISE EXCEPTION 'You already have a pending application for this seat.' USING ERRCODE = 'unique_violation';
    END IF;

    INSERT INTO projects.project_applications
        (project_id, applicant_user_id, applicant_type, applicant_profile_id, message, status)
    VALUES
        (v_project, v_actor, p_applicant_type, p_applicant_profile_id, NULLIF(btrim(p_message), ''), 'pending')
    RETURNING id INTO v_app;

    INSERT INTO projects.project_application_targets (application_id, target_type, target_id)
    VALUES (v_app, 'seat', p_seat_id);

    RAISE LOG '[STAFFING_RPC] apply_to_seat ok application=% seat=% type=% profile=% actor=%',
        v_app, p_seat_id, p_applicant_type, p_applicant_profile_id, v_actor;

    RETURN projects.fn_serialize_application(v_app);
END;
$$;

-- #endregion

-- #region 6b. apply_to_project — the freelancer-led request to a stage (or one of its roles)
-- `apply_to_seat` covers a posted seat, but the setup wizard writes staffing ROLES and no seats, so
-- most stages have none to apply to. This is the general door: a freelancer applies, as themselves,
-- to a stage of a live, discoverable project — naming one of its staffing roles when the stage has
-- them — and the application waits as `pending` for the owner (`assign_from_application`).
--
-- The cover note is held to the protected phase's PII rule before it is stored or quoted, and the
-- owner is told through the router (`application.received`), whose deep link is the conversation
-- with the applicant. The fat service then posts the note as the opening DM through
-- comms.send_request_message, which files it in the owner's Requests folder.
--
-- `p_team_id` applies on a TEAM's behalf instead (`applicant_type = 'team'`, the team as the
-- applicant profile, so acceptance seats the team), through `fn_assert_team_can_apply` (§5b): a
-- `bind_seat` holder, a published team, two active members, payout-ready shareholders. The proposal is
-- metered against the team's pool by the insert trigger, exactly as a personal one is metered against
-- the person's.
--
-- `p_answers` answers the project's screening questions (Decision #779), keyed by question id. The
-- project service checks them against the SSOT's rule first (intakeRefusal); this door keeps only
-- answers to questions asked, refuses a required unconditional question left blank (22023), masks text
-- answers in the protected phase as it masks the note, and stores the questions as asked beside them.
CREATE OR REPLACE FUNCTION projects.apply_to_project(
    p_project text,
    p_stage   text,
    p_role_id uuid DEFAULT NULL,
    p_message text DEFAULT NULL,
    p_team_id uuid DEFAULT NULL,
    p_answers jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org, auth
AS $$
DECLARE
    v_actor       uuid := auth.uid();
    v_project     projects.projects%ROWTYPE;
    v_stage       projects.project_stages%ROWTYPE;
    v_role_title  text;
    v_target_type projects.application_target_type;
    v_target_id   uuid;
    v_message     text := NULLIF(btrim(COALESCE(p_message, '')), '');
    v_app         uuid;
    v_name        text;
    v_username    text;
    v_team_name   text;
    v_questions   jsonb := '[]'::jsonb;
    v_answers     jsonb := COALESCE(p_answers, '{}'::jsonb);
    v_missing     text;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to apply to a project.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM org.fn_assert_adult(v_actor);
    IF v_message IS NOT NULL AND char_length(v_message) > 4000 THEN
        RAISE EXCEPTION 'message: too_long' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_project FROM projects.projects p
     WHERE p.slug = p_project OR p.id::text = p_project;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project % not found.', p_project USING ERRCODE = 'no_data_found';
    END IF;
    IF v_project.owner_user_id = v_actor THEN
        RAISE EXCEPTION 'You cannot apply to your own project.' USING ERRCODE = 'check_violation';
    END IF;
    -- No application to a project whose owner or client is in a block with the applicant (Decision #749).
    PERFORM org.fn_refuse_if_blocked(v_actor, v_project.owner_user_id, 'apply');
    PERFORM org.fn_refuse_if_blocked(v_actor, v_project.client_user_id, 'apply');
    IF v_project.status <> 'active' OR v_project.visibility NOT IN ('public', 'unlisted') THEN
        RAISE EXCEPTION 'This project is not taking applications.' USING ERRCODE = 'check_violation';
    END IF;
    IF p_team_id IS NOT NULL THEN
        PERFORM projects.fn_assert_team_can_apply(p_team_id);
        IF v_project.owner_team_id = p_team_id THEN
            RAISE EXCEPTION 'A team cannot apply to its own project.' USING ERRCODE = 'check_violation';
        END IF;
        SELECT t.name INTO v_team_name FROM org.teams t WHERE t.id = p_team_id;
    ELSE
        -- An accepted application becomes a freelancer stage assignment, whose FK is the freelancer
        -- profile, and whoever acceptance would seat must be able to be paid (Decision #196).
        IF NOT EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = v_actor) THEN
            RAISE EXCEPTION 'Set up your freelancer profile before applying.' USING ERRCODE = 'check_violation';
        END IF;
        PERFORM finance.fn_assert_payout_ready('freelancer', v_actor);
    END IF;

    SELECT * INTO v_stage FROM projects.project_stages s
     WHERE s.project_id = v_project.id AND (s.slug = p_stage OR s.id::text = p_stage);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That stage is not part of this project.' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT v_stage.hire_trigger_active OR v_stage.status NOT IN ('open', 'assigned', 'in_progress') THEN
        RAISE EXCEPTION 'This stage is not taking applications.' USING ERRCODE = 'check_violation';
    END IF;

    IF p_role_id IS NOT NULL THEN
        SELECT r.role_title INTO v_role_title
          FROM projects.stage_staffing_roles r
         WHERE r.id = p_role_id AND r.project_stage_id = v_stage.id AND r.allow_proposals;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That role is not open to applications.' USING ERRCODE = 'check_violation';
        END IF;
        v_target_type := 'role';
        v_target_id := p_role_id;
    ELSE
        v_target_type := 'stage';
        v_target_id := v_stage.id;
    END IF;

    -- Both checks are applicant-aware: a lead's own seat and their team's are different applicants, so a
    -- person may hold one pending application as themselves and one on their team's behalf.
    IF EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
         WHERE sa.project_stage_id = v_stage.id
           AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed')
           AND (
                (p_team_id IS NULL AND sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = v_actor)
             OR (p_team_id IS NOT NULL AND sa.assignee_type = 'team' AND sa.team_id = p_team_id)
           )
    ) THEN
        RAISE EXCEPTION 'You are already on this stage.' USING ERRCODE = 'unique_violation';
    END IF;
    IF EXISTS (
        SELECT 1 FROM projects.project_applications pa
          JOIN projects.project_application_targets pat ON pat.application_id = pa.id
         WHERE pa.status = 'pending'
           AND pat.target_type = v_target_type
           AND pat.target_id = v_target_id
           AND (
                (p_team_id IS NULL AND pa.applicant_type = 'freelancer' AND pa.applicant_user_id = v_actor)
             OR (p_team_id IS NOT NULL AND pa.applicant_type = 'team' AND pa.applicant_profile_id = p_team_id)
           )
    ) THEN
        RAISE EXCEPTION 'You already have a pending application here.' USING ERRCODE = 'unique_violation';
    END IF;

    -- Last of the gates: a warned client's project takes a proposal only after the Informed Consent
    -- (Decision #486 (C)), so a freelancer who could not apply anyway is told why first.
    PERFORM reviews.fn_assert_client_trust_consent(v_project.id, v_actor);

    -- Screening answers (Decision #779): only answers to questions asked, every required question that
    -- always shows answered, text masked like the note while the project is protected.
    IF jsonb_typeof(v_answers) <> 'object' OR octet_length(v_answers::text) > 65536 THEN
        RAISE EXCEPTION 'answers: wrong_shape' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_project.screening_questions) = 'array' THEN
        v_questions := v_project.screening_questions;
    END IF;
    SELECT COALESCE(jsonb_object_agg(a.key, a.value), '{}'::jsonb) INTO v_answers
      FROM jsonb_each(v_answers) a
     WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(v_questions) q WHERE q ->> 'id' = a.key);
    SELECT q ->> 'label' INTO v_missing
      FROM jsonb_array_elements(v_questions) q
     WHERE COALESCE((q ->> 'required')::boolean, false)
       AND COALESCE(q -> 'condition', 'null'::jsonb) = 'null'::jsonb
       AND (v_answers -> (q ->> 'id') IS NULL
            OR jsonb_typeof(v_answers -> (q ->> 'id')) = 'null'
            OR (jsonb_typeof(v_answers -> (q ->> 'id')) = 'string' AND btrim(v_answers ->> (q ->> 'id')) = '')
            OR (jsonb_typeof(v_answers -> (q ->> 'id')) = 'array' AND jsonb_array_length(v_answers -> (q ->> 'id')) = 0))
     LIMIT 1;
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION '% is required.', v_missing USING ERRCODE = '22023';
    END IF;

    IF v_message IS NOT NULL AND projects.is_protected_phase(v_project.id) THEN
        SELECT m.masked INTO v_message FROM comms.mask_pii(v_message) m;
    END IF;
    IF v_answers <> '{}'::jsonb AND projects.is_protected_phase(v_project.id) THEN
        SELECT COALESCE(jsonb_object_agg(a.key, CASE
                   WHEN jsonb_typeof(a.value) = 'string'
                   THEN to_jsonb((SELECT m.masked FROM comms.mask_pii(a.value #>> '{}') m))
                   ELSE a.value END), '{}'::jsonb)
          INTO v_answers
          FROM jsonb_each(v_answers) a;
    END IF;

    INSERT INTO projects.project_applications
        (project_id, applicant_user_id, applicant_type, applicant_profile_id, message, status,
         screening_questions, screening_answers)
    VALUES
        (v_project.id, v_actor, CASE WHEN p_team_id IS NULL THEN 'freelancer' ELSE 'team' END,
         COALESCE(p_team_id, v_actor), v_message, 'pending',
         CASE WHEN v_answers = '{}'::jsonb THEN '[]'::jsonb ELSE v_questions END, v_answers)
    RETURNING id INTO v_app;

    INSERT INTO projects.project_application_targets (application_id, target_type, target_id)
    VALUES (v_app, v_target_type, v_target_id);

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v_project.id, v_actor, 'application_submitted',
        jsonb_build_object('application_id', v_app, 'stage_id', v_stage.id, 'role_id', p_role_id, 'team_id', p_team_id),
        'projects.project_applications', v_app
    );

    SELECT NULLIF(trim(coalesce(up.first_name, '') || ' ' || coalesce(up.last_name, '')), ''), up.username
      INTO v_name, v_username
      FROM org.users_public up
     WHERE up.user_id = v_actor;

    PERFORM comms.fn_notify(
        v_project.owner_user_id,
        'application.received',
        format('%s applied to %s', COALESCE(v_team_name, v_name, 'A freelancer'), COALESCE(v_role_title, v_stage.name)),
        v_project.title || ' · ' || v_stage.name
            || CASE WHEN v_message IS NOT NULL THEN ' — ' || left(v_message, 140) ELSE '' END,
        'projects.project_applications',
        v_app,
        jsonb_build_object(
            'project_slug', v_project.slug,
            'project_title', v_project.title,
            'stage_id', v_stage.id,
            'stage_name', v_stage.name,
            'role_title', v_role_title
        ),
        v_actor,
        'project',
        v_project.id,
        NULL,
        CASE WHEN v_username IS NOT NULL THEN '/messages/dm-' || v_username ELSE NULL END
    );

    RETURN jsonb_build_object(
        'id', v_app,
        'projectId', v_project.id,
        'projectSlug', v_project.slug,
        'ownerUserId', v_project.owner_user_id,
        'stageId', v_stage.id,
        'roleId', p_role_id,
        'applicantType', CASE WHEN p_team_id IS NULL THEN 'freelancer' ELSE 'team' END,
        'teamId', p_team_id,
        'status', 'pending',
        'message', v_message
    );
END;
$$;

COMMENT ON FUNCTION projects.apply_to_project(text, text, uuid, text, uuid, jsonb) IS
'A freelancer applies, as themselves or (p_team_id) on behalf of a team they may bind to work, to a stage (optionally one of its staffing roles) of an active, public or unlisted project. A team must pass projects.fn_assert_team_can_apply (bind_seat, active, two active members, payout-ready). p_answers answers the project''s screening questions (Decision #779): kept only for questions asked, a required unconditional one must be answered, text masked in the protected phase, stored with the questions as asked. Masks the cover note in the protected phase, records a pending application (metered against the applicant''s proposal allowance by trigger), and notifies the owner (application.received). Project and stage accept a slug or a uuid.';

REVOKE ALL ON FUNCTION projects.apply_to_project(text, text, uuid, text, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.apply_to_project(text, text, uuid, text, uuid, jsonb) TO authenticated;

-- #endregion

-- #region 6c. withdraw_application — the applicant takes a pending proposal back
-- Withdrawing is the applicant's own act and the only way an application becomes `withdrawn`. The
-- status flip is what `trg_refund_withdrawn_application` listens for, so the proposal's unit returns
-- to the applicant's weekly allowance in this same transaction — selectivity is never punished twice.
-- The buffer token is NOT returned: the drip exists to stop bursts, and an apply → withdraw loop that
-- refilled it would let a sender notify the same client without limit.
--
-- The person who filed it may withdraw it, and so may anyone who could have filed it for the team
-- (`bind_seat`). Only a pending application can be withdrawn; an answered one is history. The owner
-- who was told of the request (`application.received`) is told it was taken back
-- (`application.withdrawn`), deep-linked to the conversation with the applicant.
CREATE OR REPLACE FUNCTION projects.withdraw_application(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org, auth
AS $$
DECLARE
    v_actor       uuid := auth.uid();
    v_app         projects.project_applications%ROWTYPE;
    v_owner       uuid;
    v_slug        text;
    v_title       text;
    v_target_name text;
    v_name        text;
    v_username    text;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to withdraw an application.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_app FROM projects.project_applications pa
     WHERE pa.id = p_application_id
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Application % not found.', p_application_id USING ERRCODE = 'no_data_found';
    END IF;

    IF NOT (
        v_app.applicant_user_id = v_actor
        OR (v_app.applicant_type = 'team' AND org.is_team_lead(v_app.applicant_profile_id))
    ) THEN
        RAISE EXCEPTION 'Only the applicant can withdraw this application.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_app.status <> 'pending' THEN
        RAISE EXCEPTION 'Only a pending application can be withdrawn.' USING ERRCODE = 'check_violation';
    END IF;

    UPDATE projects.project_applications
       SET status = 'withdrawn'
     WHERE id = v_app.id;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v_app.project_id, v_actor, 'application_withdrawn',
        jsonb_build_object('application_id', v_app.id),
        'projects.project_applications', v_app.id
    );

    SELECT p.owner_user_id, p.slug, p.title INTO v_owner, v_slug, v_title
    FROM projects.projects p WHERE p.id = v_app.project_id;

    SELECT COALESCE(sr.role_title, s.name) INTO v_target_name
    FROM projects.project_application_targets pat
    LEFT JOIN projects.stage_staffing_roles sr ON pat.target_type = 'role' AND sr.id = pat.target_id
    LEFT JOIN projects.stage_open_seats os ON pat.target_type = 'seat' AND os.id = pat.target_id
    LEFT JOIN projects.project_stages s
           ON s.id = CASE pat.target_type
                        WHEN 'stage' THEN pat.target_id
                        WHEN 'role' THEN sr.project_stage_id
                        ELSE os.project_stage_id
                     END
    WHERE pat.application_id = v_app.id
    ORDER BY CASE pat.target_type WHEN 'seat' THEN 0 WHEN 'role' THEN 1 ELSE 2 END
    LIMIT 1;

    SELECT NULLIF(trim(coalesce(up.first_name, '') || ' ' || coalesce(up.last_name, '')), ''), up.username
      INTO v_name, v_username
      FROM org.users_public up
     WHERE up.user_id = v_app.applicant_user_id;
    IF v_app.applicant_type = 'team' THEN
        SELECT t.name INTO v_name FROM org.teams t WHERE t.id = v_app.applicant_profile_id;
    END IF;

    PERFORM comms.fn_notify(
        v_owner,
        'application.withdrawn',
        format('%s withdrew their application to %s', COALESCE(v_name, 'A freelancer'), COALESCE(v_target_name, v_title)),
        v_title || CASE WHEN v_target_name IS NOT NULL THEN ' · ' || v_target_name ELSE '' END,
        'projects.project_applications',
        v_app.id,
        jsonb_build_object('project_slug', v_slug, 'project_title', v_title, 'target_name', v_target_name),
        v_actor,
        'project',
        v_app.project_id,
        NULL,
        CASE WHEN v_username IS NOT NULL THEN '/messages/dm-' || v_username ELSE NULL END
    );

    RETURN jsonb_build_object('id', v_app.id, 'status', 'withdrawn', 'refunded', 1);
END;
$$;

COMMENT ON FUNCTION projects.withdraw_application(uuid) IS
'The applicant (or a member who may bind the applying team) withdraws a pending application. The status flip refunds one weekly proposal unit through trg_refund_withdrawn_application; the anti-burst buffer token is not returned. The project owner is notified (application.withdrawn).';

-- #endregion

-- #region 6d. list_my_applications — the proposals the caller has sent
-- Every application the caller filed, plus those filed for a team they belong to, newest first, with
-- the names a list needs (project, stage, role, team) resolved here. The applicant may not be able to
-- read a project that has since gone private, and the title they applied to is still theirs to see,
-- so the names are read with the definer's rights; the ROWS are scoped to the caller.
-- `p_project` narrows to one project (slug or uuid) — the listing page asks "have I applied here?".
-- `p_team` narrows to the applications filed for one team, whoever filed them — the team console's
-- Proposals view (Teams C5). It narrows the caller's rows, never widens them, and it applies before the
-- 200-row cap, so a member's own proposals cannot push the team's out of the list.
CREATE OR REPLACE FUNCTION projects.list_my_applications(
    p_project text DEFAULT NULL,
    p_team    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_actor uuid := auth.uid();
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to see your proposals.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN COALESCE((
        SELECT jsonb_agg(row_to_json(r)::jsonb ORDER BY r."createdAt" DESC)
        FROM (
            SELECT
                pa.id,
                pa.status,
                pa.applicant_type AS "applicantType",
                CASE WHEN pa.applicant_type = 'team' THEN pa.applicant_profile_id END AS "teamId",
                CASE WHEN pa.applicant_type = 'team' THEN t.name END AS "teamName",
                (pa.applicant_user_id = v_actor
                    OR (pa.applicant_type = 'team' AND org.is_team_lead(pa.applicant_profile_id))) AS "canWithdraw",
                p.slug AS "projectSlug",
                p.title AS "projectTitle",
                s.slug AS "stageSlug",
                s.name AS "stageName",
                sr.role_title AS "roleTitle",
                pa.created_at AS "createdAt"
            FROM projects.project_applications pa
            JOIN projects.projects p ON p.id = pa.project_id
            LEFT JOIN projects.project_application_targets pat ON pat.application_id = pa.id
            LEFT JOIN projects.stage_staffing_roles sr
                   ON pat.target_type = 'role' AND sr.id = pat.target_id
            LEFT JOIN projects.stage_open_seats os
                   ON pat.target_type = 'seat' AND os.id = pat.target_id
            LEFT JOIN projects.project_stages s
                   ON s.id = CASE pat.target_type
                                WHEN 'stage' THEN pat.target_id
                                WHEN 'role' THEN sr.project_stage_id
                                ELSE os.project_stage_id
                             END
            LEFT JOIN org.teams t ON pa.applicant_type = 'team' AND t.id = pa.applicant_profile_id
            WHERE (
                    pa.applicant_user_id = v_actor
                 OR (pa.applicant_type = 'team' AND org.is_active_team_member(pa.applicant_profile_id))
                  )
              AND (p_project IS NULL OR p.slug = p_project OR p.id::text = p_project)
              AND (p_team IS NULL OR (pa.applicant_type = 'team' AND pa.applicant_profile_id = p_team))
            ORDER BY pa.created_at DESC
            LIMIT 200
        ) r
    ), '[]'::jsonb);
END;
$$;

COMMENT ON FUNCTION projects.list_my_applications(text, uuid) IS
'The applications the caller filed or that were filed for a team they belong to, newest first, with project, stage, role and team names and whether the caller may withdraw each. p_project narrows to one project (slug or uuid); p_team to the applications filed for one team.';

-- #endregion

-- #region 7. assign_from_application — AC4/AC5/AC6 atomic accept → assignment
-- Accepting an application binds the applicant to the target's stage — a posted seat's, a staffing
-- role's, or the stage itself (`apply_to_project`). The whole body runs in one transaction; a
-- per-assignee advisory xact-lock serialises concurrent accepts of the *same* candidate so the
-- conflict guard + unique index cannot be raced into a double-booking (AC6). Only a seat is FILLED
-- (and its other applicants rejected and told, `application.declined` with reason `seat_filled`): a
-- role or a stage can take more than one person.
--
-- Lock order is seat row → application row → candidate advisory lock. Every accept of one seat queues
-- on the seat row before it holds any application row, so two candidates accepted for one seat run
-- one after the other and the winner's auto-reject never waits on a rival's application lock. The
-- loser then finds the seat `filled` and is refused `unique_violation`, DETAIL `reason=seat_filled`.
CREATE OR REPLACE FUNCTION projects.assign_from_application(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org, auth
AS $$
DECLARE
    v_actor      uuid := auth.uid();
    v_project    uuid;
    v_seat       uuid;
    v_stage      uuid;
    v_type       text;
    v_profile    uuid;
    v_app_user   uuid;
    v_status     projects.application_status;
    v_target_type projects.application_target_type;
    v_target_id  uuid;
    v_assignee_type assignment_type;
    v_freelancer uuid;
    v_team       uuid;
    v_assignment uuid;
    v_lock_key   text;
    v_slug       text;
    v_title      text;
    v_stage_name text;
    v_seat_status text;
    v_rows       integer;
    v_owner_handle text;
    v_declined   record;
BEGIN
    SELECT pa.project_id, pa.applicant_type, pa.applicant_profile_id, pa.applicant_user_id,
           pat.target_type, pat.target_id
        INTO v_project, v_type, v_profile, v_app_user, v_target_type, v_target_id
    FROM projects.project_applications pa
    JOIN projects.project_application_targets pat ON pat.application_id = pa.id
    WHERE pa.id = p_application_id
    ORDER BY CASE pat.target_type WHEN 'seat' THEN 0 WHEN 'role' THEN 1 ELSE 2 END
    LIMIT 1;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Application % not found.', p_application_id USING ERRCODE = 'no_data_found';
    END IF;

    -- Staffing authority (Decision #145): the owner, the client business, or a delegated admin/manager.
    IF NOT projects.can_manage_project_members(v_project) THEN
        RAISE EXCEPTION 'Only the project owner, an admin or a manager may accept requests.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Accepting is hiring: on a business project it takes `hire` (or a delegate the project appointed).
    PERFORM projects.fn_assert_business_actor(v_project, 'hire', true);

    -- Accepting seats the applicant on paid work, which a minor cannot take (Decision #190).
    PERFORM org.fn_assert_adult(v_app_user);

    IF v_target_type = 'seat' THEN
        v_seat := v_target_id;
        SELECT s.project_stage_id, s.status INTO v_stage, v_seat_status
        FROM projects.stage_open_seats s
        WHERE s.id = v_seat
        FOR UPDATE;
    ELSIF v_target_type = 'role' THEN
        SELECT r.project_stage_id INTO v_stage FROM projects.stage_staffing_roles r WHERE r.id = v_target_id;
    ELSE
        v_stage := v_target_id;
    END IF;

    SELECT pa.status INTO v_status
    FROM projects.project_applications pa
    WHERE pa.id = p_application_id
    FOR UPDATE;

    IF v_stage IS NULL THEN
        RAISE EXCEPTION 'The stage this application named no longer exists.' USING ERRCODE = 'no_data_found';
    END IF;

    -- The loser of a two-candidate race was auto-rejected by the winner; it hears why, not "rejected".
    IF v_seat_status = 'filled' AND v_status IN ('pending', 'rejected') THEN
        RAISE EXCEPTION 'This seat has already been filled.'
            USING ERRCODE = 'unique_violation', DETAIL = 'reason=seat_filled';
    END IF;

    IF v_status <> 'pending' THEN
        RAISE EXCEPTION 'This application has already been %.', v_status USING ERRCODE = 'check_violation';
    END IF;

    IF v_seat IS NOT NULL AND v_seat_status <> 'open' THEN
        RAISE EXCEPTION 'This seat is no longer open.' USING ERRCODE = 'check_violation';
    END IF;

    v_assignee_type := v_type::assignment_type;
    IF v_assignee_type = 'freelancer' THEN
        v_freelancer := v_profile;
        v_lock_key   := 'freelancer:' || v_profile::text;
    ELSE
        v_team     := v_profile;
        v_lock_key := 'team:' || v_profile::text;
    END IF;

    -- The seat is paid work: the candidate must be payout-ready now, not only when they applied (#196).
    PERFORM finance.fn_assert_payout_ready(v_assignee_type::text, v_profile);

    -- Serialise concurrent accepts of this candidate before the conflict checks (AC6 atomicity).
    PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));

    -- Same-stage duplicate (nicer error than the unique-index violation).
    IF EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
        WHERE sa.project_stage_id = v_stage
            AND sa.assignee_type = v_assignee_type
            AND COALESCE(sa.freelancer_profile_id, sa.team_id) = v_profile
            AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed')
    ) THEN
        RAISE EXCEPTION 'This candidate is already assigned to the stage.' USING ERRCODE = 'unique_violation';
    END IF;

    -- Overlapping-slot conflict on any *other* live stage (AC6).
    IF projects.fn_assignee_slot_conflict(v_stage, v_assignee_type, v_freelancer, v_team) THEN
        RAISE EXCEPTION 'This candidate is already booked on an overlapping active stage.'
            USING ERRCODE = 'exclusion_violation';
    END IF;

    INSERT INTO projects.stage_assignments
        (project_stage_id, assignee_type, freelancer_profile_id, team_id, assigned_by, is_client_managed, status)
    VALUES
        (v_stage, v_assignee_type, v_freelancer, v_team, v_actor, false, 'assigned')
    RETURNING id INTO v_assignment;

    UPDATE projects.project_applications SET status = 'accepted', updated_at = now()
    WHERE id = p_application_id;

    SELECT p.slug, p.title, up.username INTO v_slug, v_title, v_owner_handle
    FROM projects.projects p
    LEFT JOIN org.users_public up ON up.user_id = p.owner_user_id
    WHERE p.id = v_project;
    SELECT s.name INTO v_stage_name FROM projects.project_stages s WHERE s.id = v_stage;

    -- A seat holds one person: fill it, then auto-reject and tell its other pending applicants.
    IF v_seat IS NOT NULL THEN
        UPDATE projects.stage_open_seats
        SET status = 'filled', filled_assignment_id = v_assignment
        WHERE id = v_seat AND status = 'open';
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows = 0 THEN
            RAISE EXCEPTION 'This seat has already been filled.'
                USING ERRCODE = 'unique_violation', DETAIL = 'reason=seat_filled';
        END IF;

        FOR v_declined IN
            UPDATE projects.project_applications pa
            SET status = 'rejected', updated_at = now()
            FROM projects.project_application_targets pat
            WHERE pat.application_id = pa.id AND pat.target_type = 'seat' AND pat.target_id = v_seat
                AND pa.id <> p_application_id AND pa.status = 'pending'
            RETURNING pa.id, pa.applicant_user_id
        LOOP
            PERFORM comms.fn_notify(
                v_declined.applicant_user_id,
                'application.declined',
                format('Your application to %s was declined', COALESCE(v_stage_name, v_title)),
                v_title || CASE WHEN v_stage_name IS NOT NULL THEN ' · ' || v_stage_name ELSE '' END
                    || ' — the seat was filled.',
                'projects.project_applications',
                v_declined.id,
                jsonb_build_object('project_slug', v_slug, 'project_title', v_title,
                                   'stage_id', v_stage, 'stage_name', v_stage_name,
                                   'reason', 'seat_filled'),
                v_actor,
                'project',
                v_project,
                NULL,
                CASE WHEN v_owner_handle IS NOT NULL THEN '/messages/dm-' || v_owner_handle ELSE NULL END
            );
        END LOOP;
    END IF;

    -- Enrol the freelancer as a project participant so the roster / access checks pick them up.
    IF v_assignee_type = 'freelancer' THEN
        INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
        SELECT v_project, 'freelancer', v_freelancer, 'assignee'
        WHERE NOT EXISTS (
            SELECT 1 FROM projects.project_participants pp
            WHERE pp.project_id = v_project AND pp.profile_id = v_freelancer AND pp.profile_type = 'freelancer'
        );
    END IF;

    -- AC5: an open stage moves to "assigned" the moment its first seat is filled.
    UPDATE projects.project_stages
    SET status = 'assigned'::stage_status
    WHERE id = v_stage AND status = 'open'::stage_status;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v_project, v_actor, 'seat_assigned',
        jsonb_build_object('application_id', p_application_id, 'seat_id', v_seat, 'stage_id', v_stage,
                           'assignment_id', v_assignment, 'assignee_type', v_type,
                           'target_type', v_target_type),
        'projects.stage_assignments', v_assignment
    );

    -- Tell the applicant, through the router; they are a participant now, so the project routes.
    PERFORM comms.fn_notify(
        v_app_user,
        'application.accepted',
        format('Your application to %s was accepted', COALESCE(v_stage_name, v_title)),
        v_title || CASE WHEN v_stage_name IS NOT NULL THEN ' · ' || v_stage_name ELSE '' END,
        'projects.project_applications',
        p_application_id,
        jsonb_build_object('project_slug', v_slug, 'project_title', v_title,
                           'stage_id', v_stage, 'stage_name', v_stage_name),
        v_actor,
        'project',
        v_project,
        NULL,
        '/projects/' || v_slug
    );

    RAISE LOG '[STAFFING_RPC] assign_from_application ok application=% assignment=% stage=% type=%',
        p_application_id, v_assignment, v_stage, v_type;

    RETURN projects.fn_serialize_application(p_application_id);
END;
$$;

-- #endregion

-- #region 7b. reject_application — the managing side declines an applicant
-- The other answer to an inbound request (the Members tab's Requests section). The application becomes
-- `rejected` — the status a filled seat already gives its other applicants, so "declined" and "not
-- selected" are one state to the applicant — and they are told (`application.declined`), deep-linked to
-- their conversation with the owner. Nothing else moves: no assignment existed, so nothing is released.
-- The row is locked first so a concurrent accept and decline of the same application cannot both land.
CREATE OR REPLACE FUNCTION projects.reject_application(p_application_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org, auth
AS $$
DECLARE
    v_actor    uuid := auth.uid();
    v_project  uuid;
    v_app_user uuid;
    v_status   projects.application_status;
    v_slug     text;
    v_title    text;
    v_owner    text;
BEGIN
    SELECT pa.project_id, pa.applicant_user_id, pa.status
        INTO v_project, v_app_user, v_status
    FROM projects.project_applications pa
    WHERE pa.id = p_application_id
    FOR UPDATE;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Application % not found.', p_application_id USING ERRCODE = 'no_data_found';
    END IF;

    IF NOT projects.can_manage_project_members(v_project) THEN
        RAISE EXCEPTION 'Only the project owner, an admin or a manager may decline requests.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire', true);

    IF v_status <> 'pending' THEN
        RAISE EXCEPTION 'This application has already been %.', v_status USING ERRCODE = 'check_violation';
    END IF;

    UPDATE projects.project_applications SET status = 'rejected', updated_at = now()
    WHERE id = p_application_id;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v_project, v_actor, 'application_rejected',
        jsonb_build_object('application_id', p_application_id),
        'projects.project_applications', p_application_id
    );

    SELECT p.slug, p.title, up.username INTO v_slug, v_title, v_owner
    FROM projects.projects p
    LEFT JOIN org.users_public up ON up.user_id = p.owner_user_id
    WHERE p.id = v_project;

    PERFORM comms.fn_notify(
        v_app_user,
        'application.declined',
        format('Your application to %s was declined', v_title),
        v_title,
        'projects.project_applications',
        p_application_id,
        jsonb_build_object('project_slug', v_slug, 'project_title', v_title),
        v_actor,
        'project',
        v_project,
        NULL,
        CASE WHEN v_owner IS NOT NULL THEN '/messages/dm-' || v_owner ELSE NULL END
    );

    RAISE LOG '[STAFFING_RPC] reject_application ok application=% project=%', p_application_id, v_project;

    RETURN projects.fn_serialize_application(p_application_id);
END;
$$;

COMMENT ON FUNCTION projects.reject_application(uuid) IS
'The project''s staffing authority (can_manage_project_members) declines a pending application: it becomes rejected, the decision is logged on project_activity, and the applicant is notified (application.declined). Anything not pending is refused naming its status.';

-- #endregion

-- #region 8. Serializers + read-model
CREATE OR REPLACE FUNCTION projects.fn_serialize_seat(p_seat_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org
AS $$
    SELECT jsonb_build_object(
        'id', s.id,
        'stageId', s.project_stage_id,
        'description', s.description_of_need,
        'budgetMinCents', s.budget_min_cents,
        'budgetMaxCents', s.budget_max_cents,
        'requireProposals', s.require_proposals,
        'status', s.status,
        'filledAssignmentId', s.filled_assignment_id,
        'createdAt', s.created_at,
        'requiredSkills', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', sk.id, 'name', sk.label) ORDER BY sk.label)
            FROM projects.stage_open_seat_skills ss
            JOIN org.skills sk ON sk.id = ss.skill_id
            WHERE ss.seat_id = s.id
        ), '[]'::jsonb),
        'applicationCount', (
            SELECT count(*)
            FROM projects.project_application_targets pat
            JOIN projects.project_applications pa ON pa.id = pat.application_id
            WHERE pat.target_type = 'seat' AND pat.target_id = s.id AND pa.status = 'pending'
        )
    )
    FROM projects.stage_open_seats s
    WHERE s.id = p_seat_id;
$$;

CREATE OR REPLACE FUNCTION projects.fn_serialize_application(p_application_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org
AS $$
    SELECT jsonb_build_object(
        'id', pa.id,
        'projectId', pa.project_id,
        'seatId', (SELECT pat.target_id FROM projects.project_application_targets pat
                   WHERE pat.application_id = pa.id AND pat.target_type = 'seat' LIMIT 1),
        'applicantType', pa.applicant_type,
        'applicantProfileId', pa.applicant_profile_id,
        'applicantUserId', pa.applicant_user_id,
        'applicantName', COALESCE(NULLIF(TRIM(CONCAT_WS(' ', up.first_name, up.last_name)), ''), up.username),
        'message', pa.message,
        'status', pa.status,
        'createdAt', pa.created_at
    )
    FROM projects.project_applications pa
    LEFT JOIN org.users_public up ON up.user_id = pa.applicant_user_id
    WHERE pa.id = p_application_id;
$$;

-- get_stage_staffing — one payload with the stage's seats (each with skills + applicant list) so the
-- staffing surface hydrates in a single round-trip. Guarded by has_project_access.
CREATE OR REPLACE FUNCTION projects.get_stage_staffing(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_result jsonb;
BEGIN
    IF NOT projects.has_project_access(p_project_id) THEN
        RAISE EXCEPTION 'You do not have access to this project.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT jsonb_build_object(
        'seats', COALESCE((
            SELECT jsonb_agg(
                projects.fn_serialize_seat(s.id) || jsonb_build_object(
                    'applications', COALESCE((
                        SELECT jsonb_agg(projects.fn_serialize_application(pa.id) ORDER BY pa.created_at)
                        FROM projects.project_application_targets pat
                        JOIN projects.project_applications pa ON pa.id = pat.application_id
                        WHERE pat.target_type = 'seat' AND pat.target_id = s.id
                    ), '[]'::jsonb)
                ) ORDER BY s.created_at
            )
            FROM projects.stage_open_seats s
            WHERE s.project_stage_id = p_stage_id
        ), '[]'::jsonb),
        'assignments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', sa.id,
                'assigneeType', sa.assignee_type,
                'freelancerProfileId', sa.freelancer_profile_id,
                'teamId', sa.team_id,
                'status', sa.status,
                'createdAt', sa.created_at
            ) ORDER BY sa.created_at)
            FROM projects.stage_assignments sa
            WHERE sa.project_stage_id = p_stage_id
        ), '[]'::jsonb)
    ) INTO v_result;

    RETURN v_result;
END;
$$;


-- ============================================================================
-- Service instantiation — the 30-day sweep for un-funded pipeline drafts.
--
-- "Add to Projects" on a Pipeline listing copies the seller's blueprint into the buyer's workspace as
-- `status = 'draft'`, `visibility = 'unlisted'`, with every `stage_assignments` row parked at
-- `pending_funding`. No money moves and nothing is reserved, which is the point: a pipeline is
-- staffed and then bought against, one ticket at a time (PRODUCT_SPEC.md §Creation & Purchasing
-- Gate).
--
-- A draft nobody ever funds is clutter rather than history, so it is reclaimed after 30 days of
-- inactivity — by SOFT ARCHIVAL. Nothing here deletes a row (root CLAUDE.md §7): the status becomes
-- `archived`, `archived_at` is stamped, and the project and its stages stay exactly where they were.
--
-- The three predicates are each load-bearing:
--   * `source_blueprint_id IS NOT NULL` — only instantiated drafts are in scope. A project somebody
--     built by hand is theirs, however long it sits.
--   * `status = 'draft'` — anything that has moved on has left the sweep's reach by definition.
--   * no funded stage — funding does not POSTPONE the deadline, it REMOVES it. A pipeline somebody
--     has paid into is an engagement, and no amount of subsequent idleness makes it an abandoned
--     draft again.
-- ============================================================================
CREATE OR REPLACE FUNCTION projects.fn_archive_stale_service_drafts (p_now timestamptz DEFAULT now())
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_idle_days integer;
    v_archived  integer := 0;
BEGIN
    -- The window is a platform parameter rather than a literal, so it can be tuned without a
    -- migration — and it is mirrored by `DRAFT_IDLE_DAYS` in `@projective/types/services`, which the
    -- app reads to tell the buyer when their draft expires. Two places, one number: if they disagree
    -- the interface promises a date the job does not honour.
    SELECT COALESCE((value #>> '{}')::integer, 30)
      INTO v_idle_days
      FROM security.platform_params
     WHERE key = 'service_draft_idle_days';

    IF v_idle_days IS NULL THEN
        v_idle_days := 30;
    END IF;

    WITH stale AS (
        UPDATE projects.projects p
           SET status      = 'archived',
               archived_at = p_now,
               updated_at  = p_now
         WHERE p.status = 'draft'
           AND p.source_blueprint_id IS NOT NULL
           AND p.last_activity_at < p_now - make_interval(days => v_idle_days)
           -- No stage has been funded. `fn_stage_is_funded` is not assumed to exist here; the
           -- escrow record is the authoritative evidence that money moved, and it is what a dispute
           -- would be resolved against.
           AND NOT EXISTS (
               SELECT 1
                 FROM projects.project_stages ps
                 JOIN finance.escrows e ON e.project_stage_id = ps.id
                WHERE ps.project_id = p.id
           )
        RETURNING 1
    )
    SELECT count(*) INTO v_archived FROM stale;

    RETURN v_archived;
END;
$$;

COMMENT ON FUNCTION projects.fn_archive_stale_service_drafts (timestamptz) IS
'Soft-archives instantiated pipeline drafts idle for `service_draft_idle_days` (default 30) with no funded stage. Never deletes. Returns the number archived.';

-- Scheduled daily as `archive-stale-service-drafts` by the job registry (`ops.scheduled_jobs`,
-- 00005060). The application-side twin (`ProjectBackendService.sweepStaleDrafts`) covers the fixture
-- path where there is no database at all.

-- #region 10. Project invitations — issue, answer, and the removal that undoes an acceptance
--
-- The client-led half of `PRODUCT_SPEC.md` §The Hiring Process ("The Outbound Invitation"). Four
-- functions, one transaction each, so an invitation and the notification that announces it — or an
-- acceptance and the participant row it grants — cannot exist without each other.
--
-- Why RPCs rather than the fat service writing the table through PostgREST under the owner's RLS:
--   1. `comms.fn_notify` is EXECUTE-granted to `service_role` only (00002510), so the only place an
--      application-tier write can emit through the notification ROUTER — the one implementation of
--      the recipient's channel, quiet-hours, mute and digest preferences — is a DEFINER function.
--      Issuing the row and routing the notice in one body is what makes "an invitation the invitee
--      was never told about" and "a notice about an invitation that rolled back" both impossible.
--   2. An acceptance touches THREE tables (the invitation, `project_participants`, `stage_assignments`)
--      and PostgREST gives one statement per round trip with no transaction around them.
--   3. `placeholder` is DERIVED here, never accepted from a caller (see the column comment): a caller
--      who could mark a live project's invitation "placeholder" could invite somebody onto a priced
--      stage while stating no price.
--
-- Authorisation is the owner's alone, matching the `Owner manages invitations` policy on the table:
-- DEFINER bypasses RLS, so the check the policy would have made is made here, explicitly, first.
-- ---------------------------------------------------------------------------------------------

-- projects.invite_to_project(project, stage, target, role, message, offer, answers) -> invitation id
--
-- One row, one stage (or NULL for a whole-project invitation). The invitee is addressed by IDENTITY
-- (Decision #108/#109) — the fat service resolved the `@handle` to a user id — so `target_email`
-- stays NULL. The re-invitation cooldown is enforced HERE as well as in the fat service: 48 days from
-- the latest decline for this (project, invitee), the same figure as `INVITE_COOLDOWN_DAYS` in
-- `packages/types/projects/hire.ts` (a contract test pins the two together). Refused as
-- `check_violation` with the date it lifts, in the same words the service uses.
CREATE OR REPLACE FUNCTION projects.invite_to_project(
    p_project_id        uuid,
    p_stage_id          uuid,
    p_target_user_id    uuid,
    p_role              text,
    p_message           text DEFAULT '',
    p_offer_price_cents bigint DEFAULT NULL,
    p_answers           jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org, auth
AS $$
DECLARE
    v_actor        uuid := auth.uid();
    v_project      projects.projects%ROWTYPE;
    v_stage_name   text;
    v_stage_price  bigint;
    v_price        bigint;
    v_placeholder  boolean;
    v_cooldown_end timestamptz;
    v_inviter_name text;
    v_inviter_slug text;
    v_id           uuid;
    v_title        text;
    v_body         text;
    v_message      text := COALESCE(p_message, '');
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to invite someone to a project.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_project FROM projects.projects WHERE id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.can_manage_project_members(p_project_id) THEN
        RAISE EXCEPTION 'Only the project owner, an admin or a manager may invite people to it.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(p_project_id, 'hire', true);
    IF v_project.status IN ('archived', 'cancelled', 'completed') THEN
        RAISE EXCEPTION 'This project is closed — nobody can be invited to it.' USING ERRCODE = 'check_violation';
    END IF;
    IF p_target_user_id = v_actor OR p_target_user_id = v_project.owner_user_id
        OR p_target_user_id IS NOT DISTINCT FROM v_project.client_user_id THEN
        RAISE EXCEPTION 'You are already on this project.' USING ERRCODE = 'check_violation';
    END IF;
    -- Nobody invites a person they are in a block with, and a delegate cannot invite someone the
    -- project's owner is in a block with (Decision #749): PB403.
    PERFORM org.fn_refuse_if_blocked(v_actor, p_target_user_id, 'invite', v_project.owner_user_id);
    IF p_role IS NULL OR p_role NOT IN ('admin', 'manager', 'freelancer', 'member', 'guest') THEN
        RAISE EXCEPTION 'That is not a role an invitation can grant.' USING ERRCODE = 'check_violation';
    END IF;
    -- A delegate staffs the project; appointing another delegate is the owner's call.
    IF p_role IN ('admin', 'manager') AND NOT projects.can_edit_project_details(p_project_id) THEN
        RAISE EXCEPTION 'Only the project owner may invite an admin or a manager.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_role IN ('admin', 'manager') THEN
        PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
    END IF;

    -- The stage, when named, must be THIS project's. The FK only names the table.
    IF p_stage_id IS NOT NULL THEN
        SELECT s.name, s.unit_price_cents INTO v_stage_name, v_stage_price
        FROM projects.project_stages s
        WHERE s.id = p_stage_id AND s.project_id = p_project_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That stage is not part of this project.' USING ERRCODE = 'check_violation';
        END IF;
        -- A seat they already hold is not one they can be invited to.
        IF EXISTS (
            SELECT 1 FROM projects.stage_assignments sa
            WHERE sa.project_stage_id = p_stage_id
                AND sa.assignee_type = 'freelancer'
                AND sa.freelancer_profile_id = p_target_user_id
                AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed')
        ) THEN
            RAISE EXCEPTION 'This person is already assigned to that stage.' USING ERRCODE = 'unique_violation';
        END IF;
    ELSIF EXISTS (
        SELECT 1 FROM projects.project_participants pp
        WHERE pp.project_id = p_project_id AND pp.profile_type = 'freelancer' AND pp.profile_id = p_target_user_id
    ) THEN
        RAISE EXCEPTION 'This person is already on the project.' USING ERRCODE = 'unique_violation';
    END IF;

    -- The re-invitation cooldown — the invitee's no is honoured for 48 days from the decline.
    SELECT max(i.declined_at) + interval '48 days' INTO v_cooldown_end
    FROM projects.project_invitations i
    WHERE i.project_id = p_project_id
        AND i.target_user_id = p_target_user_id
        AND i.status = 'declined';
    IF v_cooldown_end IS NOT NULL AND v_cooldown_end > now() THEN
        -- DETAIL carries the exact instant (ISO 8601, UTC) so the service can answer with the
        -- reopening timestamp as well as the sentence.
        RAISE EXCEPTION 'You can invite this freelancer to this project again after %.',
            to_char(v_cooldown_end AT TIME ZONE 'UTC', 'FMDD Mon YYYY')
            USING ERRCODE = 'check_violation',
                  DETAIL = 'reopens_at=' || to_char(v_cooldown_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    END IF;

    -- The intro is the first thing a stranger reads from this client, so it is held to the protected
    -- phase's PII rule before it is stored, quoted in the notice, or posted as the opening DM.
    IF v_message <> '' AND projects.is_protected_phase(p_project_id) THEN
        SELECT m.masked INTO v_message FROM comms.mask_pii(v_message) m;
    END IF;

    -- The terms as RECORDED: a stated figure, else the stage's configured rate (the project budget for
    -- a whole-project offer). A draft, or an offer with no figure anywhere, is a placeholder.
    v_price := COALESCE(p_offer_price_cents, CASE WHEN p_stage_id IS NULL THEN v_project.budget_amount_cents ELSE v_stage_price END);
    v_placeholder := v_project.status = 'draft' OR v_price IS NULL;

    BEGIN
        INSERT INTO projects.project_invitations (
            project_id, project_stage_id, target_user_id, role, inviter_user_id, token,
            message, offer_price_cents, answers, placeholder, status, expires_at
        ) VALUES (
            -- Schema-qualified: pgcrypto is installed into `extensions`, which this function's
            -- search_path deliberately does not include, and an unqualified call raises 42883 at
            -- RUN time (plpgsql defers resolution) — the function creates cleanly and fails on
            -- its first real call.
            p_project_id, p_stage_id, p_target_user_id, p_role, v_actor, encode(extensions.gen_random_bytes(32), 'hex'),
            v_message, p_offer_price_cents, COALESCE(p_answers, '{}'::jsonb), v_placeholder,
            'pending', now() + interval '14 days'
        )
        RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
        -- `uq_project_invitations_open_seat`: one open offer per (project, stage, person).
        RAISE EXCEPTION 'An invitation to this person for this stage is already pending.' USING ERRCODE = 'unique_violation';
    END;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        p_project_id, v_actor, 'invitation_sent',
        jsonb_build_object('invitation_id', v_id, 'stage_id', p_stage_id, 'target_user_id', p_target_user_id,
                           'role', p_role, 'placeholder', v_placeholder),
        'projects.project_invitations', v_id
    );

    -- Tell the invitee, through the router. `stage.invite` is the catalog's invitation event for both
    -- grains — a whole-project offer is the same product event addressed to the whole engagement —
    -- and its policy (work · high · in_app + push + email · mutable) is what the recipient's
    -- preferences are intersected with. The deep link is the conversation the two share, which is
    -- where the invitee can answer today; the catalog's `/projects/{context_id}` template would mint
    -- a uuid address the router no longer serves (Decision #88).
    SELECT trim(coalesce(up.first_name, '') || ' ' || coalesce(up.last_name, '')), up.username
        INTO v_inviter_name, v_inviter_slug
    FROM org.users_public up WHERE up.user_id = v_actor;
    v_inviter_name := NULLIF(v_inviter_name, '');
    v_title := format('%s invited you to %s',
        COALESCE(v_inviter_name, 'A client'),
        COALESCE(v_stage_name, v_project.title));
    v_body := v_project.title
        || CASE WHEN v_stage_name IS NOT NULL THEN ' · ' || v_stage_name ELSE '' END
        || CASE WHEN v_message <> '' THEN ' — ' || left(v_message, 140) ELSE '' END;

    PERFORM comms.fn_notify(
        p_target_user_id,
        'stage.invite',
        v_title,
        v_body,
        'projects.project_invitations',
        v_id,
        jsonb_build_object(
            'project_slug', v_project.slug,
            'project_title', v_project.title,
            'stage_id', p_stage_id,
            'stage_name', v_stage_name,
            'offer_price_cents', v_price,
            'currency', v_project.currency,
            'placeholder', v_placeholder
        ),
        v_actor,
        'project',
        p_project_id,
        NULL,
        CASE WHEN v_inviter_slug IS NOT NULL THEN '/messages/dm-' || v_inviter_slug ELSE NULL END
    );

    RETURN v_id;
END;
$$;

COMMENT ON FUNCTION projects.invite_to_project(uuid, uuid, uuid, text, text, bigint, jsonb) IS
'Issues one identity-addressed project (or stage) invitation as the project''s staffing authority (can_manage_project_members; only review authority may offer admin or manager), derives `placeholder` from the project status and the resolved offer, enforces the 48-day re-invitation cooldown, and emits a `stage.invite` notification to the invitee through comms.fn_notify in the same transaction.';

REVOKE ALL ON FUNCTION projects.invite_to_project(uuid, uuid, uuid, text, text, bigint, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.invite_to_project(uuid, uuid, uuid, text, text, bigint, jsonb) TO authenticated;

-- projects.fn_apply_invitation_decision(invitation, accept, actor) -> jsonb
--
-- The ONE implementation of an invitation's answer, written to be called from two doors:
-- `respond_to_project_invitation` (the invitee, below) and — in DEVELOPMENT ONLY, through the
-- service-role client — the Dev Tools Invites window, which forces a decision so an invite flow can
-- be walked through every state without a second account. Neither door has a copy of the body, which
-- is how the forced path is guaranteed to write exactly the rows a real acceptance writes.
--
-- No client grant. `p_actor` is who the decision is recorded AS; the caller has already established
-- who may make it. A function that trusted a caller-supplied actor and was reachable from PostgREST
-- would be a forgery primitive, so it is reachable only by `service_role` and by the invitee's
-- wrapper.
CREATE OR REPLACE FUNCTION projects.fn_apply_invitation_decision(
    p_invitation_id uuid,
    p_accept        boolean,
    p_actor         uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org, auth
AS $$
DECLARE
    v_inv          projects.project_invitations%ROWTYPE;
    v_project      projects.projects%ROWTYPE;
    v_participant  uuid;
    v_assignment   uuid;
    v_seat_stage   uuid;
    v_stage_name   text;
    v_invitee_name text;
    v_type         text;
    v_title        text;
BEGIN
    SELECT * INTO v_inv FROM projects.project_invitations WHERE id = p_invitation_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation % not found.', p_invitation_id USING ERRCODE = 'no_data_found';
    END IF;
    IF v_inv.status <> 'pending' THEN
        RAISE EXCEPTION 'This invitation has already been %.', v_inv.status USING ERRCODE = 'check_violation';
    END IF;
    IF v_inv.expires_at IS NOT NULL AND v_inv.expires_at <= now() THEN
        -- The reader noticed what the sweep has not yet: record it, then refuse.
        UPDATE projects.project_invitations SET status = 'expired' WHERE id = p_invitation_id;
        RAISE EXCEPTION 'This invitation has expired.' USING ERRCODE = 'check_violation';
    END IF;
    IF v_inv.target_user_id IS NULL THEN
        RAISE EXCEPTION 'An email-addressed invitation is accepted through its link.' USING ERRCODE = 'check_violation';
    END IF;

    SELECT * INTO v_project FROM projects.projects WHERE id = v_inv.project_id;
    IF v_inv.project_stage_id IS NOT NULL THEN
        SELECT s.name INTO v_stage_name FROM projects.project_stages s WHERE s.id = v_inv.project_stage_id;
    END IF;
    SELECT NULLIF(trim(coalesce(up.first_name, '') || ' ' || coalesce(up.last_name, '')), '')
        INTO v_invitee_name
    FROM org.users_public up WHERE up.user_id = v_inv.target_user_id;

    IF NOT p_accept THEN
        UPDATE projects.project_invitations
        SET status = 'declined', declined_at = now()
        WHERE id = p_invitation_id;

        INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
        VALUES (v_inv.project_id, p_actor, 'invitation_declined',
                jsonb_build_object('invitation_id', p_invitation_id, 'stage_id', v_inv.project_stage_id),
                'projects.project_invitations', p_invitation_id);

        v_type := 'invitation.declined';
        v_title := format('%s declined your invitation to %s',
            COALESCE(v_invitee_name, 'The freelancer'), COALESCE(v_stage_name, v_project.title));
    ELSE
        -- A freelancer invitation is an offer of paid work; a manager's is not (Decision #196).
        IF v_inv.role = 'freelancer' THEN
            PERFORM finance.fn_assert_payout_ready('freelancer', v_inv.target_user_id);
        END IF;
        -- Last of the gates: accepting a hire on a warned client's project needs the invitee's Informed
        -- Consent (Decision #486 (C)).
        PERFORM reviews.fn_assert_client_trust_consent(v_inv.project_id, v_inv.target_user_id);

        UPDATE projects.project_invitations
        SET status = 'accepted', accepted_at = now()
        WHERE id = p_invitation_id;

        -- The seat. A freelancer joins the project's roster the way the staffing RPC enrols one —
        -- `role = 'assignee'`, the only vocabulary `project_participants.role` has ever been written
        -- in — and takes the stage the invitation named. Any other role joins the roster as itself and
        -- holds no delivery seat: a manager invited to a stage oversees it rather than contributing.
        SELECT pp.id INTO v_participant
        FROM projects.project_participants pp
        WHERE pp.project_id = v_inv.project_id AND pp.profile_type = 'freelancer' AND pp.profile_id = v_inv.target_user_id;
        IF v_participant IS NULL THEN
            INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
            VALUES (v_inv.project_id, 'freelancer', v_inv.target_user_id,
                    CASE WHEN v_inv.role = 'freelancer' THEN 'assignee' ELSE v_inv.role END)
            RETURNING id INTO v_participant;
        END IF;

        -- The seat is the stage the invitation named. A whole-project invitation names none: on a
        -- single-stage shape (a Task, a flat one-off) that stage is the only seat there is, so it is
        -- taken; on a multi-stage run the freelancer joins unassigned and is invited onto stages one
        -- at a time (Decision #139).
        v_seat_stage := v_inv.project_stage_id;
        IF v_seat_stage IS NULL AND v_inv.role = 'freelancer' THEN
            SELECT min(ps.id::text)::uuid INTO v_seat_stage
            FROM projects.project_stages ps
            WHERE ps.project_id = v_inv.project_id
            HAVING count(*) = 1;
        END IF;

        IF v_inv.role = 'freelancer' AND v_seat_stage IS NOT NULL THEN
            IF NOT EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = v_inv.target_user_id) THEN
                RAISE EXCEPTION 'This person does not have a freelancer profile yet.' USING ERRCODE = 'check_violation';
            END IF;

            -- The application path's AC6 guard: the same per-candidate lock key, so an invitation and an
            -- application (or two invitations) accepted at once are serialised before the overlap check.
            PERFORM pg_advisory_xact_lock(hashtext('freelancer:' || v_inv.target_user_id::text));

            SELECT sa.id INTO v_assignment
            FROM projects.stage_assignments sa
            WHERE sa.project_stage_id = v_seat_stage
                AND sa.assignee_type = 'freelancer'
                AND sa.freelancer_profile_id = v_inv.target_user_id
                AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed');
            IF v_assignment IS NULL THEN
                IF projects.fn_assignee_slot_conflict(v_seat_stage, 'freelancer', v_inv.target_user_id, NULL) THEN
                    RAISE EXCEPTION 'You are already booked on an overlapping active stage.'
                        USING ERRCODE = 'exclusion_violation';
                END IF;
                INSERT INTO projects.stage_assignments
                    (project_stage_id, assignee_type, freelancer_profile_id, team_id, assigned_by, is_client_managed, status)
                VALUES
                    (v_seat_stage, 'freelancer', v_inv.target_user_id, NULL, v_inv.inviter_user_id, false,
                     -- A draft's acceptance parks the seat until publish, which promotes it
                     -- (`set_project_status`); once live the terms are settled and the seat is taken.
                     CASE WHEN v_project.status = 'draft' THEN 'pending_funding' ELSE 'assigned' END)
                RETURNING id INTO v_assignment;
            END IF;

            -- An open stage moves to "assigned" the moment its first seat is filled (the staffing RPC's own rule).
            UPDATE projects.project_stages
            SET status = 'assigned'::stage_status
            WHERE id = v_seat_stage AND status = 'open'::stage_status
                AND v_project.status <> 'draft';
        END IF;

        INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
        VALUES (v_inv.project_id, p_actor, 'invitation_accepted',
                jsonb_build_object('invitation_id', p_invitation_id, 'stage_id', v_inv.project_stage_id,
                                   'participant_id', v_participant, 'assignment_id', v_assignment),
                'projects.project_invitations', p_invitation_id);

        v_type := 'invitation.accepted';
        v_title := format('%s accepted your invitation to %s',
            COALESCE(v_invitee_name, 'The freelancer'), COALESCE(v_stage_name, v_project.title));
    END IF;

    -- Tell the inviter, through the router, with the members page as the deep link (slug-addressed).
    PERFORM comms.fn_notify(
        v_inv.inviter_user_id,
        v_type,
        v_title,
        v_project.title || CASE WHEN v_stage_name IS NOT NULL THEN ' · ' || v_stage_name ELSE '' END,
        'projects.project_invitations',
        p_invitation_id,
        jsonb_build_object('project_slug', v_project.slug, 'project_title', v_project.title,
                           'stage_id', v_inv.project_stage_id, 'stage_name', v_stage_name,
                           'accepted', p_accept),
        p_actor,
        'project',
        v_inv.project_id,
        NULL,
        '/projects/' || v_project.slug || '/members'
    );

    RETURN jsonb_build_object(
        'id', p_invitation_id,
        'status', CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END,
        'participant_id', v_participant,
        'assignment_id', v_assignment
    );
END;
$$;

COMMENT ON FUNCTION projects.fn_apply_invitation_decision(uuid, boolean, uuid) IS
'The one implementation of an invitation''s answer: records accept/decline with its timestamp, enrols an accepted freelancer as a participant and stage assignee (serialised per candidate and refused exclusion_violation on an overlapping live stage, as assign_from_application), and notifies the inviter through comms.fn_notify. No client grant — reached through respond_to_project_invitation (the invitee) or the service role (development-only forcing).';

REVOKE ALL ON FUNCTION projects.fn_apply_invitation_decision(uuid, boolean, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.fn_apply_invitation_decision(uuid, boolean, uuid) TO service_role;

-- projects.respond_to_project_invitation(invitation, accept) -> jsonb
-- The invitee's own door. The only caller check that matters: the row must be addressed to `auth.uid()`.
CREATE OR REPLACE FUNCTION projects.respond_to_project_invitation(p_invitation_id uuid, p_accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org, auth
AS $$
DECLARE
    v_actor  uuid := auth.uid();
    v_target uuid;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to answer an invitation.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT target_user_id INTO v_target FROM projects.project_invitations WHERE id = p_invitation_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation % not found.', p_invitation_id USING ERRCODE = 'no_data_found';
    END IF;
    IF v_target IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'Only the person invited may answer this invitation.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN projects.fn_apply_invitation_decision(p_invitation_id, p_accept, v_actor);
END;
$$;

COMMENT ON FUNCTION projects.respond_to_project_invitation(uuid, boolean) IS
'Accept or decline an identity-addressed project invitation as its invitee. Delegates to fn_apply_invitation_decision.';

REVOKE ALL ON FUNCTION projects.respond_to_project_invitation(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.respond_to_project_invitation(uuid, boolean) TO authenticated;

-- projects.fn_member_removal_target(project, participant, stage) -> (user_id, stages)
--
-- Who a removal acts on, and where — the one check remove_project_member and its preview share, so the
-- preview cannot answer for a removal the door would refuse. The caller must be the project's owner (on a
-- bought service that is its seller's side, PRODUCT_SPEC §Freelancer Removal); the participant a hired
-- freelancer on this project; a stage, when named, this project's. Raises the door's own refusals.
-- Internal.
CREATE OR REPLACE FUNCTION projects.fn_member_removal_target(
    p_project_id     uuid,
    p_participant_id uuid,
    p_stage_id       uuid,
    OUT user_id uuid,
    OUT stages uuid[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_owner uuid;
    v_type  public.profile_type;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to manage members.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT p.owner_user_id INTO v_owner FROM projects.projects p WHERE p.id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    IF v_owner <> v_actor THEN
        RAISE EXCEPTION 'Only the project owner may remove members.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT pp.profile_id, pp.profile_type INTO user_id, v_type
      FROM projects.project_participants pp
     WHERE pp.id = p_participant_id AND pp.project_id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That person is not on this project.' USING ERRCODE = 'no_data_found';
    END IF;
    IF v_type <> 'freelancer'::public.profile_type THEN
        -- A business participant is the paying side of the engagement, not a hire.
        RAISE EXCEPTION 'Only a hired person can be removed here.' USING ERRCODE = 'check_violation';
    END IF;

    IF p_stage_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM projects.project_stages s WHERE s.id = p_stage_id AND s.project_id = p_project_id) THEN
            RAISE EXCEPTION 'That stage is not part of this project.' USING ERRCODE = 'check_violation';
        END IF;
        stages := ARRAY[p_stage_id];
    ELSE
        SELECT COALESCE(pg_catalog.array_agg(s.id), '{}'::uuid[]) INTO stages
          FROM projects.project_stages s WHERE s.project_id = p_project_id;
    END IF;
END;
$$;

-- projects.preview_remove_project_member(project, participant, stage) -> jsonb
--
-- What the removal would do to each ticket the person holds in scope, read before the client confirms
-- (RemoveMemberDialog; PRODUCT_SPEC §Freelancer Removal Mid-Ticket; PM-WP4b): the plan
-- projects.fn_ticket_exit_plan reads for each one — `refund` (work had not started: the client gets it
-- all back), `fair_exit` (in progress: split at its floor, after its contest window), `window_open`,
-- `nothing_held` or `dispute` — with its floor and figures, and the totals. The same authority as the door
-- (projects.fn_member_removal_target). Read-only.
CREATE OR REPLACE FUNCTION projects.preview_remove_project_member(
    p_project_id     uuid,
    p_participant_id uuid,
    p_stage_id       uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_target record;
    v_tickets jsonb;
BEGIN
    SELECT tgt.user_id, tgt.stages INTO v_target
      FROM projects.fn_member_removal_target(p_project_id, p_participant_id, p_stage_id) tgt;

    SELECT COALESCE(pg_catalog.jsonb_agg(
               pg_catalog.jsonb_build_object('slug', t.slug, 'title', t.title) || projects.fn_ticket_exit_plan(t.id)
               ORDER BY t.created_at, t.id), '[]'::jsonb)
      INTO v_tickets
      FROM projects.tickets t
     WHERE t.project_id = p_project_id
       AND t.current_assignee_id = v_target.user_id
       AND t.archived_at IS NULL
       AND t.status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status,
                        'in_review'::public.ticket_status)
       AND (p_stage_id IS NULL OR t.current_stage_id = p_stage_id);

    RETURN pg_catalog.jsonb_build_object(
        'participant_id', p_participant_id,
        'removed_from', CASE WHEN p_stage_id IS NULL THEN 'project' ELSE 'stage' END,
        'tickets', v_tickets,
        'refunded_cents', (SELECT COALESCE(sum((x->>'refunded_cents')::bigint), 0) FROM pg_catalog.jsonb_array_elements(v_tickets) x),
        'paid_cents', (SELECT COALESCE(sum((x->>'paid_cents')::bigint), 0) FROM pg_catalog.jsonb_array_elements(v_tickets) x),
        'currency', (SELECT max(x->>'currency') FROM pg_catalog.jsonb_array_elements(v_tickets) x),
        'contest_hours', projects.fn_fair_exit_contest_hours(),
        'blocked', EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v_tickets) x WHERE x->>'outcome' = 'dispute')
    );
END;
$$;

-- projects.remove_project_member(project, participant, stage) -> jsonb
--
-- The client removes an active freelancer from ONE stage (p_stage_id) or from the whole project
-- (NULL). The consequences are `PRODUCT_SPEC.md` §"Freelancer Removal Mid-Ticket", applied rather than
-- described: every ticket the person holds within the scope — claimed, in progress, submitted and
-- awaiting review, or suspended by their report — follows the work (Decision #338, ruling P2 (a);
-- PM-WP4b): refunded to the client in full if work had not started, ended under its own Fair Exit at its
-- floor once it had, and then back to New for someone else to claim (`release_ticket_to_backlog`,
-- projects.fn_ticket_close_with_history 'repool'). Nothing pays the freelancer in full. Their held
-- assignments within the scope are `released`; a whole-project removal also deletes the participant
-- row, which is the only thing `has_project_access` reads and therefore the only way access is actually
-- withdrawn. Every accepted invitation the removal undoes is retired from the Invitations list
-- (`dismissed_at`), its acceptance kept as history. Settling a business's escrow is a `hire` decision
-- (BB2); a live dispute on any ticket in scope refuses the whole removal (PD409).
--
-- Returns the counts the confirmation dialog warned about, as they were APPLIED, and each ticket's
-- outcome (preview_remove_project_member's shape) — so a client who was told "refunded in full" can read
-- back that it was.
CREATE OR REPLACE FUNCTION projects.remove_project_member(
    p_project_id     uuid,
    p_participant_id uuid,
    p_stage_id       uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, comms, org, auth
AS $$
DECLARE
    v_actor     uuid := auth.uid();
    v_user      uuid;
    v_stages    uuid[];
    v_claimed   integer := 0;
    v_submitted integer := 0;
    v_started   integer := 0;
    v_ticket    record;
    v_close     jsonb;
    v_outcomes  jsonb := '[]'::jsonb;
BEGIN
    SELECT tgt.user_id, tgt.stages INTO v_user, v_stages
      FROM projects.fn_member_removal_target(p_project_id, p_participant_id, p_stage_id) tgt;

    -- Stages under way that they were contributing to — a seat opening mid-stage, counted before the
    -- assignments below are released.
    SELECT count(*) INTO v_started
    FROM projects.stage_assignments sa
    JOIN projects.project_stages s ON s.id = sa.project_stage_id
    WHERE sa.project_stage_id = ANY (v_stages)
        AND sa.assignee_type = 'freelancer'
        AND sa.freelancer_profile_id = v_user
        AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed')
        AND s.status IN ('in_progress', 'submitted', 'revisions');

    -- Held tickets within the scope: the money follows the work, then the ticket goes back to New. Locked in id order before anything moves.
    IF EXISTS (
        SELECT 1 FROM projects.tickets t JOIN finance.escrows e ON e.ticket_id = t.id
         WHERE t.project_id = p_project_id AND t.current_assignee_id = v_user AND t.archived_at IS NULL
           AND e.status IN ('held', 'reserved')
           AND t.status IN ('claimed', 'in_progress', 'in_review')
           AND (p_stage_id IS NULL OR t.current_stage_id = p_stage_id)
    ) THEN
        PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
    END IF;
    FOR v_ticket IN
        SELECT t.id, t.status, t.slug, t.title
        FROM projects.tickets t
        WHERE t.project_id = p_project_id
            AND t.current_assignee_id = v_user
            AND t.archived_at IS NULL
            AND t.status IN ('claimed', 'in_progress', 'in_review')
            AND (p_stage_id IS NULL OR t.current_stage_id = p_stage_id)
        ORDER BY t.id
        FOR UPDATE OF t
    LOOP
        IF v_ticket.status = 'in_review' THEN
            v_submitted := v_submitted + 1;
        ELSE
            v_claimed := v_claimed + 1;
        END IF;
        v_close := projects.release_ticket_to_backlog(v_ticket.id);
        v_outcomes := v_outcomes || jsonb_build_array(
            jsonb_build_object('slug', v_ticket.slug, 'title', v_ticket.title) || v_close);
    END LOOP;

    UPDATE projects.stage_assignments sa
    SET status = 'released'
    WHERE sa.project_stage_id = ANY (v_stages)
        AND sa.assignee_type = 'freelancer'
        AND sa.freelancer_profile_id = v_user
        AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed');

    -- The accepted invitations this undoes leave the list; their acceptance stays as history.
    UPDATE projects.project_invitations i
    SET dismissed_at = now()
    WHERE i.project_id = p_project_id
        AND i.target_user_id = v_user
        AND i.status = 'accepted'
        AND i.dismissed_at IS NULL
        AND (p_stage_id IS NULL OR i.project_stage_id = p_stage_id);

    IF p_stage_id IS NULL THEN
        DELETE FROM projects.project_participants WHERE id = p_participant_id;
    END IF;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        p_project_id, v_actor,
        CASE WHEN p_stage_id IS NULL THEN 'member_removed' ELSE 'member_unassigned' END,
        jsonb_build_object('participant_id', p_participant_id, 'user_id', v_user, 'stage_id', p_stage_id,
                           'claimed_tickets', v_claimed, 'submitted_tickets', v_submitted, 'started_stages', v_started),
        'projects.project_participants', p_participant_id
    );

    RETURN jsonb_build_object(
        'participant_id', p_participant_id,
        'removed_from', CASE WHEN p_stage_id IS NULL THEN 'project' ELSE 'stage' END,
        'claimed_tickets', v_claimed,
        'submitted_tickets', v_submitted,
        'started_stages', v_started,
        'tickets', v_outcomes,
        'refunded_cents', (SELECT COALESCE(sum((x->>'refunded_cents')::bigint), 0) FROM jsonb_array_elements(v_outcomes) x),
        'paid_cents', (SELECT COALESCE(sum((x->>'paid_cents')::bigint), 0) FROM jsonb_array_elements(v_outcomes) x)
    );
END;
$$;

COMMENT ON FUNCTION projects.remove_project_member(uuid, uuid, uuid) IS
'Removes a hired freelancer from one stage or the whole project as its owner: every ticket they hold in scope is refunded to the client if its work had not started, or ended under its own Fair Exit at its floor if it had, then returned to New (PRODUCT_SPEC §Freelancer Removal Mid-Ticket; Decision #338 ruling P2 (a)); releases their assignments, retires the accepted invitations it undoes, and deletes the participant row on a whole-project removal. Returns the applied counts and each ticket''s outcome.';

REVOKE ALL ON FUNCTION projects.remove_project_member(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.remove_project_member(uuid, uuid, uuid) TO authenticated;

-- #endregion

-- #region 11. Engagement context — what two people are negotiating, for the conversation drawer
--
-- The drawer beside a DM shows the invitations and applications BETWEEN the caller and one other
-- person, with the brief, the questions answered and the stages being offered. A pending invitee
-- cannot read a private project under RLS (they are not on it yet), and deciding on an offer means
-- reading what it is for, so this is a DEFINER read whose whole scope is the pair: every row it
-- returns names the caller as inviter, invitee, applicant or the applied-to project's owner.
--
-- The counterpart's earned Standing rung rides along when they sell (buyers are not gamified —
-- PRODUCT_SPEC §Buyers are not gamified), read the way org.get_profile_view reads it.
CREATE OR REPLACE FUNCTION projects.get_engagement_context(p_counterpart uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_me       uuid := auth.uid();
    v_projects uuid[];
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'Sign in to read a conversation.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_counterpart IS NULL OR p_counterpart = v_me THEN
        RETURN jsonb_build_object('standing', NULL, 'invitations', '[]'::jsonb,
                                  'applications', '[]'::jsonb, 'milestones', '[]'::jsonb);
    END IF;

    SELECT array_agg(DISTINCT x.project_id) INTO v_projects
    FROM (
        SELECT i.project_id
          FROM projects.project_invitations i
         WHERE i.status <> 'revoked'
           AND ((i.inviter_user_id = v_me AND i.target_user_id = p_counterpart)
             OR (i.inviter_user_id = p_counterpart AND i.target_user_id = v_me))
        UNION
        SELECT a.project_id
          FROM projects.project_applications a
          JOIN projects.projects p ON p.id = a.project_id
         WHERE a.status <> 'withdrawn'
           AND ((a.applicant_user_id = v_me AND p.owner_user_id = p_counterpart)
             OR (a.applicant_user_id = p_counterpart AND p.owner_user_id = v_me))
    ) x;

    RETURN jsonb_build_object(
        'standing', (
            SELECT jsonb_build_object('level', sl.level, 'label', sl.label)
              FROM org.freelancer_profiles fp
              JOIN org.standing_levels sl ON sl.level = org.fn_standing_level('freelancer', fp.user_id)
             WHERE fp.user_id = p_counterpart
        ),
        'invitations', COALESCE((
            SELECT jsonb_agg(q.row ORDER BY q.created_at DESC)
              FROM (
                SELECT i.created_at, jsonb_build_object(
                    'id', i.id,
                    'direction', CASE WHEN i.inviter_user_id = v_me THEN 'sent' ELSE 'received' END,
                    'status', i.status,
                    'projectId', p.id,
                    'projectSlug', p.slug,
                    'projectTitle', p.title,
                    'projectStatus', p.status,
                    'projectVisibility', p.visibility,
                    'format', p.format,
                    'currency', p.currency,
                    'summary', left(p.description_text, 600),
                    'stageId', s.id,
                    'stageSlug', s.slug,
                    'stageName', s.name,
                    'stageStatus', s.status,
                    'offerPriceCents', COALESCE(
                        i.offer_price_cents,
                        CASE WHEN i.project_stage_id IS NULL THEN p.budget_amount_cents ELSE s.unit_price_cents END
                    ),
                    'placeholder', i.placeholder,
                    'message', i.message,
                    'answers', i.answers,
                    'intake', COALESCE((
                        SELECT fp.hire_intake FROM org.freelancer_profiles fp WHERE fp.user_id = i.target_user_id
                    ), '[]'::jsonb),
                    'createdAt', i.created_at,
                    'expiresAt', i.expires_at,
                    'acceptedAt', i.accepted_at,
                    'declinedAt', i.declined_at,
                    'assignmentStatus', (
                        SELECT sa.status FROM projects.stage_assignments sa
                         WHERE sa.project_stage_id = i.project_stage_id
                           AND sa.assignee_type = 'freelancer'
                           AND sa.freelancer_profile_id = i.target_user_id
                         ORDER BY sa.created_at DESC
                         LIMIT 1
                    )
                ) AS row
                  FROM projects.project_invitations i
                  JOIN projects.projects p ON p.id = i.project_id
                  LEFT JOIN projects.project_stages s ON s.id = i.project_stage_id
                 WHERE i.status <> 'revoked'
                   AND ((i.inviter_user_id = v_me AND i.target_user_id = p_counterpart)
                     OR (i.inviter_user_id = p_counterpart AND i.target_user_id = v_me))
                 ORDER BY i.created_at DESC
                 LIMIT 10
              ) q
        ), '[]'::jsonb),
        'applications', COALESCE((
            SELECT jsonb_agg(q.row ORDER BY q.created_at DESC)
              FROM (
                SELECT a.created_at, jsonb_build_object(
                    'id', a.id,
                    'direction', CASE WHEN a.applicant_user_id = v_me THEN 'sent' ELSE 'received' END,
                    'status', a.status,
                    'projectId', p.id,
                    'projectSlug', p.slug,
                    'projectTitle', p.title,
                    'projectStatus', p.status,
                    'projectVisibility', p.visibility,
                    'format', p.format,
                    'currency', p.currency,
                    'summary', left(p.description_text, 600),
                    'stageId', s.id,
                    'stageSlug', s.slug,
                    'stageName', s.name,
                    'stageStatus', s.status,
                    'roleTitle', r.role_title,
                    'priceCents', COALESCE(r.budget_amount_cents, s.unit_price_cents),
                    'message', a.message,
                    'createdAt', a.created_at,
                    'assignmentStatus', (
                        SELECT sa.status FROM projects.stage_assignments sa
                         WHERE sa.project_stage_id = s.id
                           AND sa.assignee_type = 'freelancer'
                           AND sa.freelancer_profile_id = a.applicant_user_id
                         ORDER BY sa.created_at DESC
                         LIMIT 1
                    )
                ) AS row
                  FROM projects.project_applications a
                  JOIN projects.projects p ON p.id = a.project_id
                  JOIN LATERAL (
                      SELECT pat.target_type, pat.target_id
                        FROM projects.project_application_targets pat
                       WHERE pat.application_id = a.id
                       ORDER BY CASE pat.target_type WHEN 'seat' THEN 0 WHEN 'role' THEN 1 ELSE 2 END
                       LIMIT 1
                  ) t ON true
                  LEFT JOIN projects.stage_staffing_roles r
                         ON t.target_type = 'role' AND r.id = t.target_id
                  LEFT JOIN projects.stage_open_seats so
                         ON t.target_type = 'seat' AND so.id = t.target_id
                  LEFT JOIN projects.project_stages s
                         ON s.id = CASE t.target_type
                                       WHEN 'stage' THEN t.target_id
                                       WHEN 'role' THEN r.project_stage_id
                                       ELSE so.project_stage_id
                                   END
                 WHERE a.status <> 'withdrawn'
                   AND ((a.applicant_user_id = v_me AND p.owner_user_id = p_counterpart)
                     OR (a.applicant_user_id = p_counterpart AND p.owner_user_id = v_me))
                 ORDER BY a.created_at DESC
                 LIMIT 10
              ) q
        ), '[]'::jsonb),
        'milestones', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'projectId', s.project_id,
                'stageId', s.id,
                'name', s.name,
                'milestone', s.milestone,
                'status', s.status,
                'priceCents', s.unit_price_cents,
                'sortOrder', s.sort_order
            ) ORDER BY s.project_id, s.sort_order)
              FROM projects.project_stages s
             WHERE s.project_id = ANY (COALESCE(v_projects, '{}'::uuid[]))
        ), '[]'::jsonb)
    );
END;
$$;

COMMENT ON FUNCTION projects.get_engagement_context(uuid) IS
'The invitations and applications between the caller and one counterpart (either direction), with the brief, the intake answers, the stages on offer and the counterpart''s seller Standing — the conversation context drawer''s read. Scoped to the pair; DEFINER because a pending invitee cannot read a private project under RLS.';

REVOKE ALL ON FUNCTION projects.get_engagement_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.get_engagement_context(uuid) TO authenticated;

-- #endregion

-- #region Personal projects and under-18 accounts (Decision #192)
-- A restricted (13–17) account may create projects only as PERSONAL management tools: one person, no
-- money, never listed. `projects.projects.is_personal` is set on insert whenever the owner is a minor
-- and never changes afterwards, so a project started at 17 stays personal after the 18th birthday
-- (its tickets moved without escrow, and turning that off would leave work no hold ever covered).
-- Every rule is a table trigger, because the app writes these tables directly under RLS and an owner
-- holds FOR ALL policies on most of them — an RPC-only check is one PATCH away from being skipped.
--   * The project: one owner (no business, team or enterprise), visibility pinned to `invite_only`
--     (only an active+public project is world-readable, and nobody can be invited), no sessions, no
--     budget, no auto-fund, no deadline bonuses.
--   * Its stages and tickets: prices forced empty, hiring off; only the owner may hold a ticket.
--   * Nobody joins it: seats, roles, budget rules, maintenance contracts, invite links, invitations,
--     applications, cohorts, participants and assignments are refused (PM403).
--   * Work moves without money: fn_ticket_escrow_sync and fn_ticket_delete_protocol skip it.
-- And the other direction: a minor never joins anyone else's project — an invitation addressed to
-- one, an application from one, and a participant or assignment row naming one are refused.

CREATE OR REPLACE FUNCTION projects.fn_is_personal_project(p_project uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((SELECT p.is_personal FROM projects.projects p WHERE p.id = p_project), false);
$$;

CREATE OR REPLACE FUNCTION projects.trg_projects_personal_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.is_personal := NEW.is_personal OR org.fn_is_minor(NEW.owner_user_id);
    ELSIF NEW.is_personal IS DISTINCT FROM OLD.is_personal THEN
        RAISE EXCEPTION 'project: a personal project stays personal' USING ERRCODE = 'PM403';
    ELSIF NOT NEW.is_personal AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
          AND org.fn_is_minor(NEW.owner_user_id) THEN
        RAISE EXCEPTION 'project: a project cannot be handed to someone under 18' USING ERRCODE = 'PM403';
    END IF;

    IF NOT NEW.is_personal THEN
        RETURN NEW;
    END IF;
    IF NEW.client_business_id IS NOT NULL OR NEW.owner_team_id IS NOT NULL
       OR NEW.owner_enterprise_id IS NOT NULL THEN
        RAISE EXCEPTION 'project: a personal project belongs to one person, not a business, team or enterprise'
            USING ERRCODE = 'PM403';
    END IF;
    NEW.visibility := 'invite_only'::public.visibility;
    NEW.publish_visibility := 'invite_only'::public.visibility;
    NEW.session_kind := 'none';
    NEW.budget_amount_cents := NULL;
    NEW.auto_fund_override := NULL;
    NEW.allow_deadline_bonuses := false;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION projects.trg_stages_personal_money_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    -- Whether a stage is personal (Decision #779) is fixed once anything has happened on it: tickets,
    -- seats, invitations or money were all set up under the other answer.
    IF TG_OP = 'UPDATE' AND NEW.is_personal IS DISTINCT FROM OLD.is_personal
       AND projects.fn_stage_has_history(NEW.id) THEN
        RAISE EXCEPTION 'stage: a stage with work or money on it stays personal or paid as it is'
            USING ERRCODE = 'PM403';
    END IF;
    IF NEW.is_personal OR projects.fn_is_personal_project(NEW.project_id) THEN
        NEW.unit_price_cents := NULL;
        NEW.extra_revision_price_cents := NULL;
        NEW.hire_trigger_active := false;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION projects.trg_tickets_personal_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF projects.fn_is_personal_project(NEW.project_id) THEN
        NEW.unit_price_cents := NULL;
        IF NEW.current_assignee_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM projects.projects p
             WHERE p.id = NEW.project_id AND p.owner_user_id = NEW.current_assignee_id
        ) THEN
            RAISE EXCEPTION 'ticket: only the owner works on a personal project' USING ERRCODE = 'PM403';
        END IF;
    -- A personal stage of a hired project (Decision #779) is the client side's own work. Judged when
    -- the holder or the stage changes, so a member who later leaves the business does not freeze
    -- every other write to a ticket they still hold.
    ELSIF NEW.current_assignee_id IS NOT NULL
          AND (TG_OP = 'INSERT'
               OR NEW.current_assignee_id IS DISTINCT FROM OLD.current_assignee_id
               OR NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id)
          AND projects.fn_stage_is_personal(NEW.current_stage_id)
          AND NOT projects.fn_is_client_side(NEW.project_id, NEW.current_assignee_id) THEN
        RAISE EXCEPTION 'ticket: only the client side works a personal stage' USING ERRCODE = 'PM403';
    END IF;
    RETURN NEW;
END;
$$;

-- Refuses a row that would bring anyone, or any money, into a personal project. Reads the row as jsonb
-- so one function serves tables keyed by `project_id` and tables keyed by `project_stage_id`.
CREATE OR REPLACE FUNCTION projects.trg_personal_project_closed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row jsonb := pg_catalog.to_jsonb(NEW);
    v_project uuid := (v_row ->> 'project_id')::uuid;
BEGIN
    IF v_project IS NULL AND v_row ? 'project_stage_id' THEN
        SELECT s.project_id INTO v_project
          FROM projects.project_stages s
         WHERE s.id = (v_row ->> 'project_stage_id')::uuid;
    END IF;
    IF projects.fn_is_personal_project(v_project) THEN
        RAISE EXCEPTION 'project: a personal project has no members, hiring or payments'
            USING ERRCODE = 'PM403';
    END IF;
    -- ...and nobody is hired onto a personal stage of a hired project (Decision #779).
    IF v_row ? 'project_stage_id'
       AND projects.fn_stage_is_personal((v_row ->> 'project_stage_id')::uuid) THEN
        RAISE EXCEPTION 'stage: a personal stage has no hiring or payments' USING ERRCODE = 'PM403';
    END IF;
    RETURN NEW;
END;
$$;

-- Refuses a row that would seat a minor in a project. TG_ARGV[0] names the column holding the
-- person: an invitation's target, an application's applicant, a participant's profile (a business
-- profile id names no person, so it passes) or an assignment's freelancer.
CREATE OR REPLACE FUNCTION projects.trg_project_joiner_adult()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_person uuid := (pg_catalog.to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
BEGIN
    IF v_person IS NOT NULL AND org.fn_is_minor(v_person) THEN
        RAISE EXCEPTION 'project: people under 18 cannot join someone else''s project'
            USING ERRCODE = 'PM403';
    END IF;
    RETURN NEW;
END;
$$;

-- Personal stages of a hired project (Decision #779). A stage marked `is_personal` is work the client
-- side does itself: no price, no escrow, no service fee and no commission, no freelancer hired onto it.
-- The rules ride the same triggers as a personal project, plus these helpers:
--   * fn_stage_is_personal — the one predicate every money and hiring door asks of a stage.
--   * fn_is_client_side — who may hold a ticket there: the client person (a seller-owned service's
--     buyer, never its seller, Decision #427) or an active member of the paying business; the same
--     people projects.can_review_project admits, asked of any person rather than the caller.
--   * fn_settle_personal_stage_if_done — a personal stage has nothing to approve or pay, so it settles
--     by itself once no open ticket stands on it or runs through it, opens the stages waiting on it,
--     and completes the engagement when it was the last unsettled stage. trg_ticket_settles_personal_stage
--     asks it whenever a ticket leaves a personal stage or closes on one, whichever door moved it.

CREATE OR REPLACE FUNCTION projects.fn_stage_is_personal(p_stage uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((SELECT s.is_personal FROM projects.project_stages s WHERE s.id = p_stage), false);
$$;

CREATE OR REPLACE FUNCTION projects.fn_is_client_side(p_project uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_user IS NOT NULL AND EXISTS (
        SELECT 1 FROM projects.projects p
         WHERE p.id = p_project
           AND (COALESCE(p.client_user_id, p.owner_user_id) = p_user
                OR (p.client_business_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM org.business_members bm
                     WHERE bm.business_id = p.client_business_id
                       AND bm.user_id = p_user AND bm.status = 'active')))
    );
$$;

CREATE OR REPLACE FUNCTION projects.fn_settle_personal_stage_if_done(p_stage uuid, p_actor uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_status public.stage_status;
BEGIN
    SELECT ps.project_id, ps.status INTO v_project, v_status
      FROM projects.project_stages ps
     WHERE ps.id = p_stage AND ps.is_personal AND ps.archived_at IS NULL
       FOR UPDATE;
    IF v_project IS NULL OR v_status IN ('paid'::public.stage_status, 'cancelled'::public.stage_status) THEN
        RETURN false;
    END IF;
    IF EXISTS (
        SELECT 1 FROM projects.tickets t
         WHERE t.project_id = v_project
           AND t.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)
           AND (t.current_stage_id = p_stage
                OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(COALESCE(t.required_stages, '[]'::jsonb)) e
                            WHERE pg_catalog.lower(e ->> 'stage_id') = p_stage::text))
    ) THEN
        RETURN false;
    END IF;
    UPDATE projects.project_stages
       SET status = 'paid'::public.stage_status, completed_at = now()
     WHERE id = p_stage;
    PERFORM projects.fn_open_due_dependants(p_stage, p_actor);
    PERFORM projects.fn_complete_project(v_project, p_actor, 'Every stage settled', true);
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION projects.trg_ticket_settles_personal_stage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF OLD.current_stage_id IS NOT NULL AND projects.fn_stage_is_personal(OLD.current_stage_id) THEN
        PERFORM projects.fn_settle_personal_stage_if_done(OLD.current_stage_id, auth.uid());
    END IF;
    IF NEW.current_stage_id IS NOT NULL AND NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id
       AND NEW.status IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)
       AND projects.fn_stage_is_personal(NEW.current_stage_id) THEN
        PERFORM projects.fn_settle_personal_stage_if_done(NEW.current_stage_id, auth.uid());
    END IF;
    RETURN NULL;
END;
$$;
-- #endregion

-- #region Transactional write batch (DL S7)
-- A setup save and a ticket commit used to be several PostgREST requests — the project row, its
-- status, its visibility, attachments, the stage reconcile (`create_stage` / `delete_stage` /
-- `reorder_stages`), roles, `sanitize_single_room_topology`; a ticket row and then `move_ticket` —
-- each its own transaction, so a refusal part-way left the earlier writes committed under a form that
-- said nothing was saved. The services now PLAN those writes (the planning is unchanged) and send them
-- here as one ordered list, which runs in one transaction: all of it lands or none of it does. A saved
-- submission draft and its file links are one such list too (PM-WP9), so a draft never exists without
-- the files it was saved with; its own INSERT policy and the file-link policy still decide.
--
-- SECURITY INVOKER, deliberately. Every statement runs as the caller, under the same RLS policies and
-- column grants the individual requests met, and each RPC it calls keeps its own authority check. The
-- batch grants nothing a caller could not already do one request at a time; it only removes the gaps
-- between them. The tables and functions it will touch are allowlisted below, so it is not a general
-- SQL door either.
--
-- p_ops: a jsonb array of
--   {"kind":"update","table":T,"id":uuid,"patch":{col:value},"field"?:f,"ref"?:name}
--   {"kind":"insert","table":T,"row":{col:value},"field"?:f,"ref"?:name}
--   {"kind":"delete","table":T,"match":{col:value},"expect"?:bool,"field"?:f}
--   {"kind":"rpc","fn":F,"args":{...},"field"?:f,"ref"?:name}
--   {"kind":"version","id":project uuid,"expected":timestamptz,"field"?:f}
-- `version` is a setup save's optimistic-concurrency check (ST1): it locks the project row under the
-- caller's RLS, compares its `updated_at` with `expected` (the version the caller's copy was read at)
-- to the millisecond, and touches the row so the save advances the version even when it writes only
-- stages or roles. A mismatch raises SQLSTATE 'PS409' with the current version as its DETAIL; a row the
-- caller may not update raises `not_written`, so a stranger learns no version.
-- Any value of the exact shape {"$ref": name} is replaced by the value an earlier op stored under
-- that name, so a stage created in the batch can be patched, given roles and ordered in the same
-- batch. An UPDATE that touches no row (RLS filtered it, or the id names nothing) and a DELETE marked
-- `expect` that removes none raise SQLSTATE 'PW403' `not_written`. Any failure is re-raised with its
-- own code, message and detail and HINT `field:<f>`, so the service can attribute it to the form
-- section the op came from. Returns {"refs": {name: value}}.

-- Replace every {"$ref": name} in a value with the stored reference. Pure.
CREATE OR REPLACE FUNCTION projects.fn_batch_resolve(p_value jsonb, p_refs jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_out jsonb;
BEGIN
    CASE pg_catalog.jsonb_typeof(p_value)
    WHEN 'object' THEN
        IF p_value ? '$ref' AND (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_value)) = 1 THEN
            IF NOT p_refs ? (p_value ->> '$ref') THEN
                RAISE EXCEPTION 'Write batch: unknown reference %.', p_value ->> '$ref'
                    USING ERRCODE = 'invalid_parameter_value';
            END IF;
            RETURN p_refs -> (p_value ->> '$ref');
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_object_agg(e.key, projects.fn_batch_resolve(e.value, p_refs)), '{}'::jsonb)
          INTO v_out FROM pg_catalog.jsonb_each(p_value) e;
        RETURN v_out;
    WHEN 'array' THEN
        SELECT COALESCE(pg_catalog.jsonb_agg(projects.fn_batch_resolve(e.value, p_refs) ORDER BY e.ord), '[]'::jsonb)
          INTO v_out FROM pg_catalog.jsonb_array_elements(p_value) WITH ORDINALITY AS e(value, ord);
        RETURN v_out;
    ELSE
        RETURN p_value;
    END CASE;
END;
$$;

-- #region The project brief door (T&S SN4; Decisions #621 (C), #650 (B), (C))
-- A project's brief (its title, description and screening questions) is public copy (T&S P2a, #634), so
-- the project service screens it for hate, abuse and threats (Sightengine) and writes it through this
-- door alone, as `service_role` with the person it acts for. The write batch below holds no UPDATE on
-- the four columns (00002520): a setup save that also changes other fields runs this first, then the
-- batch at the version this returns, and puts the old brief back through this door if the batch is
-- refused. The acting user must be one who may edit the project's details (the UPDATE policy's own
-- predicate, projects.can_edit_project_details), the project must not be archived, and a given
-- `p_expected_updated_at` must match the row, refused with the batch's own PS409. Only the keys
-- present in `p_patch` change. Returns { updated_at }.
CREATE OR REPLACE FUNCTION projects.save_project_brief(
    p_actor uuid,
    p_project uuid,
    p_patch jsonb,
    p_expected_updated_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor);
    v_patch jsonb := COALESCE(p_patch, '{}'::jsonb);
    v_row projects.projects;
    v_updated timestamptz;
BEGIN
    IF pg_catalog.jsonb_typeof(v_patch) IS DISTINCT FROM 'object' OR v_patch = '{}'::jsonb THEN
        RAISE EXCEPTION 'Write batch: a brief needs a non-empty object.' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_object_keys(v_patch) AS k (key)
         WHERE k.key NOT IN ('title', 'description', 'description_text', 'screening_questions')
    ) THEN
        RAISE EXCEPTION 'Write batch: a brief holds a title, a description and screening questions only.'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;
    SELECT * INTO v_row FROM projects.projects p WHERE p.id = p_project FOR UPDATE;
    IF NOT FOUND OR NOT projects.can_edit_project_details (p_project) THEN
        RAISE EXCEPTION 'not_written' USING ERRCODE = 'PW403';
    END IF;
    IF v_row.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'This project is archived. Restore it before making changes.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF p_expected_updated_at IS NOT NULL
       AND pg_catalog.date_trunc('milliseconds', v_row.updated_at)
           IS DISTINCT FROM pg_catalog.date_trunc('milliseconds', p_expected_updated_at) THEN
        RAISE EXCEPTION 'This project changed somewhere else. Your last change was not saved.'
            USING ERRCODE = 'PS409', DETAIL = pg_catalog.to_jsonb(v_row.updated_at) #>> '{}';
    END IF;
    UPDATE projects.projects p
       SET title = CASE WHEN v_patch ? 'title' THEN v_patch ->> 'title' ELSE p.title END,
           description = CASE WHEN v_patch ? 'description'
                              THEN COALESCE(v_patch -> 'description', '{}'::jsonb) ELSE p.description END,
           description_text = CASE WHEN v_patch ? 'description_text'
                                   THEN COALESCE(v_patch ->> 'description_text', '') ELSE p.description_text END,
           screening_questions = CASE WHEN v_patch ? 'screening_questions'
                                      THEN v_patch -> 'screening_questions' ELSE p.screening_questions END,
           updated_at = pg_catalog.now()
     WHERE p.id = p_project
     RETURNING p.updated_at INTO v_updated;
    PERFORM security.fn_release_actor (v_prior);
    RETURN pg_catalog.jsonb_build_object('updated_at', v_updated);
END;
$$;

COMMENT ON FUNCTION projects.save_project_brief (uuid, uuid, jsonb, timestamptz) IS
'The one writer of a project''s brief (title, description, description_text, screening_questions), called by the project service as service_role after it has screened the text (T&S SN4, #621 (C), #650 (B)). Checks the acting user may edit the project''s details, that it is not archived and, when given, the expected updated_at (PS409). Returns {updated_at}. No client role executes it.';
-- #endregion

-- #region Engagement terms (Decision #671)
-- The one writer of projects.project_terms: which agreement governs the work (Projective's standard
-- terms or the client's own PDF) and any addendum. An upsert, because a project has no terms row until
-- the first save that touches its contract (the seeds load with triggers off, so a row made by trigger
-- would be missing for every seeded project); the row's absence reads as the standard terms.
--
-- SECURITY INVOKER, called from projects.apply_write_batch as the caller: the INSERT and UPDATE meet the
-- table's own policies (projects.can_edit_project_details, 00002011) and its column grants (00002520).
-- The checks here are the ones RLS cannot state: the patch names only the three contract fields, a
-- project that is archived is refused like every other setup write, and a custom contract must be a
-- PDF the caller can read (files.fn_can_read), so nobody can point their engagement at another
-- person's file by guessing its id. Only the keys present in the patch change; choosing the standard
-- terms clears the document in the same statement (ck_project_terms_document).
--
-- The custom-terms acknowledgment (Decision #778): attaching a document, or replacing one, needs
-- `contract_acknowledged: true` in the same patch, the client having confirmed that a custom
-- contract cannot override the law that applies, Projective's Terms and Escrow Terms, human rights
-- or working-time and labour standards. The door stamps who and when (auth.uid(), now()) then, and
-- also for a document already in place with no stamp (one attached before the statement existed, or
-- whose stamp was cleared). A repeat save with the flag never re-stamps, because the form sends its
-- whole rules object on every save; `false` changes nothing. The stamp is cleared when the document
-- goes or the project returns to the standard terms. Publishing reads it (the service's
-- contractPublishRefusal), not this door.
CREATE OR REPLACE FUNCTION projects.save_project_terms(p_project_id uuid, p_patch jsonb)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_patch jsonb := COALESCE(p_patch, '{}'::jsonb);
    v_doc uuid;
    v_mime text;
    v_archived timestamptz;
    v_held projects.project_terms%ROWTYPE;
    v_source text;
    v_next_doc uuid;
    v_confirmed boolean;
    v_ack_at timestamptz;
    v_ack_by uuid;
BEGIN
    IF pg_catalog.jsonb_typeof(v_patch) IS DISTINCT FROM 'object' OR v_patch = '{}'::jsonb THEN
        RAISE EXCEPTION 'Contract: a change needs a non-empty object.' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_object_keys(v_patch) AS k (key)
         WHERE k.key NOT IN ('contract_source', 'contract_document_id', 'contract_addendum', 'contract_acknowledged')
    ) THEN
        RAISE EXCEPTION 'Contract: only the agreement, its document, the additional terms and the acknowledgment can change here.'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF v_patch ? 'contract_acknowledged'
       AND pg_catalog.jsonb_typeof(v_patch -> 'contract_acknowledged') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Contract: the acknowledgment is true or false.' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    v_confirmed := COALESCE(v_patch -> 'contract_acknowledged' = 'true'::jsonb, false);
    IF NOT projects.can_edit_project_details (p_project_id) THEN
        RAISE EXCEPTION 'not_written' USING ERRCODE = 'PW403';
    END IF;
    SELECT p.archived_at INTO v_archived FROM projects.projects p WHERE p.id = p_project_id;
    IF v_archived IS NOT NULL THEN
        RAISE EXCEPTION 'This project is archived. Restore it before making changes.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    v_doc := NULLIF(v_patch ->> 'contract_document_id', '')::uuid;
    IF v_doc IS NOT NULL THEN
        IF NOT files.fn_can_read (v_doc) THEN
            RAISE EXCEPTION 'Attach a contract from your own files.' USING ERRCODE = 'insufficient_privilege';
        END IF;
        SELECT i.mime_type INTO v_mime FROM files.items i WHERE i.id = v_doc;
        IF v_mime IS DISTINCT FROM 'application/pdf' THEN
            RAISE EXCEPTION 'Attach your contract as a PDF.' USING ERRCODE = 'invalid_parameter_value';
        END IF;
    END IF;

    -- What the row holds after this save, read first so the acknowledgment can follow the document.
    -- No row yet reads as the standard terms with nothing attached and nothing confirmed.
    SELECT * INTO v_held FROM projects.project_terms t WHERE t.project_id = p_project_id;
    v_source := COALESCE(v_patch ->> 'contract_source', v_held.contract_source, 'platform');
    v_next_doc := CASE WHEN v_patch ->> 'contract_source' = 'platform' THEN NULL
                       WHEN v_patch ? 'contract_document_id' THEN v_doc
                       ELSE v_held.contract_document_id END;

    IF v_source IS DISTINCT FROM 'custom' OR v_next_doc IS NULL THEN
        v_ack_at := NULL;
        v_ack_by := NULL;
    ELSIF v_next_doc IS DISTINCT FROM v_held.contract_document_id OR v_held.contract_acknowledged_at IS NULL THEN
        IF NOT v_confirmed THEN
            IF v_next_doc IS DISTINCT FROM v_held.contract_document_id THEN
                RAISE EXCEPTION 'Confirm the custom-terms statement before attaching your contract.'
                    USING ERRCODE = 'invalid_parameter_value';
            END IF;
            -- A document already in place with no stamp stays unconfirmed until the client confirms;
            -- publishing refuses it meanwhile.
            v_ack_at := NULL;
            v_ack_by := NULL;
        ELSE
            IF auth.uid() IS NULL THEN
                RAISE EXCEPTION 'Contract: the custom-terms statement is confirmed by a signed-in person.'
                    USING ERRCODE = 'insufficient_privilege';
            END IF;
            v_ack_at := pg_catalog.now();
            v_ack_by := auth.uid();
        END IF;
    ELSE
        v_ack_at := v_held.contract_acknowledged_at;
        v_ack_by := v_held.contract_acknowledged_by;
    END IF;

    -- An insert for the first save and an update after it, never INSERT ... ON CONFLICT: an upsert's
    -- proposed row meets the table's CHECKs and BEFORE INSERT triggers (the acknowledgment guard
    -- below) before the conflict turns it into an update, so a kept stamp would be judged as a new
    -- one. Two first saves of one project at once leave the second refused 23505, and the form saves
    -- one at a time.
    IF v_held.project_id IS NULL THEN
        INSERT INTO projects.project_terms (
            project_id, contract_source, contract_document_id, contract_addendum,
            contract_acknowledged_at, contract_acknowledged_by
        )
        VALUES (
            p_project_id,
            v_source,
            v_next_doc,
            NULLIF(pg_catalog.btrim(v_patch ->> 'contract_addendum'), ''),
            v_ack_at,
            v_ack_by
        );
    ELSE
        UPDATE projects.project_terms t
           SET contract_source = v_source,
               contract_document_id = v_next_doc,
               contract_addendum = CASE WHEN v_patch ? 'contract_addendum'
                                        THEN NULLIF(pg_catalog.btrim(v_patch ->> 'contract_addendum'), '')
                                        ELSE t.contract_addendum END,
               contract_acknowledged_at = v_ack_at,
               contract_acknowledged_by = v_ack_by,
               updated_at = pg_catalog.now()
         WHERE t.project_id = p_project_id;
    END IF;
END;
$$;

COMMENT ON FUNCTION projects.save_project_terms (uuid, jsonb) IS
'The one writer of projects.project_terms (Decision #671): upserts which agreement governs an engagement (platform | custom), the custom contract PDF and the addendum, changing only the keys present in p_patch. Attaching or replacing a custom document needs contract_acknowledged: true in the same patch (Decision #778); the door stamps contract_acknowledged_at/_by then, or for a document in place with no stamp, never re-stamps a repeat save, and clears the stamp when the document goes or the standard terms return. SECURITY INVOKER (RLS: projects.can_edit_project_details); refuses an archived project and a document the caller cannot read (files.fn_can_read) or that is not a PDF. Called through projects.apply_write_batch. Escrow, payouts and Fair Exit never read it.';

-- The acknowledgment's own guard (Decision #778). The table's column grants let the configuring side
-- write the row directly as well as through the door above, so a client's write (anon or
-- authenticated) that sets a stamp, changes one, or changes the document under one must be the
-- caller confirming now: `contract_acknowledged_by = auth.uid()` and `contract_acknowledged_at =
-- now()`. Nobody records a confirmation for someone else, backdates one, or carries one over to a
-- document it was not made for. A row with no document is left alone (a stamp beside nothing is
-- never read as confirmed, and removing the file nulls the document through the foreign key), and
-- so are the service role and the owner, which seed and repair.
CREATE OR REPLACE FUNCTION projects.tg_project_terms_acknowledgment_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated')
       AND NEW.contract_document_id IS NOT NULL
       AND NEW.contract_acknowledged_at IS NOT NULL
       AND (TG_OP = 'INSERT'
            OR NEW.contract_acknowledged_at IS DISTINCT FROM OLD.contract_acknowledged_at
            OR NEW.contract_acknowledged_by IS DISTINCT FROM OLD.contract_acknowledged_by
            OR NEW.contract_document_id IS DISTINCT FROM OLD.contract_document_id)
       AND (NEW.contract_acknowledged_by IS DISTINCT FROM auth.uid()
            OR NEW.contract_acknowledged_at IS DISTINCT FROM pg_catalog.now())
    THEN
        RAISE EXCEPTION 'Contract: the custom-terms statement is confirmed by the person confirming it, when they do.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION projects.tg_project_terms_acknowledgment_guard () IS
'BEFORE INSERT OR UPDATE on projects.project_terms (Decision #778): a client write that sets or changes the custom-terms acknowledgment, or changes the document under one, must stamp the caller (auth.uid()) at now(); else 42501. Rows with no document, the service role and the owner pass.';
-- #endregion

CREATE OR REPLACE FUNCTION projects.apply_write_batch(p_ops jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, projects, auth
AS $$
DECLARE
    v_refs   jsonb := '{}'::jsonb;
    v_op     jsonb;
    v_kind   text;
    v_table  text;
    v_field  text;
    v_data   jsonb;
    v_cols   text;
    v_sel    text;
    v_where  text;
    v_count  integer;
    v_value  jsonb;
    v_args   jsonb;
    v_state  text;
    v_msg    text;
    v_detail text;
    v_current timestamptz;
    i        integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to save changes.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF jsonb_typeof(p_ops) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Write batch: p_ops must be an array.' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    FOR i IN 0 .. jsonb_array_length(p_ops) - 1 LOOP
        v_op := projects.fn_batch_resolve(p_ops -> i, v_refs);
        v_kind := v_op ->> 'kind';
        v_table := v_op ->> 'table';
        v_field := v_op ->> 'field';
        v_value := NULL;
        BEGIN
            IF v_kind IN ('update', 'insert', 'delete') THEN
                IF NOT (
                    (v_kind = 'update' AND v_table IN ('projects', 'project_stages', 'stage_staffing_roles', 'tickets'))
                    OR (v_kind = 'insert' AND v_table IN ('stage_staffing_roles', 'project_attachments', 'tickets',
                                                          'stage_submissions', 'submission_files'))
                    OR (v_kind = 'delete' AND v_table IN ('stage_staffing_roles', 'project_attachments'))
                ) THEN
                    RAISE EXCEPTION 'Write batch: % on % is not allowed.', v_kind, v_table
                        USING ERRCODE = 'insufficient_privilege';
                END IF;
                v_data := CASE v_kind WHEN 'update' THEN v_op -> 'patch'
                                      WHEN 'insert' THEN v_op -> 'row'
                                      ELSE v_op -> 'match' END;
                IF jsonb_typeof(v_data) IS DISTINCT FROM 'object' OR v_data = '{}'::jsonb THEN
                    RAISE EXCEPTION 'Write batch: % needs a non-empty object.', v_kind
                        USING ERRCODE = 'invalid_parameter_value';
                END IF;
                SELECT string_agg(format('%I', k), ', ' ORDER BY k),
                       string_agg(format('r.%I', k), ', ' ORDER BY k),
                       string_agg(format('t.%1$I IS NOT DISTINCT FROM r.%1$I', k), ' AND ' ORDER BY k)
                  INTO v_cols, v_sel, v_where
                  FROM jsonb_object_keys(v_data) k;
            END IF;

            CASE v_kind
            WHEN 'update' THEN
                EXECUTE format(
                    'UPDATE projects.%1$I AS t SET (%2$s) = (SELECT %3$s FROM jsonb_populate_record(NULL::projects.%1$I, $1) AS r) '
                    || 'WHERE t.id = $2 RETURNING to_jsonb(t.id)',
                    v_table, v_cols, v_sel)
                    INTO v_value USING v_data, (v_op ->> 'id')::uuid;
                GET DIAGNOSTICS v_count = ROW_COUNT;
                IF v_count = 0 THEN
                    RAISE EXCEPTION 'not_written' USING ERRCODE = 'PW403';
                END IF;
            WHEN 'insert' THEN
                EXECUTE format(
                    'INSERT INTO projects.%1$I AS t (%2$s) SELECT %3$s FROM jsonb_populate_record(NULL::projects.%1$I, $1) AS r '
                    || 'RETURNING to_jsonb(t) -> %4$L',
                    v_table, v_cols, v_sel, 'id')
                    INTO v_value USING v_data;
                GET DIAGNOSTICS v_count = ROW_COUNT;
                IF v_count = 0 THEN
                    RAISE EXCEPTION 'not_written' USING ERRCODE = 'PW403';
                END IF;
            WHEN 'delete' THEN
                EXECUTE format(
                    'DELETE FROM projects.%1$I AS t USING jsonb_populate_record(NULL::projects.%1$I, $1) AS r WHERE %2$s',
                    v_table, v_where)
                    USING v_data;
                GET DIAGNOSTICS v_count = ROW_COUNT;
                IF v_count = 0 AND COALESCE((v_op ->> 'expect')::boolean, false) THEN
                    RAISE EXCEPTION 'not_written' USING ERRCODE = 'PW403';
                END IF;
            WHEN 'version' THEN
                SELECT p.updated_at INTO v_current
                  FROM projects.projects p
                 WHERE p.id = (v_op ->> 'id')::uuid
                   FOR UPDATE;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'not_written' USING ERRCODE = 'PW403';
                END IF;
                IF date_trunc('milliseconds', v_current)
                    IS DISTINCT FROM date_trunc('milliseconds', (v_op ->> 'expected')::timestamptz) THEN
                    RAISE EXCEPTION 'This project changed somewhere else. Your last change was not saved.'
                        USING ERRCODE = 'PS409', DETAIL = to_jsonb(v_current) #>> '{}';
                END IF;
                UPDATE projects.projects SET updated_at = now() WHERE id = (v_op ->> 'id')::uuid;
            WHEN 'rpc' THEN
                v_args := COALESCE(v_op -> 'args', '{}'::jsonb);
                CASE v_op ->> 'fn'
                WHEN 'set_project_status' THEN
                    v_value := to_jsonb(projects.set_project_status(
                        (v_args ->> 'p_project_id')::uuid,
                        (v_args ->> 'p_to_status')::project_status,
                        v_args ->> 'p_reason'));
                WHEN 'create_stage' THEN
                    v_value := to_jsonb(projects.create_stage(
                        (v_args ->> 'p_project_id')::uuid,
                        v_args ->> 'p_name',
                        COALESCE(v_args -> 'p_description', '{}'::jsonb),
                        COALESCE(v_args ->> 'p_description_text', ''),
                        (v_args ->> 'p_unit_price_cents')::bigint,
                        COALESCE(v_args -> 'p_payload', '{}'::jsonb)));
                WHEN 'delete_stage' THEN
                    PERFORM projects.delete_stage((v_args ->> 'p_project_id')::uuid, (v_args ->> 'p_stage_id')::uuid);
                WHEN 'reorder_stages' THEN
                    PERFORM projects.reorder_stages(
                        (v_args ->> 'p_project_id')::uuid,
                        ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(v_args -> 'p_ordered_ids') AS x));
                WHEN 'sanitize_single_room_topology' THEN
                    v_value := projects.sanitize_single_room_topology((v_args ->> 'p_project_id')::uuid);
                WHEN 'save_project_terms' THEN
                    PERFORM projects.save_project_terms((v_args ->> 'p_project_id')::uuid, v_args -> 'p_patch');
                WHEN 'move_ticket' THEN
                    v_value := projects.move_ticket(
                        (v_args ->> 'p_ticket_id')::uuid,
                        (v_args ->> 'p_to_status')::ticket_status,
                        (v_args ->> 'p_to_stage_id')::uuid,
                        (v_args ->> 'p_sort_order')::integer,
                        (v_args ->> 'p_expected_updated_at')::timestamptz);
                -- A ticket's own files (Decision #679): saved with the ticket, so a new ticket and its
                -- attachments are one transaction.
                WHEN 'change_ticket_attachments' THEN
                    v_value := to_jsonb(projects.change_ticket_attachments(
                        (v_args ->> 'p_ticket_id')::uuid,
                        ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(COALESCE(v_args -> 'p_attach', '[]'::jsonb)) AS x),
                        ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(COALESCE(v_args -> 'p_detach', '[]'::jsonb)) AS x)));
                ELSE
                    RAISE EXCEPTION 'Write batch: % is not a batchable function.', v_op ->> 'fn'
                        USING ERRCODE = 'insufficient_privilege';
                END CASE;
            ELSE
                RAISE EXCEPTION 'Write batch: unknown op kind %.', v_kind
                    USING ERRCODE = 'invalid_parameter_value';
            END CASE;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT,
                v_detail = PG_EXCEPTION_DETAIL;
            RAISE EXCEPTION USING ERRCODE = v_state, MESSAGE = v_msg, DETAIL = v_detail,
                HINT = 'field:' || COALESCE(v_field, '');
        END;

        IF v_op ? 'ref' THEN
            v_refs := v_refs || jsonb_build_object(v_op ->> 'ref', v_value);
        END IF;
    END LOOP;

    RETURN jsonb_build_object('refs', v_refs);
END;
$$;

COMMENT ON FUNCTION projects.apply_write_batch (jsonb) IS
'Runs a planned list of setup, ticket or submission-draft writes (allowlisted table updates/inserts/deletes and project RPCs) in ONE transaction as the caller (SECURITY INVOKER, RLS applies). {"$ref": name} values are bound to values stored by earlier ops. A no-op UPDATE raises PW403 not_written; a version op whose expected updated_at differs from the project row raises PS409 with the current version as DETAIL (ST1); every failure carries HINT field:<section>. Returns {"refs": {...}}. DL S7.';
-- #endregion

-- #region The stage clock (PM-WP4a; Decision #338, ruling P1)
-- A stage's deadline, the end of the span a Fair Exit's floor measures (projects.fn_fair_exit_floor). The
-- stage's own timing model decides (`file_duration_mode`): `no_due_date` has none; `relative_duration` is
-- its start (`started_at`) plus `file_duration_days`, none until it has started; otherwise the fixed
-- `file_due_date`. NULL when there is none. A ticket's own `due_date`, when set, is that ticket's
-- deadline instead; the floor applies it. Internal.
CREATE OR REPLACE FUNCTION projects.fn_stage_deadline(p_stage_id uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN ps.file_duration_mode = 'no_due_date' THEN NULL
        WHEN ps.file_duration_mode = 'relative_duration' THEN
            CASE WHEN ps.started_at IS NOT NULL AND ps.file_duration_days IS NOT NULL
                 THEN ps.started_at + pg_catalog.make_interval(days => ps.file_duration_days) END
        ELSE ps.file_due_date
    END
      FROM projects.project_stages ps
     WHERE ps.id = p_stage_id;
$$;

-- The calendar day (UTC) one ticket's work on one stage is due, judged to the END of that day (Decision
-- #767): the stage's own `required_stages[].due_at`, else the ticket's `due_date`, else the stage's
-- deadline (projects.fn_stage_deadline). Due dates are days stored as their first instant, so comparing
-- an instant with one reads work sent on the due day as late; the Reliability Index compares days, as the
-- deadline bonus does (projects.fn_ticket_stage_bonus_cutoff). NULL when there is no date. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_due_on(p_ticket_id uuid, p_stage_id uuid)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
               (SELECT NULLIF(e->>'due_at', '')::date
                  FROM pg_catalog.jsonb_array_elements(
                           CASE WHEN pg_catalog.jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                                ELSE '[]'::jsonb END) e
                 WHERE pg_catalog.lower(e->>'stage_id') = p_stage_id::text
                 LIMIT 1),
               (t.due_date AT TIME ZONE 'UTC')::date,
               (projects.fn_stage_deadline(p_stage_id) AT TIME ZONE 'UTC')::date)
      FROM projects.tickets t
     WHERE t.id = p_ticket_id;
$$;

-- The days a project stood on hold between two instants, a part day counted whole (Decision #767): the
-- client pauses a project, so the days it was paused move the due day and are never the provider's. Read
-- from projects.project_status_history, where each `on_hold` row lasts until the next row. Internal.
CREATE OR REPLACE FUNCTION projects.fn_project_paused_days(p_project_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.ceil(pg_catalog.sum(
               EXTRACT(EPOCH FROM (LEAST(h.ended_at, p_to) - GREATEST(h.created_at, p_from)))) / 86400.0), 0)::integer
      FROM (SELECT s.to_status, s.created_at,
                   COALESCE(pg_catalog.lead(s.created_at) OVER (ORDER BY s.created_at, s.id), p_to) AS ended_at
              FROM projects.project_status_history s
             WHERE s.project_id = p_project_id) h
     WHERE h.to_status = 'on_hold'::public.project_status
       AND h.created_at < p_to
       AND h.ended_at > p_from;
$$;

-- One provider's clock on one stage of a ticket (Decision #767), the one reading the Reliability Index
-- grades. `p_from` is when they took the ticket (the claim, or the hold behind a stage they finished);
-- `p_until`, for a stage already finished, is when it was released.
--   started_at     the latest of p_from, the ticket's arrival on the stage, and the stage's opening: work
--                  nobody could start yet is never counted against the promise
--   sent_at        the first submission sent on THAT stage since then; a draft is not one; NULL without
--   due_on         the due day (projects.fn_ticket_stage_due_on) plus the days the project was paused.
--                  NULL without a date, or when the day had already passed at started_at: nobody could
--                  have met it, so it counts neither way
--   days_promised  the days from started_at to the due day, at least 1 (a same-day job promised a day)
-- Internal.
CREATE OR REPLACE FUNCTION projects.fn_stage_work_clock(
    p_ticket_id uuid,
    p_stage_id uuid,
    p_from timestamptz,
    p_until timestamptz DEFAULT NULL
)
RETURNS TABLE (started_at timestamptz, sent_at timestamptz, due_on date, days_promised integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH taken AS (
        SELECT t.id, t.project_id,
               GREATEST(
                   COALESCE(p_from, t.created_at),
                   (SELECT pg_catalog.max(th.created_at)
                      FROM projects.ticket_history th
                     WHERE th.ticket_id = t.id
                       AND th.new_stage_id = p_stage_id
                       AND th.previous_stage_id <> th.new_stage_id
                       AND (p_until IS NULL OR th.created_at <= p_until)),
                   (SELECT ps.opened_at
                      FROM projects.project_stages ps
                     WHERE ps.id = p_stage_id
                       AND (p_until IS NULL OR ps.opened_at <= p_until))
               ) AS at
          FROM projects.tickets t
         WHERE t.id = p_ticket_id
    ),
    clock AS (
        SELECT k.project_id, k.at,
               (SELECT pg_catalog.min(COALESCE(ss.sent_at, ss.created_at))
                  FROM projects.stage_submissions ss
                 WHERE ss.ticket_id = k.id
                   AND (p_stage_id IS NULL OR ss.project_stage_id = p_stage_id)
                   AND ss.status <> 'draft'
                   AND COALESCE(ss.sent_at, ss.created_at) >= k.at
                   AND (p_until IS NULL OR COALESCE(ss.sent_at, ss.created_at) <= p_until)) AS sent,
               projects.fn_ticket_stage_due_on(k.id, p_stage_id) AS due
          FROM taken k
    )
    SELECT c.at, c.sent,
           CASE WHEN c.due >= (c.at AT TIME ZONE 'UTC')::date
                THEN c.due + projects.fn_project_paused_days(
                         c.project_id, c.at, COALESCE(c.sent, p_until, pg_catalog.now())) END,
           CASE WHEN c.due >= (c.at AT TIME ZONE 'UTC')::date
                THEN GREATEST(1, c.due - (c.at AT TIME ZONE 'UTC')::date) END
      FROM clock c;
$$;

-- Whether a ticket is overdue by its provider's doing, now (Decision #767): somebody holds it, its due day
-- has ended (projects.fn_stage_work_clock) and nothing has been sent on its stage. Never while the wait is
-- not theirs: the project is not active, the stage has not opened, or the ticket is frozen by a live
-- dispute. Never on a personal project. Read by the Reliability Index
-- (org.fn_delivery_legs) and stamped on a Fair Exit window (`past_due`). plpgsql, since it calls functions
-- defined after this file. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_overdue(p_ticket_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1
          FROM projects.tickets t
          JOIN projects.projects p ON p.id = t.project_id
         CROSS JOIN LATERAL projects.fn_stage_work_clock(t.id, t.current_stage_id, t.claimed_at) c
         WHERE t.id = p_ticket_id
           AND t.current_assignee_id IS NOT NULL
           AND t.archived_at IS NULL
           AND t.status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status)
           AND p.status = 'active'::public.project_status
           AND NOT p.is_personal
           AND projects.fn_stage_is_open(t.current_stage_id)
           AND NOT finance.fn_ticket_has_live_dispute(t.id)
           AND c.sent_at IS NULL
           AND c.due_on < (pg_catalog.now() AT TIME ZONE 'UTC')::date
    );
END;
$$;

-- Whether a person holds overdue, unsent work on a stage (Decision #769): the one thing that pauses new
-- claims there. Nothing caps how much work anybody holds, so somebody late on a stage other people share
-- sends that work before taking more from its pool; their work anywhere else is untouched. "Overdue" is
-- projects.fn_ticket_overdue's own rule, so a wait that is not theirs never pauses them. Read by the claim
-- (projects.fn_assign_ticket_core), the board's claimable list and the automatic routing. Answers for any
-- person, so internal.
CREATE OR REPLACE FUNCTION projects.fn_has_overdue_on_stage(p_user_id uuid, p_stage_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1
          FROM projects.tickets t
         WHERE t.current_assignee_id = p_user_id
           AND t.current_stage_id = p_stage_id
           AND t.status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status)
           AND projects.fn_ticket_overdue(t.id)
    );
END;
$$;

-- Stamps a stage's clock once: the first time a ticket on it enters work (`in_progress`, or straight into
-- `in_review`), `started_at` is set to now. Never moved again and never cleared: the guard on derived
-- columns (00001895) refuses a client write to it, and this writes it only while it is NULL. A personal
-- project carries no money, so its stages need no clock. AFTER UPDATE OF status ON projects.tickets,
-- bound in 00001850. Internal.
CREATE OR REPLACE FUNCTION projects.fn_stamp_stage_started()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.current_stage_id IS NOT NULL
       AND NEW.status IN ('in_progress'::public.ticket_status, 'in_review'::public.ticket_status)
       AND OLD.status NOT IN ('in_progress'::public.ticket_status, 'in_review'::public.ticket_status) THEN
        UPDATE projects.project_stages
           SET started_at = pg_catalog.now()
         WHERE id = NEW.current_stage_id AND started_at IS NULL;
    END IF;
    RETURN NULL;
END;
$$;
-- #endregion

-- #region The dependency engine (PM-D7b; Decision #338 ruling P3, #608)
-- A stage that waits for another (`start_trigger_type = 'dependent_on_stage'`, its predecessor
-- `start_dependency_stage_id`, kept inside its project and out of a loop by #593) is closed to work until it
-- opens (`opened_at`). Every other stage is open. Its seats, invitations, applications and prepayments work
-- as before; a claim, an assignment and any entry into work are refused (projects.fn_guard_stage_open_work).
-- It opens once its predecessor has COMPLETED (settled `paid` by projects.fn_settle_stage, by approval or
-- the ghosting auto-approve) and its delay has run (#608 (a)): a delay of 0 or more counts from that
-- completion; a negative one opens it that many days before the predecessor's deadline
-- (projects.fn_stage_deadline) once the predecessor has started, else at its completion. A predecessor that
-- never completes (ended under a Fair Exit, cancelled, archived) leaves it waiting, and review authority
-- opens it by hand (projects.open_stage), which is also how a client opens a waiting stage early (#608 (b)).

-- Is this stage open for work? Every stage is, but one still waiting for its predecessor. An unknown stage
-- is not a waiting one. Internal; the readers learn it through projects.get_stage_openings.
CREATE OR REPLACE FUNCTION projects.fn_stage_is_open(p_stage_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT ps.start_trigger_type IS DISTINCT FROM 'dependent_on_stage'::public.start_trigger_type
               OR ps.start_dependency_stage_id IS NULL
               OR ps.opened_at IS NOT NULL
          FROM projects.project_stages ps
         WHERE ps.id = p_stage_id
    ), true);
$$;

-- When a waiting stage opens (#608 (a)); NULL while that is not known yet (its predecessor has neither
-- completed nor, for a negative delay, started with a deadline), for good when its predecessor never
-- completes, and for a stage that is not waiting. A completed predecessor is one settled `paid`, and its
-- `completed_at` is when. A negative delay counts back from the predecessor's deadline, never to before
-- the predecessor started, and not at all from a predecessor cancelled or archived. Internal.
CREATE OR REPLACE FUNCTION projects.fn_stage_opens_at(p_stage_id uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN s.start_trigger_type IS DISTINCT FROM 'dependent_on_stage'::public.start_trigger_type
          OR s.opened_at IS NOT NULL THEN NULL
        WHEN COALESCE(s.start_dependency_lag_days, 0) >= 0 THEN
            CASE WHEN p.status = 'paid'::public.stage_status AND p.completed_at IS NOT NULL
                 THEN p.completed_at + pg_catalog.make_interval(days => COALESCE(s.start_dependency_lag_days, 0))
            END
        ELSE LEAST(
            CASE WHEN p.status = 'paid'::public.stage_status THEN p.completed_at END,
            CASE WHEN p.started_at IS NOT NULL
                      AND p.status IS DISTINCT FROM 'cancelled'::public.stage_status
                      AND p.archived_at IS NULL
                      AND projects.fn_stage_deadline(p.id) IS NOT NULL
                 THEN GREATEST(
                     projects.fn_stage_deadline(p.id) + pg_catalog.make_interval(days => s.start_dependency_lag_days),
                     p.started_at)
            END)
    END
      FROM projects.project_stages s
      JOIN projects.project_stages p ON p.id = s.start_dependency_stage_id
     WHERE s.id = p_stage_id;
$$;

-- The sentence a waiting stage refuses work with, naming what it waits for. Internal.
CREATE OR REPLACE FUNCTION projects.fn_stage_waiting_message(p_stage_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.format('This stage starts when %s completes.', COALESCE(p.name, 'the stage before it'))
      FROM projects.project_stages s
      LEFT JOIN projects.project_stages p ON p.id = s.start_dependency_stage_id
     WHERE s.id = p_stage_id;
$$;

-- No work on a stage still waiting (#608; PM-D7b step 1): a claim, an assignment, a move or a direct write
-- that takes a ticket into work (`claimed`, `in_progress`, `in_review`) on a waiting stage, or moves a
-- ticket in work onto one, is refused 55000 with the stage's own sentence, DETAIL `stage_waiting`. Waiting
-- there, staffing it and prepaying it still work, and a ticket already in work keeps working.
-- BEFORE INSERT OR UPDATE OF status, current_stage_id ON projects.tickets (`trg_ticket_stage_open_gate`,
-- 00001850), so every door and statement meets it, definers included; it sorts after the immutability
-- and route guards, and before the AFTER escrow gate, so a waiting stage is the reason given, not funding.
CREATE OR REPLACE FUNCTION projects.fn_guard_stage_open_work()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.current_stage_id IS NULL
       OR NEW.status NOT IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status,
                             'in_review'::public.ticket_status) THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status,
                          'in_review'::public.ticket_status)
       AND NEW.current_stage_id IS NOT DISTINCT FROM OLD.current_stage_id THEN
        RETURN NEW;
    END IF;
    IF NOT projects.fn_stage_is_open(NEW.current_stage_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'object_not_in_prerequisite_state',
            MESSAGE = projects.fn_stage_waiting_message(NEW.current_stage_id),
            DETAIL = 'stage_waiting';
    END IF;
    RETURN NEW;
END;
$$;

-- Opens one waiting stage (PM-D7b steps 2 and 5): stamps `opened_at` (p_at), then, when the stage's Chain
-- Reaction is on, holds escrow for every ticket waiting there that holds nothing, at the stage's own price
-- (projects.fn_ticket_stage_price, #598) through the hold path fund_stage uses: prepaid where nobody has
-- claimed (Decision #197), bound where the Chain Reaction carried a ticket here with its freelancer. A
-- refused hold marks the ticket Needs funding (trigger `dependency_open`). A held ticket nobody holds goes
-- from New to Ready (Decision #428); one its freelancer holds starts (`in_progress`). With the Chain Reaction
-- off its tickets wait as Draft for the client to fund. A personal project carries no money, so nothing is
-- held there. The stage's seats and the client are told (`stage.opened`), and each ticket that moved gets a
-- history row. The stage row is locked first and an open, unknown or archived stage is left alone, so two
-- openers open it once. p_actor is who opened it (NULL for the platform); p_reason is `schedule` or
-- `by_hand`. Returns whether it opened. Internal: the sweep, the settlement hook and open_stage call it.
CREATE OR REPLACE FUNCTION projects.fn_open_stage(
    p_stage_id uuid,
    p_actor uuid,
    p_at timestamptz,
    p_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    s record;
    t record;
    v_client uuid;
    v_slug text;
    v_detail text;
    v_user uuid;
BEGIN
    SELECT ps.id, ps.project_id, ps.name, ps.chain_reaction, ps.opened_at, ps.archived_at, ps.is_personal
      INTO s
      FROM projects.project_stages ps
     WHERE ps.id = p_stage_id
       FOR UPDATE;
    IF s.id IS NULL OR s.archived_at IS NOT NULL OR projects.fn_stage_is_open(p_stage_id) THEN
        RETURN false;
    END IF;
    SELECT p.slug, COALESCE(p.client_user_id, p.owner_user_id) INTO v_slug, v_client
      FROM projects.projects p WHERE p.id = s.project_id;

    UPDATE projects.project_stages SET opened_at = COALESCE(p_at, pg_catalog.now()) WHERE id = p_stage_id;

    -- A personal project or a personal stage (Decisions #192, #779) has nothing to fund.
    IF NOT projects.fn_is_personal_project(s.project_id) AND NOT s.is_personal
       AND COALESCE(s.chain_reaction, true) THEN
        FOR t IN
            SELECT tk.id
              FROM projects.tickets tk
             WHERE tk.current_stage_id = p_stage_id
               AND tk.archived_at IS NULL
               AND projects.fn_payment_status_fundable(tk.payment_status)
               AND tk.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)
               AND NOT EXISTS (
                   SELECT 1 FROM finance.escrows e
                    WHERE e.ticket_id = tk.id AND e.revision_id IS NULL
                      AND (e.status = 'held' OR (e.status = 'reserved' AND e.project_stage_id = tk.current_stage_id))
               )
             ORDER BY tk.created_at, tk.id
        LOOP
            BEGIN
                PERFORM finance.fn_hold_ticket_escrow(t.id);
            EXCEPTION WHEN SQLSTATE 'PF402' THEN
                GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
                PERFORM projects.fn_mark_needs_funding(
                    t.id,
                    COALESCE(NULLIF(v_detail, '')::jsonb, '{}'::jsonb)
                        || pg_catalog.jsonb_build_object('trigger', 'dependency_open')
                );
            END;
        END LOOP;
    END IF;

    -- A held ticket its freelancer holds starts now; a held one nobody holds is Ready.
    WITH waiting AS (
        SELECT tk.id, tk.status AS old_status,
               CASE WHEN tk.current_assignee_id IS NOT NULL THEN 'in_progress'::public.ticket_status
                    ELSE 'todo'::public.ticket_status END AS new_status
          FROM projects.tickets tk
         WHERE tk.current_stage_id = p_stage_id
           AND tk.archived_at IS NULL
           AND (tk.status = 'backlog'::public.ticket_status
                OR (tk.status = 'todo'::public.ticket_status AND tk.current_assignee_id IS NOT NULL))
           AND EXISTS (SELECT 1 FROM finance.escrows e
                        WHERE e.ticket_id = tk.id AND e.status = 'held' AND e.revision_id IS NULL)
    ), moved AS (
        UPDATE projects.tickets tk
           SET status = w.new_status, updated_at = pg_catalog.now()
          FROM waiting w
         WHERE tk.id = w.id
        RETURNING tk.id, w.old_status, w.new_status
    )
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_status, new_status, changes)
    SELECT m.id, COALESCE(p_actor, v_client), 'status_changed', m.old_status, m.new_status,
           pg_catalog.jsonb_build_object('from_status', m.old_status, 'to_status', m.new_status,
                                         'reason', 'stage_opened', 'stage_id', p_stage_id)
      FROM moved m;

    -- The stage's seats (a freelancer's own, or an accepted team's active members) and the client.
    FOR v_user IN
        SELECT DISTINCT u.uid
          FROM (
            SELECT sa.freelancer_profile_id AS uid
              FROM projects.stage_assignments sa
             WHERE sa.project_stage_id = p_stage_id AND sa.status IN ('assigned', 'accepted')
               AND sa.assignee_type = 'freelancer'
            UNION
            SELECT tm.user_id
              FROM projects.stage_assignments sa
              JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.status = 'active'
             WHERE sa.project_stage_id = p_stage_id AND sa.status IN ('assigned', 'accepted')
               AND sa.assignee_type = 'team'
            UNION
            SELECT v_client
          ) u
         WHERE u.uid IS NOT NULL
    LOOP
        PERFORM comms.fn_notify(
            v_user, 'stage.opened', 'Stage open for work',
            CASE p_reason
                WHEN 'by_hand' THEN pg_catalog.format('"%s" was opened for work by the client.', s.name)
                ELSE pg_catalog.format('"%s" is open for work.', s.name)
            END,
            'projects.project_stages', p_stage_id,
            pg_catalog.jsonb_build_object('stage_id', p_stage_id, 'reason', p_reason),
            p_actor, 'project', s.project_id, NULL, '/projects/' || v_slug || '/board'
        );
    END LOOP;
    RETURN true;
END;
$$;

-- Opens the stages waiting for p_stage_id that are due now (#608 (a)): a delay of 0, or a negative one not
-- yet reached, opens its dependant the moment the predecessor completes; a positive delay is the sweep's.
-- Called by projects.fn_settle_stage once it has marked the stage `paid`. Returns how many opened. Internal.
CREATE OR REPLACE FUNCTION projects.fn_open_due_dependants(p_stage_id uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r record;
    v_count integer := 0;
BEGIN
    FOR r IN
        SELECT ps.id
          FROM projects.project_stages ps
          JOIN projects.projects p ON p.id = ps.project_id
         WHERE ps.start_dependency_stage_id = p_stage_id
           AND ps.start_trigger_type = 'dependent_on_stage'::public.start_trigger_type
           AND ps.opened_at IS NULL
           AND ps.archived_at IS NULL
           AND p.status = 'active'::public.project_status
           AND projects.fn_stage_opens_at(ps.id) <= pg_catalog.now()
         ORDER BY ps.sort_order, ps.id
    LOOP
        IF projects.fn_open_stage(r.id, p_actor, pg_catalog.now(), 'schedule') THEN
            v_count := v_count + 1;
        END IF;
    END LOOP;
    RETURN v_count;
END;
$$;

-- The opening sweep (job `projects-open-due-stages`, every 15 minutes; PM-D7b step 2): opens each live
-- waiting stage of an active project whose opening time (projects.fn_stage_opens_at) has come by p_now,
-- the longest-due first, at most p_limit a run. Candidates are locked FOR UPDATE SKIP LOCKED, so two runs
-- never open one stage twice, and fn_open_stage re-checks under its own lock. A stage whose opening fails
-- is rolled back alone and logged (`open_failed`); the run goes on. Every argument has a default (the job
-- calls it bare); p_now is injectable for probes. Returns how many it opened; a second run returns 0.
CREATE OR REPLACE FUNCTION projects.fn_open_due_stages(
    p_now timestamptz DEFAULT pg_catalog.now(),
    p_limit integer DEFAULT 200
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r record;
    v_count integer := 0;
    v_msg text;
BEGIN
    FOR r IN
        SELECT ps.id, ps.project_id
          FROM projects.project_stages ps
          JOIN projects.projects p ON p.id = ps.project_id
         WHERE ps.start_trigger_type = 'dependent_on_stage'::public.start_trigger_type
           AND ps.opened_at IS NULL
           AND ps.archived_at IS NULL
           AND p.status = 'active'::public.project_status
           AND projects.fn_stage_opens_at(ps.id) <= p_now
         ORDER BY projects.fn_stage_opens_at(ps.id), ps.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF ps SKIP LOCKED
    LOOP
        BEGIN
            IF projects.fn_open_stage(r.id, NULL, p_now, 'schedule') THEN
                v_count := v_count + 1;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                'projects-open-due-stages', 'open_failed', 'warn',
                pg_catalog.format('stage %s did not open: %s', r.id, v_msg),
                pg_catalog.jsonb_build_object('stage_id', r.id, 'project_id', r.project_id)
            );
        END;
    END LOOP;
    RETURN v_count;
END;
$$;

-- Review authority opens a waiting stage by hand, now (#608 (b); PM-D7b step 5): when its predecessor will
-- never complete (ended under a Fair Exit, archived), or to start it early. The owner or an active member
-- of the paying client business, with `hire` on a business project (projects.fn_assert_business_actor):
-- opening can hold the client's money. The project must be live and the stage a live stage of it; a stage
-- already open answers `opened: false` and changes nothing. Returns {opened, opened_at}.
CREATE OR REPLACE FUNCTION projects.open_stage(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_opened boolean;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to open a stage.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may open this stage.' USING ERRCODE = '42501';
    END IF;
    PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
    IF NOT EXISTS (
        SELECT 1 FROM projects.project_stages ps
         WHERE ps.id = p_stage_id AND ps.project_id = p_project_id AND ps.archived_at IS NULL
    ) THEN
        RAISE EXCEPTION 'That stage is not part of this project.' USING ERRCODE = 'check_violation';
    END IF;
    IF (SELECT p.status FROM projects.projects p WHERE p.id = p_project_id)
        IS DISTINCT FROM 'active'::public.project_status THEN
        RAISE EXCEPTION 'A stage opens once the project is live.' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    v_opened := projects.fn_open_stage(p_stage_id, auth.uid(), pg_catalog.now(), 'by_hand');
    RETURN pg_catalog.jsonb_build_object(
        'opened', v_opened,
        'opened_at', (SELECT ps.opened_at FROM projects.project_stages ps WHERE ps.id = p_stage_id)
    );
END;
$$;

-- Each live stage's opening, for the board, the stage header and the Timeline (PM-D7b step 6): whether it
-- is waiting, what for (its predecessor, while it waits), when it opens once that is known, and when it
-- opened. Answers only a caller with access to the project (projects.has_project_access); anyone else
-- reads no rows.
CREATE OR REPLACE FUNCTION projects.get_stage_openings(p_project_id uuid)
RETURNS TABLE (stage_id uuid, waiting boolean, waiting_for uuid, opens_at timestamptz, opened_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT ps.id,
           NOT projects.fn_stage_is_open(ps.id),
           CASE WHEN NOT projects.fn_stage_is_open(ps.id) THEN ps.start_dependency_stage_id END,
           projects.fn_stage_opens_at(ps.id),
           ps.opened_at
      FROM projects.project_stages ps
     WHERE ps.project_id = p_project_id
       AND ps.archived_at IS NULL
       AND projects.has_project_access(p_project_id);
$$;
-- #endregion
