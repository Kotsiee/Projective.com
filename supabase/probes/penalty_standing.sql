-- =============================================================================================
-- Probe: penalties move Standing, and the discovery penalty is read server-side only (T&S R5, G15;
-- Decisions #148 (c), #340 T4 and (i), #629) — security.fn_recalc_penalty_aggregates writing
-- org.entity_standing.penalty_severity, the one sum (security.fn_standing_penalty: trust_score only),
-- the daily expiry (security.fn_expire_penalties, job `penalty-expiry`), the reversal, and the
-- search.profiles_index column grant.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/penalty_standing.sql
--
-- Fixtures: the seeded freelancer at the highest rung (2 or above) with a score above 30, a seeded
-- business, and an operator made inside the transaction.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_f uuid;
    v_level smallint;
    v_score numeric;
    v_floor numeric;
    v_op uuid;
    v_biz uuid;
BEGIN
    -- A freelancer above 30 points on a rung with one below it to fall to.
    SELECT s.subject_id, s.level, s.score, l.min_score INTO v_f, v_level, v_score, v_floor
      FROM org.entity_standing s
      JOIN org.standing_levels l ON l.level = s.level
     WHERE s.subject_type = 'freelancer' AND s.level >= 2 AND s.score > 30
       AND NOT EXISTS (SELECT 1 FROM security.penalties p WHERE p.subject_id = s.subject_id AND p.status = 'active')
     ORDER BY s.level DESC, s.score DESC LIMIT 1;
    SELECT u.user_id INTO v_op FROM org.users_public u
     WHERE u.user_id <> v_f AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    SELECT bp.id INTO v_biz FROM org.business_profiles bp ORDER BY bp.id LIMIT 1;
    IF v_f IS NULL OR v_op IS NULL OR v_biz IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a freelancer at rung 2+ above 30 points, a person and a business (deno task db:reset)';
    END IF;
    INSERT INTO ops.admin_users (user_id) VALUES (v_op) ON CONFLICT (user_id) DO NOTHING;
    -- Start from a fresh recompute, so a stored score from before any input changed cannot skew it.
    PERFORM org.fn_recompute_standing('freelancer', v_f);
    SELECT s.score, s.level INTO v_score, v_level FROM org.entity_standing s
     WHERE s.subject_type = 'freelancer' AND s.subject_id = v_f;
    PERFORM set_config('probe.f', v_f::text, true);
    PERFORM set_config('probe.op', v_op::text, true);
    PERFORM set_config('probe.biz', v_biz::text, true);
    PERFORM set_config('probe.score', v_score::text, true);
    PERFORM set_config('probe.level', v_level::text, true);
    PERFORM set_config('probe.floor', (SELECT min_score FROM org.standing_levels WHERE level = v_level)::text, true);
    RAISE NOTICE 'PASS fixtures: freelancer % at % (rung %, floor %), business %', v_f, v_score, v_level, v_floor, v_biz;
END $$;

-- #endregion

-- #region 1. A 30-point trust_score penalty lowers the score by 30; crossing the floor demotes
DO $$
DECLARE
    s org.entity_standing%ROWTYPE;
    v_before numeric := current_setting('probe.score')::numeric;
    v_level smallint := current_setting('probe.level')::smallint;
    v_cross numeric;
    v_id uuid;
BEGIN
    INSERT INTO security.penalties (subject_type, subject_id, penalty_type, source_type, severity, reason, expires_at)
    VALUES ('freelancer', current_setting('probe.f')::uuid, 'trust_score', 'manual', 30, 'probe', now() + interval '30 days')
    RETURNING id INTO v_id;
    PERFORM set_config('probe.pen', v_id::text, true);
    SELECT * INTO s FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    IF s.penalty_severity <> 30 THEN
        RAISE EXCEPTION 'FAIL an active 30-point trust_score penalty left penalty_severity at %', s.penalty_severity;
    END IF;
    IF s.score <> GREATEST(0, v_before - 30) THEN
        RAISE EXCEPTION 'FAIL the score moved % → %, not by 30', v_before, s.score;
    END IF;
    IF s.level <> org.fn_level_for_score(s.score, s.stages_completed) THEN
        RAISE EXCEPTION 'FAIL the rung % is not the lowered score''s', s.level;
    END IF;
    RAISE NOTICE 'PASS a 30-point penalty: penalty_severity 30, score % → %', v_before, s.score;

    -- Still on the rung? A second penalty takes the score just under its floor.
    IF s.level = v_level THEN
        v_cross := s.score - current_setting('probe.floor')::numeric + 1;
        INSERT INTO security.penalties (subject_type, subject_id, penalty_type, source_type, severity, reason, expires_at)
        VALUES ('freelancer', current_setting('probe.f')::uuid, 'trust_score', 'manual', v_cross, 'probe', now() + interval '30 days')
        RETURNING id INTO v_id;
        PERFORM set_config('probe.pen_b', v_id::text, true);
        SELECT * INTO s FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    END IF;
    IF s.level >= v_level THEN
        RAISE EXCEPTION 'FAIL the score crossed the rung floor but the rung stayed % (was %)', s.level, v_level;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.standing_events e
                    WHERE e.subject_type = 'freelancer' AND e.subject_id = current_setting('probe.f')::uuid
                      AND e.event_type = 'demoted' AND e.from_level = v_level AND e.to_level = s.level) THEN
        RAISE EXCEPTION 'FAIL the demotion recorded no demoted event';
    END IF;
    PERFORM set_config('probe.standing_sum', s.penalty_severity::text, true);
    RAISE NOTICE 'PASS crossing the floor demotes: score %, rung % → % (demoted recorded)', s.score, v_level, s.level;
