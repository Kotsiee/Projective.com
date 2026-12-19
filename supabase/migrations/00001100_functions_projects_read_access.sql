-- ============================================================================
-- 00001100 functions projects read access
-- Consolidated verbatim from: 0101_create_project.sql, 0103_get_dashboard_projects.sql, 0104_get_dashboard_stage_details.sql, 0105_has_project_access.sql, 0114_update_entity_project_counts.sql, 0116_project_details_deadline_bonuses.sql, 0118_project_roster.sql, 0119_project_lifecycle.sql, 0122_project_card_summary.sql, 0308_stage_workspace_access.sql, 0311_e7_private_channels_pii_handover.sql
-- ============================================================================

-- ---------------------------------------------------------------------------------------------
-- projects.fn_payload_text_array(jsonb) -> text[]
--
-- Reads a text array out of an untrusted jsonb payload, and answers `{}` for everything that is not
-- an array. The bare `ARRAY(SELECT jsonb_array_elements_text(x))` idiom this replaces is correct only
-- for an absent key: a key present with a JSON `null`, a string or a number reaches
-- `jsonb_array_elements_text` as a SCALAR and raises 22023 "cannot extract elements from a scalar".
-- `projects.create_project` is EXECUTE-granted to `authenticated` and therefore directly reachable
-- over PostgREST, so every shape a caller can send has to have an answer that is not an exception.
--
-- One function rather than a `jsonb_typeof` CASE repeated at six call sites, so "how do we read a
-- list out of a payload" has one answer that cannot drift between the project and its stages.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_payload_text_array (p_value jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE
        WHEN jsonb_typeof(p_value) = 'array'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_value))
        ELSE '{}'::text[]
    END;
$$;

COMMENT ON FUNCTION projects.fn_payload_text_array (jsonb) IS
'Reads a text[] out of an untrusted jsonb payload, answering {} for any non-array (including a JSON null, which would otherwise raise 22023 from jsonb_array_elements_text).';

