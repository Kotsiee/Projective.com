-- =============================================================================================
-- Probe: duplicating and deleting a project (Decision #779).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/project_duplicate_delete.sql
--
-- What is asserted: a personal project with worked tickets, history and a message reads deletable;
-- its duplicate is an unpublished draft owned by the caller, with every stage, scope and price and no
-- ticket; the delete refuses a mistyped name (22023) and anyone but the owner (42501), then removes
-- the project, its tickets, stages, channels and messages while the files stay; a hired project
-- reads not deletable and its delete is refused 55000. A clean run prints only PASS notices; the first
-- failed check raises `FAIL …`. Fixtures are discovered from the seed (npm run db:reset).
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
-- O owns a new personal project with two stages (the second waits on the first), a ticket that was
-- worked (history), a message in its Discussion and a reference file. H is an active hired project,
-- C its client and F its seated freelancer.
DO $$
DECLARE
    v_owner uuid;
    v_out jsonb;
    v_project uuid;
    v_first uuid;
    v_second uuid;
    v_ticket uuid;
    v_channel uuid;
    v_file uuid;
    h record;
BEGIN
    SELECT p.owner_user_id INTO v_owner
      FROM projects.projects p
     WHERE p.client_business_id IS NULL AND p.owner_team_id IS NULL AND p.client_user_id IS NULL
     ORDER BY p.created_at LIMIT 1;
    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a personally owned project (npm run db:reset)';
    END IF;
    PERFORM set_config('probe.owner', v_owner::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_out := projects.fn_create_project(jsonb_build_object(
        'title', 'Probe personal plan', 'format', 'pipeline', 'currency', 'GBP', 'is_personal', true,
        'stages', jsonb_build_array(
            jsonb_build_object('name', 'Probe first', 'description_text', 'First scope',
                               'description', '{"html": "<p>First scope</p>"}'::jsonb),
            jsonb_build_object('name', 'Probe second', 'description_text', 'Second scope',
                               'description', '{"html": "<p>Second scope</p>"}'::jsonb,
                               'start_trigger_type', 'dependent_on_stage'))));
    PERFORM set_config('request.jwt.claims', '', true);
    v_project := (v_out ->> 'id')::uuid;
    PERFORM set_config('probe.project', v_project::text, true);
    SELECT id INTO v_first FROM projects.project_stages WHERE project_id = v_project AND name = 'Probe first';
    SELECT id INTO v_second FROM projects.project_stages WHERE project_id = v_project AND name = 'Probe second';
    IF v_second IS NULL OR (SELECT start_dependency_stage_id FROM projects.project_stages WHERE id = v_second) IS DISTINCT FROM v_first THEN
        RAISE EXCEPTION 'FAIL fixture: the second stage does not wait on the first';
    END IF;

    INSERT INTO projects.tickets (project_id, title, status, current_stage_id, text_description, description)
    VALUES (v_project, 'Probe worked ticket', 'todo', v_first, 'Probe ticket', '{"html": "<p>Probe</p>"}'::jsonb)
    RETURNING id INTO v_ticket;
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_status, new_status, changes)
    VALUES (v_ticket, v_owner, 'status_change', 'todo', 'in_progress', '{}'::jsonb);
    PERFORM set_config('probe.ticket', v_ticket::text, true);
    IF NOT projects.fn_ticket_has_history(v_ticket) THEN
        RAISE EXCEPTION 'FAIL fixture: the worked ticket has no history';
    END IF;

    SELECT id INTO v_channel FROM comms.project_channels WHERE project_id = v_project AND stage_id IS NULL LIMIT 1;
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
    VALUES (v_channel, v_owner, 'Probe note to self');

    SELECT a.id INTO v_file FROM files.items a ORDER BY a.created_at LIMIT 1;
    IF v_file IS NOT NULL THEN
        INSERT INTO projects.project_attachments (project_id, attachment_id) VALUES (v_project, v_file);
        PERFORM set_config('probe.file', v_file::text, true);
    END IF;

    SELECT p.id AS project, COALESCE(p.client_user_id, p.owner_user_id) AS client,
           sa.freelancer_profile_id AS freelancer
      INTO h
      FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE sa.assignee_type = 'freelancer' AND sa.status IN ('assigned', 'accepted')
       AND p.status = 'active' AND p.client_user_id IS NULL AND p.client_business_id IS NULL
       AND sa.freelancer_profile_id <> p.owner_user_id
     ORDER BY p.id LIMIT 1;
    IF h.project IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need an active hired project (npm run db:reset)';
    END IF;
    PERFORM set_config('probe.hired', h.project::text, true);
    PERFORM set_config('probe.client', h.client::text, true);
    PERFORM set_config('probe.freelancer', h.freelancer::text, true);
    RAISE NOTICE 'fixture personal=% owner=% hired=%', v_project, v_owner, h.project;
END $$;

CREATE FUNCTION pg_temp.as_user(p_who text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.' || p_who), 'role', 'authenticated')::text, true);
END $$;

CREATE FUNCTION pg_temp.refused(p_who text, p_sql text, p_state text, p_needle text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        PERFORM pg_temp.as_user(p_who);
        SET LOCAL ROLE authenticated;
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        PERFORM set_config('request.jwt.claims', '', true);
        IF SQLSTATE <> p_state OR position(p_needle IN SQLERRM) = 0 THEN
            RAISE EXCEPTION 'FAIL % got [%] %, expected [%] "%": %', p_who, SQLSTATE, SQLERRM, p_state, p_needle, p_sql;
        END IF;
        RAISE NOTICE 'PASS % refused [%] %', p_who, SQLSTATE, SQLERRM;
        RETURN;
    END;
    RESET ROLE;
    RAISE EXCEPTION 'FAIL % was not refused: %', p_who, p_sql;
END $$;

CREATE FUNCTION pg_temp.answer(p_who text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v jsonb;
BEGIN
    PERFORM pg_temp.as_user(p_who);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql INTO v;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN v;
END $$;
-- #endregion

-- #region 1. Deletability
DO $$
DECLARE
    v jsonb;
BEGIN
    v := pg_temp.answer('owner', format('SELECT projects.project_deletability(%L)', current_setting('probe.project')));
    IF (v ->> 'deletable')::boolean IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'FAIL a personal project with worked tickets reads %', v;
    END IF;
    RAISE NOTICE 'PASS a personal project with worked tickets and messages is deletable';

    v := pg_temp.answer('client', format('SELECT projects.project_deletability(%L)', current_setting('probe.hired')));
    IF (v ->> 'deletable')::boolean OR v ->> 'reason' NOT IN ('hires', 'money') THEN
        RAISE EXCEPTION 'FAIL a hired project reads %', v;
    END IF;
    RAISE NOTICE 'PASS a hired project is not deletable (reason %)', v ->> 'reason';
END $$;

SELECT pg_temp.refused('freelancer',
    format('SELECT projects.project_deletability(%L)', current_setting('probe.hired')),
    '42501', 'owner');
SELECT pg_temp.refused('client',
    format('SELECT projects.delete_project(%L, (SELECT title FROM projects.projects WHERE id = %L))',
        current_setting('probe.hired'), current_setting('probe.hired')),
    '55000', 'not deleted');
-- #endregion

-- #region 2. Duplicate
DO $$
DECLARE
    v jsonb;
    c record;
BEGIN
    v := pg_temp.answer('owner', format('SELECT projects.duplicate_project(%L)', current_setting('probe.project')));
    SELECT * INTO c FROM projects.projects WHERE id = (v ->> 'id')::uuid;
    IF c.id IS NULL OR c.status <> 'draft' OR c.visibility = 'public' OR NOT c.is_personal
       OR c.owner_user_id <> current_setting('probe.owner')::uuid OR c.title <> 'Probe personal plan (copy)'
       OR c.slug !~ '^prj-' OR c.source_project_id IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL the copy reads %', to_jsonb(c);
    END IF;
    IF (SELECT count(*) FROM projects.tickets WHERE project_id = c.id) <> 0 THEN
        RAISE EXCEPTION 'FAIL the copy carried tickets';
    END IF;
    IF (SELECT count(*) FROM projects.project_stages WHERE project_id = c.id) <> 2
       OR NOT EXISTS (SELECT 1 FROM projects.project_stages s
                        JOIN projects.project_stages d ON d.id = s.start_dependency_stage_id
                       WHERE s.project_id = c.id AND s.name = 'Probe second' AND d.name = 'Probe first'
                         AND d.project_id = c.id AND s.description_text = 'Second scope') THEN
        RAISE EXCEPTION 'FAIL the copy lost a stage, a scope or a dependency';
    END IF;
    IF (SELECT count(*) FROM comms.project_channels WHERE project_id = c.id) <> 3 THEN
        RAISE EXCEPTION 'FAIL the copy has % channels, expected 3', (SELECT count(*) FROM comms.project_channels WHERE project_id = c.id);
    END IF;
    IF EXISTS (SELECT 1 FROM comms.project_messages m JOIN comms.project_channels ch ON ch.id = m.channel_id WHERE ch.project_id = c.id) THEN
        RAISE EXCEPTION 'FAIL the copy carried messages';
    END IF;
    IF current_setting('probe.file', true) IS NOT NULL AND current_setting('probe.file', true) <> ''
       AND NOT EXISTS (SELECT 1 FROM projects.project_attachments WHERE project_id = c.id) THEN
        RAISE EXCEPTION 'FAIL the copy lost its reference file';
    END IF;
    RAISE NOTICE 'PASS the copy is an unpublished draft of the owner''s with every stage and no work';
END $$;
-- #endregion

-- #region 3. Delete
SELECT pg_temp.refused('owner',
    format('SELECT projects.delete_project(%L, ''Not the name'')', current_setting('probe.project')),
    '22023', 'name');
SELECT pg_temp.refused('freelancer',
    format('SELECT projects.delete_project(%L, ''Probe personal plan'')', current_setting('probe.project')),
    '42501', 'owner');

DO $$
DECLARE
    v jsonb;
    v_project uuid := current_setting('probe.project')::uuid;
BEGIN
    v := pg_temp.answer('owner', format('SELECT projects.delete_project(%L, ''  probe PERSONAL plan '')', v_project));
    IF (v ->> 'deleted')::boolean IS DISTINCT FROM true
       OR EXISTS (SELECT 1 FROM projects.projects WHERE id = v_project)
       OR EXISTS (SELECT 1 FROM projects.tickets WHERE project_id = v_project)
       OR EXISTS (SELECT 1 FROM projects.ticket_history WHERE ticket_id = current_setting('probe.ticket')::uuid)
       OR EXISTS (SELECT 1 FROM projects.project_stages WHERE project_id = v_project)
       OR EXISTS (SELECT 1 FROM comms.project_channels WHERE project_id = v_project) THEN
        RAISE EXCEPTION 'FAIL the delete left rows behind: %', v;
    END IF;
    IF current_setting('probe.file', true) <> ''
       AND NOT EXISTS (SELECT 1 FROM files.items WHERE id = current_setting('probe.file')::uuid) THEN
        RAISE EXCEPTION 'FAIL the delete removed a file from its owner''s library';
    END IF;
    IF COALESCE(current_setting('projects.deleting_project', true), '') <> '' THEN
        RAISE EXCEPTION 'FAIL the deletion flag outlived the door';
    END IF;
    RAISE NOTICE 'PASS the personal project, its work, stages, channels and messages are gone; the file stays';
END $$;
-- #endregion

ROLLBACK;
