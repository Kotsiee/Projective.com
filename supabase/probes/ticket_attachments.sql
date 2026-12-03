-- =============================================================================================
-- Probe: ticket attachments and the two linked-project file flows (Decision #679).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/ticket_attachments.sql
--
-- What it proves:
--   1. grants: the link rows are read-only to clients, the two doors and the read predicate are for
--      signed-in callers, the count trigger is internal, and a client writes a project reference file's
--      key but never its carried marks;
--   2. the client attaches settled files they can read; the count and the history follow, by id and
--      count only; a repeat is a no-op, and so is an empty change by anyone;
--   3. who may attach, and what: a freelancer, a stranger and a signed-out caller are refused, as are a
--      file the client cannot read, an unsettled file, a deleted file, an archived ticket and a 51st file;
--   4. who reads them: the pipeline's freelancer reads the links and the files; a stranger reads
--      neither, not even when the pipeline is a public listing whose tickets they can read; a ticket in
--      a workload-report window hides its files from the team as it hides itself;
--   5. detaching removes the link only: the file stays its owner's and leaves the team's reach;
--   6. no client writes a link row, the stored count or a carried mark, past or around the grants;
--   7. the write batch saves a new ticket and its files in one transaction;
--   8. a linked create carries only the ticked files: the new team reads exactly those, never the
--      ticket or its other files, and the pipeline's team never reads the new project; a carry with no
--      ticket, of a file not on the ticket, of a non-uuid or of more than 10 files is refused; an
--      ordinary reference file opens nothing; a carried file stays with the project after the ticket
--      drops it;
--   9. copy-back: an approved submission's files land on the source ticket as deliverables, readable by
--      the pipeline's team; a second press copies nothing; pending work, a freelancer, a stranger, a
--      one-sided reviewer, an unlinked project and an archived ticket are refused; no escrow moves;
--  10. a pristine ticket deleted takes its links and leaves the files; a purged file takes its links
--      and the count follows; a ticket's file is held at an account erasure.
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
        CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user, ''), true);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.act(text) TO PUBLIC;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT current_setting('probe.' || p_key)::uuid;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.id(text) TO PUBLIC;

