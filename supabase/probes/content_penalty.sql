-- =============================================================================================
-- Probe: the content-penalty writer and the reversal (T&S R4; Decisions #148 (d), #340 T4, #533) —
-- security.fn_issue_content_penalty, security.fn_reverse_penalty, the `content_report` source, the
-- one-penalty-per-report index and the moderation_penalty_defaults / moderation_penalty_max dials.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/content_penalty.sql
--
-- Every expected refusal is asserted: a statement that SUCCEEDS where it must be refused raises
-- `FAIL …` and aborts the run. Fixtures: a seeded freelancer (author F), a seeded person with no
-- freelancer profile (author P), a reporter R and an operator OP made inside the transaction. The
-- issuing door is internal (R3's resolve door calls it as its owner), so the probe calls it as postgres.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_f uuid;
    v_p uuid;
    v_people uuid[];
    v_report uuid;
    v_specs text[][] := ARRAY[
        ARRAY['h', 'harassment', 'f', 'actioned'],
        ARRAY['c', 'contact_leakage', 'f', 'actioned'],
        ARRAY['e', 'evasion_fragmentation', 'f', 'actioned'],
        ARRAY['s', 'spam_or_scam', 'p', 'actioned'],
        ARRAY['k', 'child_safety', 'p', 'actioned'],
        ARRAY['x', 'other', 'f', 'actioned'],
        ARRAY['w', 'harassment', 'f', 'pending'],
        ARRAY['g', 'hate', 'gone', 'actioned']
    ];
    i integer;
BEGIN
    SELECT fp.user_id INTO v_f
      FROM org.freelancer_profiles fp
     WHERE NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = fp.user_id)
     ORDER BY fp.user_id LIMIT 1;
    SELECT u.user_id INTO v_p
      FROM org.users_public u
     WHERE NOT EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    SELECT array_agg(user_id) INTO v_people FROM (
        SELECT u.user_id FROM org.users_public u
         WHERE u.user_id NOT IN (v_f, v_p)
           AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
         ORDER BY u.user_id LIMIT 2
    ) q;
    IF v_f IS NULL OR v_p IS NULL OR coalesce(array_length(v_people, 1), 0) < 2 THEN
        RAISE EXCEPTION 'FAIL no fixture: need a freelancer, a non-freelancer and two more people (deno task db:reset)';
    END IF;
    INSERT INTO ops.admin_users (user_id) VALUES (v_people[2]) ON CONFLICT (user_id) DO NOTHING;
    PERFORM set_config('probe.f', v_f::text, true);
    PERFORM set_config('probe.p', v_p::text, true);
    PERFORM set_config('probe.r', v_people[1]::text, true);
    PERFORM set_config('probe.op', v_people[2]::text, true);

    -- One report per case, filed by R and resolved by OP as R3's door will (the guard lets postgres
    -- move pending → actioned); `gone` is an author whose account was erased (reported_user_id NULL).
    FOR i IN 1 .. array_length(v_specs, 1) LOOP
        INSERT INTO ops.reports (source, reporter_user_id, reported_subject_type, reported_subject_id,
                                 reported_user_id, reason, evidence_snapshot)
        VALUES ('user', v_people[1], 'dm_message', gen_random_uuid(),
                CASE v_specs[i][3] WHEN 'f' THEN v_f WHEN 'p' THEN v_p END,
                v_specs[i][2], '{"subjectType":"dm_message"}'::jsonb)
        RETURNING id INTO v_report;
        IF v_specs[i][4] = 'actioned' THEN
            UPDATE ops.reports
               SET status = 'actioned', resolution_notes = 'Verified by the probe.',
                   resolved_by = v_people[2], resolved_at = now()
             WHERE id = v_report;
        END IF;
        PERFORM set_config('probe.rep_' || v_specs[i][1], v_report::text, true);
    END LOOP;
    RAISE NOTICE 'PASS fixtures: author F %, author P %, reporter R, operator OP; eight reports', v_f, v_p;
END $$;
-- #endregion

-- #region 1. The dials are seeded for every reason, inside their own ceiling
DO $$
DECLARE
    v_defaults jsonb;
    v_max jsonb;
    v_reasons text[];
    v_reason text;
    v_entry jsonb;