-- ---------------------------------------------------------------------------------------------
-- projects.create_project(payload jsonb) -> jsonb {id, slug}
--
-- The one atomic write behind POST /api/projects/create. Everything a new engagement needs -- the
-- row, its owning workspace, its stages, their staffing roles, the participant record and the
-- readable address -- lands in ONE transaction, because a project with stages and no participant, or
-- an address nothing can resolve, is a half-created engagement the client has already navigated to.
--
-- WHY AN RPC AND NOT FOUR TABLE WRITES. PostgREST gives the application one statement per call, so a
-- TypeScript create would be four round trips with no transaction around them and no way to undo the
-- first three when the fourth is refused. It also runs `projects.update_entity_project_counts`, an
-- AFTER INSERT trigger that is SECURITY INVOKER and writes `org.users_public` -- a table the caller
-- has no business updating directly. Running the insert inside a DEFINER function puts that trigger
-- in the definer's context, where it belongs.
--
-- WHAT DEFINER OBLIGES. Bypassing RLS means every ownership claim in the payload has to be checked
-- HERE or not at all. `owner_user_id` is never read from the payload -- it is always `auth.uid()` --
-- and each of the three workspace columns is verified against active membership below. A caller may
-- file a project under a workspace they belong to and under no other.
--
-- RETURNS jsonb rather than the uuid it used to, because the caller needs the SLUG in the same
-- breath: every /projects route addresses an engagement by slug, so returning only the id would force
-- a second read to find out where the client should navigate. The return type change requires
-- DROP + CREATE (Postgres will not replace a function's return type), which is safe here -- the old
-- signature had no caller in the application.
--
-- EVERY PROJECT LEAVES HERE WITH AT LEAST ONE STAGE. The implicit stage in step 7 is unconditional,
-- not a fallback for a payload that happened to carry roles: a stage is the unit a ticket sits in, an
-- escrow prices against and a channel hangs off, and `projects.set_project_status` counts stages
-- before it will activate anything. See the block comment there for what it inherits.
--
-- EVERY CAST OUT OF THE PAYLOAD GOES THROUGH NULLIF. Its payload is the caller's, passed through by
-- the service-role door below (T&S SN4), so it is caller-controlled: `->>` on a key whose value is an empty
-- string hands an enum, numeric, boolean or timestamp cast a `''` it cannot parse, and 22P02 out of a
-- reachable function is a crash rather than a refusal. Lists go through
-- `projects.fn_payload_text_array` for the same reason -- a key holding a JSON `null` reaches
-- `jsonb_array_elements_text` as a scalar and raises 22023.
-- ---------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS projects.create_project (jsonb);

-- The door (T&S SN4; Decisions #621 (C), #650 (A)): the project service screens the brief (title and description, every
-- brief, #650 (C)), then calls this as `service_role` with the person it acts for. No client role
-- executes it or the body below (00002510).
CREATE OR REPLACE FUNCTION projects.create_project(p_actor uuid, payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor);
    v_out jsonb;
BEGIN
    v_out := projects.fn_create_project (payload);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body, run as the acting user. Internal: no client role executes it (00002510).
CREATE OR REPLACE FUNCTION projects.fn_create_project (payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, comms, auth
AS $$
DECLARE
    v_project_id uuid;
    v_owner_id uuid;
    v_business_id uuid;
    v_team_id uuid;
    v_enterprise_id uuid;
    v_scope_count integer;
    v_title text;
    v_slug text;
    v_attempt integer := 0;
    v_constraint text;
    v_stage jsonb;
    v_role jsonb;
    v_stage_id uuid;
    v_stage_name text;
    v_first_stage_id uuid;
    v_prev_stage_id uuid;
    v_trigger start_trigger_type;
    v_dependency uuid;
    v_named_dependency uuid;
    v_named jsonb := '[]'::jsonb;
    v_sort integer := 0;
    v_attachment_id text;
    -- Project-level values resolved ONCE, up front, because the implicit single stage below carries
    -- them too. Re-deriving them at the second site is how the stage a project owns comes to describe
    -- a different engagement from the project itself.
    v_format project_format;
    v_structure projects.structure_variation;
    v_description jsonb;
    v_description_text text;
    v_ip_mode ip_option_mode;
    v_budget_type budget_type;
    v_budget_cents bigint;
    v_nda_mode projects.nda_mode;
    -- Provenance (Decision #678): the pipeline, and optionally its ticket, this project is spun off from.
    v_source_project uuid;
    v_source_ticket uuid;
    -- Files carried from the source ticket (Decision #679).
    v_carry text[];
    v_carried integer := 0;
BEGIN
    -- 1. Identity. Never taken from the payload: the whole point of a DEFINER function is that the
    -- caller cannot name themselves.
    v_owner_id := auth.uid();
    IF v_owner_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
    END IF;

    -- An explicit id is honoured so a caller can be idempotent against its own retry; otherwise one
    -- is generated. Previously this was a bare cast, so a payload without an id inserted NULL into a
    -- NOT NULL column -- the DEFAULT never applied, because an explicit NULL is not an absent value.
    v_project_id := COALESCE(NULLIF(payload->>'id', '')::uuid, gen_random_uuid());

    v_title := NULLIF(btrim(COALESCE(payload->>'title', '')), '');
    IF v_title IS NULL THEN
        RAISE EXCEPTION 'Name your project.' USING ERRCODE = '23514';
    END IF;

    -- 2. The owning workspace. Personal scope is the ABSENCE of all three columns, so nothing is
    -- written for it. Each of the other three is checked against ACTIVE membership: this function
    -- bypasses RLS, so an unchecked id here would let any signed-in caller file a project under
    -- somebody else's team.
    v_business_id := NULLIF(payload->>'client_business_id', '')::uuid;
    v_team_id     := NULLIF(payload->>'owner_team_id', '')::uuid;
    v_enterprise_id      := NULLIF(payload->>'owner_enterprise_id', '')::uuid;

    v_scope_count := (v_business_id IS NOT NULL)::int
                   + (v_team_id IS NOT NULL)::int
                   + (v_enterprise_id IS NOT NULL)::int;
    IF v_scope_count > 1 THEN
        RAISE EXCEPTION 'A project belongs to one workspace.' USING ERRCODE = '23514';
    END IF;

    IF v_business_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM org.business_members bm
            WHERE bm.business_id = v_business_id
              AND bm.user_id = v_owner_id
              AND bm.status = 'active'
        ) THEN
            RAISE EXCEPTION 'You are not an active member of this business' USING ERRCODE = '42501';
        END IF;
        -- Billing a project to the business commits it as the buyer (BUSINESSES_AUDIT §4.2, BB2).
        IF NOT org.fn_member_can('business', v_business_id, 'manage_projects') THEN
            RAISE EXCEPTION 'missing_permission: manage_projects'
                USING ERRCODE = 'PK403',
                      HINT = 'Ask the business owner or an admin for the "manage_projects" permission.';
        END IF;
        -- Only a published business commissions work (BUSINESSES_AUDIT BF7, BB5).
        PERFORM org.fn_assert_business_active(v_business_id);
    END IF;

    IF v_team_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM org.team_members tm
            WHERE tm.team_id = v_team_id
              AND tm.user_id = v_owner_id
              AND tm.status = 'active'
        ) THEN
            RAISE EXCEPTION 'You are not an active member of this team' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF v_enterprise_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM org.enterprise_members om
            WHERE om.enterprise_id = v_enterprise_id
              AND om.user_id = v_owner_id
              AND om.status = 'active'
        ) THEN
            RAISE EXCEPTION 'You are not an active member of this enterprise' USING ERRCODE = '42501';
        END IF;
    END IF;

    -- 2b. Provenance (Decision #678). Checked here, before anything is written, because this function
    -- bypasses RLS: an unchecked id would let any signed-in caller hang a project off a stranger's
    -- pipeline and write into that pipeline's ticket history. The link is a pointer and nothing more —
    -- the new project is a peer with its own roster, money and rooms, and its workspace is decided
    -- above exactly as for any other project, never inherited from the pipeline (a personal pipeline
    -- may spin off a paid project; a minor's is personal whatever is sent, trg_projects_personal_guard).
    v_source_project := NULLIF(payload->>'source_project_id', '')::uuid;
    v_source_ticket := NULLIF(payload->>'source_ticket_id', '')::uuid;
    PERFORM projects.fn_assert_link_source(v_source_project, v_source_ticket);

    -- 3. The address. Minted, never derived — from the title or from anything else. The whole point of
    -- an opaque slug is that no input exists which could change it, so a project stays reachable at the
    -- same URL through every rename it will ever have.
    --
    -- A caller-supplied slug is honoured ONLY when it already has the canonical shape, which makes this
    -- idempotent against a client's own retry: the same request replayed lands on the same address
    -- instead of minting a second one. Anything else is discarded rather than normalised, because
    -- `ck_projects_slug_shape` would refuse it anyway and a normalisation that silently produced a
    -- DIFFERENT address from the one the caller asked for is worse than ignoring the request.
    v_slug := NULLIF(payload->>'slug', '');
    IF v_slug IS NULL OR v_slug !~ '^prj-[23456789abcdefghjkmnopqrstuvwxyz]{10}$' THEN
        v_slug := security.mint_slug('prj');
    END IF;

    -- 4. The shape of the engagement, resolved before the insert so the implicit stage in step 7 can
    -- inherit it. Every cast goes through NULLIF: `->>` on a key whose value is an empty string hands
    -- an enum, numeric or timestamp cast a `''` it cannot parse, and 22P02 out of a function that is
    -- EXECUTE-granted to `authenticated` is a crash a caller reaches directly, not a validation error.
    v_format := COALESCE(NULLIF(payload->>'format', '')::project_format, 'pipeline'::project_format);
    v_structure := COALESCE(
        NULLIF(payload->>'structure_variation', '')::projects.structure_variation,
        'standard'::projects.structure_variation
    );
    v_description := COALESCE(payload->'description', '{}'::jsonb);
    v_description_text := COALESCE(payload->>'description_text', '');
    v_ip_mode := COALESCE(
        NULLIF(payload->>'ip_ownership_mode', '')::ip_option_mode,
        'exclusive_transfer'::ip_option_mode
    );
    v_budget_type := COALESCE(NULLIF(payload->>'budget_type', '')::budget_type, 'fixed_price'::budget_type);
    v_budget_cents := NULLIF(payload->>'budget_amount_cents', '')::bigint;

    -- The NDA mode, resolved so the pair it writes cannot disagree with itself.
    --
    -- `projects.nda_mode` here is the enum TYPE (`none|platform_standard|custom`), NOT a column --
    -- `projects.projects` has never had one. The row stores this as a PAIR, `nda_required` (does one
    -- apply) and `nda_source` (which instrument), and steps 5's INSERT splits it across the two
    -- through the same mapping `ndaRequiredFor`/`ndaSourceFor` state in `@projective/types/projects`.
    -- Writing `nda_mode` as though it were a column is exactly the mistake that made every call to
    -- this function raise `42703`.
    --
    -- The mode is authoritative when the caller sends one; when only the legacy boolean arrives, a
    -- `true` means the platform's standard terms, because "an NDA governs this and nobody said which"
    -- is exactly what `platform_standard` names. `nda_document_id` is passed through untouched --
    -- `ck_projects_nda_document` is the single authority on whether a document may accompany the
    -- mode, and a second opinion here could only disagree with it.
    v_nda_mode := COALESCE(
        NULLIF(payload->>'nda_mode', '')::projects.nda_mode,
        CASE
            WHEN COALESCE(NULLIF(payload->>'nda_required', '')::boolean, false)
            THEN 'platform_standard'::projects.nda_mode
            ELSE 'none'::projects.nda_mode
        END
    );

    -- 5. Insert, retrying on a slug collision.
    --
    -- The retry is on the CONSTRAINT, not on a prior SELECT: two callers naming a project the same
    -- thing in the same instant both see the slug free, and only the unique index resolves that.
    -- Bounded so a genuinely unrecoverable conflict surfaces as an error instead of spinning.
    --
    -- The AFTER-INSERT triggers on projects.projects (search sync + entity project counts) are
    -- correct and must run here; they are intentionally NOT suppressed.
    LOOP
        BEGIN
            INSERT INTO projects.projects (
                id, owner_user_id, client_business_id, owner_team_id, owner_enterprise_id,
                title, slug, description, description_text,
                format, structure_variation, session_kind, status,
                budget_type, budget_amount_cents,
                industry_category_id, visibility, currency,
                timeline_preset, target_project_start_date,
                ip_ownership_mode, nda_required, nda_source, nda_document_id,
                portfolio_display_rights, allow_deadline_bonuses,
                location_restriction, language_requirement, screening_questions, is_personal,
                source_project_id, source_ticket_id
            ) VALUES (
                v_project_id, v_owner_id, v_business_id, v_team_id, v_enterprise_id,
                v_title, v_slug,
                v_description,
                v_description_text,
                v_format,
                v_structure,
                COALESCE(NULLIF(payload->>'session_kind', ''), 'none'),
                -- A new engagement is always a draft. Not from the payload: `status` gates the public
                -- footprint trigger and the escrow lifecycle, and neither should be reachable by a
                -- create call that has collected nothing yet.
                'draft'::project_status,
                v_budget_type,
                v_budget_cents,
                NULLIF(payload->>'industry_category_id', '')::uuid,
                -- Unlisted, and NOT from the payload -- for the same reason `status` is not. Visibility
                -- is a publication decision, the create modal collects none, and this function is
                -- EXECUTE-granted to `authenticated`, so anything it reads out of the payload is
                -- reachable directly over PostgREST. A caller was able to publish a project in the act
                -- of naming it; now publishing is a later, deliberate write that goes through the
                -- setup path and its footprint cap.
                'unlisted'::visibility,
                -- Upper-cased, not validated twice. `ck_projects_currency` is the authority on the
                -- shape, and org.trg_settlement_currency refuses one Projective does not settle in;
                -- case is the one difference between a code that is right and a code that is right in
                -- lower case, and normalising it is ISO 4217's own convention rather than a decision
                -- this function is taking on the caller's behalf. Unnamed, it is its owner's (the team,
                -- business or enterprise, else the caller's own country's; ruling M5 (b)).
                upper(COALESCE(NULLIF(payload->>'currency', ''),
                               org.fn_entity_currency(v_team_id, v_business_id, v_enterprise_id))),
                COALESCE(NULLIF(payload->>'timeline_preset', '')::timeline_preset, 'sequential'::timeline_preset),
                NULLIF(payload->>'target_project_start_date', '')::timestamptz,
                v_ip_mode,
                -- `ndaRequiredFor`: an NDA governs unless the mode says none.
                v_nda_mode <> 'none'::projects.nda_mode,
                -- `ndaSourceFor`: only `custom` names the client's own document; both other modes
                -- take `platform`. `none` maps there because the column is NOT NULL with two members
                -- and `platform` is its own DEFAULT -- the value is meaningless while
                -- `nda_required` is false, and nothing reads it.
                CASE WHEN v_nda_mode = 'custom'::projects.nda_mode THEN 'custom' ELSE 'platform' END,
                NULLIF(payload->>'nda_document_id', '')::uuid,
                COALESCE(NULLIF(payload->>'portfolio_display_rights', '')::portfolio_rights, 'allowed'::portfolio_rights),
                -- Offered on One-Offs and Pipelines alike (Decision #337, ruling M7): a ticket with a
                -- due date then holds its bonus with its escrow (projects.fn_ticket_stage_bonus).
                COALESCE(NULLIF(payload->>'allow_deadline_bonuses', '')::boolean, false),
                projects.fn_payload_text_array(payload->'location_restriction'),
                projects.fn_payload_text_array(payload->'language_requirement'),
                COALESCE(payload->'screening_questions', '[]'::jsonb),
                -- Anyone may choose a personal project (Decision #208); a minor's always is one, which
                -- projects.trg_projects_personal_guard decides whatever is sent here.
                COALESCE(NULLIF(payload->>'is_personal', '')::boolean, false),
                v_source_project,
                v_source_ticket
            );
            EXIT;
        EXCEPTION WHEN unique_violation THEN
            -- ONLY the slug's constraint. `projects.projects` has two unique indexes, and a caller who
            -- supplies an `id` that is already taken trips the PRIMARY KEY -- which a bare handler
            -- caught, retried five times with fresh slugs against the same doomed id, and then reported
            -- as "Could not find a free address". The address was never the problem, and the caller was
            -- told to fix the one thing that was fine.
            GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
            IF v_constraint IS DISTINCT FROM 'projects_slug_key' THEN
                RAISE;
            END IF;

            v_attempt := v_attempt + 1;
            IF v_attempt > 5 THEN
                RAISE EXCEPTION 'Could not find a free address for this project.' USING ERRCODE = '23505';
            END IF;
            -- A fresh draw, not a suffix on the last one. Each mint is 50 independent bits, so the
            -- retry is a new sample rather than a search around a taken address.
            v_slug := security.mint_slug('prj');
        END;
    END LOOP;

    -- 6. Stages, in payload order. `sort_order` is assigned here rather than trusted from the payload:
    -- it is the execution sequence, and a client that omitted it or repeated a value would produce a
    -- pipeline whose order depends on how the rows happen to come back.
    IF payload ? 'stages' AND jsonb_typeof(payload->'stages') = 'array' THEN
        FOR v_stage IN SELECT * FROM jsonb_array_elements(payload->'stages')
        LOOP
            v_stage_id := COALESCE(NULLIF(v_stage->>'id', '')::uuid, gen_random_uuid());
            -- Resolved ONCE so the stage row and its channel are given the same name. Computing it
            -- twice is how one thing comes to be called two things in the two places a reader looks.
            v_stage_name := COALESCE(
                NULLIF(btrim(COALESCE(v_stage->>'name', v_stage->>'title', '')), ''),
                'Untitled stage'
            );
            -- How the stage starts (Decision #593, #344 (d) Option A). A sequential stage sent with no
            -- predecessor waits for the stage above it, stored by id; the first stage, with nothing above
            -- it, starts with the project. A named predecessor may be a stage later in this payload, so
            -- the row is written starting with the project and the second pass sets the pair at once:
            -- `ck_project_stages_dependency_trigger` admits no waiting stage without its id.
            v_trigger := COALESCE(NULLIF(v_stage->>'start_trigger_type', '')::start_trigger_type,
                                  'on_project_start'::start_trigger_type);
            v_named_dependency := NULLIF(v_stage->>'start_dependency_stage_id', '')::uuid;
            v_dependency := NULL;
            IF v_named_dependency IS NOT NULL THEN
                v_named := v_named || jsonb_build_object(
                    'id', v_stage_id, 'trigger', v_trigger, 'dependency', v_named_dependency);
                IF v_trigger = 'dependent_on_stage'::start_trigger_type THEN
                    v_trigger := 'on_project_start'::start_trigger_type;
                END IF;
            ELSIF v_trigger = 'dependent_on_stage'::start_trigger_type THEN
                v_dependency := v_prev_stage_id;
                IF v_dependency IS NULL THEN
                    v_trigger := 'on_project_start'::start_trigger_type;
                END IF;
            END IF;
            INSERT INTO projects.project_stages (
                id, project_id, name, description, description_text, sort_order,
                unit_price_cents, milestone,
                file_upload_required, default_tasks, skills,
                seat_limit, parallel, nda_override,
                allowed_file_categories, allowed_file_extensions,
                start_trigger_type, start_dependency_stage_id, fixed_start_date, start_dependency_lag_days, hire_trigger_active,
                file_revisions_allowed, file_duration_mode, file_duration_days, file_due_date,
                session_duration_minutes, session_count, session_preferred_days, session_end_date,
                ip_ownership_override, ip_mode
            ) VALUES (
                v_stage_id,
                v_project_id,
                v_stage_name,
                COALESCE(v_stage->'description', '{}'::jsonb),
                COALESCE(v_stage->>'description_text', ''),
                v_sort,
                NULLIF(v_stage->>'unit_price_cents', '')::bigint,
                COALESCE(v_stage->>'milestone', ''),
                -- TRUE by default, matching the column. A stage exists to produce a deliverable, so
                -- the owner who wants a checkpoint with no artefact is the one who has to say so.
                COALESCE(NULLIF(v_stage->>'file_upload_required', '')::boolean, true),
                CASE
                    WHEN jsonb_typeof(v_stage->'default_tasks') = 'array'
                    THEN v_stage->'default_tasks'
                    ELSE '[]'::jsonb
                END,
                projects.fn_payload_text_array(v_stage->'skills'),
                -- Absent means the column's own default (3). An explicit JSON null means UNLIMITED,
                -- which is a decision, so the two are read apart rather than folded together: `?`
                -- tests for the KEY, and only a present key may clear the cap.
                CASE
                    WHEN v_stage ? 'seat_limit'
                    THEN NULLIF(v_stage->>'seat_limit', '')::integer
                    ELSE 3
                END,
                COALESCE(NULLIF(v_stage->>'parallel', '')::boolean, false),
                COALESCE(NULLIF(v_stage->>'nda_override', '')::boolean, false),
                -- NULL rather than `{}` when the caller sends nothing: both mean "all categories",
                -- and NULL says the owner never narrowed it where an empty array could be misread as
                -- a list somebody emptied.
                NULLIF(
                    projects.fn_payload_text_array(v_stage->'allowed_file_categories'),
                    '{}'::text[]
                )::files.file_category[],
                projects.fn_payload_text_array(v_stage->'allowed_file_extensions'),
                v_trigger,
                v_dependency,
                NULLIF(v_stage->>'fixed_start_date', '')::timestamptz,
                COALESCE(NULLIF(v_stage->>'start_dependency_lag_days', '')::integer, 0),
                COALESCE(NULLIF(v_stage->>'hire_trigger_active', '')::boolean, true),
                -- NULL = unlimited free rounds; on a blueprint engagement fn_stage_revision_terms
                -- overwrites it with the seller's terms.
                NULLIF(v_stage->>'file_revisions_allowed', '')::integer,
                NULLIF(v_stage->>'file_duration_mode', ''),
                NULLIF(v_stage->>'file_duration_days', '')::integer,
                NULLIF(v_stage->>'file_due_date', '')::timestamptz,
                NULLIF(v_stage->>'session_duration_minutes', '')::integer,
                COALESCE(NULLIF(v_stage->>'session_count', '')::integer, 1),
                CASE
                    WHEN jsonb_typeof(v_stage->'session_preferred_days') = 'array'
                    THEN projects.fn_payload_text_array(v_stage->'session_preferred_days')
                    ELSE NULL
                END,
                NULLIF(v_stage->>'session_end_date', '')::timestamptz,
                NULLIF(v_stage->>'ip_ownership_override', '')::ip_option_mode,
                COALESCE(
                    NULLIF(v_stage->>'ip_mode', '')::ip_option_mode,
                    NULLIF(v_stage->>'ip_ownership_override', '')::ip_option_mode,
                    'exclusive_transfer'::ip_option_mode
                )
            );
            -- Open the stage's General room in the same transaction.
            --
            -- Not a nicety: `comms.get_stage_channels` provisions rooms LAZILY on first open and the
            -- channel tree is built from the channels that already exist, so a stage created without
            -- one is (in `projects.create_stage`'s own words) "a stage nobody can see or navigate to".
            -- The setup form's own stage-adder provisions one; a stage that arrived with the project
            -- must not be second-class for having been named earlier.
            PERFORM comms.get_or_create_project_channel(v_project_id, v_stage_id, v_stage_name);

            IF v_first_stage_id IS NULL THEN
                v_first_stage_id := v_stage_id;
            END IF;
            v_prev_stage_id := v_stage_id;
            v_sort := v_sort + 1;
        END LOOP;

        -- Second pass: the named predecessors, now that every stage row exists. The trigger type and the
        -- id are written together, and `projects.fn_guard_stage_dependency` refuses a stage of another
        -- project or a loop, for an id the caller minted or one generated above alike.
        FOR v_stage IN SELECT * FROM jsonb_array_elements(v_named)
        LOOP
            UPDATE projects.project_stages
            SET start_trigger_type = (v_stage->>'trigger')::start_trigger_type,
                start_dependency_stage_id = (v_stage->>'dependency')::uuid
            WHERE id = (v_stage->>'id')::uuid
              AND project_id = v_project_id;
        END LOOP;
    END IF;

    -- 7. The implicit stage.
    --
    -- Fires for ANY project that reaches this point with no stage, not only one that arrived carrying
    -- roles. Roles hang off a stage, so the roles branch below used to mint one as a side effect --
    -- but the far commoner case is a project with neither, which the wizard produces every time the
    -- owner leaves `hasStages` off, and that landed with no stage at all: nothing for a ticket to sit
    -- in, nothing for escrow to price against, no room in the channel tree, and
    -- `projects.set_project_status` refusing to activate it because it counts stages. A project with
    -- no unit of delivery is not a lighter project, it is an unusable one.
    --
    -- It carries the PROJECT's own metadata rather than a bare name, because this stage IS the
    -- project's single unit of delivery: its brief is the project's brief and its price is the
    -- project's price. Seeding it empty would ask the owner to retype what they have just typed, and
    -- would leave the setup ladder measuring a blank stage against a described project.
    --
    -- The channel call is unconditional for the same reason it is unconditional in the loop above:
    -- `comms.get_stage_channels` provisions rooms lazily and the tree is built from rooms that
    -- already exist, so a stage without one is a stage nobody can navigate to.
    IF v_first_stage_id IS NULL THEN
        v_stage_id := gen_random_uuid();
        INSERT INTO projects.project_stages (
            id, project_id, name, description, description_text, sort_order,
            unit_price_cents, ip_ownership_override, ip_mode
        ) VALUES (
            v_stage_id,
            v_project_id,
            'Delivery',
            v_description,
            v_description_text,
            0,
            -- Only a FIXED price transfers. `hourly_cap` is a ceiling on spend, not the cost of one
            -- ticket, and `finance.fn_hold_ticket_escrow` reads this column as an amount to hold --
            -- so copying a cap here would escrow the ceiling as though it were the fee.
            CASE WHEN v_budget_type = 'fixed_price'::budget_type THEN v_budget_cents ELSE NULL END,
            v_ip_mode,
            v_ip_mode
        );
        PERFORM comms.get_or_create_project_channel(v_project_id, v_stage_id, 'Delivery');
        v_first_stage_id := v_stage_id;
    END IF;

    -- 7b. The project-wide room.
    --
    -- What `/projects/{slug}/discussion` opens on every engagement that is not a Task: no stage, the
    -- `project_all` visibility the 3-argument form defaults to. Without it a one-off or a pipeline has
    -- no discussion at all and its lane has no Discussion link to offer. Opened for a Task too — its
    -- discussion is its stage's room, but a Task converted into a pipeline in settings needs this room
    -- the moment it becomes one. The call dedupes, so it can never mint a second.
    PERFORM comms.get_or_create_project_channel(v_project_id, NULL, 'Discussion');

    -- 8. Staffing roles.
    --
    -- `stage_staffing_roles` hangs off a STAGE, not a project, so a Direct Deliverable -- which the
    -- client composes as roles and no stages -- needs somewhere for them to live. Step 7 has already
    -- guaranteed there is one, so this branch no longer has to mint anything: it only fills the seats.
    IF payload ? 'roles' AND jsonb_typeof(payload->'roles') = 'array'
       AND jsonb_array_length(payload->'roles') > 0 THEN
        FOR v_role IN SELECT * FROM jsonb_array_elements(payload->'roles')
        LOOP
            INSERT INTO projects.stage_staffing_roles (
                project_stage_id, role_title, quantity, budget_type, budget_amount_cents, skills
            ) VALUES (
                v_first_stage_id,
                COALESCE(NULLIF(btrim(COALESCE(v_role->>'name', v_role->>'role_title', '')), ''), 'Untitled role'),
                COALESCE(NULLIF(v_role->>'quantity', '')::integer, 1),
                COALESCE(NULLIF(v_role->>'budget_type', '')::budget_type, 'fixed_price'::budget_type),
                -- NULL, not zero: the create modal collects no budget, and zero would state that the
                -- seat is free.
                NULLIF(v_role->>'budget_amount_cents', '')::bigint,
                projects.fn_payload_text_array(v_role->'skills')
            );
        END LOOP;
    END IF;

    -- 9. The participant record.
    --
    -- Written ONLY for a business-owned project, and that restraint is the point. `profile_type` is
    -- ('freelancer','business') -- it has no member for an individual buyer -- and
    -- `projects.has_project_access` resolves a personal owner through `owner_user_id` in its first
    -- branch, so a personal project needs no participant row to be reachable. Writing one as
    -- 'freelancer' would be a false claim about who the creator is, and it would match nothing:
    -- that branch joins `org.freelancer_profiles`, which a client has no row in.
    IF v_business_id IS NOT NULL THEN
        INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
        VALUES (v_project_id, 'business', v_business_id, 'owner');
    END IF;

    -- 10. Global attachments.
    IF jsonb_typeof(payload->'global_attachments') = 'array' THEN
        FOREACH v_attachment_id IN ARRAY projects.fn_payload_text_array(payload->'global_attachments')
        LOOP
            INSERT INTO projects.project_attachments (project_id, attachment_id)
            VALUES (v_project_id, v_attachment_id::uuid);
        END LOOP;
    END IF;

    -- 10b. Files carried from the source ticket (Decision #679). The creator ticks which of the ticket's
    -- files the new project starts with; each becomes one of its reference files, BY REFERENCE, marked
    -- with the ticket it came from and who carried it. The mark is what lets the new project's team open
    -- the file (the carried arm of files.fn_can_read), so it is checked here, where it is written: the
    -- file is on the source ticket now, and the creator can read it. Nothing else travels: the ticket's
    -- other files, its history and the ticket itself stay out of the new team's reach (roster isolation,
    -- Decision #678 (C)), and the project keeps its own copy of the list, so a file later taken off the
    -- ticket stays with the project.
    v_carry := projects.fn_payload_text_array(payload->'carry_file_ids');
    IF cardinality(v_carry) > 0 THEN
        IF v_source_ticket IS NULL THEN
            RAISE EXCEPTION 'Choose the ticket whose files the project starts with.'
                USING ERRCODE = '23514', DETAIL = 'link_source';
        END IF;
        IF cardinality(v_carry) > 10 THEN
            RAISE EXCEPTION 'A project starts with up to 10 files.'
                USING ERRCODE = '23514', DETAIL = 'carry_files';
        END IF;
        FOREACH v_attachment_id IN ARRAY v_carry LOOP
            IF v_attachment_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
               OR NOT EXISTS (
                   SELECT 1 FROM projects.ticket_attachments ta
                    WHERE ta.ticket_id = v_source_ticket AND ta.file_id = v_attachment_id::uuid
               )
               OR NOT files.fn_can_read(v_attachment_id::uuid) THEN
                RAISE EXCEPTION 'One of those files is no longer on the ticket. Untick it and try again.'
                    USING ERRCODE = '23514', DETAIL = 'carry_files';
            END IF;
            INSERT INTO projects.project_attachments (project_id, attachment_id, carried_from_ticket_id, carried_by)
            VALUES (v_project_id, v_attachment_id::uuid, v_source_ticket, v_owner_id)
            ON CONFLICT (project_id, attachment_id) DO UPDATE
               SET carried_from_ticket_id = EXCLUDED.carried_from_ticket_id,
                   carried_by = EXCLUDED.carried_by;
        END LOOP;
        SELECT count(*) INTO v_carried
          FROM projects.project_attachments pa
         WHERE pa.project_id = v_project_id AND pa.carried_by IS NOT NULL;
    END IF;

    -- 11. The source ticket's audit row (Decision #678): "created a linked project", by whom and when.
    -- It names the new project by id and shape only, NEVER by title: the ticket's history is read by
    -- everyone on the pipeline (the "View ticket history" policy), and the linked project's roster is
    -- its own (roster isolation). A reader resolves the title under the linked project's own RLS, so
    -- someone who cannot open the project learns only that one exists.
    IF v_source_ticket IS NOT NULL THEN
        INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
        VALUES (
            v_source_ticket,
            v_owner_id,
            'spawned_project',
            jsonb_build_object(
                'project_id', v_project_id,
                'format', v_format,
                'structure_variation', v_structure,
                -- How many of the ticket's files it started with (Decision #679), by count only.
                'carried_files', v_carried
            )
        );
    END IF;

    RETURN jsonb_build_object('id', v_project_id, 'slug', v_slug);
END;
$$;

COMMENT ON FUNCTION projects.fn_create_project (jsonb) IS
'The body of projects.create_project (the service-role door, T&S SN4): creates one engagement and everything it arrives with -- stages, staffing roles, the participant record and a readable unique slug -- in a single transaction, owned by auth.uid() and always at status draft/unlisted. A project that names no stage is given one implicit Delivery stage carrying the project''s own brief, price and IP terms, so every project leaves with a unit of delivery and a channel. A payload naming source_project_id (and optionally source_ticket_id) is born linked to that pipeline after projects.fn_assert_link_source, and the ticket gets a spawned_project history row (Decision #678); carry_file_ids, with a ticket, starts it with those of the ticket''s files as carried reference files (Decision #679). Returns jsonb {id, slug}.';

-- #region Linked projects (Decision #678)
-- ---------------------------------------------------------------------------------------------
-- projects.fn_assert_link_source(source project, source ticket) -> void
--
-- Whether a project about to be created may be born linked to this pipeline (and this ticket of it).
-- Raises, with DETAIL `link_source` and a sentence written for the creator, or returns. Both NULL is
-- "not linked", which is always fine.
--
-- The rules, each a guardrail rather than a preference:
--  * The creator REVIEWS the pipeline (projects.can_review_project: its client person, or an active
--    member of the business that pays for it). A freelancer on the pipeline, a ticket manager or a
--    stranger may not hang work off a client's pipeline. Not found and not reviewed share one
--    answer, so the refusal confirms nothing about a pipeline the caller cannot see.
--  * The source is a PIPELINE (the archetype whose tickets are units of work a project can grow out
--    of) and not a session, and it has not ended (archived or cancelled).
--  * A ticket belongs to that pipeline and is not archived (its soft delete, PM-WP4b).
--
-- Run inside projects.fn_create_project, so auth.uid() is the creator (security.fn_assume_actor).
-- Internal: no client role executes it (00002510).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_assert_link_source(p_source_project uuid, p_source_ticket uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_format public.project_format;
    v_session_kind text;
    v_status public.project_status;
    v_ticket_project uuid;
    v_ticket_archived timestamptz;
BEGIN
    IF p_source_project IS NULL THEN
        IF p_source_ticket IS NOT NULL THEN
            RAISE EXCEPTION 'Choose the pipeline this ticket belongs to.'
                USING ERRCODE = '23514', DETAIL = 'link_source';
        END IF;
        RETURN;
    END IF;

    SELECT p.format, p.session_kind, p.status
      INTO v_format, v_session_kind, v_status
      FROM projects.projects p
     WHERE p.id = p_source_project;

    IF NOT FOUND OR NOT projects.can_review_project(p_source_project) THEN
        RAISE EXCEPTION 'You can only link a project to a pipeline you manage.'
            USING ERRCODE = '42501', DETAIL = 'link_source';
    END IF;

    IF v_format <> 'pipeline'::public.project_format OR v_session_kind <> 'none' THEN
        RAISE EXCEPTION 'Only a pipeline can have linked projects.'
            USING ERRCODE = '23514', DETAIL = 'link_source';
    END IF;

    IF v_status IN ('archived'::public.project_status, 'cancelled'::public.project_status) THEN
        RAISE EXCEPTION 'That pipeline has ended. Link to one that is still running.'
            USING ERRCODE = '23514', DETAIL = 'link_source';
    END IF;

    IF p_source_ticket IS NOT NULL THEN
        SELECT t.project_id, t.archived_at
          INTO v_ticket_project, v_ticket_archived
          FROM projects.tickets t
         WHERE t.id = p_source_ticket;

        IF NOT FOUND OR v_ticket_project IS DISTINCT FROM p_source_project THEN
            RAISE EXCEPTION 'That ticket is not part of this pipeline.'
                USING ERRCODE = '23514', DETAIL = 'link_source';
        END IF;

        IF v_ticket_archived IS NOT NULL THEN
            RAISE EXCEPTION 'That ticket was archived. Choose another, or link to the pipeline alone.'
                USING ERRCODE = '23514', DETAIL = 'link_source';
        END IF;
    END IF;
END;
$$;

COMMENT ON FUNCTION projects.fn_assert_link_source (uuid, uuid) IS
'Decision #678: raises (DETAIL link_source) unless the caller reviews the source pipeline (projects.can_review_project), it is a pipeline that has not been archived or cancelled, and the ticket, when named, belongs to it and is not archived. Both NULL passes. Internal to projects.fn_create_project.';

-- ---------------------------------------------------------------------------------------------
-- projects.get_linkable_pipelines() -> the pipelines the caller may link a new project to
--
-- What the create modal's "Link to a pipeline" section lists, and whether it renders at all: the
-- pipelines the caller REVIEWS (the same predicate as projects.can_review_project, spelled out so the
-- query starts from the caller's own rows instead of testing every project they can read, which
-- includes every public listing) that have not been archived or cancelled, most recently active
-- first. A definer for that reason; it returns only the caller's own pipelines and the name of the
-- business paying for each, which they are a member of.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.get_linkable_pipelines()
RETURNS TABLE (
    id uuid,
    slug text,
    title text,
    status text,
    currency text,
    is_personal boolean,
    business_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.id, p.slug, p.title, p.status::text, p.currency, p.is_personal, bp.name
      FROM projects.projects p
      LEFT JOIN org.business_profiles bp ON bp.id = p.client_business_id
     WHERE p.format = 'pipeline'::public.project_format
       AND p.session_kind = 'none'
       AND p.status NOT IN ('archived'::public.project_status, 'cancelled'::public.project_status)
       AND (
            COALESCE(p.client_user_id, p.owner_user_id) = auth.uid()
            OR (p.client_business_id IS NOT NULL AND org.is_active_business_member(p.client_business_id))
       )
     ORDER BY p.last_activity_at DESC, p.id
     LIMIT 100;
$$;

COMMENT ON FUNCTION projects.get_linkable_pipelines () IS
'Decision #678: the caller''s pipelines a new project may be linked to (they review it; not archived or cancelled), most recently active first, at most 100, with the paying business''s name. Read by the create modal''s link section.';

-- ---------------------------------------------------------------------------------------------
-- projects.fn_projects_provenance() — BEFORE UPDATE OF source_project_id trigger
--
-- Keeps `ck_projects_source_ticket_project` true through a cascade: when the source pipeline's row is
-- removed, its FOREIGN KEY sets `source_project_id` NULL on the linked project, and the ticket pointer
-- (whose own SET NULL fires later, after the pipeline's tickets cascade) must go in the same breath
-- or the CHECK refuses the delete. Only the pointer is cleared; the linked project lives on.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_projects_provenance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.source_project_id IS NULL THEN
        NEW.source_ticket_id := NULL;
    END IF;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION projects.fn_projects_provenance () IS
'Decision #678: BEFORE UPDATE OF source_project_id on projects.projects — clears source_ticket_id with its pipeline, so the source FK''s SET NULL never violates ck_projects_source_ticket_project.';
-- #endregion

CREATE OR REPLACE FUNCTION projects.get_dashboard_projects(
  p_category text,
  p_category_id uuid,
  p_search_query text,
  p_sort_by text,
  p_sort_dir text,
  p_limit int,
  p_offset int
)
RETURNS TABLE (
  project_id uuid,
  title text,
  status text,
  owner_name text,
  owner_avatar jsonb,
  is_starred boolean,
  is_archived boolean,
  has_unread boolean,
  last_updated_at timestamptz,
  total_count bigint
) 
LANGUAGE plpgsql
SECURITY INVOKER 
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  RETURN QUERY
  WITH user_projects AS (
    SELECT DISTINCT
      p.id, p.title, p.status, p.client_business_id, p.owner_user_id,
      COALESCE(up.is_starred, false) as is_starred, COALESCE(up.is_archived, false) as is_archived,
      up.last_viewed_at, p.created_at as project_created_at
    FROM projects.projects p
    LEFT JOIN projects.user_preferences up ON up.project_id = p.id AND up.user_id = v_user_id
    LEFT JOIN projects.project_participants pp ON pp.project_id = p.id
    LEFT JOIN projects.stage_assignments sa ON sa.assigned_by = v_user_id
      OR (sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = v_user_id)
      OR (sa.assignee_type = 'team' AND sa.team_id IN (
          SELECT tm.team_id FROM org.team_members tm WHERE tm.user_id = v_user_id AND tm.status = 'active'
      ))
    WHERE 
      (p.owner_user_id = v_user_id OR p.client_user_id = v_user_id OR pp.profile_id IN (SELECT bp.id FROM org.business_profiles bp WHERE bp.owner_user_id = v_user_id) OR (pp.profile_type = 'freelancer' AND pp.profile_id = v_user_id))
      AND (p_category <> 'team' OR (EXISTS (SELECT 1 FROM projects.stage_assignments sa_team WHERE sa_team.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p.id) AND sa_team.assignee_type = 'team' AND sa_team.team_id = p_category_id)))
      AND (p_category <> 'service' OR (EXISTS (SELECT 1 FROM projects.project_required_skills prs JOIN org.skills s ON s.id = prs.skill_id WHERE prs.project_id = p.id AND s.id = p_category_id)))
  ),
  calc_updates AS (
    SELECT
      up.id,
      (SELECT MAX(pa.created_at) FROM projects.project_activity pa WHERE pa.project_id = up.id) as activity_ts,
      EXISTS (
        SELECT 1 FROM comms.notifications n 
        WHERE n.user_id = v_user_id AND n.read_at IS NULL AND ((n.entity_table = 'projects.projects' AND n.entity_id = up.id) OR (n.entity_table = 'projects.project_stages' AND n.entity_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = up.id)))
      ) as has_unread
    FROM user_projects up
  )
  SELECT
    p.id as project_id, p.title, p.status::text,
    CASE WHEN bp.id IS NOT NULL THEN bp.name ELSE COALESCE(NULLIF(TRIM(CONCAT_WS(' ', up_public.first_name, up_public.last_name)), ''), up_public.username) END as owner_name,
    CASE WHEN bp.id IS NOT NULL 
         THEN (SELECT metadata->'variants' FROM files.items WHERE id = bp.logo_file_id) 
         ELSE (SELECT metadata->'variants' FROM files.items WHERE id = up_public.avatar_file_id) 
    END as owner_avatar,
    up.is_starred, up.is_archived, cu.has_unread,
    COALESCE(cu.activity_ts, p.created_at) as last_updated_at,
    COUNT(*) OVER() as total_count
  FROM user_projects up
  JOIN projects.projects p ON p.id = up.id
  LEFT JOIN calc_updates cu ON cu.id = up.id
  LEFT JOIN org.business_profiles bp ON bp.id = p.client_business_id
  LEFT JOIN org.users_public up_public ON up_public.user_id = p.owner_user_id
  WHERE (p_search_query = '' OR p.title ILIKE '%' || p_search_query || '%')
    AND CASE 
      WHEN p_category = 'starred' THEN up.is_starred = true
      WHEN p_category = 'unread' THEN cu.has_unread = true
      WHEN p_category = 'in-progress' THEN p.status = 'active'
      WHEN p_category = 'completed' THEN p.status = 'completed'
      WHEN p_category = 'archived' THEN up.is_archived = true
      ELSE up.is_archived IS FALSE
    END
  ORDER BY
    CASE WHEN p_sort_by = 'last_updated' AND p_sort_dir = 'asc' THEN COALESCE(cu.activity_ts, p.created_at) END ASC,
    CASE WHEN p_sort_by = 'last_updated' AND p_sort_dir = 'desc' THEN COALESCE(cu.activity_ts, p.created_at) END DESC,
    p.id DESC
  LIMIT p_limit OFFSET p_offset;
END;
$$;

CREATE OR REPLACE FUNCTION projects.get_stage_details(p_project_id uuid, p_stage_id uuid)
RETURNS TABLE (
  stage_id uuid, project_id uuid, title text, description jsonb, description_text text, sort_order int, status text, ip_mode text, file_upload_required boolean, default_tasks jsonb, skills text[], due_date timestamptz, scheduling jsonb, channel_id uuid, budget jsonb, assignee jsonb, latest_submission jsonb, viewer_context jsonb, assignment_mode text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, org, auth
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_role text;
  v_stage_status text;
BEGIN
  SELECT ps.status::text INTO v_stage_status FROM projects.project_stages ps WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stage not found or access denied'; END IF;

  SELECT CASE WHEN COALESCE(p.client_user_id, p.owner_user_id) = v_user_id OR EXISTS(SELECT 1 FROM org.business_profiles bp WHERE bp.id = p.client_business_id AND bp.owner_user_id = v_user_id) THEN 'owner' WHEN sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = v_user_id THEN 'assignee' WHEN sa.assignee_type = 'team' AND sa.team_id IN (SELECT tm.team_id FROM org.team_members tm WHERE tm.user_id = v_user_id AND tm.status = 'active') THEN 'assignee' ELSE 'viewer' END INTO v_user_role FROM projects.projects p LEFT JOIN projects.stage_assignments sa ON sa.project_stage_id = p_stage_id AND sa.status = 'accepted' WHERE p.id = p_project_id;

  RETURN QUERY
  SELECT
    ps.id, ps.project_id, ps.name, ps.description, ps.description_text, ps.sort_order, ps.status::text, ps.ip_mode::text, ps.file_upload_required, ps.default_tasks, ps.skills, ps.file_due_date AS due_date,
    jsonb_build_object('start_trigger_type', ps.start_trigger_type, 'fixed_start_date', ps.fixed_start_date, 'start_dependency_stage_id', ps.start_dependency_stage_id, 'start_dependency_lag_days', ps.start_dependency_lag_days, 'file_duration_mode', ps.file_duration_mode, 'file_duration_days', ps.file_duration_days, 'file_due_date', ps.file_due_date, 'session_count', ps.session_count, 'session_preferred_days', ps.session_preferred_days, 'session_end_date', ps.session_end_date, 'hire_trigger_active', ps.hire_trigger_active) as scheduling,
    (SELECT pc.id FROM comms.project_channels pc WHERE pc.project_id = ps.project_id AND pc.stage_id = ps.id AND pc.visibility IN ('stage_all', 'project_all') ORDER BY pc.visibility DESC LIMIT 1) as channel_id,
    (SELECT jsonb_build_object('type', sbr.rule_type, 'amount_cents', sbr.amount_cents, 'currency', sbr.amount_currency) FROM projects.stage_budget_rules sbr WHERE sbr.project_stage_id = ps.id) as budget,
    (SELECT jsonb_build_object('type', sa.assignee_type, 'status', sa.status, 'profile_id', COALESCE(sa.freelancer_profile_id, sa.team_id), 'name', CASE WHEN sa.assignee_type = 'team' THEN t.name ELSE COALESCE(NULLIF(TRIM(CONCAT_WS(' ', upa.first_name, upa.last_name)), ''), upa.username) END, 'avatar', CASE WHEN sa.assignee_type = 'team' THEN NULL ELSE (SELECT metadata->'variants' FROM files.items WHERE id = upa.avatar_file_id) END) FROM projects.stage_assignments sa LEFT JOIN org.teams t ON t.id = sa.team_id LEFT JOIN org.freelancer_profiles fp ON fp.user_id = sa.freelancer_profile_id LEFT JOIN org.users_public upa ON upa.user_id = fp.user_id WHERE sa.project_stage_id = ps.id LIMIT 1) as assignee,
    (SELECT jsonb_build_object('id', ss.id, 'submitted_at', ss.created_at, 'notes', ss.notes, 'files', '[]'::jsonb) FROM projects.stage_submissions ss WHERE ss.project_stage_id = ps.id ORDER BY ss.created_at DESC LIMIT 1) as latest_submission,
    jsonb_build_object('role', v_user_role, 'permissions', jsonb_build_object('can_edit_details', (v_user_role = 'owner' AND ps.status::text IN ('open', 'assigned', 'in_progress')), 'can_assign', (v_user_role = 'owner' AND ps.status::text IN ('open', 'assigned')), 'can_submit_work', (v_user_role = 'assignee' AND ps.status::text IN ('in_progress', 'revisions')), 'can_approve', (v_user_role = 'owner' AND ps.status::text = 'submitted'), 'can_request_revision', (v_user_role = 'owner' AND ps.status::text = 'submitted'))) as viewer_context,
    ps.assignment_mode::text AS assignment_mode
  FROM projects.project_stages ps
  WHERE ps.id = p_stage_id;
END;
$$;

CREATE OR REPLACE FUNCTION projects.has_project_access(_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
BEGIN
  
  IF EXISTS (
    SELECT 1 FROM projects.projects
    WHERE id = _project_id AND (owner_user_id = auth.uid() OR client_user_id = auth.uid())
  ) THEN
    RETURN true;
  END IF;

  
  IF EXISTS (
    SELECT 1 
    FROM projects.project_participants pp
    JOIN org.freelancer_profiles fp ON pp.profile_id = fp.user_id
    WHERE pp.project_id = _project_id
      AND pp.profile_type = 'freelancer'
      AND fp.user_id = auth.uid()
  ) THEN
    RETURN true;
  END IF;

  
  IF EXISTS (
    SELECT 1 
    FROM projects.project_participants pp
    JOIN org.business_profiles bp ON pp.profile_id = bp.id
    WHERE pp.project_id = _project_id
      AND pp.profile_type = 'business'
      AND bp.owner_user_id = auth.uid()
  ) THEN
    RETURN true;
  END IF;

  
  
  IF EXISTS (
    SELECT 1 
    FROM projects.stage_assignments sa
    JOIN projects.project_stages ps ON sa.project_stage_id = ps.id
    JOIN org.freelancer_profiles fp ON sa.freelancer_profile_id = fp.user_id
    WHERE ps.project_id = _project_id
      AND sa.assignee_type = 'freelancer'
      AND fp.user_id = auth.uid()
      -- An assignment that was declined, cancelled or released (a removed member — Decision #116) no
      -- longer grants the engagement: it used to, forever, so a freelancer who turned a stage down kept
      -- reading every meeting and room of the project. The same set comms.can_access_scope excludes.
      AND sa.status NOT IN ('declined', 'cancelled', 'released')
  ) THEN
    RETURN true;
  END IF;

  
  IF EXISTS (
    SELECT 1 
    FROM projects.stage_assignments sa
    JOIN projects.project_stages ps ON sa.project_stage_id = ps.id
    JOIN org.team_members tm ON sa.team_id = tm.team_id
    WHERE ps.project_id = _project_id
      AND sa.assignee_type = 'team'
      AND tm.user_id = auth.uid()
      AND tm.status = 'active'
      AND sa.status NOT IN ('declined', 'cancelled', 'released')
  ) THEN
    RETURN true;
  END IF;

  -- A paid seat on one of the engagement's cohorts (Decision #171): a session's attendees reach its
  -- workspace through their membership, never through a participant row. A cancelled seat does not.
  IF EXISTS (
    SELECT 1
    FROM projects.cohort_memberships cm
    JOIN projects.cohorts c ON c.id = cm.cohort_id
    WHERE c.project_id = _project_id
      AND cm.user_id = auth.uid()
      AND cm.status <> 'cancelled'
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

-- A denormalised count maintained by a trigger, so it must NOT run under the caller's RLS.
--
-- As INVOKER this fired AFTER INSERT on projects.projects as `authenticated` and did two things
-- wrong at once. Its `UPDATE org.users_public` matched zero rows under that role's policies, so
-- `total_project_count` silently never moved; and the update it DID attempt cascaded into
-- `trg_sync_user_search` -> `search.sync_user_to_index()`, which writes `search.profiles_index`,
-- a table `authenticated` holds only SELECT on. The result was `42501 permission denied for table
-- profiles_index` raised from inside a statement the caller never wrote, aborting the whole
-- INSERT — so creating a project failed with a generic 502 and no indication that a counter was
-- the cause. Reachable the moment an app-level INSERT existed; `trg_update_project_counts` fires
-- `AFTER INSERT OR UPDATE OF status`, which is why ordinary column PATCHes never surfaced it.
CREATE OR REPLACE FUNCTION projects.update_entity_project_counts()
RETURNS TRIGGER AS $$
DECLARE
    v_row projects.projects;
    v_owner_id uuid;
    v_owner_type text;
BEGIN
    -- On DELETE, NEW is unassigned; recompute for the removed row's owner using OLD.
    IF TG_OP = 'DELETE' THEN
        v_row := OLD;
    ELSE
        v_row := NEW;
    END IF;

    -- projects.projects is owned by a business (client_business_id) or an individual
    -- (owner_user_id). There is no team ownership at the project level, so there is no
    -- NEW.team_id column to branch on.
    IF v_row.client_business_id IS NOT NULL THEN
        v_owner_id := v_row.client_business_id;
        v_owner_type := 'business';
    ELSE
        v_owner_id := v_row.owner_user_id;
        v_owner_type := 'user';
    END IF;

    -- Update counts based on the entity type
    IF v_owner_type = 'user' THEN
        UPDATE org.users_public
        SET total_project_count = (SELECT count(*) FROM projects.projects WHERE owner_user_id = v_owner_id),
            active_project_count = (SELECT count(*) FROM projects.projects WHERE owner_user_id = v_owner_id AND status = 'active')
        WHERE user_id = v_owner_id;
    ELSE
        UPDATE org.business_profiles
        SET total_project_count = (SELECT count(*) FROM projects.projects WHERE client_business_id = v_owner_id),
            active_project_count = (SELECT count(*) FROM projects.projects WHERE client_business_id = v_owner_id AND status = 'active')
        WHERE id = v_owner_id;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, org;

CREATE FUNCTION projects.get_project_details(
  p_project_id uuid
)
RETURNS TABLE (
  project_id uuid,
  title text,
  format text,
  status text,
  is_starred boolean,
  allow_deadline_bonuses boolean,
  target_project_start_date timestamptz,
  timeline_preset text,
  owner jsonb,
  viewer_context jsonb,
  stages jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_role text;
  v_is_owner boolean;
BEGIN
  SELECT
    CASE
      WHEN p.owner_user_id = v_user_id OR EXISTS (SELECT 1 FROM org.business_profiles bp WHERE bp.id = p.client_business_id AND bp.owner_user_id = v_user_id) THEN 'owner'
      WHEN EXISTS (SELECT 1 FROM projects.project_participants pp WHERE pp.project_id = p.id AND ((pp.profile_type = 'freelancer' AND pp.profile_id = v_user_id) OR (pp.profile_type = 'business' AND pp.profile_id IN (SELECT bp.id FROM org.business_profiles bp WHERE bp.owner_user_id = v_user_id)))) THEN 'collaborator'
      WHEN EXISTS (SELECT 1 FROM projects.stage_assignments sa JOIN projects.project_stages ps ON ps.id = sa.project_stage_id WHERE ps.project_id = p.id AND ((sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = v_user_id) OR (sa.assignee_type = 'team' AND sa.team_id IN (SELECT tm.team_id FROM org.team_members tm WHERE tm.user_id = v_user_id AND tm.status = 'active')))) THEN 'collaborator'
      ELSE NULL
    END
  INTO v_user_role
  FROM projects.projects p
  WHERE p.id = p_project_id;

  IF v_user_role IS NULL THEN RAISE EXCEPTION 'Access Denied'; END IF;
  v_is_owner := (v_user_role = 'owner');

  RETURN QUERY
  SELECT
    p.id, p.title, p.format::text, p.status::text,
    COALESCE(pref.is_starred, false), p.allow_deadline_bonuses,
    p.target_project_start_date, p.timeline_preset::text,
    jsonb_build_object(
      'id', COALESCE(bp.id, p.owner_user_id),
      'name', CASE WHEN bp.id IS NOT NULL THEN bp.name ELSE COALESCE(NULLIF(TRIM(CONCAT_WS(' ', up.first_name, up.last_name)), ''), up.username) END,
      'avatar', CASE WHEN bp.id IS NOT NULL THEN (SELECT metadata->'variants' FROM files.items WHERE id = bp.logo_file_id) ELSE (SELECT metadata->'variants' FROM files.items WHERE id = up.avatar_file_id) END,
      'banner', CASE WHEN bp.id IS NOT NULL THEN (SELECT metadata->'variants' FROM files.items WHERE id = bp.banner_file_id) ELSE (SELECT metadata->'variants' FROM files.items WHERE id = up.banner_file_id) END,
      'type', CASE WHEN bp.id IS NOT NULL THEN 'business' ELSE 'freelancer' END
    ) as owner,
    jsonb_build_object('role', v_user_role, 'permissions', (SELECT jsonb_agg(perm) FROM (SELECT 'manage_settings' WHERE v_is_owner UNION ALL SELECT 'manage_members' WHERE v_is_owner UNION ALL SELECT 'view_financials' WHERE v_is_owner) as pr(perm))) as viewer_context,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', ps.id, 'name', ps.name, 'status', ps.status, 'sort_order', ps.sort_order, 'unit_price_cents', ps.unit_price_cents, 'file_upload_required', ps.file_upload_required, 'default_tasks', ps.default_tasks, 'skills', ps.skills, 'start_trigger_type', ps.start_trigger_type, 'fixed_start_date', ps.fixed_start_date, 'start_dependency_stage_id', ps.start_dependency_stage_id, 'start_dependency_lag_days', ps.start_dependency_lag_days, 'file_duration_mode', ps.file_duration_mode, 'file_duration_days', ps.file_duration_days, 'file_due_date', ps.file_due_date, 'session_count', ps.session_count, 'session_preferred_days', ps.session_preferred_days, 'session_end_date', ps.session_end_date, 'hire_trigger_active', ps.hire_trigger_active) ORDER BY ps.sort_order ASC) FROM projects.project_stages ps WHERE ps.project_id = p.id), '[]'::jsonb) as stages
  FROM projects.projects p
  LEFT JOIN projects.user_preferences pref ON pref.project_id = p.id AND pref.user_id = v_user_id
  LEFT JOIN org.business_profiles bp ON bp.id = p.client_business_id
  LEFT JOIN org.users_public up ON up.user_id = p.owner_user_id
  WHERE p.id = p_project_id;
END;
$$;

-- =============================================================================================
-- 0118_project_roster.sql
-- Roster read-model for the ticket "Reassign" picker (spec §3b). Returns the freelancers eligible
-- to take a ticket on a project: everyone enrolled as a project participant plus anyone currently
-- holding a stage assignment, de-duplicated and joined to their public display name/avatar.
--
-- Consistent with the other modal read-models (get_ticket_finance / get_ticket_timeline): a
-- SECURITY DEFINER wrapper guarded by projects.has_project_access, relying on the default
-- EXECUTE-to-PUBLIC grant rather than an explicit function grant.
-- =============================================================================================

CREATE OR REPLACE FUNCTION projects.get_project_roster(p_project_id uuid)
RETURNS TABLE (
    profile_id uuid,
    name       text,
    avatar     jsonb,
    role       text
) AS $$
BEGIN
    IF NOT projects.has_project_access(p_project_id) THEN
        RAISE EXCEPTION 'You do not have access to this project.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    WITH candidates AS (
        -- Freelancers formally enrolled on the project.
        SELECT pp.profile_id AS pid, pp.role AS role
        FROM projects.project_participants pp
        WHERE pp.project_id = p_project_id
          AND pp.profile_type = 'freelancer'
        UNION
        -- Freelancers holding a live stage assignment (covers assignees added via staffing without
        -- a participant row yet).
        SELECT sa.freelancer_profile_id AS pid, 'assignee'::text AS role
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE ps.project_id = p_project_id
          AND sa.assignee_type = 'freelancer'
          AND sa.freelancer_profile_id IS NOT NULL
    ),
    deduped AS (
        SELECT DISTINCT ON (c.pid) c.pid, c.role
        FROM candidates c
        ORDER BY c.pid
    )
    SELECT
        d.pid AS profile_id,
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', up.first_name, up.last_name)), ''), up.username) AS name,
        (SELECT fi.metadata -> 'variants' FROM files.items fi WHERE fi.id = up.avatar_file_id) AS avatar,
        d.role
    FROM deduped d
    JOIN org.users_public up ON up.user_id = d.pid
    ORDER BY name;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, org, files, auth;

-- Writes only happen inside the SECURITY DEFINER RPC below (which bypasses RLS); no INSERT policy
-- is granted, so direct client inserts are denied.
-- #endregion

-- #region 2. Review-authority RBAC helper
-- TRUE when the caller is the CLIENT PERSON — the project owner, or on a seller-owned service the buyer
-- in `client_user_id` (Decision #427), never its seller — or belongs to the paying client business. This
-- is the "client viewer" authority the spec requires for approving deliverables and confirming
-- milestones, so a seller can never approve their own work.
CREATE OR REPLACE FUNCTION projects.can_review_project(_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
    SELECT EXISTS (
        SELECT 1 FROM projects.projects p
        WHERE p.id = _project_id
            AND (
                COALESCE(p.client_user_id, p.owner_user_id) = auth.uid()
                OR (p.client_business_id IS NOT NULL AND org.is_active_business_member (p.client_business_id))
            )
    );
$$;

-- TRUE when the caller may edit the engagement's own details — its brief, settings, stages, roles and
-- reference files. On a seller-owned service (`client_user_id` set, Decision #427) that is its owner,
-- the provider, alone: the client reads a service and never configures it. Everywhere else it is review
-- authority, unchanged.
CREATE OR REPLACE FUNCTION projects.can_edit_project_details(_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
    SELECT EXISTS (
        SELECT 1 FROM projects.projects p
        WHERE p.id = _project_id
            AND (
                (p.client_user_id IS NOT NULL AND p.owner_user_id = auth.uid())
                OR (p.client_user_id IS NULL AND (
                    p.owner_user_id = auth.uid()
                    OR (p.client_business_id IS NOT NULL AND org.is_active_business_member (p.client_business_id))
                ))
            )
    );
$$;

-- TRUE when the caller may staff the project: the configuring side (`can_edit_project_details` —
-- review authority, or a seller-owned service's provider, Decision #427), or a person-participant the
-- owner made an `admin` or `manager` (`set_member_role`). This is the authority behind inviting, answering
-- requests, cancelling or dismissing invitations and managing a stage's invite link (Decision #145).
-- Granting the `admin`/`manager` roles themselves stays review authority: each issuing door checks
-- that separately, so a delegate can never appoint a peer.
CREATE OR REPLACE FUNCTION projects.can_manage_project_members(_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
    SELECT projects.can_edit_project_details(_project_id)
        OR EXISTS (
            SELECT 1 FROM projects.project_participants pp
            WHERE pp.project_id = _project_id
                AND pp.profile_type = 'freelancer'
                AND pp.profile_id = auth.uid()
                AND pp.role IN ('admin', 'manager')
        );
$$;

-- TRUE when the caller is a delegated project manager the business client has explicitly let compose
-- and edit tickets on its behalf (Decision #294): an `admin` / `manager` person seat carrying
-- `can_manage_tickets`, on a project billed to a business (projects.set_ticket_manager grants it). The
-- predicate behind the _Ticket managers compose/edit tickets_ policies; what such a caller may change is
-- narrowed again by projects.fn_ticket_immutability_guard. Not review authority: it approves, hires,
-- funds and settles nothing.
CREATE OR REPLACE FUNCTION projects.is_ticket_manager(_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM projects.project_participants pp
        JOIN projects.projects p ON p.id = pp.project_id
        WHERE pp.project_id = _project_id
            AND p.client_business_id IS NOT NULL
            AND pp.profile_type = 'freelancer'
            AND pp.profile_id = auth.uid()
            AND pp.role IN ('admin', 'manager')
            AND pp.can_manage_tickets
    );
$$;

-- TRUE when the caller holds a membership of the cohort. SECURITY DEFINER so the member arms of the
-- cohorts / session_events policies do not read cohort_memberships through its own policy, whose
-- owner arm reads cohorts — that cycle raised "infinite recursion detected in policy".
CREATE OR REPLACE FUNCTION projects.is_cohort_member(_cohort_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
    SELECT EXISTS (
        SELECT 1 FROM projects.cohort_memberships cm
        WHERE cm.cohort_id = _cohort_id
            AND cm.user_id = auth.uid()
            AND cm.status <> 'cancelled'
    );
$$;

-- #endregion

-- #region 2b. One capability per act on a business project (BUSINESSES_AUDIT §4.2, BB2)
-- `can_review_project` admits every active member of the paying business, which is right for what it
-- gates — reading /details and /preview, commenting, the client side of the board (Decision #163) —
-- and wrong for the acts that commit the business: hiring, approving work that releases its escrow,
-- billing a new project to it, funding escrow. Those ask THESE predicates. Each answers only about
-- auth.uid(); a personal project (no client business) keeps its owner-only behaviour.

-- TRUE when the caller is the project's owner, or the project is billed to a business on which the
-- caller holds `p_cap` (`org.fn_member_can`: role ∪ granted − revoked). The project's owner keeps the
-- authority they created the project with whatever they hold on the business.
CREATE OR REPLACE FUNCTION projects.fn_business_actor_can(p_project uuid, p_cap org.workspace_capability)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM projects.projects p
        WHERE p.id = p_project
            AND (
                COALESCE(p.client_user_id, p.owner_user_id) = auth.uid()
                OR (p.client_business_id IS NOT NULL
                    AND org.fn_member_can('business', p.client_business_id, p_cap))
            )
    );
$$;

-- The typed refusal behind `fn_business_actor_can`, called by each committing door AFTER its own
-- authority check (which keeps that door's wording for a stranger). A no-op on a personal project
-- (the door already demanded its owner) and for a session with no user (service role, cron, seeds).
-- With `p_allow_delegate` a person-participant the project made `admin` / `manager` passes too: the
-- staffing doors honour delegation (Decision #145), and only `hire` holders can appoint a delegate.
-- Refuses `PK403 missing_permission: <cap>`, and for `hire` first `55000 business_not_active` when the
-- paying business is not published (BB5).
CREATE OR REPLACE FUNCTION projects.fn_assert_business_actor(
    p_project uuid,
    p_cap org.workspace_capability,
    p_allow_delegate boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM projects.projects p WHERE p.id = p_project AND p.client_business_id IS NOT NULL
    ) THEN
        RETURN;
    END IF;
    -- Only a published business hires (BUSINESSES_AUDIT BF7, BB5): 55000 business_not_active, for
    -- everyone, the project's owner included.
    IF p_cap = 'hire'::org.workspace_capability THEN
        PERFORM org.fn_assert_business_active(
            (SELECT p.client_business_id FROM projects.projects p WHERE p.id = p_project));
    END IF;
    IF projects.fn_business_actor_can(p_project, p_cap) THEN
        RETURN;
    END IF;
    IF p_allow_delegate AND EXISTS (
        SELECT 1 FROM projects.project_participants pp
        WHERE pp.project_id = p_project
            AND pp.profile_type = 'freelancer'
            AND pp.profile_id = auth.uid()
            AND pp.role IN ('admin', 'manager')
    ) THEN
        RETURN;
    END IF;
    RAISE EXCEPTION 'missing_permission: %', p_cap
        USING ERRCODE = 'PK403',
              HINT = 'Ask the business owner or an admin for the "' || p_cap::text || '" permission.';
END;
$$;

-- May the caller move the CLIENT's money into this project's escrow? A personal project is paid for
-- by its client person from their own wallet (PRODUCT_SPEC §Escrow, Wallets & Finance #5): the owner,
-- or the buyer of a seller-owned service (`client_user_id`, Decision #427) — never the seller.
-- A business project is paid for from the business wallet in the project's currency, so the caller
-- must hold vault `spend` on that wallet — the same grant the business checkout asks for; owning the
-- project is not a licence to spend the business's money. Before the business has a wallet in that
-- currency (the card path opens one at settlement) the answer is the capability the vault projects,
-- `spend_funds`. `has_project_access` is deliberately not consulted: it is a read predicate granted to
-- `anon` and admits the assignee. plpgsql because finance.fn_has_vault_capability is created later
-- (00001210) and a `LANGUAGE sql` body is validated at CREATE.
CREATE OR REPLACE FUNCTION projects.fn_can_fund_project(p_project uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_owner uuid;
    v_business uuid;
    v_currency text;
    v_wallet uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN false;
    END IF;
    SELECT COALESCE(p.client_user_id, p.owner_user_id), p.client_business_id, upper(p.currency)
      INTO v_owner, v_business, v_currency
      FROM projects.projects p WHERE p.id = p_project;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    IF v_business IS NULL THEN
        RETURN v_owner = auth.uid();
    END IF;
    SELECT w.id INTO v_wallet
      FROM finance.wallets w
     WHERE w.owner_type = 'business' AND w.owner_id = v_business AND w.currency = v_currency;
    IF FOUND THEN
        RETURN finance.fn_has_vault_capability(v_wallet, auth.uid(), 'spend'::finance.vault_capability);
    END IF;
    RETURN org.fn_member_can('business', v_business, 'spend_funds');
END;
$$;
-- #endregion

-- #region 3. Guarded lifecycle state machine
-- projects.set_project_status(p_project_id, p_to_status, p_reason)
-- Rigid assertions (spec §3 "changing states to Active or Completed requires valid validation
-- conditions"):
--   • draft|on_hold -> active     : project must have a title and >= 1 stage defined.
--   • active|on_hold -> completed : every ticket must be terminal (completed/cancelled) AND no
--                                   escrow may still be held (funds must be settled first); written
--                                   by projects.fn_complete_project, which also asks that every live
--                                   stage is paid or cancelled (EX1, Decision #546).
--   • active -> on_hold           : always allowed by the owner.
--   • draft|active|on_hold -> cancelled|archived : allowed by review authority once nothing is held
--                                         or reserved (Decision #467, every project kind); money
--                                         settles first through projects.cancel_project (PF409).
--   • terminal states (completed/cancelled) are immutable.
-- Returns the new status. RAISE LOG lines carry the telemetry mandate's structured tags.
CREATE OR REPLACE FUNCTION projects.set_project_status(
    p_project_id uuid,
    p_to_status  project_status,
    p_reason     text DEFAULT NULL
)
RETURNS project_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, org, auth
AS $$
DECLARE
    v_actor       uuid := auth.uid();
    v_from        project_status;
    v_owner       uuid;
    v_client      uuid;
    v_title       text;
    v_stage_count integer;
    v_open_ticket integer;
    v_held_escrow integer;
    v_started_at  timestamptz := clock_timestamp();
BEGIN
    RAISE LOG '[PROJECT_LIFECYCLE_RPC] set_project_status begin ts=% actor=% project=% target=%',
        v_started_at, v_actor, p_project_id, p_to_status;

    SELECT status, owner_user_id, client_user_id, title
        INTO v_from, v_owner, v_client, v_title
    FROM projects.projects
    WHERE id = p_project_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;

    -- Review authority (the client person, or an active member of the paying client business) drives
    -- every transition. A seller-owned service's provider configures it (Decision #427) but never sets
    -- its status: a bought service is a private engagement whose status follows its money — active at
    -- its first held escrow, cancelled through projects.cancel_project (Decisions #456, #467).
    IF v_actor IS NULL OR NOT projects.can_review_project(p_project_id) THEN
        RAISE WARNING '[PROJECT_LIFECYCLE_RPC] denied actor=% has no review authority owner=% project=%',
            v_actor, v_owner, p_project_id;
        RAISE EXCEPTION 'Only the project owner or its client business may change the project status.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- No-op guard.
    IF v_from = p_to_status THEN
        RAISE LOG '[PROJECT_LIFECYCLE_RPC] no-op project=% already=%', p_project_id, p_to_status;
        RETURN v_from;
    END IF;

    -- Terminal states are immutable. `archived` is one of them: it is the soft delete, so re-opening
    -- an archived engagement behind its own status history would let a project that was put away
    -- reappear with no record of the decision being reversed. Restoring one is a deliberate act that
    -- belongs to its own path, not a side effect of setting a status.
    IF v_from IN (
        'completed'::project_status, 'cancelled'::project_status, 'archived'::project_status
    ) THEN
        RAISE EXCEPTION 'Project is % and can no longer change state.', v_from
            USING ERRCODE = 'check_violation';
    END IF;

    -- ----- Transition-specific validation -----
    IF p_to_status = 'active'::project_status THEN
        IF v_from NOT IN ('draft'::project_status, 'on_hold'::project_status) THEN
            RAISE EXCEPTION 'A project can only be activated from draft or on_hold (was %).', v_from
                USING ERRCODE = 'check_violation';
        END IF;
        IF v_title IS NULL OR btrim(v_title) = '' THEN
            RAISE EXCEPTION 'A project must have a title before it can be activated.'
                USING ERRCODE = 'check_violation';
        END IF;
        SELECT count(*) INTO v_stage_count FROM projects.project_stages
        WHERE project_id = p_project_id AND archived_at IS NULL;
        IF v_stage_count < 1 THEN
            RAISE EXCEPTION 'A project needs at least one stage before it can be activated.'
                USING ERRCODE = 'check_violation';
        END IF;

    ELSIF p_to_status = 'completed'::project_status THEN
        IF v_from NOT IN ('active'::project_status, 'on_hold'::project_status) THEN
            RAISE EXCEPTION 'A project can only be completed from active or on_hold (was %).', v_from
                USING ERRCODE = 'check_violation';
        END IF;
        SELECT count(*) INTO v_open_ticket
        FROM projects.tickets
        WHERE project_id = p_project_id
            AND status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status);
        IF v_open_ticket > 0 THEN
            RAISE EXCEPTION 'Cannot complete: % ticket(s) are still open. Resolve them first.', v_open_ticket
                USING ERRCODE = 'check_violation';
        END IF;
        SELECT count(*) INTO v_held_escrow
        FROM finance.escrows e
        JOIN projects.project_stages ps ON ps.id = e.project_stage_id
        WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved');
        IF v_held_escrow > 0 THEN
            RAISE EXCEPTION 'Cannot complete: % escrow hold(s) are unsettled. Release or refund them first.', v_held_escrow
                USING ERRCODE = 'check_violation';
        END IF;

    ELSIF p_to_status = 'on_hold'::project_status THEN
        IF v_from <> 'active'::project_status THEN
            RAISE EXCEPTION 'Only an active project can be put on hold (was %).', v_from
                USING ERRCODE = 'check_violation';
        END IF;

    ELSIF p_to_status IN ('cancelled'::project_status, 'archived'::project_status) THEN
        -- Both are reachable from any non-terminal state (already guarded above). Archiving is the soft
        -- DELETE and asks for nothing more than this: an owner putting an engagement away must not be
        -- blocked by the conditions that gate finishing it, and `archived` is one-way, so an archived
        -- project cannot be quietly re-activated behind its history. Neither may leave money behind
        -- (Decision #467, every project kind — #456 ruled it first for services): held escrow is the
        -- client's money and the provider's earnings, so it settles first, through
        -- projects.cancel_project, which then lands here with nothing held. So Cancelled and Archived
        -- always mean settled, or held only inside a Fair Exit contest window, which settles on its own
        -- (PM-WP4a; Decision #594 ruling 2). PF409 with HINT 'cancel': the surface offers Cancel in its
        -- place.
        SELECT count(*) INTO v_held_escrow
        FROM finance.escrows e
        JOIN projects.project_stages ps ON ps.id = e.project_stage_id
        WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
          AND NOT projects.fn_escrow_in_fair_exit_window(e.id);
        IF v_held_escrow > 0 THEN
            RAISE EXCEPTION USING
                ERRCODE = 'PF409',
                MESSAGE = format('This %1$s still holds escrow. Use Cancel %1$s, which settles the escrow first.',
                                 CASE WHEN v_client IS NOT NULL THEN 'service' ELSE 'project' END),
                DETAIL = jsonb_build_object('reason', 'escrow_held', 'held', v_held_escrow,
                                            'to_status', p_to_status)::text,
                HINT = 'cancel';
        END IF;

    ELSE
        RAISE EXCEPTION 'Unsupported target status %.', p_to_status USING ERRCODE = 'check_violation';
    END IF;

    -- Completing goes through projects.fn_complete_project (EX1, Decision #546), the one writer of
    -- `completed`: it also asks that every live stage is settled, and it tells the other side.
    IF p_to_status = 'completed'::project_status THEN
        IF NOT projects.fn_complete_project(p_project_id, v_actor, p_reason, true) THEN
            RAISE EXCEPTION 'Cannot complete: a stage is still open. Approve or cancel it, or use Complete project.'
                USING ERRCODE = 'check_violation';
        END IF;
        RAISE LOG '[PROJECT_LIFECYCLE_RPC] set_project_status ok project=% % -> completed', p_project_id, v_from;
        RETURN p_to_status;
    END IF;

    -- ----- Apply -----
    -- `archived_at` is written in the SAME statement as the status, never a second one.
    -- `ck_projects_archived_at` is bidirectional — it asserts `(status = 'archived') = (archived_at
    -- IS NOT NULL)` — so a two-statement archive fails on the first half before the second can run,
    -- and the row can never be caught disagreeing with itself.
    UPDATE projects.projects
    SET status = p_to_status,
        archived_at = CASE
            WHEN p_to_status = 'archived'::project_status THEN COALESCE(archived_at, now())
            ELSE NULL
        END,
        updated_at = now()
    WHERE id = p_project_id;

    -- Publishing settles the placeholder terms (Decision #108(E)): every seat a freelancer accepted
    -- while the project was a draft is taken now, which is also what trips the post-onboarding shape
    -- and price locks (Decision #139). A blueprint-instantiated draft keeps Decision #80's
    -- `pending_funding` — its seats are bought against one ticket at a time, not at publish.
    IF v_from = 'draft'::project_status AND p_to_status = 'active'::project_status
        AND (SELECT source_blueprint_id FROM projects.projects WHERE id = p_project_id) IS NULL THEN
        UPDATE projects.stage_assignments sa
        SET status = 'assigned'
        FROM projects.project_stages ps
        WHERE ps.id = sa.project_stage_id
            AND ps.project_id = p_project_id
            AND sa.status = 'pending_funding';

        UPDATE projects.project_stages ps
        SET status = 'assigned'::stage_status
        WHERE ps.project_id = p_project_id
            AND ps.status = 'open'::stage_status
            AND EXISTS (
                SELECT 1 FROM projects.stage_assignments sa
                WHERE sa.project_stage_id = ps.id AND sa.status = 'assigned'
            );
    END IF;

    -- A stage that waits for nothing is open from publish (PM-D7b, #608); one that waits for its
    -- predecessor opens when that stage completes (projects.fn_open_due_stages, projects.open_stage).
    IF v_from = 'draft'::project_status AND p_to_status = 'active'::project_status THEN
        UPDATE projects.project_stages ps
        SET opened_at = now()
        WHERE ps.project_id = p_project_id
            AND ps.opened_at IS NULL
            AND ps.archived_at IS NULL
            AND ps.start_trigger_type IS DISTINCT FROM 'dependent_on_stage'::start_trigger_type;
    END IF;

    INSERT INTO projects.project_status_history (project_id, actor_user_id, from_status, to_status, reason)
    VALUES (p_project_id, v_actor, v_from, p_to_status, p_reason);

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        p_project_id, v_actor, 'project_status_changed',
        jsonb_build_object('from', v_from, 'to', p_to_status, 'reason', p_reason),
        'projects.projects', p_project_id
    );

    RAISE LOG '[PROJECT_LIFECYCLE_RPC] set_project_status ok project=% % -> % duration_ms=%',
        p_project_id, v_from, p_to_status,
        round(extract(epoch FROM (clock_timestamp() - v_started_at)) * 1000, 2);

    RETURN p_to_status;
END;
$$;

-- #region 3b. Completing and reopening an engagement (EX1, Decision #546)
-- An engagement completes in two ways, both through projects.fn_complete_project: on its own, inside the
-- door that settles its last money (projects.approve_stage on its last stage; PM-GH1's auto-approve once
-- it lands), and by its client (projects.complete_project), which closes the open work nobody funded
-- first. `completed` is terminal for money: the ended-engagement escrow guard refuses a completed
-- engagement, and extending one starts with projects.reopen_project (`completed → active`).

-- Why the client cannot complete an engagement right now, or NULL when they can. In the order the door
-- checks: `ended` (completed, cancelled or archived); `draft` (nothing has started); `sessions` (a session
-- engagement, whose seats complete on their own, USER_FLOWS MK-58); the cancel's money reasons, `dispute`,
-- `sittings` and `settling` (projects.fn_project_cancel_blocked); and `held`, any escrow still held or
-- reserved, which settles first by approving its stage or by cancelling. Read by the preview and by
-- projects.can_complete_project, and re-checked by the door under the project lock. Internal.
CREATE OR REPLACE FUNCTION projects.fn_project_complete_blocked(p_project_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_status public.project_status;
    v_format public.project_format;
    v_cancel text;
BEGIN
    SELECT p.status, p.format INTO v_status, v_format FROM projects.projects p WHERE p.id = p_project_id;
    IF v_status IS NULL OR v_status IN ('completed'::public.project_status, 'cancelled'::public.project_status,
                                        'archived'::public.project_status) THEN
        RETURN 'ended';
    END IF;
    IF v_status = 'draft'::public.project_status THEN
        RETURN 'draft';
    END IF;
    IF v_format = 'session'::public.project_format THEN
        RETURN 'sessions';
    END IF;
    v_cancel := projects.fn_project_cancel_blocked(p_project_id);
    IF v_cancel IS NOT NULL THEN
        RETURN v_cancel;
    END IF;
    IF EXISTS (
        SELECT 1 FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
    ) THEN
        RETURN 'held';
    END IF;
    RETURN NULL;
END;
$$;

-- Complete an engagement whose work and money have all settled, or do nothing. Settled means: it is
-- active or on hold, every ticket is completed or cancelled, nothing is held or reserved (the checks
-- set_project_status has always made), and every live stage is paid or cancelled. The last condition is
-- what keeps a brief whose later stages are not staffed yet from completing, and unlocking its handover,
-- when its first stage's last ticket is accepted. Locks the project row, then writes the status, its
-- history and its activity. `p_actor` is who settled it; with no one acting (an automatic release) the
-- client person stands in, as for a service's activation, and the activity says `automatic`. The
-- handover unlocks with the status (trg_project_handover_on_complete). The other side is told with
-- `project.completed` unless `p_notify` is false: approve_stage's handover notice already says the
-- engagement is complete. Returns whether it completed. Internal: every caller has its own authority.
CREATE OR REPLACE FUNCTION projects.fn_complete_project(
    p_project_id uuid,
    p_actor uuid,
    p_reason text,
    p_notify boolean DEFAULT true
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project record;
    v_actor uuid;
    v_reason text := COALESCE(NULLIF(left(btrim(COALESCE(p_reason, '')), 400), ''), 'Every stage settled');
    v_noun text;
    a record;
BEGIN
    SELECT p.id, p.status, p.title, p.slug, p.owner_user_id, p.client_user_id
      INTO v_project
      FROM projects.projects p
     WHERE p.id = p_project_id
       FOR UPDATE;
    IF v_project.id IS NULL
        OR v_project.status NOT IN ('active'::public.project_status, 'on_hold'::public.project_status) THEN
        RETURN false;
    END IF;
    IF EXISTS (SELECT 1 FROM projects.tickets t
                WHERE t.project_id = p_project_id
                  AND t.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status))
        OR EXISTS (SELECT 1 FROM finance.escrows e
                     JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                    WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved'))
        OR EXISTS (SELECT 1 FROM projects.project_stages ps
                    WHERE ps.project_id = p_project_id AND ps.archived_at IS NULL AND NOT ps.is_personal
                      AND ps.status NOT IN ('paid'::public.stage_status, 'cancelled'::public.stage_status)) THEN
        RETURN false;
    END IF;

    -- A personal stage (Decision #779) has nothing to approve or pay: with every ticket closed it is
    -- settled, including one that never had a ticket.
    UPDATE projects.project_stages
       SET status = 'paid'::public.stage_status, completed_at = COALESCE(completed_at, now())
     WHERE project_id = p_project_id AND is_personal AND archived_at IS NULL
       AND status NOT IN ('paid'::public.stage_status, 'cancelled'::public.stage_status);

    v_actor := COALESCE(p_actor, v_project.client_user_id, v_project.owner_user_id);
    UPDATE projects.projects SET status = 'completed'::public.project_status, updated_at = now()
     WHERE id = p_project_id;
    INSERT INTO projects.project_status_history (project_id, actor_user_id, from_status, to_status, reason)
    VALUES (p_project_id, v_actor, v_project.status, 'completed'::public.project_status, v_reason);
    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        p_project_id, v_actor, 'project_status_changed',
        jsonb_build_object('from', v_project.status, 'to', 'completed', 'reason', v_reason,
                           'automatic', p_actor IS NULL),
        'projects.projects', p_project_id
    );

    IF p_notify THEN
        v_noun := CASE WHEN v_project.client_user_id IS NOT NULL THEN 'service' ELSE 'project' END;
        FOR a IN
            SELECT DISTINCT u.uid
              FROM (
                  SELECT sa.freelancer_profile_id AS uid
                    FROM projects.stage_assignments sa
                    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                   WHERE ps.project_id = p_project_id AND sa.assignee_type = 'freelancer'
                     AND sa.status IN ('assigned', 'accepted', 'completed')
                  UNION
                  SELECT tm.user_id
                    FROM projects.stage_assignments sa
                    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                    JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.status = 'active'
                   WHERE ps.project_id = p_project_id AND sa.assignee_type = 'team'
                     AND sa.status IN ('assigned', 'accepted', 'completed')
                  UNION
                  SELECT v_project.owner_user_id
                  UNION
                  SELECT v_project.client_user_id
              ) u
             WHERE u.uid IS NOT NULL AND u.uid IS DISTINCT FROM p_actor
             ORDER BY u.uid
        LOOP
            PERFORM comms.fn_notify(
                a.uid, 'project.completed', initcap(v_noun) || ' completed',
                format('"%s" is complete. Its reviews are open, and its rooms and files stay where they are.',
                       COALESCE(v_project.title, 'A ' || v_noun || ' you work on')),
                'projects', p_project_id,
                jsonb_build_object('automatic', p_actor IS NULL),
                p_actor, 'project', p_project_id, NULL, '/projects/' || v_project.slug
            );
        END LOOP;
    END IF;
    RETURN true;
END;
$$;

-- Whether the caller may complete the engagement right now: review authority, and nothing blocking it
-- (projects.fn_project_complete_blocked). The project detail read's `viewerCanComplete`, so the lane
-- offers Complete only when the door would take it. False for anyone signed out or without authority.
CREATE OR REPLACE FUNCTION projects.can_complete_project(p_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN auth.uid() IS NOT NULL
       AND projects.can_review_project(p_project_id)
       AND projects.fn_project_complete_blocked(p_project_id) IS NULL;
END;
$$;

-- What completing an engagement closes, read without moving anything: the open tickets (none funded,
-- or it would be blocked) that close as `cancelled`, and the open stages that close. `completable` is
-- false, with `blocked` saying why. Review authority, like the door; anyone else `42501`. `kind` is
-- `service` for a bought service and `project` otherwise.
CREATE OR REPLACE FUNCTION projects.preview_project_complete(p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_status public.project_status;
    v_client uuid;
    v_blocked text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to complete a project.' USING ERRCODE = '42501';
    END IF;
    SELECT p.status, p.client_user_id INTO v_status, v_client FROM projects.projects p WHERE p.id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may complete this project.' USING ERRCODE = '42501';
    END IF;
    v_blocked := projects.fn_project_complete_blocked(p_project_id);
    RETURN jsonb_build_object(
        'project_id', p_project_id,
        'kind', CASE WHEN v_client IS NOT NULL THEN 'service' ELSE 'project' END,
        'status', v_status,
        'completable', v_blocked IS NULL,
        'blocked', v_blocked,
        'tickets_to_close', (SELECT count(*) FROM projects.tickets tk
                              WHERE tk.project_id = p_project_id
                                AND tk.status NOT IN ('completed'::public.ticket_status,
                                                      'cancelled'::public.ticket_status)),
        'stages_to_close', (SELECT count(*) FROM projects.project_stages ps
                             WHERE ps.project_id = p_project_id AND ps.archived_at IS NULL
                               AND NOT ps.is_personal
                               AND ps.status NOT IN ('paid'::public.stage_status, 'cancelled'::public.stage_status))
    );
END;
$$;

-- The client completes an engagement (EX1): review authority only (the client person, or a member of the
-- paying client business); a provider and anyone else `42501`. The project row is locked, then the
-- blocks are re-checked: an open dispute refuses through finance.fn_assert_no_open_dispute (`PD409`),
-- held or reserved money and a session's sitting escrow with `PF409` (HINT `held` / `sittings`, the
-- surface offers Approve or Cancel instead), an ended, draft, session or mid-payment engagement `55000`.
-- Then every open ticket (none funded) closes as `cancelled`, with its history; every open stage closes,
-- `paid` when work on it was paid (a released escrow) and `cancelled` when none was; a revision round
-- awaiting payment is moot; and projects.fn_complete_project completes it and tells the other side.
-- Nothing is deleted, and no money moves.
CREATE OR REPLACE FUNCTION projects.complete_project(p_project_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project record;
    v_blocked text;
    v_noun text;
    t record;
    v_tickets integer := 0;
    v_stages integer := 0;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to complete a project.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may complete this project.' USING ERRCODE = '42501';
    END IF;

    SELECT p.id, p.client_user_id INTO v_project FROM projects.projects p WHERE p.id = p_project_id FOR UPDATE;
    IF v_project.id IS NULL THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    v_noun := CASE WHEN v_project.client_user_id IS NOT NULL THEN 'service' ELSE 'project' END;

    v_blocked := projects.fn_project_complete_blocked(p_project_id);
    IF v_blocked = 'dispute' THEN
        FOR t IN
            SELECT e.id FROM finance.escrows e
              JOIN projects.project_stages ps ON ps.id = e.project_stage_id
             WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
             ORDER BY e.id
        LOOP
            PERFORM finance.fn_assert_no_open_dispute(t.id);
        END LOOP;
    ELSIF v_blocked IN ('held', 'sittings') THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF409',
            MESSAGE = CASE WHEN v_blocked = 'sittings'
                           THEN format('This %s holds escrow for booked sittings, which settle sitting by sitting.', v_noun)
                           ELSE format('This %1$s still holds escrow. Approve the stages holding it, or cancel the %1$s, and it completes once the money settles.', v_noun) END,
            DETAIL = jsonb_build_object('reason', v_blocked)::text,
            HINT = v_blocked;
    ELSIF v_blocked IS NOT NULL THEN
        RAISE EXCEPTION '%', CASE v_blocked
                WHEN 'ended' THEN format('This %s has already ended.', v_noun)
                WHEN 'draft' THEN format('This %s has not started yet, so there is nothing to complete.', v_noun)
                WHEN 'sessions' THEN 'A session engagement completes seat by seat as its sittings settle.'
                ELSE 'A stage is being paid out right now. Try again once that settles.' END
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    FOR t IN
        SELECT tk.id, tk.status, tk.current_stage_id
          FROM projects.tickets tk
         WHERE tk.project_id = p_project_id
           AND tk.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)
         ORDER BY tk.id
           FOR UPDATE
    LOOP
        UPDATE projects.tickets SET status = 'cancelled'::public.ticket_status WHERE id = t.id;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (t.id, auth.uid(), 'status_changed', t.current_stage_id, t.current_stage_id, t.status,
             'cancelled'::public.ticket_status,
             jsonb_build_object('from_status', t.status, 'to_status', 'cancelled', 'reason', 'project_completed'));
        v_tickets := v_tickets + 1;
    END LOOP;

    UPDATE projects.project_stages ps
       SET status = CASE WHEN ps.is_personal OR EXISTS (SELECT 1 FROM finance.escrows e
                                       WHERE e.project_stage_id = ps.id AND e.status = 'released')
                         THEN 'paid'::public.stage_status ELSE 'cancelled'::public.stage_status END,
           completed_at = CASE WHEN ps.is_personal OR EXISTS (SELECT 1 FROM finance.escrows e
                                             WHERE e.project_stage_id = ps.id AND e.status = 'released')
                               THEN COALESCE(ps.completed_at, now()) ELSE ps.completed_at END
     WHERE ps.project_id = p_project_id AND ps.archived_at IS NULL
       AND ps.status NOT IN ('paid'::public.stage_status, 'cancelled'::public.stage_status);
    GET DIAGNOSTICS v_stages = ROW_COUNT;

    UPDATE projects.stage_revision_requests r
       SET status = 'cancelled'
      FROM projects.project_stages ps
     WHERE ps.id = r.project_stage_id AND ps.project_id = p_project_id AND r.status = 'awaiting_payment';

    IF NOT projects.fn_complete_project(
        p_project_id, auth.uid(),
        COALESCE(NULLIF(left(btrim(COALESCE(p_reason, '')), 400), ''), 'Completed by the client'), true
    ) THEN
        RAISE EXCEPTION 'This % could not be completed. Try again.', v_noun
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    RETURN jsonb_build_object(
        'project_id', p_project_id,
        'kind', v_noun,
        'status', 'completed',
        'tickets_closed', v_tickets,
        'stages_closed', v_stages
    );
END;
$$;

-- The client reopens a completed engagement to extend it (PRODUCT_SPEC §Extension Logic): `completed →
-- active`, recorded in the status history and the activity with the reason. Review authority only; a
-- provider and anyone else `42501`; anything but a completed engagement `55000`. Seats, stages,
-- reviews and the lifted protected phase stay as they are; new work is added and funded as on any
-- active engagement. Its review offer closes until it completes again (reviews.fn_engagement_targets
-- reads a completed engagement), and reopens then from the new completion.
CREATE OR REPLACE FUNCTION projects.reopen_project(p_project_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project record;
    v_noun text;
    v_reason text := COALESCE(NULLIF(left(btrim(COALESCE(p_reason, '')), 400), ''), 'Reopened by the client to extend it');
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to reopen a project.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may reopen this project.' USING ERRCODE = '42501';
    END IF;
    SELECT p.id, p.status, p.client_user_id INTO v_project
      FROM projects.projects p WHERE p.id = p_project_id FOR UPDATE;
    IF v_project.id IS NULL THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    v_noun := CASE WHEN v_project.client_user_id IS NOT NULL THEN 'service' ELSE 'project' END;
    IF v_project.status <> 'completed'::public.project_status THEN
        RAISE EXCEPTION 'Only a completed % can be reopened (it is %).', v_noun, v_project.status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    UPDATE projects.projects SET status = 'active'::public.project_status, updated_at = now()
     WHERE id = p_project_id;
    INSERT INTO projects.project_status_history (project_id, actor_user_id, from_status, to_status, reason)
    VALUES (p_project_id, auth.uid(), 'completed'::public.project_status, 'active'::public.project_status, v_reason);
    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        p_project_id, auth.uid(), 'project_status_changed',
        jsonb_build_object('from', 'completed', 'to', 'active', 'reason', v_reason),
        'projects.projects', p_project_id
    );
    RETURN jsonb_build_object('project_id', p_project_id, 'kind', v_noun, 'status', 'active');
END;
$$;
-- #endregion

-- #region 3c. Duplicating and deleting a project (Decision #779)
-- Two owner doors on the project kebab. DUPLICATE copies what the owner wrote: the brief and terms, every
-- live stage with its scope, price, dependency and staffing roles, the required skills and the reference
-- files. It copies nobody: no ticket, member, hire, applicant, invitation or message, and the copy is a
-- draft, unlisted, owned by the person who pressed it and filed under the same workspace. A bought
-- service is never copied, because its terms are its seller's.
--
-- DELETE is permanent, and only for a project nothing outside its owner's side depends on: no money row
-- of any kind (escrow, invoice, basket line, order line, inbound payment, dispute, Fair Exit window, IP
-- deed, audit pack, sale request, rating, maintenance contract), no hire or other participant, no
-- applicant, no review, no bought service, and no ticket worked by anyone off the client side. A
-- personal project always qualifies, being money-free by construction (Decision #713). Every other
-- project archives or cancels as before, so its history survives (root CLAUDE.md §5). The owner types the
-- project's name to confirm. Tickets, stages, channels, messages and history go with it; the files stay
-- in their owners' Files libraries, because only the links to them are removed. Message revisions stay
-- too: a revision is evidence and is never removed (comms.tg_message_revisions_append_only).
--
-- The ticket and stage deletion protocols refuse a row with history for every role. Inside this door the
-- transaction-local setting `projects.deleting_project` names the project being removed, and both
-- protocols stand down for that project's rows only, and only where no escrow row names them.

-- Whether this transaction is deleting the project (the setting delete_project writes, local to it).
-- Internal: no client role executes it (00002510).
CREATE OR REPLACE FUNCTION projects.fn_project_being_deleted(p_project uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT p_project IS NOT NULL
       AND COALESCE(pg_catalog.current_setting('projects.deleting_project', true), '') = p_project::text;
$$;

-- Why a project cannot be deleted, or NULL when it can: the first of not_found, not_owner,
-- bought_service, money, hires, applicants, reviews. DEFINER, so the facts are read whatever the caller
-- may see; the owner check comes first, so nobody else learns anything about the project.
-- Internal: read through project_deletability and delete_project (00002510).
CREATE OR REPLACE FUNCTION projects.fn_project_delete_blocker(p_project uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project record;
BEGIN
    SELECT p.id, p.owner_user_id, p.client_user_id, p.client_business_id, p.source_blueprint_id
      INTO v_project
      FROM projects.projects p WHERE p.id = p_project;
    IF v_project.id IS NULL THEN
        RETURN 'not_found';
    END IF;
    IF auth.uid() IS NULL OR NOT (
        v_project.owner_user_id = auth.uid()
        OR (v_project.client_business_id IS NOT NULL
            AND org.fn_member_can('business', v_project.client_business_id, 'manage_projects'))
    ) THEN
        RETURN 'not_owner';
    END IF;
    IF v_project.client_user_id IS NOT NULL OR v_project.source_blueprint_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM projects.service_instantiations si WHERE si.project_id = p_project) THEN
        RETURN 'bought_service';
    END IF;

    IF EXISTS (SELECT 1 FROM finance.escrows e
                 JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                WHERE ps.project_id = p_project)
       OR EXISTS (SELECT 1 FROM finance.escrows e
                    JOIN projects.tickets t ON t.id = e.ticket_id
                   WHERE t.project_id = p_project)
       OR EXISTS (SELECT 1 FROM finance.invoices i
                    JOIN projects.project_stages ps ON ps.id = i.project_stage_id
                   WHERE ps.project_id = p_project)
       OR EXISTS (SELECT 1 FROM finance.basket_items b
                   WHERE b.stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project)
                      OR b.ticket_id IN (SELECT t.id FROM projects.tickets t WHERE t.project_id = p_project))
       OR EXISTS (SELECT 1 FROM finance.order_lines o
                   WHERE o.project_id = p_project
                      OR o.stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project)
                      OR o.ticket_id IN (SELECT t.id FROM projects.tickets t WHERE t.project_id = p_project))
       OR EXISTS (SELECT 1 FROM finance.inbound_payments ip
                   WHERE ip.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project)
                      OR ip.ticket_id IN (SELECT t.id FROM projects.tickets t WHERE t.project_id = p_project))
       OR EXISTS (SELECT 1 FROM finance.disputes d
                   WHERE d.stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project)
                      OR d.ticket_id IN (SELECT t.id FROM projects.tickets t WHERE t.project_id = p_project))
       OR EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                   WHERE w.stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project))
       OR EXISTS (SELECT 1 FROM projects.ip_transfer_deeds d WHERE d.project_id = p_project)
       OR EXISTS (SELECT 1 FROM projects.audit_packs a WHERE a.project_id = p_project)
       OR EXISTS (SELECT 1 FROM catalogue.sale_requests s WHERE s.project_id = p_project)
       OR EXISTS (SELECT 1 FROM finance.ratings r WHERE r.project_id = p_project)
       OR EXISTS (SELECT 1 FROM projects.maintenance_contracts m WHERE m.project_id = p_project) THEN
        RETURN 'money';
    END IF;

    IF EXISTS (SELECT 1 FROM projects.stage_assignments sa
                 JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                WHERE ps.project_id = p_project)
       OR EXISTS (SELECT 1 FROM projects.project_participants pp
                   WHERE pp.project_id = p_project
                     AND NOT (pp.profile_type::text = 'business'
                              AND pp.profile_id = v_project.client_business_id
                              AND pp.role = 'owner'))
       OR EXISTS (SELECT 1 FROM projects.tickets t
                   WHERE t.project_id = p_project
                     AND t.current_assignee_id IS NOT NULL
                     AND NOT projects.fn_is_client_side(p_project, t.current_assignee_id))
       OR EXISTS (SELECT 1 FROM projects.cohort_memberships cm
                    JOIN projects.cohorts c ON c.id = cm.cohort_id
                   WHERE c.project_id = p_project) THEN
        RETURN 'hires';
    END IF;
    IF EXISTS (SELECT 1 FROM projects.project_applications a WHERE a.project_id = p_project) THEN
        RETURN 'applicants';
    END IF;
    IF EXISTS (SELECT 1 FROM reviews.entity_reviews r WHERE r.project_id = p_project) THEN
        RETURN 'reviews';
    END IF;
    RETURN NULL;
END;
$$;

-- The kebab's read: may the caller delete this project outright, and if not, why not. A refusal names
-- its reason so the menu can offer Archive or Cancel in its place.
CREATE OR REPLACE FUNCTION projects.project_deletability(p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_reason text := projects.fn_project_delete_blocker(p_project_id);
BEGIN
    IF v_reason IN ('not_found', 'not_owner') THEN
        RAISE EXCEPTION 'Only the project''s owner can delete it.' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('project_id', p_project_id, 'deletable', v_reason IS NULL, 'reason', v_reason);
END;
$$;

-- Delete a project and everything only it holds, after the owner typed its name. Refuses with 55000 and
-- the reason as DETAIL when anything outside the owner's side depends on it (fn_project_delete_blocker).
CREATE OR REPLACE FUNCTION projects.delete_project(p_project_id uuid, p_confirm_title text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project record;
    v_reason text;
    v_removed integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to delete a project.' USING ERRCODE = '42501';
    END IF;
    SELECT p.id, p.slug, p.title INTO v_project
      FROM projects.projects p WHERE p.id = p_project_id FOR UPDATE;
    v_reason := projects.fn_project_delete_blocker(p_project_id);
    IF v_reason IN ('not_found', 'not_owner') THEN
        RAISE EXCEPTION 'Only the project''s owner can delete it.' USING ERRCODE = '42501';
    END IF;
    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = CASE v_reason
                WHEN 'bought_service' THEN 'A bought service is not deleted: cancel it instead.'
                WHEN 'money' THEN 'Money has moved on this project, so it is not deleted: archive or cancel it instead.'
                WHEN 'hires' THEN 'People are working on this project, so it is not deleted: archive or cancel it instead.'
                WHEN 'applicants' THEN 'People have applied to this project, so it is not deleted: archive it instead.'
                ELSE 'This project has reviews, so it is not deleted: archive it instead.'
            END,
            DETAIL = jsonb_build_object('reason', v_reason, 'project_id', p_project_id)::text;
    END IF;
    IF lower(btrim(COALESCE(p_confirm_title, ''))) <> lower(btrim(v_project.title)) THEN
        RAISE EXCEPTION 'Type the project''s name exactly to delete it.' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.set_config('projects.deleting_project', p_project_id::text, true);

    -- 1. Work: revision requests and submissions (their files' links cascade), the tickets' own files'
    -- links (before the tickets, so the attachment counter updates live rows), then the tickets with
    -- their history.
    DELETE FROM projects.stage_revision_requests r
     WHERE r.ticket_id IN (SELECT t.id FROM projects.tickets t WHERE t.project_id = p_project_id)
        OR r.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project_id);
    DELETE FROM projects.stage_submissions s
     WHERE s.ticket_id IN (SELECT t.id FROM projects.tickets t WHERE t.project_id = p_project_id)
        OR s.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project_id);
    DELETE FROM projects.ticket_attachments a
     WHERE a.ticket_id IN (SELECT t.id FROM projects.tickets t WHERE t.project_id = p_project_id);
    DELETE FROM projects.tickets t WHERE t.project_id = p_project_id;

    -- 2. What hangs off the stages: open seats, staffing roles, and a session project's cohort tree.
    DELETE FROM projects.stage_open_seats s
     WHERE s.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project_id);
    DELETE FROM projects.stage_staffing_roles r
     WHERE r.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project_id);
    DELETE FROM projects.curriculum_lessons l
     WHERE l.module_id IN (
        SELECT m.id FROM projects.curriculum_modules m
         WHERE m.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project_id)
            OR m.cohort_id IN (SELECT c.id FROM projects.cohorts c WHERE c.project_id = p_project_id));
    DELETE FROM projects.curriculum_modules m
     WHERE m.project_stage_id IN (SELECT ps.id FROM projects.project_stages ps WHERE ps.project_id = p_project_id)
        OR m.cohort_id IN (SELECT c.id FROM projects.cohorts c WHERE c.project_id = p_project_id);
    DELETE FROM projects.waitlists w WHERE w.cohort_id IN (SELECT c.id FROM projects.cohorts c WHERE c.project_id = p_project_id);
    DELETE FROM projects.cohort_seat_holds h WHERE h.cohort_id IN (SELECT c.id FROM projects.cohorts c WHERE c.project_id = p_project_id);
    DELETE FROM projects.cohort_seat_mail m WHERE m.cohort_id IN (SELECT c.id FROM projects.cohorts c WHERE c.project_id = p_project_id);
    DELETE FROM projects.session_events e WHERE e.cohort_id IN (SELECT c.id FROM projects.cohorts c WHERE c.project_id = p_project_id);
    DELETE FROM projects.cohorts c WHERE c.project_id = p_project_id;

    -- 3. Channels and their messages, with each message's reactions, pins, favourites and file links.
    DELETE FROM comms.message_reactions x
     WHERE x.message_table = 'comms.project_messages'
       AND x.message_id IN (SELECT m.id FROM comms.project_messages m
                              JOIN comms.project_channels c ON c.id = m.channel_id
                             WHERE c.project_id = p_project_id);
    DELETE FROM comms.message_reaction_changes x
     WHERE x.message_table = 'comms.project_messages'
       AND x.message_id IN (SELECT m.id FROM comms.project_messages m
                              JOIN comms.project_channels c ON c.id = m.channel_id
                             WHERE c.project_id = p_project_id);
    DELETE FROM comms.message_pins x
     WHERE x.message_table = 'comms.project_messages'
       AND x.message_id IN (SELECT m.id FROM comms.project_messages m
                              JOIN comms.project_channels c ON c.id = m.channel_id
                             WHERE c.project_id = p_project_id);
    DELETE FROM comms.message_favorites x
     WHERE x.message_table = 'comms.project_messages'
       AND x.message_id IN (SELECT m.id FROM comms.project_messages m
                              JOIN comms.project_channels c ON c.id = m.channel_id
                             WHERE c.project_id = p_project_id);
    DELETE FROM comms.message_attachments x
     WHERE x.message_table = 'comms.project_messages'
       AND x.message_id IN (SELECT m.id FROM comms.project_messages m
                              JOIN comms.project_channels c ON c.id = m.channel_id
                             WHERE c.project_id = p_project_id);
    DELETE FROM comms.channel_files f
     WHERE f.channel_type = 'project'
       AND f.channel_id IN (SELECT c.id FROM comms.project_channels c WHERE c.project_id = p_project_id);
    DELETE FROM comms.project_messages m
     WHERE m.channel_id IN (SELECT c.id FROM comms.project_channels c WHERE c.project_id = p_project_id);
    DELETE FROM comms.project_channel_participants x
     WHERE x.channel_id IN (SELECT c.id FROM comms.project_channels c WHERE c.project_id = p_project_id);
    DELETE FROM comms.project_channel_reads x
     WHERE x.channel_id IN (SELECT c.id FROM comms.project_channels c WHERE c.project_id = p_project_id);
    DELETE FROM org.user_bookmarks b
     WHERE b.entity_type = 'project_channel'
       AND b.entity_id IN (SELECT c.id FROM comms.project_channels c WHERE c.project_id = p_project_id);
    DELETE FROM comms.project_channels c WHERE c.project_id = p_project_id;
    DELETE FROM comms.dm_thread_projects d WHERE d.project_id = p_project_id;

    -- 4. The stages, dependants before what they wait on, so the stage protocol re-points nothing.
    LOOP
        DELETE FROM projects.project_stages s
         WHERE s.project_id = p_project_id
           AND NOT EXISTS (SELECT 1 FROM projects.project_stages d WHERE d.start_dependency_stage_id = s.id);
        GET DIAGNOSTICS v_removed = ROW_COUNT;
        EXIT WHEN v_removed = 0;
    END LOOP;
    IF EXISTS (SELECT 1 FROM projects.project_stages s WHERE s.project_id = p_project_id) THEN
        RAISE EXCEPTION 'A stage on this project could not be removed.' USING ERRCODE = '55000';
    END IF;

    -- 5. The project's own records, then the row; its terms, status history, invitations, events and
    -- search entry cascade with it.
    DELETE FROM projects.project_participants x WHERE x.project_id = p_project_id;
    DELETE FROM projects.project_attachments x WHERE x.project_id = p_project_id;
    DELETE FROM projects.project_required_skills x WHERE x.project_id = p_project_id;
    DELETE FROM projects.user_preferences x WHERE x.project_id = p_project_id;
    DELETE FROM projects.project_activity x WHERE x.project_id = p_project_id;
    DELETE FROM reviews.review_reminders x WHERE x.project_id = p_project_id;
    DELETE FROM reviews.client_trust_consents x WHERE x.project_id = p_project_id;
    DELETE FROM org.recent_views v WHERE v.entity_type = 'project' AND v.entity_id = p_project_id;
    DELETE FROM projects.projects p WHERE p.id = p_project_id;

    PERFORM pg_catalog.set_config('projects.deleting_project', '', true);
    RETURN jsonb_build_object('project_id', p_project_id, 'slug', v_project.slug, 'deleted', true);
END;
$$;

-- Copy a project as a new draft owned by the caller (see the region head). The caller must be able to
-- edit the source and must still belong to its workspace, with manage_projects on a business, exactly
-- as projects.fn_create_project asks of a new project. Returns {id, slug} of the copy.
CREATE OR REPLACE FUNCTION projects.duplicate_project(p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_source projects.projects%ROWTYPE;
    v_new uuid := gen_random_uuid();
    v_slug text;
    v_map jsonb := '{}'::jsonb;
    v_stage record;
    v_stage_id uuid;
    v_sort integer := 0;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to duplicate a project.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_source FROM projects.projects p WHERE p.id = p_project_id;
    IF v_source.id IS NULL OR NOT projects.can_edit_project_details(p_project_id) THEN
        RAISE EXCEPTION 'Only the project''s owner can duplicate it.' USING ERRCODE = '42501';
    END IF;
    IF v_source.client_user_id IS NOT NULL OR v_source.source_blueprint_id IS NOT NULL THEN
        RAISE EXCEPTION 'A bought service is not copied: its terms are its seller''s.'
            USING ERRCODE = '55000', DETAIL = jsonb_build_object('reason', 'bought_service')::text;
    END IF;
    IF v_source.client_business_id IS NOT NULL THEN
        IF NOT org.fn_member_can('business', v_source.client_business_id, 'manage_projects') THEN
            RAISE EXCEPTION 'missing_permission: manage_projects'
                USING ERRCODE = 'PK403',
                      HINT = 'Ask the business owner or an admin for the "manage_projects" permission.';
        END IF;
        PERFORM org.fn_assert_business_active(v_source.client_business_id);
    END IF;
    IF v_source.owner_team_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM org.team_members tm
         WHERE tm.team_id = v_source.owner_team_id AND tm.user_id = v_actor AND tm.status = 'active'
    ) THEN
        RAISE EXCEPTION 'You are not an active member of this team' USING ERRCODE = '42501';
    END IF;
    IF v_source.owner_enterprise_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM org.enterprise_members om
         WHERE om.enterprise_id = v_source.owner_enterprise_id AND om.user_id = v_actor AND om.status = 'active'
    ) THEN
        RAISE EXCEPTION 'You are not an active member of this enterprise' USING ERRCODE = '42501';
    END IF;

    -- The row, column for column, so a column added to the table is copied without touching this door;
    -- only what belongs to the original's life, not its content, is reset.
    INSERT INTO projects.projects
    SELECT (jsonb_populate_record(NULL::projects.projects, to_jsonb(v_source) || jsonb_build_object(
        'id', v_new,
        'slug', NULL,
        'owner_user_id', v_actor,
        'client_user_id', NULL,
        'title', left(v_source.title, 153) || ' (copy)',
        'status', 'draft',
        'visibility', 'unlisted',
        'created_at', now(),
        'updated_at', now(),
        'last_activity_at', now(),
        'handover_unlocked_at', NULL,
        'archived_at', NULL,
        'source_project_id', NULL,
        'source_ticket_id', NULL,
        'source_blueprint_id', NULL
    ))).*
    RETURNING slug INTO v_slug;

    -- Every live stage, in order, as an open stage nobody has started. A dependency is written once
    -- every copy exists, so the dependency guard sees both ends inside the new project.
    FOR v_stage IN
        SELECT ps.* FROM projects.project_stages ps
         WHERE ps.project_id = p_project_id
           AND ps.archived_at IS NULL
           AND ps.status <> 'cancelled'::public.stage_status
         ORDER BY ps.sort_order, ps.created_at
    LOOP
        v_stage_id := gen_random_uuid();
        v_map := v_map || jsonb_build_object(v_stage.id::text, v_stage_id);
        INSERT INTO projects.project_stages
        SELECT (jsonb_populate_record(NULL::projects.project_stages, to_jsonb(v_stage) || jsonb_build_object(
            'id', v_stage_id,
            'project_id', v_new,
            'slug', NULL,
            'sort_order', v_sort,
            'status', 'open',
            'revisions_used', 0,
            'start_dependency_stage_id', NULL,
            'start_trigger_type', CASE WHEN v_stage.start_trigger_type = 'dependent_on_stage'::public.start_trigger_type
                                       THEN 'on_project_start' ELSE v_stage.start_trigger_type::text END,
            'created_at', now(),
            'opened_at', NULL,
            'started_at', NULL,
            'completed_at', NULL,
            'archived_at', NULL
        ))).*;
        INSERT INTO projects.stage_staffing_roles (
            project_stage_id, role_title, quantity, budget_type, budget_amount_cents, skills,
            additional_instructions, allow_proposals
        )
        SELECT v_stage_id, r.role_title, r.quantity, r.budget_type, r.budget_amount_cents, r.skills,
               r.additional_instructions, r.allow_proposals
          FROM projects.stage_staffing_roles r WHERE r.project_stage_id = v_stage.id;
        PERFORM comms.get_or_create_project_channel(v_new, v_stage_id, v_stage.name);
        v_sort := v_sort + 1;
    END LOOP;

    UPDATE projects.project_stages c
       SET start_dependency_stage_id = (v_map ->> o.start_dependency_stage_id::text)::uuid,
           start_trigger_type = o.start_trigger_type
      FROM projects.project_stages o
     WHERE o.project_id = p_project_id
       AND o.start_dependency_stage_id IS NOT NULL
       AND v_map ? o.id::text
       AND v_map ? o.start_dependency_stage_id::text
       AND c.id = (v_map ->> o.id::text)::uuid;

    PERFORM comms.get_or_create_project_channel(v_new, NULL, 'Discussion');

    IF v_source.client_business_id IS NOT NULL THEN
        INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
        VALUES (v_new, 'business', v_source.client_business_id, 'owner');
    END IF;
    INSERT INTO projects.project_required_skills (project_id, skill_id)
    SELECT v_new, s.skill_id FROM projects.project_required_skills s WHERE s.project_id = p_project_id;
    -- The brief's own reference files; a file carried in from a pipeline ticket stays with its source.
    INSERT INTO projects.project_attachments (project_id, attachment_id)
    SELECT v_new, a.attachment_id FROM projects.project_attachments a
     WHERE a.project_id = p_project_id AND a.carried_from_ticket_id IS NULL;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (v_new, v_actor, 'project_duplicated',
            jsonb_build_object('from_project_id', p_project_id), 'projects.projects', v_new);
    RETURN jsonb_build_object('id', v_new, 'slug', v_slug);
END;
$$;
-- #endregion

-- =============================================================================================
-- 0122_project_card_summary.sql
-- High-density project metadata for the Unified Card / Split-Pane Quick Inspector (spec §4).
--
-- projects.get_project_card_summary(uuid) returns a single jsonb blob with everything the inspection
-- canvas renders when a project card is clicked: lifecycle status, live Kanban column counts, the
-- next milestone deadline, and a pending-submission warning count. Guarded by has_project_access.
-- =============================================================================================

CREATE OR REPLACE FUNCTION projects.get_project_card_summary(p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, finance, org, auth
AS $$
DECLARE
    v_result jsonb;
BEGIN
    IF NOT projects.has_project_access(p_project_id) THEN
        RAISE EXCEPTION 'You do not have access to this project.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT jsonb_build_object(
        'project_id', p.id,
        'title', p.title,
        'status', p.status,
        'currency', p.currency,
        'updated_at', p.updated_at,
        'stage_count', (SELECT count(*) FROM projects.project_stages ps WHERE ps.project_id = p.id),
        -- Live Kanban column distribution. An archived ticket left the board (PM-WP4b) and counts nowhere.
        'tickets', jsonb_build_object(
            'total',       (SELECT count(*) FROM projects.tickets t WHERE t.project_id = p.id AND t.archived_at IS NULL),
            'backlog',     (SELECT count(*) FROM projects.tickets t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status = 'backlog'),
            'todo',        (SELECT count(*) FROM projects.tickets t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status = 'todo'),
            'in_progress', (SELECT count(*) FROM projects.tickets t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status IN ('claimed','in_progress')),
            'in_review',   (SELECT count(*) FROM projects.tickets t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status = 'in_review'),
            'completed',   (SELECT count(*) FROM projects.tickets t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status = 'completed'),
            'active',      (SELECT count(*) FROM projects.tickets t WHERE t.project_id = p.id AND t.archived_at IS NULL AND t.status NOT IN ('completed','cancelled'))
        ),
        -- Pending-submission warning: deliverables awaiting client review across the project.
        'pending_submissions', (
            SELECT count(*)
            FROM projects.stage_submissions ss
            JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
            WHERE ps.project_id = p.id AND ss.status = 'pending_review'
        ),
        -- Escrow still locked (unsettled money) on the project, prepaid later stages included (#430).
        'held_escrows', (
            SELECT count(*)
            FROM finance.escrows e
            JOIN projects.project_stages ps ON ps.id = e.project_stage_id
            WHERE ps.project_id = p.id AND e.status IN ('held', 'reserved')
        ),
        -- Nearest upcoming milestone deadline (ticket due dates + stage file due dates).
        'next_milestone_at', (
            SELECT MIN(d) FROM (
                SELECT t.due_date AS d FROM projects.tickets t
                    WHERE t.project_id = p.id AND t.due_date IS NOT NULL AND t.due_date >= now()
                        AND t.status NOT IN ('completed','cancelled')
                UNION ALL
                SELECT ps.file_due_date AS d FROM projects.project_stages ps
                    WHERE ps.project_id = p.id AND ps.file_due_date IS NOT NULL AND ps.file_due_date >= now()
            ) deadlines
        )
    )
    INTO v_result
    FROM projects.projects p
    WHERE p.id = p_project_id;

    IF v_result IS NULL THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;

    RETURN v_result;
END;
$$;

-- =============================================================================================
-- 0308_stage_workspace_access.sql
-- US-006 AC1 · Workspace access control. The stage room/chat was previously gated only at the
-- *project* level (has_project_access) — any project participant could read a stage's chat. This
-- tightens the stage room to the talent actually assigned to that stage plus the client/owner side.
--
--   1. projects.has_stage_access(uuid) — owner/client-business OR active assignee (freelancer or team
--      member) of THAT stage.
--   2. comms.get_or_create_project_channel — guarded so only stage-accessors may open the stage room.
--   3. comms RLS — stage channels (stage_id NOT NULL) resolve access via has_stage_access; whole-
--      project channels (stage_id NULL) keep has_project_access. Applies to channels + messages.
--
-- Runs after 0202 (comms RLS) so these DROP/CREATE policy statements win.
-- =============================================================================================

-- #region 1. has_stage_access — stage-scoped membership
CREATE OR REPLACE FUNCTION projects.has_stage_access(p_stage_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_project uuid;
BEGIN
    SELECT ps.project_id INTO v_project FROM projects.project_stages ps WHERE ps.id = p_stage_id;
    IF v_project IS NULL THEN
        RETURN false;
    END IF;

    -- The paying side (owner / client-business member) reaches every stage room.
    IF projects.can_review_project(v_project) THEN
        RETURN true;
    END IF;

    -- A freelancer holding a live assignment on this stage.
    IF EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
        WHERE sa.project_stage_id = p_stage_id
            AND sa.assignee_type = 'freelancer'
            AND sa.freelancer_profile_id = auth.uid()
            AND sa.status NOT IN ('released', 'cancelled', 'declined')
    ) THEN
        RETURN true;
    END IF;

    -- An active member of a team holding a live assignment on this stage.
    IF EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
        JOIN org.team_members tm ON tm.team_id = sa.team_id
        WHERE sa.project_stage_id = p_stage_id
            AND sa.assignee_type = 'team'
            AND tm.user_id = auth.uid()
            AND tm.status = 'active'
            AND sa.status NOT IN ('released', 'cancelled', 'declined')
    ) THEN
        RETURN true;
    END IF;

    RETURN false;
END;
$$;

-- The teams the CALLER is an active member of that hold a live assignment on a stage of this project,
-- one row per (team, stage). It is the only way a hired team's own members learn their team is on a
-- private engagement: `projects.stage_assignments` is readable by the owner (or on an active public
-- project) alone, while a member can read their own `org.team_members` rows. Nothing is disclosed that
-- the caller cannot already reach — every row names a team they belong to and a stage whose talent
-- room `comms.can_access_scope` already admits them to. "Live" is that gate's definition exactly, so
-- the sidebar's Teams group and the room it links to never disagree; an unanswered invitation is not
-- an assignment, so it never appears here.
CREATE OR REPLACE FUNCTION projects.get_viewer_hired_teams(p_project_id uuid)
RETURNS TABLE (team_id uuid, project_stage_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT sa.team_id, sa.project_stage_id
    FROM projects.stage_assignments sa
    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
    JOIN org.team_members tm ON tm.team_id = sa.team_id
    WHERE ps.project_id = p_project_id
        AND sa.assignee_type = 'team'
        AND sa.status NOT IN ('released', 'cancelled', 'declined')
        AND tm.user_id = auth.uid()
        AND tm.status = 'active'
    ORDER BY ps.sort_order, sa.created_at;
$$;

-- Every seat on this project the CALLER holds, whatever its status: their own, or one held by a team
-- they are an active member of. The board's provider filter reads it for the stages its viewer is
-- onboarded to and applies its one deny-list to `status`, so a person's seat and a team's answer to
-- the same rule. A definer for get_viewer_hired_teams' reason: `stage_assignments` is readable by the
-- owner, review authority or on an active public project alone, so a hired freelancer cannot read
-- their own seat on a private engagement, nor a team member their team's. Every row names the caller
-- or a team they belong to.
CREATE OR REPLACE FUNCTION projects.get_viewer_stage_seats(p_project_id uuid)
RETURNS TABLE (project_stage_id uuid, status text, team_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT sa.project_stage_id, sa.status, NULL::uuid
    FROM projects.stage_assignments sa
    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
    WHERE ps.project_id = p_project_id
        AND sa.assignee_type = 'freelancer'
        AND sa.freelancer_profile_id = auth.uid()
    UNION ALL
    SELECT sa.project_stage_id, sa.status, sa.team_id
    FROM projects.stage_assignments sa
    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
    JOIN org.team_members tm ON tm.team_id = sa.team_id
    WHERE ps.project_id = p_project_id
        AND sa.assignee_type = 'team'
        AND tm.user_id = auth.uid()
        AND tm.status = 'active';
$$;

-- TRUE while the project is still in its protected phase (before the Projective Unlock). Defaults to
-- TRUE for an unknown project id so the filter fails safe (masks) rather than open.
--
-- The ONE protected-phase predicate: the stage-room mask, the DM mask (through
-- projects.fn_dm_engagement_protected, which lifts a cancelled project's DMs once the cooling-off has
-- run, T&S P2b) and the request / invitation / application masks all read it. Only the Unlock ends the phase —
-- `status` is not part of it, because an owner can set `cancelled` at any time and that must not lift
-- the contact filter on the people they were negotiating with (SEC L4 (c)).
CREATE OR REPLACE FUNCTION projects.is_protected_phase(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects
AS $$
    SELECT COALESCE(
        (SELECT handover_unlocked_at IS NULL FROM projects.projects WHERE id = p_project_id),
        true
    );
$$;

-- Every project a given person is party to, for ANY user rather than auth.uid(): the owner, a
-- freelancer or business participant, an active member of the client business (SEC L4 (a) — any of
-- them configures and pays for the engagement, so any of them is a counterparty, not only its owner),
-- a live stage assignee (in person or through an active team),
-- an open or accepted invitee, and an open or accepted applicant. Read by the DM PII filter, which
-- has to ask the question about the OTHER member of a thread as well as the sender. Internal — no
-- client grant (00002510).
CREATE OR REPLACE FUNCTION projects.fn_engaged_projects(p_user_id uuid)
RETURNS TABLE (project_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org
AS $$
    SELECT p.id FROM projects.projects p WHERE p.owner_user_id = p_user_id OR p.client_user_id = p_user_id
    UNION
    SELECT pp.project_id FROM projects.project_participants pp
     WHERE pp.profile_type = 'freelancer' AND pp.profile_id = p_user_id
    UNION
    SELECT pp.project_id FROM projects.project_participants pp
      JOIN org.business_profiles bp ON bp.id = pp.profile_id
     WHERE pp.profile_type = 'business' AND bp.owner_user_id = p_user_id
    UNION
    SELECT pp.project_id FROM projects.project_participants pp
      JOIN org.business_members bm ON bm.business_id = pp.profile_id
     WHERE pp.profile_type = 'business' AND bm.user_id = p_user_id AND bm.status = 'active'
    UNION
    SELECT p.id FROM projects.projects p
      JOIN org.business_profiles bp ON bp.id = p.client_business_id
     WHERE bp.owner_user_id = p_user_id
    UNION
    SELECT p.id FROM projects.projects p
      JOIN org.business_members bm ON bm.business_id = p.client_business_id
     WHERE bm.user_id = p_user_id AND bm.status = 'active'
    UNION
    SELECT ps.project_id FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
     WHERE sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_user_id
       AND sa.status NOT IN ('declined', 'cancelled', 'released')
    UNION
    SELECT ps.project_id FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
      JOIN org.team_members tm ON tm.team_id = sa.team_id
     WHERE sa.assignee_type = 'team' AND tm.user_id = p_user_id AND tm.status = 'active'
       AND sa.status NOT IN ('declined', 'cancelled', 'released')
    UNION
    SELECT i.project_id FROM projects.project_invitations i
     WHERE i.target_user_id = p_user_id AND i.status IN ('pending', 'accepted')
    UNION
    SELECT a.project_id FROM projects.project_applications a
     WHERE a.applicant_user_id = p_user_id AND a.status IN ('pending', 'accepted');
$$;
-- #endregion

-- #region The protected phase's cooling-off (T&S P2b; Decision #340 ruling T1, #622 (B))
-- When an application, an invitation or an engagement ends without the work going ahead, the
-- conversation between its parties stays protected for `protected_cooling_off_days` (30) from the
-- instant it ended, then lifts (PRODUCT_SPEC §Messaging 1). Each instant is read from its own row:
-- an invitation's `declined_at`, `revoked_at` (the inviter withdrew it) or `expires_at`; an
-- application's `decided_at` (rejected or withdrawn); a project's move to `cancelled` in
-- projects.project_status_history. The DM predicate reads these (comms.fn_dm_is_protected, 00001300);
-- a stage room's phase is projects.is_protected_phase, unchanged.

-- The cooling-off, in days: security.platform_params `protected_cooling_off_days` (00005001), 30 when
-- it is missing, not a whole number, or out of 1..9999. Internal.
CREATE OR REPLACE FUNCTION projects.fn_cooling_off_days()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT (p.value #>> '{}')::integer
          FROM security.platform_params p
         WHERE p.key = 'protected_cooling_off_days'
           AND (p.value #>> '{}') ~ '^[1-9][0-9]{0,3}$'
    ), 30);
$$;

-- The projects a person's request on ended without the work going ahead, inside the cooling-off: an
-- invitation to them declined, withdrawn by its inviter (`revoked`) or expired, and an application
-- of theirs rejected or withdrawn. The other side of each is a party to the project
-- (projects.fn_engaged_projects), so comms.fn_dm_cooling_off pairs the two. An accepted request went
-- ahead and is the engagement's own business. Internal: no client grant (00002510).
CREATE OR REPLACE FUNCTION projects.fn_cooling_off_projects(p_user_id uuid)
RETURNS TABLE (project_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT i.project_id
      FROM projects.project_invitations i
     WHERE i.target_user_id = p_user_id
       AND i.status IN ('declined', 'revoked', 'expired')
       AND CASE i.status
               WHEN 'declined' THEN i.declined_at
               WHEN 'revoked' THEN i.revoked_at
               ELSE COALESCE(i.expires_at, i.created_at)
           END > pg_catalog.now() - pg_catalog.make_interval(days => projects.fn_cooling_off_days())
    UNION
    SELECT a.project_id
      FROM projects.project_applications a
     WHERE a.applicant_user_id = p_user_id
       AND a.status IN ('rejected'::projects.application_status, 'withdrawn'::projects.application_status)
       AND a.decided_at > pg_catalog.now() - pg_catalog.make_interval(days => projects.fn_cooling_off_days());
$$;

-- Is a project still a protected engagement for its parties' direct messages? Its protected phase
-- (projects.is_protected_phase: only the Unlock ends it), except that a cancelled project lifts once
-- the cooling-off has run from its cancellation. This replaces Wave 0's indefinite hold on a cancelled
-- project (SEC L4 (c)) with ruling T1's window. The instant is the project's last move to `cancelled`
-- in projects.project_status_history (every path lands it through projects.set_project_status); a
-- cancelled project with no such row stays protected, so a missing instant fails toward masking.
-- Internal.
CREATE OR REPLACE FUNCTION projects.fn_dm_engagement_protected(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT projects.is_protected_phase(p_project_id)
       AND NOT COALESCE((
           SELECT p.status = 'cancelled'::public.project_status
                  AND (SELECT pg_catalog.max(h.created_at)
                         FROM projects.project_status_history h
                        WHERE h.project_id = p.id AND h.to_status = 'cancelled'::public.project_status)
                      <= pg_catalog.now() - pg_catalog.make_interval(days => projects.fn_cooling_off_days())
             FROM projects.projects p
            WHERE p.id = p_project_id
       ), false);
$$;

-- BEFORE INSERT OR UPDATE on projects.project_applications and projects.project_invitations
-- (00001895): the instant a request was answered, read by projects.fn_cooling_off_projects. An
-- application's `decided_at` is set when it leaves `pending` and cleared if it returns there; an
-- invitation's `revoked_at` when its inviter withdraws it (`revoked`). A row inserted already decided
-- keeps a supplied instant, else its `updated_at` (an application) or `created_at` (an invitation).
-- A status change always restamps; an edit that leaves the status alone cannot move the instant from
-- a client role, while the platform's own writers may set it. An invitation's `wrong_recipient_at` is
-- the platform's alone. Not a definer, so `current_user` is the writer's.
CREATE OR REPLACE FUNCTION projects.tg_stamp_request_decision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_client boolean := current_user IN ('anon', 'authenticated');
BEGIN
    IF TG_TABLE_NAME = 'project_applications' THEN
        IF NEW.status = 'pending'::projects.application_status THEN
            NEW.decided_at := NULL;
        ELSIF TG_OP = 'INSERT' THEN
            NEW.decided_at := COALESCE(NEW.decided_at, NEW.updated_at, pg_catalog.now());
        ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
            NEW.decided_at := pg_catalog.now();
        ELSIF v_client OR NEW.decided_at IS NULL THEN
            NEW.decided_at := OLD.decided_at;
        END IF;
    ELSE
        IF NEW.status <> 'revoked' THEN
            NEW.revoked_at := NULL;
        ELSIF TG_OP = 'INSERT' THEN
            NEW.revoked_at := COALESCE(NEW.revoked_at, NEW.created_at, pg_catalog.now());
        ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
            NEW.revoked_at := pg_catalog.now();
        ELSIF v_client OR NEW.revoked_at IS NULL THEN
            NEW.revoked_at := OLD.revoked_at;
        END IF;
        -- A wrong-recipient report is the addressee's, written only by projects.act_on_invitation_mail
        -- (PJ-17, Decision #753): a client role can neither file nor clear one.
        IF v_client THEN
            NEW.wrong_recipient_at := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.wrong_recipient_at END;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region 4. A stage's display status (PM-S3; PRODUCT_MANAGEMENT §3.4)
-- What a stage says it is, read from its work rather than stored (audit X19, DL S3). The stored
-- `project_stages.status` is the money doors' settlement record alone (projects.fn_guard_stage_status),
-- so every surface that shows a stage's status shows this instead.
--
-- The rule, pure. A terminal settlement wins: `paid` reads completed and `cancelled` reads cancelled.
-- Else an open dispute on one of the stage's escrows reads disputed. Else the stage reads the
-- least-advanced meaningful state of its children (PRODUCT_MANAGEMENT §3.4): completed when every child
-- is terminal and at least one completed; in_progress when any is in progress or in review; then claimed, ready (`todo`) and backlog; and draft when
-- there is no child, or every child was cancelled. `blocked` is set on an unsettled stage while the
-- hold on a child still standing was refused (`needs_funding`, Decision #165). The reserved stored values (`submitted`, `approved`, `revisions`) have no writer, and read from
-- the children like any unsettled stage. `p_children` and `p_unfunded` pair by position.
--
-- Mirrored in TypeScript by deriveStageDisplayStatus (packages/types/projects/stage-status.ts; Decision
-- #338, ruling P5 (e)): supabase/probes/stage_display_status.sql runs one truth table through this
-- function, and stage-status.test.ts runs the same rows through the mirror. Internal: no client grant.
CREATE OR REPLACE FUNCTION projects.fn_stage_display_status(
    p_settlement public.stage_status,
    p_children public.ticket_status[],
    p_unfunded boolean[],
    p_disputed boolean,
    OUT display_status text,
    OUT blocked boolean
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT
        CASE
            WHEN p_settlement = 'paid'::public.stage_status THEN 'completed'
            WHEN p_settlement = 'cancelled'::public.stage_status THEN 'cancelled'
            WHEN COALESCE(p_disputed, false) THEN 'disputed'
            WHEN pg_catalog.count(c.status) > 0
                 AND pg_catalog.bool_and(c.status IN ('completed'::public.ticket_status,
                                                      'cancelled'::public.ticket_status))
                 AND pg_catalog.bool_or(c.status = 'completed'::public.ticket_status) THEN 'completed'
            WHEN pg_catalog.bool_or(c.status IN ('in_progress'::public.ticket_status,
                                                 'in_review'::public.ticket_status)) THEN 'in_progress'
            WHEN pg_catalog.bool_or(c.status = 'claimed'::public.ticket_status) THEN 'claimed'
            WHEN pg_catalog.bool_or(c.status = 'todo'::public.ticket_status) THEN 'ready'
            WHEN pg_catalog.bool_or(c.status = 'backlog'::public.ticket_status) THEN 'backlog'
            ELSE 'draft'
        END,
        COALESCE(p_settlement NOT IN ('paid'::public.stage_status, 'cancelled'::public.stage_status), true)
            AND COALESCE(pg_catalog.bool_or(
                c.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)
                AND COALESCE(c.unfunded, false)
            ), false)
      -- Unqualified: multi-argument unnest is FROM-clause syntax, not a pg_catalog function.
      FROM unnest(COALESCE(p_children, '{}'), COALESCE(p_unfunded, '{}')) AS c (status, unfunded);
$$;

-- The display status of every stage of the given projects that the caller can read (PM-S3): what the
-- board, the lane, the timeline, the overview, the feed and the submissions tree show for a stage. A
-- definer, because a stage's children reach past what the caller may read: tickets their policies hide,
-- the escrows that say a ticket passed through (`finance`, which no client role may read), and the
-- disputes on those escrows. It discloses nothing per child, only one word, one flag and whether a
-- revision round is open, and only for stages the caller can already read: the stages SELECT policies,
-- restated (the owner, the configuring side, a participant, or anyone on an active public project).
--
-- A stage's children are the tickets on it now, plus the tickets that passed through it: an escrow of
-- theirs for this stage was released, and they stand elsewhere now, so they count as completed here.
-- `revisions_open` is the lane's "revision requested" signal: a revision round on the stage awaiting
-- payment or being worked (Decision #167).
CREATE OR REPLACE FUNCTION projects.get_stage_display_statuses(p_project_ids uuid[])
RETURNS TABLE (project_id uuid, stage_id uuid, display_status text, blocked boolean, revisions_open boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT ps.project_id, ps.id, d.display_status, d.blocked,
           EXISTS (SELECT 1 FROM projects.stage_revision_requests r
                    WHERE r.project_stage_id = ps.id AND r.status IN ('awaiting_payment', 'open'))
      FROM projects.project_stages ps
      JOIN projects.projects p ON p.id = ps.project_id
      CROSS JOIN LATERAL (
          SELECT COALESCE(pg_catalog.array_agg(c.status ORDER BY c.ticket_id), '{}') AS statuses,
                 COALESCE(pg_catalog.array_agg(c.unfunded ORDER BY c.ticket_id), '{}') AS unfunded
            FROM (
                SELECT t.id AS ticket_id, t.status,
                       t.payment_status = 'needs_funding'::public.payment_status AS unfunded
                  FROM projects.tickets t
                 WHERE t.current_stage_id = ps.id
                   -- A deleted ticket is archived (PM-WP4b): it is no longer the stage's work.
                   AND t.archived_at IS NULL
                UNION
                SELECT t.id, 'completed'::public.ticket_status, false
                  FROM finance.escrows e
                  JOIN projects.tickets t ON t.id = e.ticket_id
                 WHERE e.project_stage_id = ps.id
                   AND e.status = 'released'
                   AND t.current_stage_id IS DISTINCT FROM ps.id
            ) c
      ) ch
      CROSS JOIN LATERAL projects.fn_stage_display_status(
          ps.status, ch.statuses, ch.unfunded,
          EXISTS (SELECT 1 FROM finance.escrows e
                    JOIN finance.disputes x ON x.escrow_id = e.id
                   WHERE e.project_stage_id = ps.id
                     AND x.status IN ('open'::public.dispute_status, 'awaiting_response'::public.dispute_status,
                                      'under_review'::public.dispute_status))
      ) d
     WHERE ps.project_id = ANY (p_project_ids)
       AND (
           p.owner_user_id = auth.uid()
           OR (p.status = 'active'::public.project_status AND p.visibility = 'public'::public.visibility)
           OR projects.can_edit_project_details(p.id)
           OR projects.has_project_access(p.id)
       );
$$;
-- #endregion
