-- submission_draft_privacy.sql — a draft is its submitter's, and a submission enters only through its own
-- ticket, stage and submitter (PM-WP9; Decision #338 rulings P5 (d) and P7; audit D10, §3.2, backlog 8).
--
--   1. A draft is read only by its submitter and by active members of the team whose live seat on the
--      stage the submitter works under (projects.fn_shares_submitter_team). The project's owner, a
--      client-business member and another freelancer on the stage read no draft, nor its files, through
--      PostgREST (and so none through realtime, which applies the same SELECT policy).
--   2. A client INSERT is a draft (no send time) on its ticket's current stage, by the ticket's assignee
--      or a member of the stage seat's team: a row already `accepted`, a ticket filed on another stage
--      and a stage participant filing on someone else's ticket are refused 42501.
--   3. Every submission is numbered at INSERT, drafts included, and sending keeps the number.
--   4. A draft and its file links land through projects.apply_write_batch in one transaction: a link
--      that fails leaves no draft behind.
--
-- Checks are recorded and the verdict is raised at the end, so one run lists every failure. One
-- transaction, ROLLED BACK. The race that two inserts on one stage get distinct numbers commits, so it
-- lives in submission_number_concurrency.sql (the --disposable pass). Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/submission_draft_privacy.sql
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_results (
    at timestamptz NOT NULL DEFAULT clock_timestamp(),
    verdict text NOT NULL,
    what text NOT NULL
);
GRANT ALL ON probe_results TO authenticated;

CREATE FUNCTION pg_temp.check(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO probe_results (verdict, what) VALUES (CASE WHEN p_cond IS TRUE THEN 'ok' ELSE 'FAIL' END, p_what);
    RAISE NOTICE '%  %', CASE WHEN p_cond IS TRUE THEN 'ok  ' ELSE 'FAIL' END, p_what;
END $$;

CREATE FUNCTION pg_temp.act(p_uid text) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', p_uid, true),
           pg_catalog.set_config('request.jwt.claims',
               pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key, true);
$$;

-- The count p_sql yields, as the acting role (RLS applies).
CREATE FUNCTION pg_temp.n(p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
    EXECUTE p_sql INTO v;
    RETURN v;
END $$;

-- Runs p_sql and records whether it raised p_state.
CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_state text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    END;
    PERFORM pg_temp.check(v_state = p_state, format('%s (%s, got %s)', p_what, p_state, COALESCE(v_state, 'success')));
END $$;

-- Runs p_sql and records whether it succeeded.
CREATE FUNCTION pg_temp.passes(p_sql text, p_what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_state text; v_msg text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    END;
    PERFORM pg_temp.check(v_state IS NULL, format('%s (got %s)', p_what, COALESCE(v_state || ' ' || v_msg, 'success')));
END $$;

-- A draft row as the acting submitter, through the client INSERT path. Returns its id ('' if refused).
CREATE FUNCTION pg_temp.draft(p_stage text, p_ticket text, p_by text, p_title text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status)
    VALUES (p_stage::uuid, p_ticket::uuid, p_by::uuid, p_title, 'draft')
    RETURNING id INTO v_id;
    RETURN v_id::text;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'draft % refused: % %', p_title, SQLSTATE, SQLERRM;
    RETURN '';
END $$;

CREATE FUNCTION pg_temp.number_of(p_id text) RETURNS integer LANGUAGE sql AS $$
    SELECT ss.number FROM projects.stage_submissions ss WHERE ss.id = NULLIF(p_id, '')::uuid;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text), pg_temp.s(text), pg_temp.n(text),
    pg_temp.refused(text, text, text), pg_temp.passes(text, text), pg_temp.draft(text, text, text, text)
    TO authenticated;
-- #endregion

-- #region Fixture
-- A solo-assigned ticket in progress on a stage no team holds; a second stage of the same project where
-- the assignee also holds a seat; another freelancer seated on the first stage; two files. And a
-- team-held stage with a ticket and two active members of that team who are not its assignee.
DO $$
DECLARE r record; tr record; v_peer uuid; v_other_stage uuid; v_files uuid[];
BEGIN
    SELECT ps.id AS stage, p.id AS project, p.owner_user_id AS owner, t.id AS ticket,
           t.current_assignee_id AS assignee
      INTO r
      FROM projects.tickets t
      JOIN projects.project_stages ps ON ps.id = t.current_stage_id
      JOIN projects.projects p ON p.id = t.project_id
     WHERE t.current_assignee_id IS NOT NULL AND t.current_assignee_id <> p.owner_user_id
       AND t.status = 'in_progress'
       AND NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa
                        WHERE sa.project_stage_id = ps.id AND sa.assignee_type = 'team'
                          AND sa.status IN ('assigned', 'accepted'))
     ORDER BY t.id LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PROBE FAIL: no solo fixture ticket — run `deno task db:reset` for the seeded world';
    END IF;

    SELECT fp.user_id INTO v_peer
      FROM org.freelancer_profiles fp
     WHERE fp.user_id NOT IN (r.owner, r.assignee)
       AND NOT projects.fn_holds_live_seat(r.stage, fp.user_id)
     ORDER BY fp.user_id LIMIT 1;

    INSERT INTO projects.project_stages (project_id, name, sort_order)
    VALUES (r.project, 'Probe stage two', 997)
    RETURNING id INTO v_other_stage;

    -- The assignee's own files: the review door validates ownership when the draft is sent.
    SELECT array_agg(id) INTO v_files FROM (
        SELECT fi.id FROM files.items fi
         WHERE fi.deleted_at IS NULL AND fi.owner_type = 'user' AND fi.owner_user_id <> r.owner
         ORDER BY fi.id LIMIT 2
    ) x;
    UPDATE files.items SET owner_user_id = r.assignee WHERE id = ANY (v_files);

    SELECT tk.id AS ticket, tk.current_stage_id AS stage, p.owner_user_id AS owner,
           (array_agg(tm.user_id ORDER BY tm.user_id))[1] AS m1,
           (array_agg(tm.user_id ORDER BY tm.user_id))[2] AS m2
      INTO tr
      FROM projects.tickets tk
      JOIN projects.projects p ON p.id = tk.project_id
      JOIN projects.stage_assignments sa ON sa.project_stage_id = tk.current_stage_id
       AND sa.assignee_type = 'team' AND sa.status = 'accepted' AND sa.team_id IS NOT NULL
      JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.status = 'active'
       AND tm.user_id IS DISTINCT FROM tk.current_assignee_id AND tm.user_id <> p.owner_user_id
     WHERE tk.status NOT IN ('completed', 'cancelled')
     GROUP BY tk.id, tk.current_stage_id, p.owner_user_id
    HAVING count(*) >= 2
     ORDER BY tk.id LIMIT 1;

    IF v_peer IS NULL OR array_length(v_files, 1) IS DISTINCT FROM 2 OR tr.ticket IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixture incomplete (peer %, files %, team ticket %) — deno task db:reset',
            v_peer, array_length(v_files, 1), tr.ticket;
    END IF;

    -- The two extra seats, written past the seat guards: a fixture, not a hire.
    SET LOCAL session_replication_role = replica;
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
    VALUES (r.stage, 'freelancer', v_peer, r.owner, 'accepted'),
           (v_other_stage, 'freelancer', r.assignee, r.owner, 'accepted');
    SET LOCAL session_replication_role = origin;

    PERFORM pg_catalog.set_config('probe.stage', r.stage::text, true);
    PERFORM pg_catalog.set_config('probe.other_stage', v_other_stage::text, true);
    PERFORM pg_catalog.set_config('probe.owner', r.owner::text, true);
    PERFORM pg_catalog.set_config('probe.ticket', r.ticket::text, true);
    PERFORM pg_catalog.set_config('probe.assignee', r.assignee::text, true);
    PERFORM pg_catalog.set_config('probe.peer', v_peer::text, true);
    PERFORM pg_catalog.set_config('probe.file_a', v_files[1]::text, true);
    PERFORM pg_catalog.set_config('probe.file_b', v_files[2]::text, true);
    PERFORM pg_catalog.set_config('probe.team_ticket', tr.ticket::text, true);
    PERFORM pg_catalog.set_config('probe.team_stage', tr.stage::text, true);
    PERFORM pg_catalog.set_config('probe.team_owner', tr.owner::text, true);
    PERFORM pg_catalog.set_config('probe.m1', tr.m1::text, true);
    PERFORM pg_catalog.set_config('probe.m2', tr.m2::text, true);
END $$;
-- #endregion

-- #region 1. A draft is numbered at insert and read only by its submitter
SELECT pg_temp.act(pg_temp.s('assignee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.draft',
    pg_temp.draft(pg_temp.s('stage'), pg_temp.s('ticket'), pg_temp.s('assignee'), 'Probe private draft'), true);
INSERT INTO projects.submission_files (submission_id, file_id)
SELECT NULLIF(pg_temp.s('draft'), '')::uuid, pg_temp.s('file_a')::uuid WHERE pg_temp.s('draft') <> '';
SELECT pg_temp.check(pg_temp.s('draft') <> '', 'insert: the assignee files a draft on their ticket''s stage');
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE id = %L', pg_temp.s('draft'))) = 1,
    'read: the submitter reads their own draft');
RESET ROLE;
SELECT pg_catalog.set_config('probe.draft_no', COALESCE(pg_temp.number_of(pg_temp.s('draft'))::text, ''), true);
SELECT pg_temp.check(pg_temp.s('draft_no') <> '', 'number: a draft is numbered when it is inserted');

SELECT pg_temp.act(pg_temp.s('owner')); SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE id = %L', pg_temp.s('draft'))) = 0,
    'read: the project owner reads no unsent draft');
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.submission_files WHERE submission_id = %L', pg_temp.s('draft'))) = 0,
    'read: nor the draft''s files');
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE project_stage_id = %L AND status <> %L',
    pg_temp.s('stage'), 'draft')) = pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE project_stage_id = %L',
    pg_temp.s('stage'))), 'read: every row the owner reads on the stage is a sent one');