BEGIN
    SELECT value INTO v_defaults FROM security.platform_params WHERE key = 'moderation_penalty_defaults';
    SELECT value INTO v_max FROM security.platform_params WHERE key = 'moderation_penalty_max';
    IF v_defaults IS NULL OR v_max IS NULL THEN
        RAISE EXCEPTION 'FAIL moderation_penalty_defaults or moderation_penalty_max is not seeded';
    END IF;
    IF jsonb_typeof(v_max -> 'severity') <> 'number' OR jsonb_typeof(v_max -> 'days') <> 'number'
       OR (v_max ->> 'severity')::numeric <= 0 OR (v_max ->> 'days')::integer < 1 THEN
        RAISE EXCEPTION 'FAIL moderation_penalty_max is not {severity > 0, days >= 1}: %', v_max;
    END IF;
    -- The reason vocabulary, read from ops.reports' own CHECK.
    SELECT array_agg(m[1] ORDER BY m[1]) INTO v_reasons
      FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
     WHERE c.conname = 'reports_reason_check';
    IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_defaults) k) IS DISTINCT FROM v_reasons THEN
        RAISE EXCEPTION 'FAIL moderation_penalty_defaults keys % are not the report reasons %',
            (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_defaults) k), v_reasons;
    END IF;
    FOREACH v_reason IN ARRAY v_reasons LOOP
        v_entry := v_defaults -> v_reason;
        IF jsonb_typeof(v_entry -> 'severity') <> 'number'
           OR (v_entry ->> 'severity')::numeric <= 0
           OR (v_entry ->> 'severity')::numeric > (v_max ->> 'severity')::numeric
           OR NOT (v_entry ? 'days')
           OR (jsonb_typeof(v_entry -> 'days') = 'number'
               AND ((v_entry ->> 'days')::integer < 1 OR (v_entry ->> 'days')::integer > (v_max ->> 'days')::integer))
           OR jsonb_typeof(v_entry -> 'days') NOT IN ('number', 'null') THEN
            RAISE EXCEPTION 'FAIL the % default % is outside {0 < severity <= max, days null or 1..max}', v_reason, v_entry;
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS every report reason has a default severity and lapse inside moderation_penalty_max %', v_max;
END $$;
-- #endregion

-- #region 2. No client reaches either door
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
DO $$
BEGIN
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_h')::uuid, NULL, NULL);
        RAISE EXCEPTION 'FAIL anon issued a penalty';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_reverse_penalty(gen_random_uuid(), 'probe');
        RAISE EXCEPTION 'FAIL anon reached the reversal';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'PASS a guest reaches neither door (42501)';
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.r'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_h')::uuid, NULL, NULL);
        RAISE EXCEPTION 'FAIL a signed-in client issued a penalty';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_reverse_penalty(gen_random_uuid(), 'probe');
        RAISE EXCEPTION 'FAIL a signed-in non-operator reached the reversal';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'PASS a signed-in non-operator reaches neither door (42501)';
END $$;
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
DO $$
BEGIN
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_h')::uuid, NULL, NULL);
        RAISE EXCEPTION 'FAIL the service role issued a penalty: only R3''s resolve door may';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'PASS the service role cannot issue a penalty directly (42501)';
END $$;
RESET ROLE;