-- Runs p_sql as p_user under the `authenticated` role and expects it to fail with p_state (and, when
-- given, a message LIKE p_like); the role and the caller are put back either way.
CREATE FUNCTION pg_temp.refused(p_user text, p_sql text, p_state text, p_label text, p_like text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        PERFORM pg_temp.act(p_user);
        SET LOCAL ROLE authenticated;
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
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.refused(text, text, text, text, text) TO PUBLIC;

-- What p_user sees: the number of rows p_sql returns, run as them under the `authenticated` role.
CREATE FUNCTION pg_temp.seen(p_user text, p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
    PERFORM pg_temp.act(p_user);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT count(*) FROM (%s) q', p_sql) INTO v;
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.seen(text, text) TO PUBLIC;

-- Whether p_user can open a file (files.fn_can_read, the predicate every file read and signed URL asks).
CREATE FUNCTION pg_temp.opens(p_user text, p_file uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v boolean;
BEGIN
    PERFORM pg_temp.act(p_user);
    SET LOCAL ROLE authenticated;
    v := files.fn_can_read(p_file);
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.opens(text, uuid) TO PUBLIC;

-- The client's door, called as p_user under the `authenticated` role.
CREATE FUNCTION pg_temp.change(p_user text, p_ticket uuid, p_attach uuid[], p_detach uuid[] DEFAULT '{}')
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v integer;
BEGIN
    PERFORM pg_temp.act(p_user);
    SET LOCAL ROLE authenticated;
    v := projects.change_ticket_attachments(p_ticket, p_attach, p_detach);
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.change(text, uuid, uuid[], uuid[]) TO PUBLIC;

CREATE FUNCTION pg_temp.copy_back(p_user text, p_submission uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v integer;
BEGIN
    PERFORM pg_temp.act(p_user);
    SET LOCAL ROLE authenticated;
    v := projects.copy_deliverables_to_source(p_submission);
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.copy_back(text, uuid) TO PUBLIC;

CREATE FUNCTION pg_temp.slug() RETURNS text LANGUAGE sql AS $$
    SELECT 'fil-' || translate(substr(md5(gen_random_uuid()::text), 1, 10), '01', '23');
$$;

-- A settled file in p_owner's personal library (where every upload lands).
CREATE FUNCTION pg_temp.file(p_owner uuid, p_name text, p_status text DEFAULT 'uploaded') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type,
                             size_bytes, status)
    VALUES (pg_temp.slug(), p_owner, 'personal', p_owner || '/probe/' || p_name, p_name, p_name, 'application/pdf',
            10, p_status::files.file_status)
    RETURNING id INTO v;
    RETURN v;
END $$;

-- Four people who share nothing: a client (adult, owns a project, no seller profile), the pipeline's
-- freelancer, the linked project's freelancer, and a stranger. The client's pipeline has a working
-- ticket, a pristine one, an archived one and a suspended one; the client's library holds settled files,
-- one still uploading and one deleted; the stranger's holds one the client cannot read.
DO $$
DECLARE
    v_client uuid;
    v_freelancer uuid;
    v_peer uuid;
    v_stranger uuid;
    v_pipeline uuid;
    v_stage uuid;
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
    -- The linked project's freelancer: a participant's access is read through org.freelancer_profiles.
    SELECT f.user_id INTO STRICT v_peer
      FROM org.freelancer_profiles f
     WHERE f.user_id NOT IN (v_client, v_freelancer) AND NOT COALESCE(org.fn_is_minor(f.user_id), false)
     ORDER BY f.user_id DESC LIMIT 1;
    SELECT u.user_id INTO STRICT v_stranger
      FROM org.users_public u
     WHERE u.user_id NOT IN (v_client, v_freelancer, v_peer)
       AND NOT EXISTS (SELECT 1 FROM org.business_members bm WHERE bm.user_id = u.user_id)
     ORDER BY u.user_id DESC LIMIT 1;

    PERFORM pg_temp.act(v_client::text);
    v_pipeline := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: files pipeline', 'format', 'pipeline', 'structure_variation', 'standard')) ->> 'id')::uuid;
    PERFORM pg_temp.act(NULL);
    SELECT s.id INTO STRICT v_stage FROM projects.project_stages s WHERE s.project_id = v_pipeline ORDER BY s.sort_order LIMIT 1;
    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
    VALUES (v_pipeline, 'freelancer', v_freelancer, 'member');

    PERFORM set_config('probe.client', v_client::text, true);
    PERFORM set_config('probe.freelancer', v_freelancer::text, true);
    PERFORM set_config('probe.peer', v_peer::text, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
    PERFORM set_config('probe.pipeline', v_pipeline::text, true);
    PERFORM set_config('probe.stage', v_stage::text, true);

    INSERT INTO projects.tickets (project_id, current_stage_id, title, text_description)
    VALUES (v_pipeline, v_stage, 'probe: the brand brief', 'A logo for the launch.') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.t1', v_ticket::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title)
    VALUES (v_pipeline, v_stage, 'probe: a ticket to delete') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.t2', v_ticket::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title)
    VALUES (v_pipeline, v_stage, 'probe: an archived ticket') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.t3', v_ticket::text, true);
    UPDATE projects.tickets SET status = 'cancelled', archived_at = now() WHERE id = v_ticket;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, text_description)
    VALUES (v_pipeline, v_stage, 'probe: a reported ticket', 'Too much for one stage.') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.t4', v_ticket::text, true);

    PERFORM set_config('probe.c1', pg_temp.file(v_client, 'brief.pdf')::text, true);
    PERFORM set_config('probe.c2', pg_temp.file(v_client, 'moodboard.pdf')::text, true);
    PERFORM set_config('probe.c3', pg_temp.file(v_client, 'fonts.pdf')::text, true);
    PERFORM set_config('probe.c4', pg_temp.file(v_client, 'contract-notes.pdf')::text, true);
    PERFORM set_config('probe.c_pending', pg_temp.file(v_client, 'uploading.pdf', 'pending_upload')::text, true);
    PERFORM set_config('probe.c_deleted', pg_temp.file(v_client, 'binned.pdf')::text, true);
    UPDATE files.items SET deleted_at = now() WHERE id = pg_temp.id('c_deleted');
    PERFORM set_config('probe.f_own', pg_temp.file(v_freelancer, 'my-draft.pdf')::text, true);
    PERFORM set_config('probe.x', pg_temp.file(v_stranger, 'not-yours.pdf')::text, true);
    RAISE NOTICE 'fixture client=% freelancer=% peer=% stranger=% pipeline=%',
        v_client, v_freelancer, v_peer, v_stranger, v_pipeline;
END $$;
-- #endregion

-- #region 1. Grants
SELECT pg_temp.ok(
    has_table_privilege('authenticated', 'projects.ticket_attachments', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'projects.ticket_attachments', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'projects.ticket_attachments', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'projects.ticket_attachments', 'DELETE')
    AND NOT has_table_privilege('anon', 'projects.ticket_attachments', 'SELECT'),
    '1 ticket_attachments: signed-in callers read it under RLS, nobody writes it directly');
SELECT pg_temp.ok(
    (SELECT relrowsecurity FROM pg_class WHERE oid = 'projects.ticket_attachments'::regclass),
    '1 RLS is on for ticket_attachments');
SELECT pg_temp.ok(
    has_function_privilege('authenticated', 'projects.change_ticket_attachments(uuid,uuid[],uuid[])', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'projects.change_ticket_attachments(uuid,uuid[],uuid[])', 'EXECUTE')
    AND has_function_privilege('authenticated', 'projects.copy_deliverables_to_source(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'projects.copy_deliverables_to_source(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'projects.fn_can_read_ticket_files(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'projects.fn_can_read_ticket_files(uuid)', 'EXECUTE'),
    '1 the two doors and the read predicate: signed-in callers only');
SELECT pg_temp.ok(
    NOT has_function_privilege('authenticated', 'projects.fn_ticket_attachment_count()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'projects.fn_ticket_attachment_count()', 'EXECUTE'),
    '1 the count trigger function is internal');
SELECT pg_temp.ok(
    has_column_privilege('authenticated', 'projects.project_attachments', 'attachment_id', 'INSERT')
    AND NOT has_column_privilege('authenticated', 'projects.project_attachments', 'carried_by', 'INSERT')
    AND NOT has_column_privilege('authenticated', 'projects.project_attachments', 'carried_from_ticket_id', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'projects.project_attachments', 'UPDATE')
    AND has_table_privilege('authenticated', 'projects.project_attachments', 'DELETE'),
    '1 a client inserts a project reference file''s key, never its carried marks, and never updates one');
-- #endregion

-- #region 2. The client attaches
DO $$
DECLARE
    v_count integer;
    v_hist integer;
BEGIN
    v_count := pg_temp.change(current_setting('probe.client'), pg_temp.id('t1'),
        ARRAY[pg_temp.id('c1'), pg_temp.id('c2'), pg_temp.id('c3')]);
    PERFORM pg_temp.ok(v_count = 3, '2 three settled files attached; the door returns the ticket''s count');
    PERFORM pg_temp.ok((SELECT attachment_count FROM projects.tickets WHERE id = pg_temp.id('t1')) = 3,
        '2 tickets.attachment_count follows the link rows');
    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.ticket_attachments ta
         WHERE ta.ticket_id = pg_temp.id('t1') AND ta.origin = 'attached'
           AND ta.added_by = pg_temp.id('client') AND ta.source_submission_id IS NULL) = 3,
        '2 each link names its attacher, origin attached, no submission');
    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.ticket_history h
         WHERE h.ticket_id = pg_temp.id('t1') AND h.action_type = 'attachment_added'
           AND h.actor_id = pg_temp.id('client') AND (h.changes ->> 'count')::int = 3
           AND jsonb_array_length(h.changes -> 'file_ids') = 3) = 1,
        '2 one attachment_added history row, by count and ids');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM projects.ticket_history h
         WHERE h.ticket_id = pg_temp.id('t1') AND h.changes::text ILIKE '%.pdf%'),
        '2 the history never names a file');

    SELECT count(*) INTO v_hist FROM projects.ticket_history h WHERE h.ticket_id = pg_temp.id('t1');
    v_count := pg_temp.change(current_setting('probe.client'), pg_temp.id('t1'), ARRAY[pg_temp.id('c1')]);
    PERFORM pg_temp.ok(v_count = 3
        AND (SELECT count(*) FROM projects.ticket_history h WHERE h.ticket_id = pg_temp.id('t1')) = v_hist,
        '2 attaching a file already there is a no-op with no history');
    v_count := pg_temp.change(current_setting('probe.freelancer'), pg_temp.id('t1'), '{}', ARRAY[pg_temp.id('c4')]);
    PERFORM pg_temp.ok(v_count = 3,
        '2 an empty change (a detach of nothing attached) passes for anyone, the ticket''s assignee included');
