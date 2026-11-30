-- =============================================================================================
-- Probe: a workload report reaches the product and treats both sides fairly (PM-WP5a; Decision #597).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/workload_report_lifecycle.sql
--
-- THE DEFECTS, reproduced by execution on 2026-11-28 against the seed (rolled back), before this change:
--   W1  the assignee calling projects.file_workload_report was refused 42501 (no grant, #477);
--   W5  a business reviewer who is not the owner held review authority but read 0 rows of the
--       suspended ticket ("View tickets" hid it), so only the owner could answer;
--   W6  the owner moved the suspended ticket to `todo` through projects.move_ticket and the report
--       stayed `open`;
--   W4  the owner approved the stage, the ticket went `completed`, and the report stayed `open`;
--   W3  a lapse penalised the client only, at a dial seeded 0, with no expiry;
--   W10 nothing stopped a second open report on one ticket;
--   PRD-G11 a ticket under way with no held escrow stayed `reported_hidden` after its way out.
--
-- What is asserted (PM-WP5a ACCEPTANCE): the assignee files through the granted door, and each
-- refusal is worded; a second open report is refused on every path (uq_workload_reports_open); a
-- business reviewer who is not the owner sees the suspended ticket and raises its W_i, which resumes
-- the work and tells the reporter; a lapse penalises both sides at their dials, each penalty lapsing
-- after workload_report_penalty_days and refreshing the reporter's Standing; approving the stage closes
-- the report `acknowledged` at once and the sweep then skips it; a removal closes it too (the status
-- moves in a BEFORE trigger, which an `UPDATE OF status` trigger would miss); a reviewer's move out of
-- Hidden is refused 42501; capacity still counts the suspended ticket (X4, W7); an unfunded ticket
-- under way resumes to `todo` rather than staying suspended; the dials are seeded at #597's sizes.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …` and aborts the run.
-- Fixtures are discovered from the seed (deno task db:reset); no ids are hard-coded. Each way out runs
-- between a SAVEPOINT and a ROLLBACK TO, so none sees another.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
-- A ticket under way on a BUSINESS project, holding escrow bound to an individual payee, with a
-- description; its assignee holds no review authority, and the paying business has another active
-- member (neither owner nor assignee) who does: the reviewer W5 is about.
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN
        SELECT t.id AS ticket, t.project_id AS project, t.current_stage_id AS stage,
               t.current_assignee_id AS assignee, p.owner_user_id AS owner, p.client_business_id AS biz,
               t.workload_intensity AS wi, m.user_id AS member
          FROM projects.tickets t
          JOIN projects.projects p ON p.id = t.project_id
          JOIN org.business_members m ON m.business_id = p.client_business_id AND m.status = 'active'
                                     AND m.user_id <> p.owner_user_id AND m.user_id <> t.current_assignee_id
         WHERE t.status IN ('claimed'::ticket_status, 'in_progress'::ticket_status)
           AND t.current_assignee_id IS NOT NULL
           AND t.current_assignee_id <> p.owner_user_id
           AND t.archived_at IS NULL
           AND NOT projects.fn_is_personal_project(t.project_id)
           AND EXISTS (SELECT 1 FROM finance.escrows e
                        WHERE e.ticket_id = t.id AND e.status = 'held' AND e.payee_id IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM finance.escrows u
                            WHERE u.ticket_id = t.id AND u.status = 'held'
                              AND (u.payee_id IS NULL OR u.payee_type = 'team'::assignment_type))
           AND NOT EXISTS (SELECT 1 FROM projects.ticket_workload_reports wr
                            WHERE wr.ticket_id = t.id AND wr.status = 'open')
           AND (NULLIF(btrim(t.text_description), '') IS NOT NULL
                OR (t.description IS NOT NULL AND t.description <> '{}'::jsonb))
         ORDER BY t.id, m.user_id
    LOOP
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', c.assignee, 'role', 'authenticated')::text, true);
        CONTINUE WHEN projects.can_review_project(c.project);
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', c.member, 'role', 'authenticated')::text, true);
        CONTINUE WHEN NOT projects.can_review_project(c.project);
        PERFORM set_config('request.jwt.claims', '', true);

        PERFORM set_config('probe.ticket', c.ticket::text, true);
        PERFORM set_config('probe.project', c.project::text, true);
        PERFORM set_config('probe.stage', c.stage::text, true);
        PERFORM set_config('probe.assignee', c.assignee::text, true);
        PERFORM set_config('probe.owner', c.owner::text, true);
        PERFORM set_config('probe.biz', c.biz::text, true);
        PERFORM set_config('probe.member', c.member::text, true);
        PERFORM set_config('probe.wi', c.wi::text, true);
        RAISE NOTICE 'fixture ticket=% project=% assignee=% owner=% member=% wi=%',
            c.ticket, c.project, c.assignee, c.owner, c.member, c.wi;
        RETURN;
    END LOOP;
    RAISE EXCEPTION 'FAIL no fixture: need a business project''s ticket under way, holding bound escrow, whose business has a second active member (deno task db:reset)';
END $$;
-- #endregion

-- #region 1. The doors are granted: both to authenticated, neither to anon; the flag stays internal
DO $$
BEGIN
    IF NOT has_function_privilege('authenticated', 'projects.file_workload_report(uuid, text, numeric)', 'EXECUTE')
       OR has_function_privilege('anon', 'projects.file_workload_report(uuid, text, numeric)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 1 file_workload_report must be executable by authenticated alone (W1)';
    END IF;
    IF NOT has_function_privilege('authenticated', 'projects.answer_workload_report(uuid, numeric)', 'EXECUTE')
       OR has_function_privilege('anon', 'projects.answer_workload_report(uuid, numeric)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 1 answer_workload_report must be executable by authenticated alone (W5)';
    END IF;
    IF has_function_privilege('authenticated', 'projects.fn_flag_bad_faith_report(uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'projects.fn_charge_workload_penalty(text, uuid, text, uuid, text, text, timestamp with time zone)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'projects.fn_notify_workload_report(uuid, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 1 the bad-faith flag, the penalty writer and the notifier must stay internal';
    END IF;
    RAISE NOTICE 'PASS 1 the filing and answering doors are granted to authenticated; the penalty paths stay internal';
END $$;
-- #endregion

-- #region 2. The assignee files through the door; every refusal is worded first
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM projects.file_workload_report(current_setting('probe.ticket')::uuid, 'probe: owner files', NULL);
        RAISE EXCEPTION 'FAIL 2 the owner filed a workload report on a ticket they do not work';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 2 owner refused [%]', SQLERRM;
    END;
END $$;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.assignee'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_report uuid;
BEGIN
    BEGIN
        PERFORM projects.file_workload_report(current_setting('probe.ticket')::uuid, '   ', NULL);
        RAISE EXCEPTION 'FAIL 2 a blank reason was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN
        RAISE NOTICE 'PASS 2 blank reason refused [%]', SQLERRM;
    END;
    BEGIN
        PERFORM projects.file_workload_report(current_setting('probe.ticket')::uuid, 'probe: lower',
            current_setting('probe.wi')::numeric);
        RAISE EXCEPTION 'FAIL 2 a suggested W_i not above the current one was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN
        RAISE NOTICE 'PASS 2 suggestion at or below the current W_i refused [%]', SQLERRM;
    END;

    v_report := projects.file_workload_report(current_setting('probe.ticket')::uuid,
        'probe: the weighting is too low for the work', current_setting('probe.wi')::numeric + 1);
    PERFORM set_config('probe.report', v_report::text, true);
END $$;
RESET ROLE;
DO $$
DECLARE
    t record;
    w record;
BEGIN
    SELECT status, current_assignee_id, hidden_until, workload_report_id INTO t
      FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    SELECT status, reporter_user_id, claimed_intensity, reported_intensity INTO w
      FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF t.status <> 'reported_hidden'::ticket_status OR t.hidden_until IS NULL
       OR t.workload_report_id IS DISTINCT FROM current_setting('probe.report')::uuid
       OR t.current_assignee_id IS DISTINCT FROM current_setting('probe.assignee')::uuid THEN
        RAISE EXCEPTION 'FAIL 2 the door did not suspend the ticket: % (report %)', t.status, t.workload_report_id;
    END IF;
    IF w.status <> 'open'::projects.workload_report_status
       OR w.reporter_user_id IS DISTINCT FROM current_setting('probe.assignee')::uuid
       OR w.claimed_intensity IS DISTINCT FROM current_setting('probe.wi')::numeric
       OR w.reported_intensity IS DISTINCT FROM current_setting('probe.wi')::numeric + 1 THEN
        RAISE EXCEPTION 'FAIL 2 the report row is wrong: %', row_to_json(w);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM comms.notifications n
                    WHERE n.type = 'workload_report.filed' AND n.user_id = current_setting('probe.owner')::uuid
                      AND n.entity_id = current_setting('probe.ticket')::uuid)
       OR EXISTS (SELECT 1 FROM comms.notifications n
                   WHERE n.type = 'workload_report.filed' AND n.user_id = current_setting('probe.assignee')::uuid
                     AND n.entity_id = current_setting('probe.ticket')::uuid) THEN
        RAISE EXCEPTION 'FAIL 2 the client was not told workload_report.filed, or the reporter was';
    END IF;
    RAISE NOTICE 'PASS 2 the assignee filed through the door: suspended, the report bound, the client told';
END $$;
-- #endregion

-- #region 3. One open report per ticket, on every path (W10)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.assignee'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM projects.file_workload_report(current_setting('probe.ticket')::uuid, 'probe: again', NULL);
        RAISE EXCEPTION 'FAIL 3 the door filed a second open report';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN
        RAISE NOTICE 'PASS 3 door refused the second report [%]', SQLERRM;
    END;
    BEGIN
        INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
        VALUES (current_setting('probe.ticket')::uuid, current_setting('probe.assignee')::uuid, 'probe: table');
        RAISE EXCEPTION 'FAIL 3 a second open report was inserted through the table';
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'PASS 3 the table refused a second open report [%]', SQLERRM;
    END;
END $$;
RESET ROLE;
DO $$
BEGIN
    BEGIN
        INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
        VALUES (current_setting('probe.ticket')::uuid, current_setting('probe.assignee')::uuid, 'probe: service');
        RAISE EXCEPTION 'FAIL 3 a second open report was inserted with RLS bypassed';
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'PASS 3 uq_workload_reports_open holds with RLS bypassed [%]', SQLERRM;
    END;
END $$;
-- #endregion

-- #region 4. W5: a business reviewer who is not the owner sees the suspended ticket and its report
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.member'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    IF (SELECT count(*) FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL 4 the business reviewer cannot see the suspended ticket (W5)';
    END IF;
    IF (SELECT count(*) FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL 4 the business reviewer cannot see the report';
    END IF;
    RAISE NOTICE 'PASS 4 the business reviewer sees the suspended ticket and its report';
END $$;
RESET ROLE;
-- #endregion

-- #region 5. W6: nobody moves a ticket out of Hidden; the report stays the way out
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_who text;
BEGIN
    FOREACH v_who IN ARRAY ARRAY[current_setting('probe.owner'), current_setting('probe.member')] LOOP
        PERFORM set_config('request.jwt.claims', json_build_object('sub', v_who, 'role', 'authenticated')::text, true);
        BEGIN
            PERFORM projects.move_ticket(current_setting('probe.ticket')::uuid, 'todo'::ticket_status);
            RAISE EXCEPTION 'FAIL 5 % moved the suspended ticket out of Hidden', v_who;
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS 5 move out of Hidden refused for % [%]', v_who, SQLERRM;
        END;
    END LOOP;
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
    BEGIN
        UPDATE projects.tickets SET status = 'todo' WHERE id = current_setting('probe.ticket')::uuid;
        RAISE EXCEPTION 'FAIL 5 the owner''s direct statement moved the suspended ticket';
    EXCEPTION WHEN insufficient_privilege THEN
        IF SQLERRM NOT LIKE 'Answer the workload report%' THEN
            RAISE EXCEPTION 'FAIL 5 refused with the wrong sentence: %', SQLERRM;
        END IF;
        RAISE NOTICE 'PASS 5 the owner''s direct move refused [%]', SQLERRM;
    END;
END $$;
RESET ROLE;
DO $$
BEGIN
    IF (SELECT status FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid) <> 'reported_hidden'::ticket_status
       OR (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid)
          <> 'open'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL 5 a refused move changed the ticket or its report';
    END IF;
    RAISE NOTICE 'PASS 5 the ticket stays suspended and its report open';
END $$;
SAVEPOINT suspended;
-- #endregion

-- #region 6. W5: the business reviewer answers by raising W_i; the work resumes and the reporter is told
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.assignee'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM projects.answer_workload_report(current_setting('probe.report')::uuid,
            current_setting('probe.wi')::numeric + 2);
        RAISE EXCEPTION 'FAIL 6 the reporter answered their own report';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 6 the reporter refused [%]', SQLERRM;
    END;
END $$;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.member'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_out jsonb;
BEGIN
    BEGIN
        PERFORM projects.answer_workload_report(current_setting('probe.report')::uuid,
            current_setting('probe.wi')::numeric);
        RAISE EXCEPTION 'FAIL 6 an answer that does not raise W_i was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN
        RAISE NOTICE 'PASS 6 an answer at the current W_i refused [%]', SQLERRM;
    END;
    v_out := projects.answer_workload_report(current_setting('probe.report')::uuid,
        current_setting('probe.wi')::numeric + 1);
    IF v_out->>'report_status' <> 'adjusted' OR v_out->>'ticket_status' <> 'in_progress'
       OR (v_out->>'workload_intensity')::numeric <> current_setting('probe.wi')::numeric + 1 THEN
        RAISE EXCEPTION 'FAIL 6 the answer did not resolve and resume: %', v_out;
    END IF;
    BEGIN
        PERFORM projects.answer_workload_report(current_setting('probe.report')::uuid,
            current_setting('probe.wi')::numeric + 2);
        RAISE EXCEPTION 'FAIL 6 a closed report was answered again';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN
        RAISE NOTICE 'PASS 6 a second answer refused [%]', SQLERRM;
    END;
END $$;
RESET ROLE;
DO $$
BEGIN
    IF (SELECT hidden_until FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 6 the answered ticket is still hidden';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM comms.notifications n
                    WHERE n.type = 'workload_report.answered' AND n.user_id = current_setting('probe.assignee')::uuid
                      AND n.entity_id = current_setting('probe.ticket')::uuid) THEN
        RAISE EXCEPTION 'FAIL 6 the reporter was not told workload_report.answered';
    END IF;
    IF EXISTS (SELECT 1 FROM security.penalties WHERE source_id = current_setting('probe.report')::uuid) THEN
        RAISE EXCEPTION 'FAIL 6 an answered report penalised somebody';
    END IF;
    RAISE NOTICE 'PASS 6 a business reviewer who is not the owner raised W_i: adjusted, resumed, the reporter told';
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 7. W3: a lapse penalises both sides at their dials; each penalty lapses; Standing refreshes
UPDATE projects.ticket_workload_reports SET hidden_until = now() - interval '1 minute'
WHERE id = current_setting('probe.report')::uuid;
DO $$
DECLARE
    v_status projects.workload_report_status;
    v_client record;
    v_reporter record;
    v_days integer := (SELECT (value #>> '{}')::integer FROM security.platform_params WHERE key = 'workload_report_penalty_days');
    v_client_dial numeric := (SELECT (value #>> '{}')::numeric FROM security.platform_params WHERE key = 'client_no_adjust_penalty');
    v_reporter_dial numeric := (SELECT (value #>> '{}')::numeric FROM security.platform_params WHERE key = 'reporter_no_response_penalty');
    v_standing numeric;
BEGIN
    -- The sweep is the platform's (a cron job, no user): no JWT is in play.
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM projects.fn_resolve_expired_workload_reports();
    SELECT status INTO v_status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF v_status <> 'expired_penalized'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL 7 the lapsed report is %', v_status;
    END IF;
    IF (SELECT status FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid) <> 'in_progress'::ticket_status THEN
        RAISE EXCEPTION 'FAIL 7 the lapsed ticket did not resume';
    END IF;

    -- Both sides on trust_score (Decision #629): the client is the business, the reporter the assignee.
    SELECT * INTO v_client FROM security.penalties
     WHERE source_type = 'workload_report' AND source_id = current_setting('probe.report')::uuid
       AND penalty_type = 'trust_score' AND subject_type = 'business';
    SELECT * INTO v_reporter FROM security.penalties
     WHERE source_type = 'workload_report' AND source_id = current_setting('probe.report')::uuid
       AND penalty_type = 'trust_score' AND subject_id = current_setting('probe.assignee')::uuid;
    IF (SELECT count(*) FROM security.penalties
         WHERE source_type = 'workload_report' AND source_id = current_setting('probe.report')::uuid) <> 2 THEN
        RAISE EXCEPTION 'FAIL 7 a lapse wrote % penalties — expected one per side',
            (SELECT count(*) FROM security.penalties WHERE source_id = current_setting('probe.report')::uuid);
    END IF;
    IF v_client.subject_type <> 'business' OR v_client.subject_id IS DISTINCT FROM current_setting('probe.biz')::uuid
       OR v_client.severity IS DISTINCT FROM v_client_dial THEN
        RAISE EXCEPTION 'FAIL 7 the client penalty is % % at % — expected business % at the dial %',
            v_client.subject_type, v_client.subject_id, v_client.severity, current_setting('probe.biz'), v_client_dial;
    END IF;
    IF v_reporter.subject_id IS DISTINCT FROM current_setting('probe.assignee')::uuid
       OR v_reporter.subject_type NOT IN ('freelancer', 'user')
       OR v_reporter.severity IS DISTINCT FROM v_reporter_dial THEN
        RAISE EXCEPTION 'FAIL 7 the reporter penalty is % % at % — expected the assignee at the dial %',
            v_reporter.subject_type, v_reporter.subject_id, v_reporter.severity, v_reporter_dial;
    END IF;
    IF v_client.expires_at IS NULL OR v_reporter.expires_at IS NULL
       OR abs(extract(epoch FROM v_client.expires_at - (now() + make_interval(days => v_days)))) > 60
       OR abs(extract(epoch FROM v_reporter.expires_at - (now() + make_interval(days => v_days)))) > 60 THEN
        RAISE EXCEPTION 'FAIL 7 the penalties do not lapse after % days: % / %', v_days, v_client.expires_at, v_reporter.expires_at;
    END IF;

    -- Standing sees the reporter's penalty when the reporter holds a Standing row (#597 flag (b));
    -- its term is the active trust_score sum alone (Decision #629).
    SELECT s.penalty_severity INTO v_standing FROM org.entity_standing s
     WHERE s.subject_type::text = v_reporter.subject_type AND s.subject_id = v_reporter.subject_id;
    IF FOUND AND v_standing IS DISTINCT FROM (
        SELECT COALESCE(sum(p.severity), 0) FROM security.penalties p
         WHERE p.subject_type = v_reporter.subject_type AND p.subject_id = v_reporter.subject_id
           AND p.penalty_type = 'trust_score'
           AND p.status = 'active' AND (p.expires_at IS NULL OR p.expires_at > now())) THEN
        RAISE EXCEPTION 'FAIL 7 the reporter''s Standing penalty_severity % is not their active trust_score sum', v_standing;
    END IF;

    IF (SELECT count(DISTINCT n.user_id) FROM comms.notifications n
         WHERE n.type = 'workload_report.lapsed' AND n.entity_id = current_setting('probe.ticket')::uuid
           AND n.user_id IN (current_setting('probe.assignee')::uuid, current_setting('probe.owner')::uuid)) <> 2 THEN
        RAISE EXCEPTION 'FAIL 7 the reporter and the client were not both told workload_report.lapsed';
    END IF;
    RAISE NOTICE 'PASS 7 a lapse penalised the client (%) and the reporter (%) at their dials, lapsing in % days; both told; Standing %',
        v_client_dial, v_reporter_dial, v_days, COALESCE(v_standing::text, 'none held');
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 8. W4: approving the stage closes the report `acknowledged` at once, and the sweep skips it
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
SELECT projects.approve_stage(current_setting('probe.project')::uuid, current_setting('probe.stage')::uuid) IS NOT NULL AS approved;
RESET ROLE;
DO $$
DECLARE
    w record;
    v_n integer;
BEGIN
    SELECT status, resolved_at INTO w FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF w.status <> 'acknowledged'::projects.workload_report_status OR w.resolved_at IS NULL THEN
        RAISE EXCEPTION 'FAIL 8 approving the stage left the report % (W4)', w.status;
    END IF;
    IF (SELECT status FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid)
       NOT IN ('completed'::ticket_status, 'in_progress'::ticket_status) THEN
        RAISE EXCEPTION 'FAIL 8 the approved ticket is %',
            (SELECT status FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid);
    END IF;
    UPDATE projects.ticket_workload_reports SET hidden_until = '2001-01-01 00:00:00+00'
    WHERE id = current_setting('probe.report')::uuid;
    v_n := projects.fn_resolve_expired_workload_reports('2001-01-01 00:01:00+00');
    IF v_n <> 0
       OR (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid)
          <> 'acknowledged'::projects.workload_report_status
       OR EXISTS (SELECT 1 FROM security.penalties WHERE source_id = current_setting('probe.report')::uuid) THEN
        RAISE EXCEPTION 'FAIL 8 the sweep touched the settled ticket''s report (closed %)', v_n;
    END IF;
    RAISE NOTICE 'PASS 8 approving the stage closed the report acknowledged; the sweep skipped it; nobody penalised';
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 9. W4 through a removal: the status moves in a BEFORE trigger, and the report still closes
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_participant uuid;
BEGIN
    SELECT pp.id INTO v_participant
      FROM projects.project_participants pp
     WHERE pp.project_id = current_setting('probe.project')::uuid
       AND pp.profile_id = current_setting('probe.assignee')::uuid
       AND pp.profile_type = 'freelancer'
     ORDER BY pp.id LIMIT 1;
    IF v_participant IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: the assignee has no freelancer participant row on the project';
    END IF;
    PERFORM projects.remove_project_member(current_setting('probe.project')::uuid, v_participant,
                                           current_setting('probe.stage')::uuid);
END $$;
RESET ROLE;
DO $$
BEGIN
    IF (SELECT status FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid) <> 'backlog'::ticket_status THEN
        RAISE EXCEPTION 'FAIL 9 the removal left the ticket %',
            (SELECT status FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid);
    END IF;
    IF (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid)
       <> 'acknowledged'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL 9 the removal left the report % — a column-list trigger missed the BEFORE trigger''s status',
            (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid);
    END IF;
    RAISE NOTICE 'PASS 9 removing the reporter closed the report acknowledged';
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 10. X4 / W7: capacity still counts the suspended ticket
DO $$
DECLARE
    v_other uuid;
    v_current numeric;
    v_expected numeric;
BEGIN
    SELECT t.id INTO v_other FROM projects.tickets t
     WHERE t.id <> current_setting('probe.ticket')::uuid AND t.workload_intensity IS NOT NULL
     ORDER BY t.id LIMIT 1;
    v_current := (projects.check_ticket_capacity(v_other, current_setting('probe.assignee')::uuid) ->> 'global_current')::numeric;
    SELECT COALESCE(sum(t.workload_intensity), 0) INTO v_expected FROM projects.tickets t
     WHERE t.current_assignee_id = current_setting('probe.assignee')::uuid AND t.id <> v_other
       AND t.status IN ('claimed', 'in_progress', 'in_review', 'reported_hidden');
    IF v_current IS DISTINCT FROM v_expected
       OR NOT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.id = current_setting('probe.ticket')::uuid
                        AND t.status = 'reported_hidden'::ticket_status) THEN
        RAISE EXCEPTION 'FAIL 10 capacity reads % — expected % with the suspended ticket counted', v_current, v_expected;
    END IF;
    RAISE NOTICE 'PASS 10 capacity counts the suspended ticket (global %)', v_current;
END $$;
-- #endregion

-- #region 11. PRD-G11: a ticket under way that holds no escrow resumes to `todo`, never stays suspended
-- The seed no longer carries such a ticket (#165 forbids starting one), so a legacy row is built with
-- the triggers off: an unassigned ticket of a project that carries money is put in progress for the
-- fixture's assignee, with nothing held.
DO $$
DECLARE
    v_ticket uuid;
    v_owner uuid;
BEGIN
    SELECT t.id, COALESCE(p.client_user_id, p.owner_user_id) INTO v_ticket, v_owner
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
     WHERE t.status IN ('backlog'::ticket_status, 'todo'::ticket_status)
       AND t.current_assignee_id IS NULL AND t.archived_at IS NULL
       AND NOT projects.fn_is_personal_project(t.project_id)
       AND COALESCE(p.client_user_id, p.owner_user_id) <> current_setting('probe.assignee')::uuid
       AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t.id AND e.status IN ('held', 'reserved'))
     ORDER BY t.id LIMIT 1;
    IF v_ticket IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need an unassigned, unfunded ticket on a project that carries money';
    END IF;
    SET LOCAL session_replication_role = replica;
    UPDATE projects.tickets
       SET status = 'in_progress', current_assignee_id = current_setting('probe.assignee')::uuid, claimed_at = now()
     WHERE id = v_ticket;
    SET LOCAL session_replication_role = origin;
    PERFORM set_config('probe.unfunded', v_ticket::text, true);
    PERFORM set_config('probe.unfunded_owner', v_owner::text, true);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.assignee'), 'role', 'authenticated')::text, true);
SELECT set_config('probe.unfunded_report',
    projects.file_workload_report(current_setting('probe.unfunded')::uuid, 'probe: unfunded', NULL)::text, true);
RESET ROLE;
SAVEPOINT unfunded;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.unfunded_owner'), 'role', 'authenticated')::text, true);
SELECT projects.answer_workload_report(current_setting('probe.unfunded_report')::uuid,
    (SELECT workload_intensity + 1 FROM projects.tickets WHERE id = current_setting('probe.unfunded')::uuid)) IS NOT NULL AS answered;
RESET ROLE;
DO $$
DECLARE
    t record;
BEGIN
    SELECT status, current_assignee_id, hidden_until INTO t FROM projects.tickets WHERE id = current_setting('probe.unfunded')::uuid;
    IF t.status <> 'todo'::ticket_status OR t.hidden_until IS NOT NULL
       OR t.current_assignee_id IS DISTINCT FROM current_setting('probe.assignee')::uuid THEN
        RAISE EXCEPTION 'FAIL 11 the answered unfunded ticket is % (hidden_until %) — expected todo, unhidden, assignee kept',
            t.status, t.hidden_until;
    END IF;
    RAISE NOTICE 'PASS 11 an answered unfunded ticket resumes to todo with its assignee';
END $$;
ROLLBACK TO SAVEPOINT unfunded;
UPDATE projects.ticket_workload_reports SET hidden_until = now() - interval '1 minute'
WHERE id = current_setting('probe.unfunded_report')::uuid;
DO $$
BEGIN
    -- The sweep is the platform's (a cron job, no user): no JWT is in play.
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM projects.fn_resolve_expired_workload_reports();
    IF (SELECT status FROM projects.tickets WHERE id = current_setting('probe.unfunded')::uuid) <> 'todo'::ticket_status
       OR (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.unfunded_report')::uuid)
          <> 'expired_penalized'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL 11 the lapsed unfunded ticket is % — expected todo (sweep log: %)',
            (SELECT status FROM projects.tickets WHERE id = current_setting('probe.unfunded')::uuid),
            (SELECT string_agg(message, ' | ') FROM ops.log_entries
              WHERE client_id LIKE 'scheduler:projects-resolve-workload-reports:%');
    END IF;
    RAISE NOTICE 'PASS 11 a lapsed unfunded ticket resumes to todo (PRD-G11)';
END $$;
-- #endregion

-- #region 12. The dials are seeded at Decision #597's sizes
DO $$
DECLARE
    v_bad text;
BEGIN
    SELECT string_agg(e.key || '=' || COALESCE(pp.value::text, 'missing'), ', ') INTO v_bad
      FROM (VALUES ('client_no_adjust_penalty', '2'), ('reporter_no_response_penalty', '1'),
                   ('freelancer_bad_faith_penalty', '3'), ('workload_report_penalty_days', '90')) e(key, want)
      LEFT JOIN security.platform_params pp ON pp.key = e.key
     WHERE pp.value IS DISTINCT FROM e.want::jsonb;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 12 the workload-report dials differ from #597 (2 / 1 / 3, 90 days): %', v_bad;
    END IF;
    RAISE NOTICE 'PASS 12 the dials are 2 / 1 / 3 with a 90-day lapse';
END $$;
-- #endregion

ROLLBACK;