DO $$
BEGIN
    IF has_function_privilege('authenticated', 'security.fn_issue_content_penalty(uuid, numeric, integer)', 'EXECUTE')
       OR has_function_privilege('service_role', 'security.fn_issue_content_penalty(uuid, numeric, integer)', 'EXECUTE')
       OR has_function_privilege('anon', 'security.fn_reverse_penalty(uuid, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL a role outside the contract holds EXECUTE on a penalty door';
    END IF;
    RAISE NOTICE 'PASS EXECUTE: the issuing door is internal; the reversal is authenticated, checked inside';
END $$;
-- #endregion

-- #region 3. Issuing: one row per actioned report, with the mapped source and subject (as postgres)
DO $$
DECLARE
    v_defaults jsonb := (SELECT value FROM security.platform_params WHERE key = 'moderation_penalty_defaults');
    v_id uuid;
    p security.penalties%ROWTYPE;
    v_days integer;
BEGIN
    v_id := security.fn_issue_content_penalty(current_setting('probe.rep_h')::uuid, NULL, NULL);
    SELECT * INTO p FROM security.penalties WHERE id = v_id;
    v_days := (v_defaults -> 'harassment' ->> 'days')::integer;
    IF p.subject_type <> 'freelancer' OR p.subject_id <> current_setting('probe.f')::uuid
       OR p.penalty_type <> 'trust_score' OR p.source_type <> 'content_report'
       OR p.source_id <> current_setting('probe.rep_h')::uuid OR p.status <> 'active'
       OR p.severity <> (v_defaults -> 'harassment' ->> 'severity')::numeric
       OR p.issued_by <> current_setting('probe.op')::uuid
       OR p.expires_at IS NULL
       OR abs(extract(epoch FROM p.expires_at - (now() + make_interval(days => v_days)))) > 5 THEN
        RAISE EXCEPTION 'FAIL harassment by a freelancer: %', row_to_json(p);
    END IF;
    IF (SELECT count(*) FROM security.penalties WHERE source_id = current_setting('probe.rep_h')::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL issuing wrote more or fewer than one row';
    END IF;
    PERFORM set_config('probe.pen_h', v_id::text, true);
    RAISE NOTICE 'PASS an actioned harassment report writes one trust_score row: freelancer subject, content_report source, the default severity and lapse, issued by the reviewer';

    FOREACH v_days IN ARRAY ARRAY[1, 2] LOOP
        v_id := security.fn_issue_content_penalty(
            current_setting(CASE v_days WHEN 1 THEN 'probe.rep_c' ELSE 'probe.rep_e' END)::uuid, NULL, NULL);
        SELECT * INTO p FROM security.penalties WHERE id = v_id;
        IF p.source_type <> 'pii_violation' OR p.penalty_type <> 'trust_score' THEN
            RAISE EXCEPTION 'FAIL a leakage reason did not map to pii_violation: %', row_to_json(p);
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS contact_leakage and evasion_fragmentation map to pii_violation';

    v_id := security.fn_issue_content_penalty(current_setting('probe.rep_s')::uuid, NULL, NULL);
    SELECT * INTO p FROM security.penalties WHERE id = v_id;
    IF p.subject_type <> 'user' OR p.subject_id <> current_setting('probe.p')::uuid OR p.source_type <> 'content_report' THEN
        RAISE EXCEPTION 'FAIL an author with no freelancer profile is not penalised as a person: %', row_to_json(p);
    END IF;
    RAISE NOTICE 'PASS an author who is no freelancer is penalised as a person (subject user)';

    v_id := security.fn_issue_content_penalty(current_setting('probe.rep_k')::uuid, NULL, NULL);
    SELECT * INTO p FROM security.penalties WHERE id = v_id;
    IF jsonb_typeof(v_defaults -> 'child_safety' -> 'days') = 'null' AND p.expires_at IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a default with no lapse wrote an expiry: %', row_to_json(p);
    END IF;
    RAISE NOTICE 'PASS a reason whose default has no lapse writes a penalty that never expires';

    v_id := security.fn_issue_content_penalty(current_setting('probe.rep_g')::uuid, NULL, NULL);
    IF v_id IS NOT NULL OR EXISTS (SELECT 1 FROM security.penalties WHERE source_id = current_setting('probe.rep_g')::uuid) THEN
        RAISE EXCEPTION 'FAIL a report whose author was erased wrote a penalty';
    END IF;
    RAISE NOTICE 'PASS a report whose author was erased writes nothing and returns NULL';
END $$;
-- #endregion

-- #region 4. The reviewer's severity and lapse, inside the ceiling
DO $$
DECLARE
    v_max jsonb := (SELECT value FROM security.platform_params WHERE key = 'moderation_penalty_max');
    v_id uuid;
    p security.penalties%ROWTYPE;
BEGIN
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_x')::uuid,
            (v_max ->> 'severity')::numeric + 1, NULL);
        RAISE EXCEPTION 'FAIL a severity above moderation_penalty_max was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_x')::uuid, 0, NULL);
        RAISE EXCEPTION 'FAIL a zero severity was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_x')::uuid, NULL,
            (v_max ->> 'days')::integer + 1);
        RAISE EXCEPTION 'FAIL a lapse above moderation_penalty_max was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_x')::uuid, NULL, 0);
        RAISE EXCEPTION 'FAIL a zero-day lapse was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    v_id := security.fn_issue_content_penalty(current_setting('probe.rep_x')::uuid, 30, 10);
    SELECT * INTO p FROM security.penalties WHERE id = v_id;
    IF p.severity <> 30 OR abs(extract(epoch FROM p.expires_at - (now() + interval '10 days'))) > 5 THEN
        RAISE EXCEPTION 'FAIL the reviewer''s severity 30 and 10 days were not written: %', row_to_json(p);
    END IF;
    RAISE NOTICE 'PASS a reviewer sets severity and lapse up to the ceiling; zero or above it is refused (22023)';
