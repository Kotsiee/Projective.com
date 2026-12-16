-- =============================================================================================
-- Probe: overdue work pauses new claims on its own stage, and nothing else (Decision #769).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Every claim it tries is undone on its
-- own as well. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/overdue_claim_pause.sql
--
-- Nothing caps how much work a freelancer holds. The one thing that pauses them is being late on work
-- other people wait behind: while a ticket of theirs on a stage is overdue with nothing sent
-- (projects.fn_ticket_overdue), they claim nothing more from that stage's open pool.
--
-- What is asserted:
--   1  late on a stage, a claim there is refused 23514 and leaves the ticket in the pool; a claim on
--      another stage lands; a teammate who is not late claims on the same stage;
--   2  a draft does not lift the pause; sending the work does, and it stays lifted when the client sends
--      it back; work due today is not late, and a project on hold pauses nobody;
--   3  what the client decides is exempt: they assign a ticket to somebody late, who accepts it;
--   4  round robin and the parallel stream pass over anyone late, however little they hold, and say so
--      when nobody is left;
--   5  the board's reads agree with the door: get_claimable_ticket_ids leaves out the late stage, keeps
--      the other one and keeps a pinned ticket; get_my_overdue_stage_ids names the late stage to its
--      holder alone;
--   6  a ticket of theirs moves on to its next stage with them although they are late on that stage;
--   7  who may call what, and the reads are STABLE and run in a read-only transaction.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …` and aborts the run.
-- Fixtures are discovered from the seed (npm run db:reset) or created inside the transaction.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures and helpers (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', p_label; END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.' || p_key)::uuid $$;

DO $$
DECLARE
    c record;
    v_mate uuid;
BEGIN
    -- F: an adult who can be paid, seated on a stage of an active pipeline with a second open stage, and
    -- late on nothing.
    SELECT sa.project_stage_id AS stage, sa.freelancer_profile_id AS freelancer, p.id AS project,
           p.owner_user_id AS owner, p.client_business_id AS business,
           (SELECT s.id FROM projects.project_stages s
             WHERE s.project_id = p.id AND s.id <> sa.project_stage_id AND s.status = 'open' AND s.archived_at IS NULL
             ORDER BY s.sort_order LIMIT 1) AS other
      INTO c
      FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE sa.assignee_type = 'freelancer' AND sa.status = 'accepted'
       AND p.format = 'pipeline' AND p.status = 'active' AND sa.freelancer_profile_id <> p.owner_user_id
       AND NOT projects.fn_is_personal_project(p.id)
       AND NOT org.fn_is_minor(sa.freelancer_profile_id)
       AND finance.fn_freelancer_payout_ready(sa.freelancer_profile_id)
       AND NOT EXISTS (SELECT 1 FROM projects.tickets t
                        WHERE t.current_assignee_id = sa.freelancer_profile_id AND projects.fn_ticket_overdue(t.id))
       AND EXISTS (SELECT 1 FROM projects.project_stages s
                    WHERE s.project_id = p.id AND s.id <> sa.project_stage_id AND s.status = 'open' AND s.archived_at IS NULL)
     ORDER BY sa.id LIMIT 1;
    -- G: somebody else who could take the same work.
    SELECT fp.user_id INTO v_mate
      FROM org.freelancer_profiles fp
     WHERE fp.user_id NOT IN (c.freelancer, c.owner)
       AND NOT org.fn_is_minor(fp.user_id) AND finance.fn_freelancer_payout_ready(fp.user_id)
       AND NOT EXISTS (SELECT 1 FROM projects.tickets t
                        WHERE t.current_assignee_id = fp.user_id AND projects.fn_ticket_overdue(t.id))
     ORDER BY fp.user_id LIMIT 1;
    IF c.stage IS NULL OR v_mate IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a payable adult''s seat on a multi-stage active pipeline, and another (npm run db:reset)';
    END IF;
    PERFORM set_config('probe.s1', c.stage::text, true);
    PERFORM set_config('probe.s2', c.other::text, true);
    PERFORM set_config('probe.f', c.freelancer::text, true);
    PERFORM set_config('probe.g', v_mate::text, true);
    PERFORM set_config('probe.p', c.project::text, true);
    PERFORM set_config('probe.owner', c.owner::text, true);
    PERFORM set_config('probe.legal', jsonb_build_object(
        'ip-transfer-deed', org.fn_current_legal_version('ip-transfer-deed'))::text, true);

    -- Both stages long open, pulled from by anybody seated, cheap enough for the seeded wallet, and
    -- F and G the only people on the project, seated on both. Triggers lifted: a staffed stage's price
    -- is locked, and a seat is taken through its own doors.
    PERFORM set_config('session_replication_role', 'replica', true);
    UPDATE projects.project_stages
       SET assignment_mode = 'open_pull', start_trigger_type = 'on_project_start', start_dependency_stage_id = NULL,
           opened_at = now() - interval '60 days', file_duration_mode = 'no_due_date', file_due_date = NULL,
           unit_price_cents = 1000, chain_reaction = true
     WHERE id IN (c.stage, c.other);
    DELETE FROM projects.stage_assignments sa USING projects.project_stages s
     WHERE s.id = sa.project_stage_id AND s.project_id = c.project;
    DELETE FROM projects.project_participants WHERE project_id = c.project AND profile_id NOT IN (c.freelancer, c.owner);
    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
    VALUES (c.project, 'freelancer', v_mate, 'member');
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
    SELECT s.id, 'freelancer', u.id, c.owner, 'accepted'
      FROM unnest(ARRAY[c.stage, c.other]) s (id), unnest(ARRAY[c.freelancer, v_mate]) u (id);
    -- The pool holds only this probe's tickets.
    UPDATE projects.tickets SET status = 'backlog'
     WHERE current_stage_id IN (c.stage, c.other) AND status = 'todo' AND current_assignee_id IS NULL;
    PERFORM set_config('session_replication_role', 'origin', true);

    UPDATE finance.wallets SET approval_threshold_cents = NULL WHERE owner_type = 'business' AND owner_id = c.business;
    UPDATE security.platform_params SET value = '{"default": 0}'::jsonb WHERE key = 'vault_approval_threshold_cents';
    RAISE NOTICE 'fixture project=% s1=% s2=% f=% g=%', c.project, c.stage, c.other, c.freelancer, v_mate;
END $$;

-- A Ready ticket in a stage's pool.
CREATE FUNCTION pg_temp.open_ticket(p_stage uuid, p_route jsonb DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, status, required_stages)
    VALUES (pg_temp.id('p'), p_stage, 'probe: open', '{"html":"<p>work</p>"}'::jsonb, 'todo', COALESCE(p_route, '[]'))
    RETURNING id
$$;

-- Work already in somebody's hands: claimed ten days ago, due p_due days from today. Triggers lifted, since
-- no ticket is born in work.
CREATE FUNCTION pg_temp.holds(p_who uuid, p_stage uuid, p_due integer, p_status text DEFAULT 'in_progress')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('session_replication_role', 'replica', true);
    INSERT INTO projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status,
                                  claimed_at, due_date, required_stages, created_at)
    VALUES (v_id, pg_temp.id('p'), p_stage, p_who, 'tkt-' || translate(substr(md5(v_id::text), 1, 10), '01', 'ab'),
            'probe: held', p_status::public.ticket_status, now() - interval '10 days',
            ((now() AT TIME ZONE 'UTC')::date + p_due)::timestamp AT TIME ZONE 'UTC', '[]', now() - interval '20 days');
    PERFORM set_config('session_replication_role', 'origin', true);
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.drop_ticket(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('session_replication_role', 'replica', true);
    DELETE FROM projects.stage_submissions WHERE ticket_id = p_id;
    DELETE FROM projects.tickets WHERE id = p_id;
    PERFORM set_config('session_replication_role', 'origin', true);
END $$;

CREATE FUNCTION pg_temp.send(p_ticket uuid, p_stage uuid, p_who uuid, p_status text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('session_replication_role', 'replica', true);
    DELETE FROM projects.stage_submissions WHERE ticket_id = p_ticket;
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at)
    VALUES (p_stage, p_ticket, p_who, 'probe', p_status, now() - interval '1 hour',
            CASE WHEN p_status = 'draft' THEN NULL ELSE now() - interval '1 hour' END);
    PERFORM set_config('session_replication_role', 'origin', true);
END $$;

CREATE FUNCTION pg_temp.act(p_who uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims',
        CASE WHEN p_who IS NULL THEN '' ELSE json_build_object('sub', p_who, 'role', 'authenticated')::text END, true)
$$;

-- What claiming a ticket does, as that person: 'claimed', 'not funded', or the refusal. Always undone.
CREATE FUNCTION pg_temp.claim(p_who uuid, p_ticket uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_out text;
BEGIN
    PERFORM pg_temp.act(p_who);
    BEGIN
        SET LOCAL ROLE authenticated;
        EXECUTE format('SELECT projects.claim_ticket(%L::uuid, %L::uuid, %L::jsonb)', p_ticket, p_who, current_setting('probe.legal'));
        RESET ROLE;
        RAISE EXCEPTION USING ERRCODE = 'PX001', MESSAGE = (
            SELECT CASE WHEN t.current_assignee_id = p_who AND t.status = 'claimed' THEN 'claimed' ELSE 'not funded' END
              FROM projects.tickets t WHERE t.id = p_ticket);
    EXCEPTION
        WHEN SQLSTATE 'PX001' THEN v_out := SQLERRM;
        WHEN OTHERS THEN v_out := SQLSTATE || ' ' || SQLERRM;
    END;
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    RETURN v_out;
END $$;

CREATE FUNCTION pg_temp.paused_text() RETURNS text LANGUAGE sql AS $$
    SELECT '23514 You have overdue work on this stage. Send it before you claim another ticket here.'
$$;

-- The two reads, as that person.
CREATE FUNCTION pg_temp.claimable(p_who uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE v uuid[];
BEGIN
    PERFORM pg_temp.act(p_who);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT projects.get_claimable_ticket_ids(%L::uuid)', current_setting('probe.p')) INTO v;
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;
CREATE FUNCTION pg_temp.late_on(p_who uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE v uuid[];
BEGIN
    PERFORM pg_temp.act(p_who);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT projects.get_my_overdue_stage_ids(%L::uuid)', current_setting('probe.p')) INTO v;
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;

SELECT set_config('probe.t1', pg_temp.open_ticket(pg_temp.id('s1'))::text, true) IS NOT NULL AS t1,
       set_config('probe.t2', pg_temp.open_ticket(pg_temp.id('s2'))::text, true) IS NOT NULL AS t2 \g /dev/null
-- #endregion

-- #region 1–2. The claim
DO $$
DECLARE
    f uuid := pg_temp.id('f');
    g uuid := pg_temp.id('g');
    s1 uuid := pg_temp.id('s1');
    t1 uuid := pg_temp.id('t1');
    t2 uuid := pg_temp.id('t2');
    v_late uuid;
    v text;
BEGIN
    v := pg_temp.claim(f, t1);
    PERFORM pg_temp.ok(v = 'claimed', format('0 fixture: late on nothing, F claims on the stage (%s)', v));

    v_late := pg_temp.holds(f, s1, -3);
    PERFORM set_config('probe.late', v_late::text, true);
    v := pg_temp.claim(f, t1);
    PERFORM pg_temp.ok(v = pg_temp.paused_text(), format('1 three days late with nothing sent, a claim on that stage is refused (%s)', v));
    PERFORM pg_temp.ok((SELECT t.status = 'todo' AND t.current_assignee_id IS NULL FROM projects.tickets t WHERE t.id = t1)
        AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t1),
        '1 ... and the ticket stays in the pool with nothing held');
    v := pg_temp.claim(f, t2);
    PERFORM pg_temp.ok(v = 'claimed', format('1 a claim on another stage of the same project lands (%s)', v));
    v := pg_temp.claim(g, t1);
    PERFORM pg_temp.ok(v = 'claimed', format('1 somebody who is not late claims on that stage (%s)', v));

    PERFORM pg_temp.send(v_late, s1, f, 'draft');
    v := pg_temp.claim(f, t1);
    PERFORM pg_temp.ok(v = pg_temp.paused_text(), format('2 a draft lifts nothing (%s)', v));
    PERFORM pg_temp.send(v_late, s1, f, 'pending_review');
    v := pg_temp.claim(f, t1);
    PERFORM pg_temp.ok(v = 'claimed', format('2 once it is sent, they claim there again (%s)', v));
    PERFORM pg_temp.send(v_late, s1, f, 'revisions_requested');
    v := pg_temp.claim(f, t1);
    PERFORM pg_temp.ok(v = 'claimed', format('2 ... and still do when the client sends it back (%s)', v));
    PERFORM pg_temp.drop_ticket(v_late);

    v_late := pg_temp.holds(f, s1, 0);
    v := pg_temp.claim(f, t1);
    PERFORM pg_temp.ok(v = 'claimed', format('2 work due today is not late (%s)', v));
    PERFORM pg_temp.drop_ticket(v_late);

    v_late := pg_temp.holds(f, s1, -3, 'claimed');
    PERFORM pg_temp.ok(projects.fn_has_overdue_on_stage(f, s1), '2 a claim never started is late the same way');
    PERFORM set_config('session_replication_role', 'replica', true);
    UPDATE projects.projects SET status = 'on_hold' WHERE id = pg_temp.id('p');
    PERFORM pg_temp.ok(NOT projects.fn_has_overdue_on_stage(f, s1), '2 a project on hold pauses nobody: the wait is the client''s');
    UPDATE projects.projects SET status = 'active' WHERE id = pg_temp.id('p');
    PERFORM set_config('session_replication_role', 'origin', true);
    PERFORM pg_temp.drop_ticket(v_late);
END $$;
-- #endregion

-- #region 3 and 5. What the client decides, and the board's reads
SAVEPOINT manual;
DO $$
DECLARE
    f uuid := pg_temp.id('f');
    g uuid := pg_temp.id('g');
    s1 uuid := pg_temp.id('s1');
    s2 uuid := pg_temp.id('s2');
    t1 uuid := pg_temp.id('t1');
    t2 uuid := pg_temp.id('t2');
    v text;
BEGIN
    PERFORM pg_temp.ok(pg_temp.late_on(f) = '{}' AND pg_temp.claimable(f) @> ARRAY[t1, t2],
        '5 late on nothing: no stage is paused and both tickets are offered');
    PERFORM pg_temp.holds(f, s1, -3);
    PERFORM pg_temp.holds(f, s1, -1);
    PERFORM pg_temp.ok(pg_temp.late_on(f) = ARRAY[s1], '5 late twice on one stage: it is named once, to the person who is late');
    PERFORM pg_temp.ok(NOT t1 = ANY (pg_temp.claimable(f)) AND t2 = ANY (pg_temp.claimable(f)),
        '5 the board offers the other stage''s ticket and not the late one''s');
    PERFORM pg_temp.ok(pg_temp.late_on(g) = '{}' AND pg_temp.claimable(g) @> ARRAY[t1, t2],
        '5 a teammate is told of no pause and is offered both');
    PERFORM pg_temp.ok(pg_temp.late_on(pg_temp.id('owner')) = '{}', '5 the client is not told who is late by this read');

    PERFORM pg_temp.act(pg_temp.id('owner'));
    PERFORM projects.set_stage_assignment_mode(s1, 'manual');
    PERFORM projects.assign_ticket_manual(t1, f);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((SELECT t.pinned_assignee_id = f FROM projects.tickets t WHERE t.id = t1),
        '3 the client assigns a ticket on that stage to somebody late on it');
    PERFORM pg_temp.ok(t1 = ANY (pg_temp.claimable(f)) AND pg_temp.late_on(f) = ARRAY[s1],
        '5 ... and the board offers them that ticket, while the stage still reads as paused');
    v := pg_temp.claim(f, t1);
    PERFORM pg_temp.ok(v = 'claimed', format('3 ... who accepts it (%s)', v));
END $$;
ROLLBACK TO SAVEPOINT manual;
-- #endregion

-- #region 4. Automatic routing passes over anyone late
SAVEPOINT routing;
DO $$
DECLARE
    f uuid := pg_temp.id('f');
    g uuid := pg_temp.id('g');
    s1 uuid := pg_temp.id('s1');
    s2 uuid := pg_temp.id('s2');
    t1 uuid := pg_temp.id('t1');
    t3 uuid := pg_temp.open_ticket(pg_temp.id('s1'));
    v_late uuid;
    v jsonb;
    v_n integer;
BEGIN
    -- G holds more than F, so F is first in line until they are late.
    FOR i IN 1..(SELECT count(*)::integer + 3 FROM projects.tickets t
                  WHERE t.current_assignee_id = f AND projects.fn_is_work_status(t.status)) LOOP
        PERFORM pg_temp.holds(g, s2, 5);
    END LOOP;
    PERFORM pg_temp.act(pg_temp.id('owner'));
    BEGIN
        v := projects.auto_assign_round_robin(s1);
        RAISE EXCEPTION USING ERRCODE = 'PX001', MESSAGE = 'undo';
    EXCEPTION WHEN SQLSTATE 'PX001' THEN NULL;
    END;
    PERFORM pg_temp.ok((v ->> 'assignee_id')::uuid = f, format('4 round robin gives it to whoever holds least (%s)', v));

    v_late := pg_temp.holds(f, s1, -3);
    BEGIN
        v := projects.auto_assign_round_robin(s1);
        RAISE EXCEPTION USING ERRCODE = 'PX001', MESSAGE = 'undo';
    EXCEPTION WHEN SQLSTATE 'PX001' THEN NULL;
    END;
    PERFORM pg_temp.ok((v ->> 'assigned')::boolean AND (v ->> 'assignee_id')::uuid = g,
        format('4 ... and passes over them once they are late there (%s)', v));
    BEGIN
        v_n := projects.assign_parallel_stream(s1);
        v := (SELECT jsonb_agg(DISTINCT t.current_assignee_id) FROM projects.tickets t WHERE t.id IN (t1, t3));
        RAISE EXCEPTION USING ERRCODE = 'PX001', MESSAGE = 'undo';
    EXCEPTION WHEN SQLSTATE 'PX001' THEN NULL;
    END;
    PERFORM pg_temp.ok(v_n = 2 AND v = jsonb_build_array(g),
        format('4 the parallel stream gives both tickets to the one who is not (%s to %s)', v_n, v));

    PERFORM pg_temp.holds(g, s1, -2);
    v := projects.auto_assign_round_robin(s1);
    PERFORM pg_temp.ok(NOT (v ->> 'assigned')::boolean
        AND v ->> 'reason' = 'No payout-ready roster member is free of overdue work on this stage.',
        format('4 with everybody late, round robin assigns nobody and says why (%s)', v));
    v_n := projects.assign_parallel_stream(s1);
    PERFORM pg_temp.ok(v_n = 0 AND NOT EXISTS (
        SELECT 1 FROM projects.tickets t WHERE t.id IN (t1, t3) AND t.current_assignee_id IS NOT NULL),
        '4 ... and the parallel stream leaves the tickets in the pool');
    PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK TO SAVEPOINT routing;
-- #endregion

-- #region 6. Their own ticket carries on into a stage they are late on
SAVEPOINT chain;
DO $$
DECLARE
    f uuid := pg_temp.id('f');
    s1 uuid := pg_temp.id('s1');
    s2 uuid := pg_temp.id('s2');
    t uuid := pg_temp.open_ticket(pg_temp.id('s1'), jsonb_build_array(
        jsonb_build_object('stage_id', pg_temp.id('s1'), 'order', 1),
        jsonb_build_object('stage_id', pg_temp.id('s2'), 'order', 2)));
    v_next uuid;
    r record;
BEGIN
    PERFORM pg_temp.act(f);
    PERFORM projects.claim_ticket(t, f, current_setting('probe.legal')::jsonb);
    PERFORM projects.move_ticket(t, 'in_progress');
    PERFORM projects.move_ticket(t, 'in_review');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.holds(f, s2, -4);
    PERFORM pg_temp.ok(projects.fn_has_overdue_on_stage(f, s2), '6 fixture: F is late on the next stage');

    PERFORM pg_temp.act(pg_temp.id('owner'));
    v_next := projects.force_complete_stage(t);
    PERFORM pg_temp.act(NULL);
    SELECT tk.current_stage_id, tk.current_assignee_id, tk.status::text AS status INTO r FROM projects.tickets tk WHERE tk.id = t;
    PERFORM pg_temp.ok(v_next = s2 AND r.current_stage_id = s2 AND r.current_assignee_id = f AND r.status = 'in_progress',
        format('6 approved, it enters the next stage still in their hands (%s)', r));
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t AND e.project_stage_id = s2
                                  AND e.status = 'held' AND e.payee_id = f), '6 ... and its money is held for them');
END $$;
ROLLBACK TO SAVEPOINT chain;
-- #endregion

-- #region 7. Who may call what
DO $$
DECLARE
    v uuid[];
BEGIN
    PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', 'projects.fn_has_overdue_on_stage(uuid,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'projects.fn_has_overdue_on_stage(uuid,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'projects.fn_assign_ticket_core(uuid,uuid,boolean)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'projects.fn_assign_ticket_core(uuid,uuid,boolean)', 'EXECUTE'),
        '7 whether anybody is late, and the assignment core, are internal');
    PERFORM pg_temp.ok(has_function_privilege('authenticated', 'projects.get_my_overdue_stage_ids(uuid)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'projects.get_my_overdue_stage_ids(uuid)', 'EXECUTE'),
        '7 a signed-in person asks about themselves; a guest does not');
    PERFORM pg_temp.ok((SELECT bool_and(p.provolatile = 's') FROM pg_proc p
                         WHERE p.oid IN ('projects.get_my_overdue_stage_ids(uuid)'::regprocedure,
                                         'projects.get_claimable_ticket_ids(uuid)'::regprocedure,
                                         'projects.fn_has_overdue_on_stage(uuid,uuid)'::regprocedure)),
        '7 the reads are STABLE');
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
    v := projects.get_my_overdue_stage_ids(pg_temp.id('p'));
    PERFORM pg_temp.ok(v = '{}', '7 a role with no user reads no stage');
    PERFORM pg_temp.act(NULL);
END $$;

-- PostgREST runs a STABLE rpc in a read-only transaction: nothing on the read's path may lock or write.
SELECT pg_temp.holds(pg_temp.id('f'), pg_temp.id('s1'), -3) \g /dev/null
SET LOCAL transaction_read_only = on;
SELECT pg_temp.ok(pg_temp.late_on(pg_temp.id('f')) = ARRAY[pg_temp.id('s1')]
    AND NOT pg_temp.id('t1') = ANY (pg_temp.claimable(pg_temp.id('f'))),
    '7 both reads answer inside a read-only transaction');
-- #endregion

ROLLBACK;