END $$;
-- #endregion

-- #region 3. Who may attach, and what
SELECT pg_temp.refused(current_setting('probe.freelancer'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t1'), pg_temp.id('f_own')),
    '42501', '3 a freelancer on the pipeline cannot attach (deliverables go through Submissions)', '%Submissions%');
SELECT pg_temp.refused(current_setting('probe.freelancer'),
    format('SELECT projects.change_ticket_attachments(%L, ''{}'', ARRAY[%L]::uuid[])', pg_temp.id('t1'), pg_temp.id('c1')),
    '42501', '3 ... nor detach the client''s files');
SELECT pg_temp.refused(current_setting('probe.stranger'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t1'), pg_temp.id('x')),
    '42501', '3 a stranger cannot attach');
SELECT pg_temp.refused(NULL,
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t1'), pg_temp.id('c4')),
    '28000', '3 a signed-out caller is refused');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t1'), pg_temp.id('x')),
    '23514', '3 a file the client cannot read is refused (attaching would widen it)', '%not yours%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t1'), gen_random_uuid()),
    '23514', '3 a file that does not exist is refused the same way', '%not yours%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t1'), pg_temp.id('c_pending')),
    '23514', '3 a file still uploading is refused', '%still being checked%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t1'), pg_temp.id('c_deleted')),
    '23514', '3 a deleted file is refused');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', pg_temp.id('t3'), pg_temp.id('c4')),
    '55000', '3 an archived ticket keeps its files as they were', '%archived%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.change_ticket_attachments(%L, ARRAY[%L]::uuid[])', gen_random_uuid(), pg_temp.id('c4')),
    'P0002', '3 a ticket that does not exist is refused');
DO $$
DECLARE
    v_many uuid[];
BEGIN
    SELECT array_agg(pg_temp.file(pg_temp.id('client'), 'bulk-' || g || '.pdf')) INTO v_many FROM generate_series(1, 48) g;
    PERFORM set_config('probe.many', array_to_string(v_many, ','), true);
END $$;
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.change_ticket_attachments(%L, %L::uuid[])', pg_temp.id('t1'),
        '{' || current_setting('probe.many') || '}'),
    '23514', '3 a 51st file is refused (a ticket holds up to 50)', '%up to 50%');
