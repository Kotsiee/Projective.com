-- =============================================================================================
-- Probe: linked projects — a standalone project born linked to a pipeline and one of its tickets
-- (Decision #678).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/linked_projects.sql
--
-- What it proves:
--   1. the link's internals are no client's to call, and the pipeline list is the signed-in caller's;
--   2. a Task, a One-off and a Pipeline are each created from a ticket, linked to it and its pipeline,
--      and the ticket's history records "created a linked project" by id and shape, never by title;
--   3. the standard create links to a pipeline alone, and leaves no ticket history;
--   4. who may link: only the pipeline's reviewer. A stranger, a freelancer on the pipeline and a
--      reviewer naming another person's pipeline (another organisation) are refused, as are a ticket
--      of another pipeline, a non-pipeline source, an ended pipeline, an archived ticket, and a ticket
--      with no pipeline;
--   5. roster isolation both ways: the pipeline's freelancer cannot read the linked project, and the
--      linked project's freelancer cannot read the pipeline or its tickets;
--   6. no client role writes or re-points the provenance;
--   7. archiving the source ticket leaves the linked project intact (pointer and all), a deleted
--      ticket takes only its pointer, and a pipeline pointer cleared takes the ticket pointer with it;
--   8. get_linkable_pipelines lists the caller's own running pipelines and nothing else.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …`.
-- =============================================================================================

BEGIN;

-- The create door is the service role's (T&S SN4, #621 (C)): this shim calls it for auth.uid(), as the
-- project service does.
CREATE FUNCTION pg_temp.create_project(payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := projects.create_project(auth.uid(), payload);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.create_project(payload jsonb) TO PUBLIC;

-- #region 0. Helpers and fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', p_label; END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text) TO PUBLIC;

CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', p_user, true);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.act(text) TO PUBLIC;

-- Runs p_sql as p_user under the `authenticated` role and expects it to fail with p_state (and, when
-- given, a message LIKE p_like); the role is put back either way.
CREATE FUNCTION pg_temp.refused(p_user text, p_sql text, p_state text, p_label text, p_like text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        PERFORM pg_temp.act(p_user);
        EXECUTE p_sql;
        RAISE EXCEPTION 'FAIL % — the statement succeeded', p_label;
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
        IF p_state IS NOT NULL AND SQLSTATE <> p_state THEN
            RAISE EXCEPTION 'FAIL % — expected %, got % %', p_label, p_state, SQLSTATE, SQLERRM;
        END IF;
        IF p_like IS NOT NULL AND SQLERRM NOT LIKE p_like THEN
            RAISE EXCEPTION 'FAIL % — unexpected message: %', p_label, SQLERRM;
        END IF;
        RAISE NOTICE 'PASS %', p_label;
    END;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.refused(text, text, text, text, text) TO PUBLIC;

-- A link payload as the project service sends it.
CREATE FUNCTION pg_temp.linked(p_title text, p_format text, p_structure text, p_project text, p_ticket text)
RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_strip_nulls(jsonb_build_object(
        'title', p_title, 'format', p_format, 'structure_variation', p_structure,
        'source_project_id', p_project, 'source_ticket_id', p_ticket));
$$;
GRANT EXECUTE ON FUNCTION pg_temp.linked(text, text, text, text, text) TO PUBLIC;

-- Three people who share nothing: a client (adult, owns a project, no seller profile), a freelancer and
-- a stranger (a second freelancer). The client's pipeline has three tickets (one archived) and the
-- freelancer as a participant; the stranger has a pipeline of their own; the client also has a one-off.
DO $$
DECLARE
    v_client uuid;
    v_freelancer uuid;
    v_stranger uuid;
    v_pipeline uuid;
    v_stage uuid;
    v_other uuid;
    v_other_stage uuid;
    v_one_off uuid;
    v_ticket uuid;
BEGIN
    SELECT u.user_id INTO STRICT v_client
      FROM org.users_public u
     WHERE EXISTS (SELECT 1 FROM projects.projects p WHERE p.owner_user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.freelancer_profiles f WHERE f.user_id = u.user_id)
       AND NOT COALESCE(org.fn_is_minor(u.user_id), false)
     ORDER BY u.user_id LIMIT 1;
    SELECT f.user_id INTO STRICT v_freelancer
      FROM org.freelancer_profiles f
     WHERE f.user_id <> v_client AND NOT COALESCE(org.fn_is_minor(f.user_id), false)
     ORDER BY f.user_id LIMIT 1;
    -- The stranger is a freelancer too: section 5 seats them on the linked project, and a freelancer
    -- participant's access is read through org.freelancer_profiles (projects.has_project_access).
    SELECT f.user_id INTO STRICT v_stranger
      FROM org.freelancer_profiles f
     WHERE f.user_id NOT IN (v_client, v_freelancer) AND NOT COALESCE(org.fn_is_minor(f.user_id), false)
     ORDER BY f.user_id DESC LIMIT 1;

    PERFORM pg_temp.act(v_client::text);
    v_pipeline := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: source pipeline', 'format', 'pipeline', 'structure_variation', 'standard')) ->> 'id')::uuid;
    v_one_off := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: not a pipeline', 'format', 'one_off', 'structure_variation', 'one_off')) ->> 'id')::uuid;
    PERFORM pg_temp.act(v_stranger::text);
    v_other := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: a stranger''s pipeline', 'format', 'pipeline', 'structure_variation', 'standard')) ->> 'id')::uuid;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);

    SELECT s.id INTO STRICT v_stage FROM projects.project_stages s WHERE s.project_id = v_pipeline ORDER BY s.sort_order LIMIT 1;
    SELECT s.id INTO STRICT v_other_stage FROM projects.project_stages s WHERE s.project_id = v_other ORDER BY s.sort_order LIMIT 1;

    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
    VALUES (v_pipeline, 'freelancer', v_freelancer, 'member');

    PERFORM set_config('probe.client', v_client::text, true);
    PERFORM set_config('probe.freelancer', v_freelancer::text, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
    PERFORM set_config('probe.pipeline', v_pipeline::text, true);
    PERFORM set_config('probe.one_off', v_one_off::text, true);
    PERFORM set_config('probe.other', v_other::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title, text_description)
    VALUES (v_pipeline, v_stage, 'probe: ask for a logo', 'A logo for the launch.') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.t1', v_ticket::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title)
    VALUES (v_pipeline, v_stage, 'probe: a ticket to delete') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.t2', v_ticket::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title)
    VALUES (v_pipeline, v_stage, 'probe: an archived ticket') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.t3', v_ticket::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title)
    VALUES (v_other, v_other_stage, 'probe: another pipeline''s ticket') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.tq', v_ticket::text, true);
    -- An archived ticket: terminal, stamped (ck_tickets_archived_terminal).
    UPDATE projects.tickets SET status = 'cancelled', archived_at = now()
     WHERE id = current_setting('probe.t3')::uuid;
    RAISE NOTICE 'fixture client=% freelancer=% stranger=% pipeline=%', v_client, v_freelancer, v_stranger, v_pipeline;
END $$;
-- #endregion

-- #region 1. Grants
SELECT pg_temp.ok(
    NOT has_function_privilege('authenticated', 'projects.fn_assert_link_source(uuid,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'projects.fn_assert_link_source(uuid,uuid)', 'EXECUTE'),
    '1 fn_assert_link_source is internal: no client executes it');
SELECT pg_temp.ok(
    NOT has_function_privilege('authenticated', 'projects.fn_projects_provenance()', 'EXECUTE'),
    '1 the provenance trigger function is internal');
SELECT pg_temp.ok(
    has_function_privilege('authenticated', 'projects.get_linkable_pipelines()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'projects.get_linkable_pipelines()', 'EXECUTE'),
    '1 get_linkable_pipelines: signed-in callers only');
SELECT pg_temp.ok(
    NOT has_column_privilege('authenticated', 'projects.projects', 'source_project_id', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'projects.projects', 'source_ticket_id', 'UPDATE'),
    '1 no client UPDATE grant on either provenance column');
-- #endregion

-- #region 2. Created from a ticket: Task, One-off, Pipeline
DO $$
DECLARE
    v_ids uuid[] := '{}';
    v_id uuid;
    r record;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.client'));
    FOR r IN SELECT * FROM (VALUES
        ('probe: a task from a ticket', 'one_off', 'single_task'),
        ('probe: a one-off from a ticket', 'one_off', 'one_off'),
        ('probe: a pipeline from a ticket', 'pipeline', 'standard')
    ) AS x (title, fmt, struct) LOOP
        v_id := (pg_temp.create_project(pg_temp.linked(r.title, r.fmt, r.struct,
            current_setting('probe.pipeline'), current_setting('probe.t1'))) ->> 'id')::uuid;
        v_ids := v_ids || v_id;
        PERFORM pg_temp.ok(EXISTS (
            SELECT 1 FROM projects.projects p
             WHERE p.id = v_id
               AND p.source_project_id = current_setting('probe.pipeline')::uuid
               AND p.source_ticket_id = current_setting('probe.t1')::uuid
               AND p.format::text = r.fmt AND p.structure_variation::text = r.struct
               AND p.status = 'draft' AND p.owner_user_id = current_setting('probe.client')::uuid),
            format('2 %s: born a %s/%s draft, linked to the pipeline and the ticket', r.title, r.fmt, r.struct));
        -- A peer: its own stage and its own rooms, none on the pipeline.
        PERFORM pg_temp.ok(
            EXISTS (SELECT 1 FROM projects.project_stages s WHERE s.project_id = v_id)
            AND NOT EXISTS (SELECT 1 FROM projects.project_stages s
                             WHERE s.project_id = current_setting('probe.pipeline')::uuid
                               AND s.name ILIKE 'probe: %from a ticket%'),
            format('2 %s: its own stage, and no stage added to the pipeline', r.title));
    END LOOP;
    PERFORM set_config('probe.linked', array_to_string(v_ids, ','), true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);

    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.ticket_history h
         WHERE h.ticket_id = current_setting('probe.t1')::uuid
           AND h.action_type = 'spawned_project'
           AND h.actor_id = current_setting('probe.client')::uuid
           AND (h.changes ->> 'project_id')::uuid = ANY (v_ids)) = 3,
        '2 the ticket''s history has one spawned_project row per linked project, by its creator');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM projects.ticket_history h
         WHERE h.ticket_id = current_setting('probe.t1')::uuid
           AND h.action_type = 'spawned_project'
           AND (h.changes ? 'title' OR h.changes::text ILIKE '%from a ticket%')),
        '2 the history row names the project by id and shape, never by title');
END $$;
-- #endregion

-- #region 3. Standard create, linked to the pipeline alone
DO $$
DECLARE
    v_id uuid;
    v_before integer;
BEGIN
    SELECT count(*) INTO v_before FROM projects.ticket_history h WHERE h.action_type = 'spawned_project';
    PERFORM pg_temp.act(current_setting('probe.client'));
    v_id := (pg_temp.create_project(pg_temp.linked('probe: linked at project level', 'one_off', 'one_off',
        current_setting('probe.pipeline'), NULL)) ->> 'id')::uuid;
    PERFORM set_config('probe.project_level', v_id::text, true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM projects.projects p
         WHERE p.id = v_id AND p.source_project_id = current_setting('probe.pipeline')::uuid
           AND p.source_ticket_id IS NULL),
        '3 a project linked at project level names the pipeline and no ticket');
    PERFORM pg_temp.ok(
        (SELECT count(*) FROM projects.ticket_history h WHERE h.action_type = 'spawned_project') = v_before,
        '3 a project-level link writes no ticket history');
    PERFORM pg_temp.act(current_setting('probe.client'));
    v_id := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: not linked', 'format', 'one_off', 'structure_variation', 'one_off')) ->> 'id')::uuid;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM projects.projects p WHERE p.id = v_id
           AND p.source_project_id IS NULL AND p.source_ticket_id IS NULL),
        '3 an ordinary create is linked to nothing');