RESET ROLE;

SELECT pg_temp.act(pg_temp.s('peer')); SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE id = %L', pg_temp.s('draft'))) = 0,
    'read: another freelancer seated on the stage reads no draft of theirs');
RESET ROLE;
-- #endregion

-- #region 2. A team's draft is read by the team
SELECT pg_temp.act(pg_temp.s('m1')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.team_draft',
    pg_temp.draft(pg_temp.s('team_stage'), pg_temp.s('team_ticket'), pg_temp.s('m1'), 'Probe team draft'), true);
SELECT pg_temp.check(pg_temp.s('team_draft') <> '', 'insert: a member of the stage seat''s team files a draft on a teammate''s ticket');
RESET ROLE;
SELECT pg_temp.check(pg_temp.number_of(pg_temp.s('team_draft')) IS NOT NULL, 'number: the team''s draft is numbered at insert');

SELECT pg_temp.act(pg_temp.s('m2')); SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE id = %L', pg_temp.s('team_draft'))) = 1,
    'read: the submitter''s teammate reads the team''s draft');
RESET ROLE;

SELECT pg_temp.act(pg_temp.s('team_owner')); SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE id = %L', pg_temp.s('team_draft'))) = 0,
    'read: the team''s client reads no unsent draft');
RESET ROLE;
-- #endregion