SELECT pg_temp.ok((SELECT attachment_count FROM projects.tickets WHERE id = pg_temp.id('t1')) = 3,
    '3 every refusal left the ticket''s files as they were');
-- #endregion

-- #region 4. Who reads them
SELECT pg_temp.ok(pg_temp.seen(current_setting('probe.freelancer'),
    format('SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = %L', pg_temp.id('t1'))) = 3,
    '4 the pipeline''s freelancer reads the ticket''s links');
SELECT pg_temp.ok(pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('c1'))
    AND pg_temp.seen(current_setting('probe.freelancer'),
        format('SELECT 1 FROM files.items WHERE id = %L', pg_temp.id('c1'))) = 1,
    '4 ... and opens the client''s private file through the ticket (files.fn_can_read)');
SELECT pg_temp.ok(NOT pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('c4')),
    '4 ... but not a client file that is on no ticket of theirs');
SELECT pg_temp.ok(pg_temp.seen(current_setting('probe.stranger'),
    format('SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = %L', pg_temp.id('t1'))) = 0
    AND NOT pg_temp.opens(current_setting('probe.stranger'), pg_temp.id('c1')),
    '4 a stranger reads neither the links nor the files');
DO $$
DECLARE
    v_was record;
BEGIN
    -- A public listing opens its tickets to strangers ("View tickets"), never their files.
    SELECT p.status, p.visibility INTO v_was FROM projects.projects p WHERE p.id = pg_temp.id('pipeline');
    UPDATE projects.projects SET status = 'active', visibility = 'public' WHERE id = pg_temp.id('pipeline');
    PERFORM pg_temp.ok(pg_temp.seen(current_setting('probe.stranger'),
        format('SELECT 1 FROM projects.tickets WHERE id = %L', pg_temp.id('t1'))) = 1,
        '4 (a stranger reads a public listing''s ticket)');
    PERFORM pg_temp.ok(pg_temp.seen(current_setting('probe.stranger'),
        format('SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = %L', pg_temp.id('t1'))) = 0
        AND NOT pg_temp.opens(current_setting('probe.stranger'), pg_temp.id('c1')),
        '4 ... but never its files: no public-listing arm');
    UPDATE projects.projects SET status = v_was.status, visibility = v_was.visibility WHERE id = pg_temp.id('pipeline');
END $$;
DO $$
BEGIN
    -- A ticket suspended in a workload-report window hides its files from the team as it hides itself.
    PERFORM pg_temp.change(current_setting('probe.client'), pg_temp.id('t4'), ARRAY[pg_temp.id('c4')]);
    UPDATE projects.tickets SET status = 'reported_hidden', hidden_until = now() + interval '1 day'
     WHERE id = pg_temp.id('t4');
    PERFORM pg_temp.ok(pg_temp.seen(current_setting('probe.freelancer'),
        format('SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = %L', pg_temp.id('t4'))) = 0
        AND NOT pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('c4')),
        '4 a suspended ticket''s files are hidden from the team');
    PERFORM pg_temp.ok(pg_temp.opens(current_setting('probe.client'), pg_temp.id('c4'))
        AND pg_temp.seen(current_setting('probe.client'),
            format('SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = %L', pg_temp.id('t4'))) = 1,
        '4 ... and stay the client''s');
END $$;
-- #endregion

-- #region 5. Detaching removes the link only
DO $$
DECLARE
    v_count integer;
BEGIN
    v_count := pg_temp.change(current_setting('probe.client'), pg_temp.id('t1'), '{}', ARRAY[pg_temp.id('c2')]);
    PERFORM pg_temp.ok(v_count = 2 AND (SELECT attachment_count FROM projects.tickets WHERE id = pg_temp.id('t1')) = 2,
        '5 a detach drops the count');
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM files.items i WHERE i.id = pg_temp.id('c2') AND i.deleted_at IS NULL
           AND i.owner_user_id = pg_temp.id('client')),
        '5 the detached file stays in its owner''s library');
    PERFORM pg_temp.ok(NOT pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('c2')),
        '5 ... and out of the team''s reach');
    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.ticket_history h
         WHERE h.ticket_id = pg_temp.id('t1') AND h.action_type = 'attachment_removed'
           AND (h.changes ->> 'count')::int = 1 AND h.changes -> 'file_ids' ? pg_temp.id('c2')::text) = 1,
        '5 one attachment_removed history row');
    -- Detach and attach in one call: c3 out, c2 back in.
    v_count := pg_temp.change(current_setting('probe.client'), pg_temp.id('t1'),
        ARRAY[pg_temp.id('c2')], ARRAY[pg_temp.id('c3')]);
    PERFORM pg_temp.ok(v_count = 2 AND EXISTS (
        SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = pg_temp.id('t1') AND file_id = pg_temp.id('c2'))
        AND NOT EXISTS (
        SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = pg_temp.id('t1') AND file_id = pg_temp.id('c3')),
        '5 one call attaches and detaches together');
END $$;
-- #endregion