END $$;
-- #endregion

-- #region 2. Only trust_score moves Standing; discovery_rank moves the discovery cache only (#629)
DO $$
DECLARE
    v_sev numeric;
    v_disc numeric;
    v_events integer;
BEGIN
    SELECT count(*) INTO v_events FROM org.standing_events
     WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    INSERT INTO security.penalties (subject_type, subject_id, penalty_type, source_type, severity, reason, expires_at)
    VALUES ('freelancer', current_setting('probe.f')::uuid, 'discovery_rank', 'manual', 3, 'probe', now() + interval '30 days');
    SELECT penalty_severity INTO v_sev FROM org.entity_standing
     WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    IF v_sev <> current_setting('probe.standing_sum')::numeric THEN
        RAISE EXCEPTION 'FAIL a discovery_rank penalty moved Standing: penalty_severity %', v_sev;
    END IF;
    IF (SELECT count(*) FROM org.standing_events WHERE subject_type = 'freelancer'
          AND subject_id = current_setting('probe.f')::uuid) <> v_events THEN
        RAISE EXCEPTION 'FAIL a discovery_rank penalty recomputed Standing';
    END IF;
    SELECT discovery_penalty INTO v_disc FROM search.profiles_index
     WHERE entity_id = current_setting('probe.f')::uuid AND entity_type::text = 'freelancer';
    IF FOUND AND v_disc <> 3 THEN
        RAISE EXCEPTION 'FAIL the discovery cache reads %, not 3', v_disc;
    END IF;
    IF security.fn_standing_penalty('freelancer', current_setting('probe.f')::uuid) <> current_setting('probe.standing_sum')::numeric THEN
        RAISE EXCEPTION 'FAIL the one Standing sum is not the trust_score sum';
    END IF;
    -- The Standing sweep reads the same one sum.
    PERFORM org.fn_refresh_delivery_inputs('freelancer', current_setting('probe.f')::uuid);
    SELECT penalty_severity INTO v_sev FROM org.entity_standing
     WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    IF v_sev <> current_setting('probe.standing_sum')::numeric THEN
        RAISE EXCEPTION 'FAIL the Standing sweep wrote penalty_severity % (the discovery_rank penalty counted?)', v_sev;
    END IF;
    RAISE NOTICE 'PASS a discovery_rank penalty moves the discovery cache only; the trigger and the sweep share one trust_score sum';
END $$;
-- #endregion

-- #region 3. Expiry, backdated and run through the job's function, restores Standing
DO $$
DECLARE
    s org.entity_standing%ROWTYPE;
    v_n integer;
BEGIN
    -- Backdate without firing the trigger, as time passing would: Standing still carries the penalty.
    SET LOCAL session_replication_role = replica;
    UPDATE security.penalties SET expires_at = now() - interval '1 minute'
     WHERE subject_id = current_setting('probe.f')::uuid AND penalty_type = 'trust_score' AND status = 'active';
    SET LOCAL session_replication_role = origin;
    SELECT * INTO s FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    IF s.penalty_severity <> current_setting('probe.standing_sum')::numeric THEN
        RAISE EXCEPTION 'FAIL fixture: the backdated penalty already left Standing (%)', s.penalty_severity;
    END IF;

    v_n := security.fn_expire_penalties();
    IF v_n < 1 OR (SELECT status FROM security.penalties WHERE id = current_setting('probe.pen')::uuid) <> 'expired' THEN
        RAISE EXCEPTION 'FAIL the expiry job did not expire the lapsed penalty (% expired)', v_n;
    END IF;
    SELECT * INTO s FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    IF s.penalty_severity <> 0 OR s.score <> current_setting('probe.score')::numeric
       OR s.level <> current_setting('probe.level')::smallint THEN
        RAISE EXCEPTION 'FAIL expiry left penalty_severity %, score %, rung % (expected 0, %, %)',
            s.penalty_severity, s.score, s.level, current_setting('probe.score'), current_setting('probe.level');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ops.scheduled_jobs j
                    WHERE j.name = 'penalty-expiry' AND j.kind = 'sql'
                      AND j.command = 'SELECT security.fn_expire_penalties();') THEN
        RAISE EXCEPTION 'FAIL the penalty-expiry job is not registered';
    END IF;
    RAISE NOTICE 'PASS the penalty-expiry job expires a lapsed penalty and Standing returns to % at rung %',
        s.score, s.level;