-- #region 3. A client INSERT is a draft on its own ticket, stage and submitter
SELECT pg_temp.act(pg_temp.s('assignee')); SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status) VALUES (%L, %L, %L, %L, %L)',
    pg_temp.s('stage'), pg_temp.s('ticket'), pg_temp.s('assignee'), 'Probe accepted', 'accepted'), '42501',
    'insert: a row already accepted is refused');
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status) VALUES (%L, %L, %L, %L, %L)',
    pg_temp.s('stage'), pg_temp.s('ticket'), pg_temp.s('assignee'), 'Probe pending', 'pending_review'), '42501',
    'insert: a row already sent is refused (sending is the review door''s)');
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status) VALUES (%L, %L, %L, %L, %L)',
    pg_temp.s('other_stage'), pg_temp.s('ticket'), pg_temp.s('assignee'), 'Probe wrong stage', 'draft'), '42501',
    'insert: a ticket filed on a stage it is not on is refused, though the submitter is seated there');
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status) VALUES (%L, %L, %L, %L, %L)',
    pg_temp.s('stage'), pg_temp.s('ticket'), pg_temp.s('peer'), 'Probe impersonation', 'draft'), '42501',
    'insert: a row in somebody else''s name is refused');
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, reviewed_by, feedback) VALUES (%L, %L, %L, %L, %L, %L, %L)',
    pg_temp.s('stage'), pg_temp.s('ticket'), pg_temp.s('assignee'), 'Probe forged review', 'draft', pg_temp.s('owner'),
    '{"global":"Looks great"}'), '42501',
    'insert: a draft carrying a reviewer and feedback is refused');
RESET ROLE;

SELECT pg_temp.act(pg_temp.s('peer')); SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status) VALUES (%L, %L, %L, %L, %L)',
    pg_temp.s('stage'), pg_temp.s('ticket'), pg_temp.s('peer'), 'Probe peer filing', 'draft'), '42501',
    'insert: a freelancer seated on the stage cannot file on a ticket that is not theirs');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) = 0 FROM projects.stage_submissions WHERE title IN
    ('Probe accepted', 'Probe pending', 'Probe wrong stage', 'Probe impersonation', 'Probe peer filing')),
    'insert: no refused insert left a row behind');
-- #endregion