-- #region 6. No client writes a link, the count or a carried mark
SELECT pg_temp.refused(current_setting('probe.client'),
    format('INSERT INTO projects.ticket_attachments (ticket_id, file_id, added_by) VALUES (%L, %L, %L)',
        pg_temp.id('t1'), pg_temp.id('c4'), pg_temp.id('client')),
    '42501', '6 the client cannot insert a link row directly');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('DELETE FROM projects.ticket_attachments WHERE ticket_id = %L', pg_temp.id('t1')),
    '42501', '6 ... nor delete one directly');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('UPDATE projects.tickets SET attachment_count = 9 WHERE id = %L', pg_temp.id('t1')),
    '42501', '6 the client cannot write the stored count (trg_tickets_derived)', '%derived%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('INSERT INTO projects.project_attachments (project_id, attachment_id, carried_by) VALUES (%L, %L, %L)',
        pg_temp.id('pipeline'), pg_temp.id('x'), pg_temp.id('client')),
    '42501', '6 the client cannot mark a reference file carried (column grant)');
DO $$
BEGIN
    -- Past the column grant, through a client-marked definer write: the derived guard still refuses.
    PERFORM pg_temp.act(current_setting('probe.client'));
    PERFORM set_config('projective.client_write', 'on', true);
    BEGIN
        INSERT INTO projects.project_attachments (project_id, attachment_id, carried_from_ticket_id, carried_by)
        VALUES (pg_temp.id('pipeline'), pg_temp.id('x'), pg_temp.id('t1'), pg_temp.id('client'));
        RAISE EXCEPTION 'FAIL 6 a client-marked write carried a file';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 6 trg_project_attachments_derived refuses a client-marked carried mark';
    END;
    BEGIN
        UPDATE projects.tickets SET attachment_count = 0 WHERE id = pg_temp.id('t1');
        RAISE EXCEPTION 'FAIL 6 a client-marked write reset the count';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 6 trg_tickets_derived refuses a client-marked count write';
    END;
    PERFORM set_config('projective.client_write', '', true);
    PERFORM pg_temp.act(NULL);
END $$;
-- #endregion