END $$;
-- #endregion

-- #region 4. Who may link, and to what
SELECT pg_temp.refused(current_setting('probe.stranger'),
    format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
        'probe: a stranger links', 'one_off', 'one_off', current_setting('probe.pipeline'), current_setting('probe.t1')),
    '42501', '4 a stranger cannot link to the client''s pipeline', '%pipeline you manage%');
SELECT pg_temp.refused(current_setting('probe.freelancer'),
    format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
        'probe: the pipeline''s freelancer links', 'one_off', 'single_task', current_setting('probe.pipeline'), NULL),
    '42501', '4 a freelancer on the pipeline cannot link to it (review authority only)', '%pipeline you manage%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
        'probe: across organisations', 'one_off', 'one_off', current_setting('probe.other'), current_setting('probe.tq')),
    '42501', '4 a reviewer cannot link to another person''s pipeline (cross-organisation)', '%pipeline you manage%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
        'probe: a foreign ticket', 'one_off', 'one_off', current_setting('probe.pipeline'), current_setting('probe.tq')),
    '23514', '4 a ticket of another pipeline is refused', '%not part of this pipeline%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
        'probe: a one-off source', 'one_off', 'one_off', current_setting('probe.one_off'), NULL),
    '23514', '4 only a pipeline can be a source', '%Only a pipeline%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
        'probe: an archived ticket', 'one_off', 'one_off', current_setting('probe.pipeline'), current_setting('probe.t3')),
    '23514', '4 an archived ticket is refused', '%archived%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
        'probe: a ticket alone', 'one_off', 'one_off', NULL, current_setting('probe.t1')),
    '23514', '4 a ticket with no pipeline is refused', '%pipeline this ticket belongs to%');
