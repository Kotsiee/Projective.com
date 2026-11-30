-- =============================================================================================
-- Probe: the reviewer's doors (T&S R3; Decisions #148, #340 T4, #533, #632) — ops.list_reports_for_review,
-- ops.read_report_subject and ops.resolve_report: operators only, notes required, resolved once;
-- actioning writes the author's penalty (R4), moves their Standing across a rung (R5) and tells them
-- once (moderation.action, never who reported); a reporter is told only that it was reviewed.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/report_desk.sql
--
-- Fixtures: the seeded freelancer at the highest rung (2+) as an author F, a seeded DM and its sender
-- as an author D, a reporter R, a signed-in non-operator N and an operator OP made inside the transaction.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_f uuid;
    v_level smallint;
    v_score numeric;
    v_floor numeric;
    v_msg uuid;
    v_d uuid;
    v_people uuid[];
    v_rep uuid;
BEGIN
    SELECT s.subject_id, s.level, s.score, l.min_score INTO v_f, v_level, v_score, v_floor
      FROM org.entity_standing s JOIN org.standing_levels l ON l.level = s.level
     WHERE s.subject_type = 'freelancer' AND s.level >= 2
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = s.subject_id)
     ORDER BY s.level DESC, s.score DESC LIMIT 1;
    SELECT m.id, m.sender_user_id INTO v_msg, v_d FROM comms.dm_messages m
     WHERE m.sender_user_id IS NOT NULL AND m.sender_user_id <> v_f
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = m.sender_user_id)
     ORDER BY m.id LIMIT 1;
    SELECT array_agg(user_id) INTO v_people FROM (
        SELECT u.user_id FROM org.users_public u
         WHERE u.user_id NOT IN (v_f, COALESCE(v_d, v_f))
           AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
         ORDER BY u.user_id LIMIT 3) q;
    IF v_f IS NULL OR v_msg IS NULL OR coalesce(array_length(v_people, 1), 0) < 3 THEN
        RAISE EXCEPTION 'FAIL no fixture: need a rung-2 freelancer, a seeded DM and three more people (deno task db:reset)';
    END IF;
    INSERT INTO ops.admin_users (user_id) VALUES (v_people[3]) ON CONFLICT (user_id) DO NOTHING;
    PERFORM org.fn_recompute_standing('freelancer', v_f);
    SELECT s.score, s.level INTO v_score, v_level FROM org.entity_standing s
     WHERE s.subject_type = 'freelancer' AND s.subject_id = v_f;
    PERFORM set_config('probe.f', v_f::text, true);
    PERFORM set_config('probe.d', v_d::text, true);
    PERFORM set_config('probe.r', v_people[1]::text, true);
    PERFORM set_config('probe.n', v_people[2]::text, true);
    PERFORM set_config('probe.op', v_people[3]::text, true);
    PERFORM set_config('probe.level', v_level::text, true);
    -- Enough to take F just under their rung's floor, inside the ceiling.
    PERFORM set_config('probe.cross', LEAST(v_score - v_floor + 1, 50)::text, true);

    -- A person's report on F (harassment), one on F to dismiss (spam), a child_safety one, and a
    -- detector's finding on the seeded DM that names it by id.
    INSERT INTO ops.reports (source, reporter_user_id, reported_subject_type, reported_subject_id, reported_user_id, reason, evidence_snapshot)
    VALUES ('user', v_people[1], 'dm_message', gen_random_uuid(), v_f, 'harassment', '{"subjectType":"dm_message"}')
    RETURNING id INTO v_rep;
    PERFORM set_config('probe.rep_a', v_rep::text, true);
    INSERT INTO ops.reports (source, reporter_user_id, reported_subject_type, reported_subject_id, reported_user_id, reason, evidence_snapshot)
    VALUES ('user', v_people[1], 'dm_message', gen_random_uuid(), v_f, 'spam_or_scam', '{"subjectType":"dm_message"}')
    RETURNING id INTO v_rep;
    PERFORM set_config('probe.rep_d', v_rep::text, true);
    INSERT INTO ops.reports (source, reporter_user_id, reported_subject_type, reported_subject_id, reported_user_id, reason, evidence_snapshot)
    VALUES ('user', v_people[1], 'dm_message', gen_random_uuid(), v_f, 'child_safety', '{"subjectType":"dm_message"}')
    RETURNING id INTO v_rep;
    PERFORM set_config('probe.rep_cs', v_rep::text, true);
    INSERT INTO ops.reports (source, detector, reported_subject_type, reported_subject_id, reported_user_id, reason, evidence_snapshot)
    VALUES ('automated', 'fragmentation', 'dm_message', v_msg, v_d, 'evasion_fragmentation',
            jsonb_build_object('ids', jsonb_build_array(v_msg::text), 'categories', '["phone"]'::jsonb, 'scores', '{"phone":0.9}'::jsonb))
    RETURNING id INTO v_rep;
    PERFORM set_config('probe.rep_auto', v_rep::text, true);
    RAISE NOTICE 'PASS fixtures: F % at rung %, DM author %, four pending reports', v_f, v_level, v_d;