-- #region 4. A draft and its files land in one transaction
SELECT pg_temp.act(pg_temp.s('assignee')); SET LOCAL ROLE authenticated;
SELECT pg_temp.passes(format($q$SELECT projects.apply_write_batch(%L::jsonb)$q$, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('kind', 'insert', 'table', 'stage_submissions', 'ref', 'draft', 'row',
        pg_catalog.jsonb_build_object('project_stage_id', pg_temp.s('stage'), 'ticket_id', pg_temp.s('ticket'),
            'submitted_by', pg_temp.s('assignee'), 'title', 'Probe batch draft', 'status', 'draft')),
    pg_catalog.jsonb_build_object('kind', 'insert', 'table', 'submission_files', 'row',
        pg_catalog.jsonb_build_object('submission_id', pg_catalog.jsonb_build_object('$ref', 'draft'),
            'file_id', pg_temp.s('file_a'))),
    pg_catalog.jsonb_build_object('kind', 'insert', 'table', 'submission_files', 'row',
        pg_catalog.jsonb_build_object('submission_id', pg_catalog.jsonb_build_object('$ref', 'draft'),
            'file_id', pg_temp.s('file_b'))))),
    'batch: a draft and its two file links are one write');
SELECT pg_temp.refused(format($q$SELECT projects.apply_write_batch(%L::jsonb)$q$, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('kind', 'insert', 'table', 'stage_submissions', 'ref', 'draft', 'row',
        pg_catalog.jsonb_build_object('project_stage_id', pg_temp.s('stage'), 'ticket_id', pg_temp.s('ticket'),
            'submitted_by', pg_temp.s('assignee'), 'title', 'Probe broken batch', 'status', 'draft')),
    pg_catalog.jsonb_build_object('kind', 'insert', 'table', 'submission_files', 'row',
        pg_catalog.jsonb_build_object('submission_id', pg_catalog.jsonb_build_object('$ref', 'draft'),
            'file_id', gen_random_uuid())))), '23503',
    'batch: a file link that fails refuses the whole write');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) = 1 FROM projects.stage_submissions ss
    WHERE ss.title = 'Probe batch draft' AND ss.number IS NOT NULL
      AND (SELECT count(*) FROM projects.submission_files sf WHERE sf.submission_id = ss.id) = 2),
    'batch: the draft exists, numbered, with both files');
SELECT pg_temp.check((SELECT count(*) = 0 FROM projects.stage_submissions WHERE title = 'Probe broken batch'),
    'batch: the refused write left no draft without its files');
-- #endregion

-- #region 5. Sending keeps the number, and the sent row reaches the reviewer
SELECT pg_temp.act(pg_temp.s('assignee')); SET LOCAL ROLE authenticated;
SELECT pg_temp.passes(format('SELECT projects.send_submission_draft(%L)', pg_temp.s('draft')),
    'send: the assignee sends the draft');
RESET ROLE;
SELECT pg_temp.check(pg_temp.s('draft_no') <> '' AND pg_temp.number_of(pg_temp.s('draft'))::text = pg_temp.s('draft_no'),
    format('send: the number given at insert is kept (insert %s, sent %s)',
        NULLIF(pg_temp.s('draft_no'), ''), pg_temp.number_of(pg_temp.s('draft'))));
SELECT pg_temp.act(pg_temp.s('owner')); SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.stage_submissions WHERE id = %L', pg_temp.s('draft'))) = 1,
    'read: once sent, the owner reads it');
SELECT pg_temp.check(pg_temp.n(format('SELECT count(*) FROM projects.submission_files WHERE submission_id = %L', pg_temp.s('draft'))) = 1,
    'read: and its files');
RESET ROLE;
-- #endregion

-- #region 6. Realtime and grants
SELECT pg_temp.check(EXISTS (SELECT 1 FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'projects' AND tablename = 'stage_submissions'),
    'realtime: stage_submissions is published, so its SELECT policy is what a subscriber gets');
SELECT pg_temp.check(pg_catalog.to_regprocedure('projects.fn_shares_submitter_team(uuid,uuid)') IS NOT NULL
    AND has_function_privilege('authenticated', 'projects.fn_shares_submitter_team(uuid,uuid)', 'EXECUTE'),
    'grants: the draft predicate is callable by the role a policy runs as');
SELECT pg_temp.check(pg_catalog.to_regprocedure('projects.fn_assign_submission_number()') IS NOT NULL
    AND NOT has_function_privilege('authenticated', 'projects.fn_assign_submission_number()', 'EXECUTE'),
    'grants: the numbering trigger is not a client door');
-- #endregion

-- #region Verdict
DO $$
DECLARE v_fail bigint; v_all bigint; v_list text;
BEGIN
    SELECT count(*) FILTER (WHERE verdict = 'FAIL'), count(*),
           string_agg(what, E'\n  ' ORDER BY at) FILTER (WHERE verdict = 'FAIL')
      INTO v_fail, v_all, v_list
      FROM probe_results;
    IF v_fail > 0 THEN
        RAISE EXCEPTION 'PROBE FAIL: % of % checks failed:%', v_fail, v_all, E'\n  ' || v_list;
    END IF;
    RAISE NOTICE 'all % checks passed', v_all;
END $$;
-- #endregion

ROLLBACK;
\echo 'submission_draft_privacy probe: all checks passed (rolled back)'