-- #region 7. The write batch: a new ticket and its files, one transaction
DO $$
DECLARE
    v_out jsonb;
    v_new uuid;
    v_before integer;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.client'));
    SET LOCAL ROLE authenticated;
    v_out := projects.apply_write_batch(jsonb_build_array(
        jsonb_build_object('kind', 'insert', 'table', 'tickets', 'ref', 'tk', 'field', 'title',
            'row', jsonb_build_object('project_id', pg_temp.id('pipeline'), 'current_stage_id', pg_temp.id('stage'),
                'title', 'probe: born with files', 'status', 'backlog')),
        jsonb_build_object('kind', 'rpc', 'fn', 'change_ticket_attachments', 'field', 'attachments',
            'args', jsonb_build_object('p_ticket_id', jsonb_build_object('$ref', 'tk'),
                'p_attach', jsonb_build_array(pg_temp.id('c3'), pg_temp.id('c4')), 'p_detach', '[]'::jsonb))));
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    v_new := (v_out #>> '{refs,tk}')::uuid;
    PERFORM pg_temp.ok((SELECT attachment_count FROM projects.tickets WHERE id = v_new) = 2,
        '7 a new ticket saved with its files in one batch');

    -- A batch whose file is refused writes nothing, the ticket included.
    SELECT count(*) INTO v_before FROM projects.tickets WHERE project_id = pg_temp.id('pipeline');
    BEGIN
        PERFORM pg_temp.act(current_setting('probe.client'));
        SET LOCAL ROLE authenticated;
        PERFORM projects.apply_write_batch(jsonb_build_array(
            jsonb_build_object('kind', 'insert', 'table', 'tickets', 'ref', 'tk', 'field', 'title',
                'row', jsonb_build_object('project_id', pg_temp.id('pipeline'), 'current_stage_id', pg_temp.id('stage'),
                    'title', 'probe: born with a stranger''s file', 'status', 'backlog')),
            jsonb_build_object('kind', 'rpc', 'fn', 'change_ticket_attachments', 'field', 'attachments',
                'args', jsonb_build_object('p_ticket_id', jsonb_build_object('$ref', 'tk'),
                    'p_attach', jsonb_build_array(pg_temp.id('x'))))));
        RAISE EXCEPTION 'FAIL 7 a batch attached a file the client cannot read';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
        RAISE NOTICE 'PASS 7 a refused file fails the whole batch (%)', SQLSTATE;
    END;
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((SELECT count(*) FROM projects.tickets WHERE project_id = pg_temp.id('pipeline')) = v_before,
        '7 ... and leaves no ticket behind');
END $$;
-- #endregion

-- #region 8. Carried into a linked project
DO $$
DECLARE
    v_child uuid;
    v_stage uuid;
BEGIN
    -- t1 holds c1 and c2. The client ticks c1 only.
    PERFORM pg_temp.act(current_setting('probe.client'));
    v_child := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: the logo, as its own project', 'format', 'one_off', 'structure_variation', 'one_off',
        'source_project_id', pg_temp.id('pipeline'), 'source_ticket_id', pg_temp.id('t1'),
        'carry_file_ids', jsonb_build_array(pg_temp.id('c1')))) ->> 'id')::uuid;
    PERFORM pg_temp.act(NULL);
    PERFORM set_config('probe.child', v_child::text, true);
    SELECT s.id INTO STRICT v_stage FROM projects.project_stages s WHERE s.project_id = v_child ORDER BY s.sort_order LIMIT 1;
    PERFORM set_config('probe.child_stage', v_stage::text, true);
    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
    VALUES (v_child, 'freelancer', pg_temp.id('peer'), 'member');

    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.project_attachments pa
         WHERE pa.project_id = v_child AND pa.attachment_id = pg_temp.id('c1')
           AND pa.carried_from_ticket_id = pg_temp.id('t1') AND pa.carried_by = pg_temp.id('client')) = 1
        AND (SELECT count(*) FROM projects.project_attachments pa WHERE pa.project_id = v_child) = 1,
        '8 the new project starts with exactly the ticked file, marked carried from the ticket');
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM projects.ticket_history h
         WHERE h.ticket_id = pg_temp.id('t1') AND h.action_type = 'spawned_project'
           AND (h.changes ->> 'project_id')::uuid = v_child AND (h.changes ->> 'carried_files')::int = 1),
        '8 the ticket''s history counts the carried files');
    PERFORM pg_temp.ok(pg_temp.opens(current_setting('probe.peer'), pg_temp.id('c1')),
        '8 the linked project''s freelancer opens the carried file');
    PERFORM pg_temp.ok(NOT pg_temp.opens(current_setting('probe.peer'), pg_temp.id('c2')),
        '8 ... but not the ticket''s file the client left unticked');
    PERFORM pg_temp.ok(pg_temp.seen(current_setting('probe.peer'),
        format('SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = %L', pg_temp.id('t1'))) = 0
        AND pg_temp.seen(current_setting('probe.peer'),
        format('SELECT 1 FROM projects.tickets WHERE id = %L', pg_temp.id('t1'))) = 0,
        '8 ... nor the ticket or its links (roster isolation)');
    PERFORM pg_temp.ok(pg_temp.seen(current_setting('probe.freelancer'),
        format('SELECT 1 FROM projects.project_attachments WHERE project_id = %L', v_child)) = 0
        AND pg_temp.seen(current_setting('probe.freelancer'),
        format('SELECT 1 FROM projects.projects WHERE id = %L', v_child)) = 0,
        '8 the pipeline''s freelancer never reads the linked project or its files list');

    -- An ordinary reference file opens nothing: the carried arm keys on the mark alone.
    INSERT INTO projects.project_attachments (project_id, attachment_id) VALUES (v_child, pg_temp.id('c2'));
    PERFORM pg_temp.ok(NOT pg_temp.opens(current_setting('probe.peer'), pg_temp.id('c2')),
        '8 an unmarked reference file does not open to the team');
    DELETE FROM projects.project_attachments WHERE project_id = v_child AND attachment_id = pg_temp.id('c2');

    -- The ticket drops c1; the project keeps it.
    PERFORM pg_temp.change(current_setting('probe.client'), pg_temp.id('t1'), '{}', ARRAY[pg_temp.id('c1')]);
    PERFORM pg_temp.ok(pg_temp.opens(current_setting('probe.peer'), pg_temp.id('c1'))
        AND NOT pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('c1')),
        '8 a file taken off the ticket stays with the project it was carried into');
    PERFORM pg_temp.change(current_setting('probe.client'), pg_temp.id('t1'), ARRAY[pg_temp.id('c1')]);
END $$;
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(%L::jsonb)', jsonb_build_object(
        'title', 'probe: files with no ticket', 'format', 'one_off', 'structure_variation', 'one_off',
        'source_project_id', pg_temp.id('pipeline'), 'carry_file_ids', jsonb_build_array(pg_temp.id('c1')))),
    '23514', '8 carrying files needs a ticket', '%ticket whose files%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(%L::jsonb)', jsonb_build_object(
        'title', 'probe: a file not on the ticket', 'format', 'one_off', 'structure_variation', 'one_off',
        'source_project_id', pg_temp.id('pipeline'), 'source_ticket_id', pg_temp.id('t1'),
        'carry_file_ids', jsonb_build_array(pg_temp.id('c4')))),
    '23514', '8 a file that is not on the ticket is refused', '%no longer on the ticket%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(%L::jsonb)', jsonb_build_object(
        'title', 'probe: a stranger''s file', 'format', 'one_off', 'structure_variation', 'one_off',
        'source_project_id', pg_temp.id('pipeline'), 'source_ticket_id', pg_temp.id('t1'),
        'carry_file_ids', jsonb_build_array(pg_temp.id('x')))),
    '23514', '8 a file of someone else''s is refused', '%no longer on the ticket%');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(%L::jsonb)', jsonb_build_object(
        'title', 'probe: not an id', 'format', 'one_off', 'structure_variation', 'one_off',
        'source_project_id', pg_temp.id('pipeline'), 'source_ticket_id', pg_temp.id('t1'),
        'carry_file_ids', jsonb_build_array('brief.pdf'))),
    '23514', '8 a carry list entry that is not an id is refused');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT pg_temp.create_project(%L::jsonb)', jsonb_build_object(
        'title', 'probe: too many', 'format', 'one_off', 'structure_variation', 'one_off',
        'source_project_id', pg_temp.id('pipeline'), 'source_ticket_id', pg_temp.id('t1'),
        'carry_file_ids', (SELECT jsonb_agg(gen_random_uuid()) FROM generate_series(1, 11)))),
    '23514', '8 more than 10 carried files is refused', '%up to 10%');