END $$;
-- #endregion

-- #region 1. Nobody but an operator reaches a door
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
DO $$
BEGIN
    BEGIN PERFORM ops.list_reports_for_review('pending', NULL, NULL); RAISE EXCEPTION 'FAIL anon read the queue';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM ops.resolve_report(current_setting('probe.rep_a')::uuid, 'dismissed', 'x', NULL, NULL); RAISE EXCEPTION 'FAIL anon resolved';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RAISE NOTICE 'PASS a guest reaches no reviewer door (42501)';
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('probe.n'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN PERFORM ops.list_reports_for_review('pending', NULL, NULL); RAISE EXCEPTION 'FAIL a non-operator read the queue';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM ops.read_report_subject(current_setting('probe.rep_auto')::uuid); RAISE EXCEPTION 'FAIL a non-operator opened a report''s rows';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM ops.resolve_report(current_setting('probe.rep_a')::uuid, 'actioned', 'x', NULL, NULL); RAISE EXCEPTION 'FAIL a non-operator resolved';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RAISE NOTICE 'PASS a signed-in non-operator reaches no reviewer door (42501)';
END $$;
RESET ROLE;
-- #endregion

-- #region 2. The operator's queue, child_safety first; the rows a finding names
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('probe.op'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_q jsonb;
    v_first jsonb;
    v_mine jsonb;
    v_read jsonb;
BEGIN
    v_q := ops.list_reports_for_review('pending', NULL, NULL);
    v_first := v_q -> 'items' -> 0;
    IF v_first ->> 'reason' <> 'child_safety' THEN
        RAISE EXCEPTION 'FAIL the pending queue does not open with child_safety: %', v_first ->> 'reason';
    END IF;
    IF (v_q -> 'counts' ->> 'childSafety')::int < 1 OR (v_q -> 'counts' ->> 'pending')::int < 4 THEN
        RAISE EXCEPTION 'FAIL the counts miss the fixtures: %', v_q -> 'counts';
    END IF;
    SELECT i INTO v_mine FROM jsonb_array_elements(v_q -> 'items') i WHERE i ->> 'id' = current_setting('probe.rep_a');
    IF v_mine IS NULL OR v_mine -> 'author' ->> 'userId' <> current_setting('probe.f')
       OR jsonb_typeof(v_mine -> 'refusals') <> 'array' OR jsonb_typeof(v_mine -> 'penalties') <> 'array'
       OR v_q -> 'defaults' -> 'harassment' IS NULL OR v_q -> 'max' ->> 'severity' IS NULL THEN
        RAISE EXCEPTION 'FAIL an item lacks its author, refusals, penalties or the dials: %', v_mine;
    END IF;
    IF jsonb_array_length(ops.list_reports_for_review('pending', 'automated', 'fragmentation') -> 'items') < 1 THEN
        RAISE EXCEPTION 'FAIL the source and detector filter dropped the finding';
    END IF;
    BEGIN PERFORM ops.list_reports_for_review('open', NULL, NULL); RAISE EXCEPTION 'FAIL an unknown status was read';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

    v_read := ops.read_report_subject(current_setting('probe.rep_auto')::uuid);
    IF v_read -> 'subject' ->> 'id' IS NULL OR jsonb_array_length(v_read -> 'referenced') <> 1 THEN
        RAISE EXCEPTION 'FAIL the finding''s rows were not opened: %', v_read;
    END IF;
    RAISE NOTICE 'PASS the operator''s queue opens with child_safety, carries author, refusals, penalties and dials, filters by source and detector; a finding''s rows open';
END $$;
RESET ROLE;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM security.audit_logs a WHERE a.action = 'report.subject_read'
                    AND a.entity_id = current_setting('probe.rep_auto')::uuid AND a.user_id = current_setting('probe.op')::uuid) THEN
        RAISE EXCEPTION 'FAIL opening a report''s rows left no audit row';
    END IF;
    RAISE NOTICE 'PASS opening a report''s rows is audited (the operator and the report)';
END $$;
-- #endregion

-- #region 3. Resolving: notes required; actioned penalises, demotes and tells the author once
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('probe.op'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_out jsonb;
BEGIN
    BEGIN PERFORM ops.resolve_report(current_setting('probe.rep_a')::uuid, 'actioned', '   ', NULL, NULL); RAISE EXCEPTION 'FAIL resolved without notes';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN PERFORM ops.resolve_report(current_setting('probe.rep_a')::uuid, 'escalated', 'x', NULL, NULL); RAISE EXCEPTION 'FAIL an unknown outcome';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN PERFORM ops.resolve_report(current_setting('probe.rep_d')::uuid, 'dismissed', 'x', 5, NULL); RAISE EXCEPTION 'FAIL a dismissal took a size';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    v_out := ops.resolve_report(current_setting('probe.rep_a')::uuid, 'actioned', 'Threats in the thread; upheld.',
                                current_setting('probe.cross')::numeric, 30);
    IF v_out ->> 'status' <> 'actioned' OR v_out ->> 'penaltyId' IS NULL THEN
        RAISE EXCEPTION 'FAIL actioning answered %', v_out;
    END IF;
    PERFORM set_config('probe.pen', v_out ->> 'penaltyId', true);
    BEGIN PERFORM ops.resolve_report(current_setting('probe.rep_a')::uuid, 'dismissed', 'again', NULL, NULL); RAISE EXCEPTION 'FAIL a resolved report was resolved again';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
    RAISE NOTICE 'PASS no notes, an unknown outcome or a sized dismissal → 22023; actioned once; again → 55000';
END $$;
RESET ROLE;

DO $$
DECLARE
    r ops.reports%ROWTYPE;
    s org.entity_standing%ROWTYPE;
    v_body text;
BEGIN
    SELECT * INTO r FROM ops.reports WHERE id = current_setting('probe.rep_a')::uuid;
    IF r.resolved_by IS DISTINCT FROM current_setting('probe.op')::uuid OR r.resolved_at IS NULL
       OR r.resolution_notes <> 'Threats in the thread; upheld.' THEN
        RAISE EXCEPTION 'FAIL the resolution was not recorded with its reviewer and time: %', row_to_json(r);
    END IF;
    IF (SELECT count(*) FROM security.penalties p WHERE p.source_id = r.id AND p.source_type = 'content_report'
          AND p.subject_type = 'freelancer' AND p.subject_id = current_setting('probe.f')::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL actioning did not write exactly one content penalty on the author';
    END IF;
    SELECT * INTO s FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    IF s.level >= current_setting('probe.level')::smallint
       OR NOT EXISTS (SELECT 1 FROM org.standing_events e WHERE e.subject_type = 'freelancer'
                       AND e.subject_id = current_setting('probe.f')::uuid AND e.event_type = 'demoted') THEN
        RAISE EXCEPTION 'FAIL the penalty did not demote: rung % (was %)', s.level, current_setting('probe.level');
    END IF;
    IF (SELECT count(*) FROM comms.notifications n WHERE n.user_id = current_setting('probe.f')::uuid
          AND n.type = 'moderation.action' AND n.entity_id = current_setting('probe.pen')::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL the author was not told exactly once (moderation.action)';
    END IF;
    SELECT n.title || ' ' || n.body INTO v_body FROM comms.notifications n
     WHERE n.user_id = current_setting('probe.f')::uuid AND n.type = 'moderation.action' AND n.entity_id = current_setting('probe.pen')::uuid;
    IF v_body ILIKE '%' || (SELECT username FROM org.users_public WHERE user_id = current_setting('probe.r')::uuid) || '%'
       OR v_body ILIKE '%report%by%' THEN
        RAISE EXCEPTION 'FAIL the author''s notice names who reported: %', v_body;
    END IF;
    IF (SELECT count(*) FROM comms.notifications n WHERE n.user_id = current_setting('probe.r')::uuid AND n.type = 'report.reviewed') <> 1 THEN
        RAISE EXCEPTION 'FAIL the reporter was not told once that the report was reviewed';
    END IF;
    RAISE NOTICE 'PASS actioned: resolver and time recorded, one penalty, demoted to rung %, the author told once without the reporter, the reporter told it was reviewed', s.level;
END $$;
-- #endregion

-- #region 4. A dismissal tells only the reporter
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('probe.op'), 'role', 'authenticated')::text, true);
SELECT ops.resolve_report(current_setting('probe.rep_d')::uuid, 'dismissed', 'No violation in the thread.', NULL, NULL);
RESET ROLE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM security.penalties p WHERE p.source_id = current_setting('probe.rep_d')::uuid) THEN
        RAISE EXCEPTION 'FAIL a dismissal wrote a penalty';
    END IF;
    IF (SELECT count(*) FROM comms.notifications n WHERE n.user_id = current_setting('probe.f')::uuid AND n.type = 'moderation.action') <> 1 THEN
        RAISE EXCEPTION 'FAIL a dismissal told the author';
    END IF;
    IF (SELECT count(*) FROM comms.notifications n WHERE n.user_id = current_setting('probe.r')::uuid AND n.type = 'report.reviewed') <> 2 THEN
        RAISE EXCEPTION 'FAIL the reporter was not told that the dismissed report was reviewed';
    END IF;
    RAISE NOTICE 'PASS a dismissal writes no penalty, tells the author nothing and the reporter that it was reviewed';
END $$;
-- #endregion

ROLLBACK;