DO $$
BEGIN
    -- An ended pipeline (cancelled here; archived is refused by the same branch).
    UPDATE projects.projects SET status = 'cancelled' WHERE id = current_setting('probe.other')::uuid;
    UPDATE projects.projects SET owner_user_id = current_setting('probe.client')::uuid
     WHERE id = current_setting('probe.other')::uuid;
    PERFORM pg_temp.refused(current_setting('probe.client'),
        format('SELECT pg_temp.create_project(pg_temp.linked(%L, %L, %L, %L, %L))',
            'probe: an ended pipeline', 'one_off', 'one_off', current_setting('probe.other'), NULL),
        '23514', '4 a cancelled pipeline cannot take new links', '%has ended%');
    UPDATE projects.projects SET owner_user_id = current_setting('probe.stranger')::uuid, status = 'draft'
     WHERE id = current_setting('probe.other')::uuid;
END $$;
-- #endregion

-- #region 5. Roster isolation, both ways
DO $$
DECLARE
    v_child uuid := split_part(current_setting('probe.linked'), ',', 2)::uuid;
    v_seen integer;
BEGIN
    -- The stranger joins the LINKED project only.
    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
    VALUES (v_child, 'freelancer', current_setting('probe.stranger')::uuid, 'member');

    PERFORM pg_temp.act(current_setting('probe.freelancer'));
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_seen FROM projects.projects p WHERE p.id = current_setting('probe.pipeline')::uuid;
    PERFORM pg_temp.ok(v_seen = 1, '5 the pipeline''s freelancer reads the pipeline');
    SELECT count(*) INTO v_seen FROM projects.projects p
     WHERE p.source_project_id = current_setting('probe.pipeline')::uuid;
    PERFORM pg_temp.ok(v_seen = 0, '5 the pipeline''s freelancer reads none of its linked projects');
    PERFORM pg_temp.ok(NOT projects.has_project_access(v_child),
        '5 access to the pipeline grants no access to a linked project');
    RESET ROLE;

    PERFORM pg_temp.act(current_setting('probe.stranger'));
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_seen FROM projects.projects p WHERE p.id = v_child;
    PERFORM pg_temp.ok(v_seen = 1, '5 the linked project''s freelancer reads the linked project');
    SELECT count(*) INTO v_seen FROM projects.projects p WHERE p.id = current_setting('probe.pipeline')::uuid;
    PERFORM pg_temp.ok(v_seen = 0, '5 the linked project''s freelancer cannot read the pipeline');
    SELECT count(*) INTO v_seen FROM projects.tickets t WHERE t.id = current_setting('probe.t1')::uuid;
    PERFORM pg_temp.ok(v_seen = 0, '5 ... nor the ticket it was spun off from');
    PERFORM pg_temp.ok(NOT projects.has_project_access(current_setting('probe.pipeline')::uuid),
        '5 access to a linked project grants no access to the pipeline');
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;
-- #endregion