END $$;
-- #endregion

-- #region 4. A reversal restores Standing
DO $$
DECLARE
    v_id uuid;
BEGIN
    INSERT INTO security.penalties (subject_type, subject_id, penalty_type, source_type, severity, reason, expires_at)
    VALUES ('freelancer', current_setting('probe.f')::uuid, 'trust_score', 'manual',
            current_setting('probe.score')::numeric - current_setting('probe.floor')::numeric + 1, 'probe', NULL)
    RETURNING id INTO v_id;
    PERFORM set_config('probe.pen2', v_id::text, true);
    IF (SELECT level FROM org.entity_standing WHERE subject_type = 'freelancer'
          AND subject_id = current_setting('probe.f')::uuid) >= current_setting('probe.level')::smallint THEN
        RAISE EXCEPTION 'FAIL fixture: the second penalty did not demote';
    END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.op'), 'role', 'authenticated')::text, true);
SELECT security.fn_reverse_penalty(current_setting('probe.pen2')::uuid, 'Reversed by the probe.');
RESET ROLE;

DO $$
DECLARE
    s org.entity_standing%ROWTYPE;
BEGIN
    SELECT * INTO s FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = current_setting('probe.f')::uuid;
    IF s.penalty_severity <> 0 OR s.score <> current_setting('probe.score')::numeric
       OR s.level <> current_setting('probe.level')::smallint THEN
        RAISE EXCEPTION 'FAIL the reversal left penalty_severity %, score %, rung %', s.penalty_severity, s.score, s.level;
    END IF;
    RAISE NOTICE 'PASS an operator''s reversal restores Standing (score %, rung %)', s.score, s.level;
END $$;
-- #endregion

-- #region 5. A business keeps system_penalty_score and gains no Standing row
DO $$
BEGIN
    INSERT INTO security.penalties (subject_type, subject_id, penalty_type, source_type, severity, reason, expires_at)
    VALUES ('business', current_setting('probe.biz')::uuid, 'trust_score', 'manual', 7, 'probe', now() + interval '30 days');
    IF (SELECT system_penalty_score FROM org.business_profiles WHERE id = current_setting('probe.biz')::uuid) <> 7 THEN
        RAISE EXCEPTION 'FAIL a business''s trust_score penalty did not reach system_penalty_score';
    END IF;
    IF EXISTS (SELECT 1 FROM org.entity_standing WHERE subject_id = current_setting('probe.biz')::uuid) THEN
        RAISE EXCEPTION 'FAIL a business penalty created a Standing row';
    END IF;
    RAISE NOTICE 'PASS a business penalty reaches system_penalty_score and no Standing row';
END $$;
-- #endregion

-- #region 6. G15: no client role reads discovery_penalty
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
DO $$
BEGIN
    BEGIN
        PERFORM discovery_penalty FROM search.profiles_index LIMIT 1;
        RAISE EXCEPTION 'FAIL a guest read discovery_penalty';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM entity_id, display_name FROM search.profiles_index LIMIT 1;
    RAISE NOTICE 'PASS a guest reads the profile index but not discovery_penalty (42501)';
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.op'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM discovery_penalty FROM search.profiles_index LIMIT 1;
        RAISE EXCEPTION 'FAIL a signed-in user read discovery_penalty';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'PASS a signed-in user cannot read discovery_penalty (42501)';
END $$;
RESET ROLE;

SET LOCAL ROLE service_role;
DO $$
BEGIN
    PERFORM discovery_penalty FROM search.profiles_index LIMIT 1;
    RAISE NOTICE 'PASS the service role (the ranking''s read) still reads discovery_penalty';
END $$;
RESET ROLE;
-- #endregion

ROLLBACK;