-- #endregion

-- #region 9. Copy approved deliverables back
DO $$
DECLARE
    v_ticket uuid;
    v_sub uuid;
    v_d1 uuid := pg_temp.file(pg_temp.id('peer'), 'logo-final.pdf');
    v_d2 uuid := pg_temp.file(pg_temp.id('peer'), 'logo-source.pdf');
    v_d3 uuid := pg_temp.file(pg_temp.id('peer'), 'logo-wip.pdf');
BEGIN
    PERFORM set_config('probe.d1', v_d1::text, true);
    PERFORM set_config('probe.d2', v_d2::text, true);
    PERFORM set_config('probe.d3', v_d3::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title, text_description)
    VALUES (pg_temp.id('child'), pg_temp.id('child_stage'), 'probe: the logo', 'Draw it.') RETURNING id INTO v_ticket;
    PERFORM set_config('probe.child_ticket', v_ticket::text, true);
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at, reviewed_at)
    VALUES (pg_temp.id('child_stage'), v_ticket, pg_temp.id('peer'), 'probe: final logo', 'accepted', now(), now())
    RETURNING id INTO v_sub;
    PERFORM set_config('probe.accepted', v_sub::text, true);
    INSERT INTO projects.submission_files (submission_id, file_id) VALUES (v_sub, v_d1), (v_sub, v_d2);
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at)
    VALUES (pg_temp.id('child_stage'), v_ticket, pg_temp.id('peer'), 'probe: work in progress', 'pending_review', now())
    RETURNING id INTO v_sub;
    PERFORM set_config('probe.pending', v_sub::text, true);
    INSERT INTO projects.submission_files (submission_id, file_id) VALUES (v_sub, v_d3);
    PERFORM set_config('probe.escrows', (SELECT count(*) || ':' || COALESCE(md5(string_agg(e::text, '|' ORDER BY e.id)), '') FROM finance.escrows e), true);
END $$;
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.copy_deliverables_to_source(%L)', pg_temp.id('pending')),
    '23514', '9 work still in review is not copied', '%Only approved%');
SELECT pg_temp.refused(current_setting('probe.peer'),
    format('SELECT projects.copy_deliverables_to_source(%L)', pg_temp.id('accepted')),
    '42501', '9 the freelancer who delivered it cannot copy it to the client''s ticket');
SELECT pg_temp.refused(current_setting('probe.freelancer'),
    format('SELECT projects.copy_deliverables_to_source(%L)', pg_temp.id('accepted')),
    '42501', '9 the pipeline''s freelancer cannot pull it across');
SELECT pg_temp.refused(current_setting('probe.stranger'),
    format('SELECT projects.copy_deliverables_to_source(%L)', pg_temp.id('accepted')),
    '42501', '9 a stranger is refused');
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.copy_deliverables_to_source(%L)', gen_random_uuid()),
    '42501', '9 a submission that does not exist answers as not reviewed');
SELECT pg_temp.ok(NOT pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('d1')),
    '9 (before the copy the pipeline''s freelancer cannot open the deliverable)');
DO $$
DECLARE
    v_copied integer;
    v_hist integer;
BEGIN
    v_copied := pg_temp.copy_back(current_setting('probe.client'), pg_temp.id('accepted'));
    PERFORM pg_temp.ok(v_copied = 2, '9 the client copies the approved submission''s two files to the source ticket');
    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.ticket_attachments ta
         WHERE ta.ticket_id = pg_temp.id('t1') AND ta.origin = 'deliverable'
           AND ta.source_submission_id = pg_temp.id('accepted') AND ta.added_by = pg_temp.id('client')
           AND ta.file_id IN (pg_temp.id('d1'), pg_temp.id('d2'))) = 2,
        '9 each lands as a deliverable naming its submission, added by the client');
    PERFORM pg_temp.ok((SELECT attachment_count FROM projects.tickets WHERE id = pg_temp.id('t1'))
        = (SELECT count(*) FROM projects.ticket_attachments WHERE ticket_id = pg_temp.id('t1')),
        '9 the count follows');
    PERFORM pg_temp.ok(pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('d1'))
        AND NOT pg_temp.opens(current_setting('probe.freelancer'), pg_temp.id('d3')),
        '9 the pipeline''s freelancer opens the copied deliverable, never the unapproved one');
    PERFORM pg_temp.ok(NOT pg_temp.opens(current_setting('probe.stranger'), pg_temp.id('d1')),
        '9 a stranger still cannot');
    PERFORM pg_temp.ok((
        SELECT count(*) FROM projects.ticket_history h
         WHERE h.ticket_id = pg_temp.id('t1') AND h.action_type = 'deliverables_copied'
           AND h.actor_id = pg_temp.id('client') AND (h.changes ->> 'count')::int = 2
           AND (h.changes ->> 'submission_id')::uuid = pg_temp.id('accepted')
           AND (h.changes ->> 'project_id')::uuid = pg_temp.id('child')) = 1,
        '9 one deliverables_copied history row, by id and count');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM projects.ticket_history h
         WHERE h.ticket_id = pg_temp.id('t1') AND h.action_type = 'deliverables_copied'
           AND h.changes::text ILIKE '%logo%'),
        '9 the history names neither the linked project nor its work');

    SELECT count(*) INTO v_hist FROM projects.ticket_history h WHERE h.ticket_id = pg_temp.id('t1');
    v_copied := pg_temp.copy_back(current_setting('probe.client'), pg_temp.id('accepted'));
    PERFORM pg_temp.ok(v_copied = 0
        AND (SELECT count(*) FROM projects.ticket_history h WHERE h.ticket_id = pg_temp.id('t1')) = v_hist,
        '9 a second press copies nothing and writes no history');
    PERFORM pg_temp.ok(
        (SELECT count(*) || ':' || COALESCE(md5(string_agg(e::text, '|' ORDER BY e.id)), '') FROM finance.escrows e) = current_setting('probe.escrows'),
        '9 no escrow was written');