-- #region 6. No client writes the provenance
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SET LOCAL ROLE authenticated; UPDATE projects.projects SET source_project_id = NULL WHERE id = %L',
        split_part(current_setting('probe.linked'), ',', 1)),
    '42501', '6 the owner cannot clear the link');
RESET ROLE;
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SET LOCAL ROLE authenticated; UPDATE projects.projects SET source_project_id = %L WHERE id = %L',
        current_setting('probe.other'), current_setting('probe.project_level')),
    '42501', '6 the owner cannot re-point the link at another pipeline');
RESET ROLE;
DO $$
BEGIN
    -- Even past the column grant, the derived guard refuses a client-role write.
    PERFORM pg_temp.act(current_setting('probe.client'));
    PERFORM set_config('projective.client_write', 'on', true);
    BEGIN
        UPDATE projects.projects SET source_ticket_id = NULL
         WHERE id = split_part(current_setting('probe.linked'), ',', 1)::uuid;
        RAISE EXCEPTION 'FAIL 6 a client-marked write cleared the ticket pointer';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 6 trg_projects_derived refuses a client-marked provenance write';
    END;
    PERFORM set_config('projective.client_write', '', true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;
-- #endregion

-- #region 7. Archival and deletion on the source side
DO $$
DECLARE
    v_first uuid := split_part(current_setting('probe.linked'), ',', 1)::uuid;
    v_from_t2 uuid;
BEGIN
    -- Archive the source ticket (its soft delete): the linked projects stand, pointer and all.
    UPDATE projects.tickets SET status = 'cancelled', archived_at = now()
     WHERE id = current_setting('probe.t1')::uuid;
    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.projects p
         WHERE p.source_ticket_id = current_setting('probe.t1')::uuid AND p.status = 'draft') = 3,
        '7 archiving the source ticket leaves every linked project intact and linked');

    -- A pristine ticket hard-deleted: only the pointer goes.
    PERFORM pg_temp.act(current_setting('probe.client'));
    v_from_t2 := (pg_temp.create_project(pg_temp.linked('probe: from a ticket to delete', 'one_off', 'single_task',
        current_setting('probe.pipeline'), current_setting('probe.t2'))) ->> 'id')::uuid;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    DELETE FROM projects.ticket_history WHERE ticket_id = current_setting('probe.t2')::uuid;
    DELETE FROM projects.tickets WHERE id = current_setting('probe.t2')::uuid;
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM projects.projects p
         WHERE p.id = v_from_t2 AND p.source_ticket_id IS NULL
           AND p.source_project_id = current_setting('probe.pipeline')::uuid AND p.status = 'draft'),
        '7 a deleted ticket takes only its pointer; the project keeps its pipeline link');

    -- The pipeline pointer cleared (what its FK does if the pipeline row ever goes): the ticket pointer
    -- goes with it, so the CHECK holds and the project stands.
    UPDATE projects.projects SET source_project_id = NULL WHERE id = v_first;
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM projects.projects p
         WHERE p.id = v_first AND p.source_project_id IS NULL AND p.source_ticket_id IS NULL),
        '7 a cleared pipeline pointer clears the ticket pointer with it (trg_projects_provenance)');
    BEGIN
        UPDATE projects.projects SET source_ticket_id = current_setting('probe.t1')::uuid WHERE id = v_first;
        RAISE EXCEPTION 'FAIL 7 a ticket pointer was stored with no pipeline';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS 7 a ticket pointer without its pipeline is refused (ck_projects_source_ticket_project)';
    END;
    BEGIN
        UPDATE projects.projects SET source_project_id = id WHERE id = v_first;
        RAISE EXCEPTION 'FAIL 7 a project was made its own source';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS 7 a project is never its own source (ck_projects_source_not_self)';
    END;