END $$;
-- #endregion

-- #region 5. Refusals: twice, pending, unknown
DO $$
BEGIN
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_h')::uuid, NULL, NULL);
        RAISE EXCEPTION 'FAIL a second penalty was issued for one report';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_issue_content_penalty(current_setting('probe.rep_w')::uuid, NULL, NULL);
        RAISE EXCEPTION 'FAIL a pending report carried a penalty';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_issue_content_penalty(gen_random_uuid(), NULL, NULL);
        RAISE EXCEPTION 'FAIL an unknown report carried a penalty';
    EXCEPTION WHEN no_data_found THEN NULL;
    END;
    BEGIN
        INSERT INTO security.penalties (subject_type, subject_id, penalty_type, source_type, source_id, severity)
        VALUES ('user', current_setting('probe.p')::uuid, 'trust_score', 'pii_violation',
                current_setting('probe.rep_h')::uuid, 1);
        RAISE EXCEPTION 'FAIL a second row for one report got past the index';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS twice for one report → 23505 (the index holds it too); a pending report → 55000; an unknown one → P0002';
END $$;
-- #endregion

-- #region 6. The reversal keeps the row (as the operator)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.op'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_out jsonb;
BEGIN
    BEGIN
        PERFORM security.fn_reverse_penalty(current_setting('probe.pen_h')::uuid, '   ');
        RAISE EXCEPTION 'FAIL a reversal without a note was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM security.fn_reverse_penalty(gen_random_uuid(), 'No such penalty.');
        RAISE EXCEPTION 'FAIL an unknown penalty was reversed';
    EXCEPTION WHEN no_data_found THEN NULL;
    END;
    v_out := security.fn_reverse_penalty(current_setting('probe.pen_h')::uuid, 'Upheld on appeal.');
    IF v_out ->> 'status' <> 'reversed' OR v_out ->> 'reversedAt' IS NULL THEN
        RAISE EXCEPTION 'FAIL the reversal answered %', v_out;
    END IF;
    BEGIN
        PERFORM security.fn_reverse_penalty(current_setting('probe.pen_h')::uuid, 'Again.');
        RAISE EXCEPTION 'FAIL a reversed penalty was reversed again';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    RAISE NOTICE 'PASS an operator reverses an active penalty with a note; no note → 22023, unknown → P0002, twice → 55000';
END $$;
RESET ROLE;

DO $$
DECLARE
    p security.penalties%ROWTYPE;
BEGIN
    SELECT * INTO p FROM security.penalties WHERE id = current_setting('probe.pen_h')::uuid;
    IF NOT FOUND OR p.status <> 'reversed' OR p.reversed_at IS NULL THEN
        RAISE EXCEPTION 'FAIL the reversed penalty is not kept as reversed: %', row_to_json(p);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM security.audit_logs a
                    WHERE a.entity_table = 'security.penalties' AND a.entity_id = p.id
                      AND a.action = 'penalty.reversed' AND a.user_id = current_setting('probe.op')::uuid
                      AND a.metadata ->> 'note' = 'Upheld on appeal.') THEN
        RAISE EXCEPTION 'FAIL the reversal left no audit row naming the operator and the note';
    END IF;
    IF (SELECT count(*) FROM security.penalties WHERE source_id = current_setting('probe.rep_h')::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL the reversal removed or added a row';
    END IF;
    RAISE NOTICE 'PASS a reversal keeps the row (status reversed, reversed_at set) and audits who and why';
END $$;
-- #endregion

ROLLBACK;