END $$;
DO $$
DECLARE
    v_level uuid;
    v_stage uuid;
    v_ticket uuid;
    v_sub uuid;
BEGIN
    -- A project linked to the pipeline alone has no ticket to copy to.
    PERFORM pg_temp.act(current_setting('probe.client'));
    v_level := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: linked at project level', 'format', 'one_off', 'structure_variation', 'one_off',
        'source_project_id', pg_temp.id('pipeline'))) ->> 'id')::uuid;
    PERFORM pg_temp.act(NULL);
    SELECT s.id INTO STRICT v_stage FROM projects.project_stages s WHERE s.project_id = v_level ORDER BY s.sort_order LIMIT 1;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, text_description)
    VALUES (v_level, v_stage, 'probe: unlinked work', 'x') RETURNING id INTO v_ticket;
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at, reviewed_at)
    VALUES (v_stage, v_ticket, pg_temp.id('peer'), 'probe: unlinked delivery', 'accepted', now(), now())
    RETURNING id INTO v_sub;
    PERFORM set_config('probe.unlinked_sub', v_sub::text, true);
END $$;
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.copy_deliverables_to_source(%L)', pg_temp.id('unlinked_sub')),
    '23514', '9 a project linked at project level has no ticket to copy to', '%not spun off%');
DO $$
BEGIN
    -- A client who reviews the linked project but not the pipeline cannot bridge the pair.
    UPDATE projects.projects SET client_user_id = pg_temp.id('stranger') WHERE id = pg_temp.id('child');
END $$;
SELECT pg_temp.refused(current_setting('probe.stranger'),
    format('SELECT projects.copy_deliverables_to_source(%L)', pg_temp.id('accepted')),
    '42501', '9 a reviewer of the linked project alone cannot add to the pipeline''s ticket', '%pipeline''s client%');
DO $$
BEGIN
    UPDATE projects.projects SET client_user_id = NULL WHERE id = pg_temp.id('child');
    UPDATE projects.tickets SET status = 'cancelled', archived_at = now() WHERE id = pg_temp.id('t1');
END $$;
SELECT pg_temp.refused(current_setting('probe.client'),
    format('SELECT projects.copy_deliverables_to_source(%L)', pg_temp.id('accepted')),
    '55000', '9 an archived source ticket takes nothing more', '%archived%');
-- #endregion

-- #region 10. Deletion, purge and erasure
DO $$
DECLARE
    v_file uuid := pg_temp.file(pg_temp.id('client'), 'scratch.pdf');
BEGIN
    -- A pristine ticket (only its attachment history) hard-deleted: its links go, the files stay.
    PERFORM pg_temp.change(current_setting('probe.client'), pg_temp.id('t2'), ARRAY[pg_temp.id('c2'), v_file]);
    PERFORM pg_temp.ok(org.fn_erasure_file_held(v_file), '10 a ticket''s file is held at an account erasure');
    DELETE FROM projects.ticket_history WHERE ticket_id = pg_temp.id('t2');
    DELETE FROM projects.tickets WHERE id = pg_temp.id('t2');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM projects.ticket_attachments WHERE ticket_id = pg_temp.id('t2'))
        AND EXISTS (SELECT 1 FROM files.items WHERE id = v_file AND deleted_at IS NULL),
        '10 a deleted ticket takes its links and leaves the files');
    PERFORM pg_temp.ok(NOT org.fn_erasure_file_held(v_file), '10 ... and the file is no longer held');

    -- A purged file takes its links, and the ticket's count follows.
    PERFORM pg_temp.change(current_setting('probe.client'), pg_temp.id('t4'), ARRAY[v_file]);
    DELETE FROM files.items WHERE id = v_file;
    PERFORM pg_temp.ok((SELECT attachment_count FROM projects.tickets WHERE id = pg_temp.id('t4'))
        = (SELECT count(*) FROM projects.ticket_attachments WHERE ticket_id = pg_temp.id('t4')),
        '10 a purged file drops out of the ticket''s count');
END $$;
-- #endregion

ROLLBACK;