END $$;
-- #endregion

-- #region 8. The pipeline list
DO $$
DECLARE
    v_ids uuid[];
BEGIN
    PERFORM pg_temp.act(current_setting('probe.client'));
    SET LOCAL ROLE authenticated;
    SELECT array_agg(l.id) INTO v_ids FROM projects.get_linkable_pipelines() l;
    RESET ROLE;
    PERFORM pg_temp.ok(current_setting('probe.pipeline')::uuid = ANY (v_ids),
        '8 the client''s running pipeline is listed');
    PERFORM pg_temp.ok(NOT (current_setting('probe.other')::uuid = ANY (v_ids))
        AND NOT (current_setting('probe.one_off')::uuid = ANY (v_ids)),
        '8 a stranger''s pipeline and the client''s one-off are not');

    PERFORM pg_temp.act(current_setting('probe.freelancer'));
    SET LOCAL ROLE authenticated;
    SELECT array_agg(l.id) INTO v_ids FROM projects.get_linkable_pipelines() l;
    RESET ROLE;
    PERFORM pg_temp.ok(v_ids IS NULL OR NOT (current_setting('probe.pipeline')::uuid = ANY (v_ids)),
        '8 a freelancer on the pipeline is not offered it');

    UPDATE projects.projects SET status = 'archived', archived_at = now()
     WHERE id = current_setting('probe.pipeline')::uuid;
    PERFORM pg_temp.act(current_setting('probe.client'));
    SET LOCAL ROLE authenticated;
    SELECT array_agg(l.id) INTO v_ids FROM projects.get_linkable_pipelines() l;
    RESET ROLE;
    PERFORM pg_temp.ok(v_ids IS NULL OR NOT (current_setting('probe.pipeline')::uuid = ANY (v_ids)),
        '8 an archived pipeline drops out of the list');
    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.projects p
         WHERE p.source_project_id = current_setting('probe.pipeline')::uuid AND p.status = 'draft') >= 3,
        '8 archiving the pipeline cancels none of its linked projects');
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;
-- #endregion

ROLLBACK;
