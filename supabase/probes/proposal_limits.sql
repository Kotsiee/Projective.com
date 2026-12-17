-- =============================================================================================
-- Probe: the proposal limits refuse (Decision #772): a week's total, and at most so many in each
-- 10-hour cycle. 15 and 2 on Free, 45 and 5 on Pro, for a person and for a team's shared pool.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/proposal_limits.sql
--
-- THE DEFECTS, read in the code before this change: the limits were metered and never refused (50 and 150 a
-- week, 12 or 20 banked); the buffer refilled in full at midnight on Monday, so two cycles could be sent
-- either side of it; a mid-week upgrade gave nothing until the next Monday; and a refusal named neither
-- the limit nor when it opened again.
--
-- What is asserted:
--   1  the seeds: the four plans, Agency untouched, and the three dials;
--   2  Free: two applications go through and the third is refused by the cycle while the week has 13 left;
--      the refusal says which limit, when the next cycle opens and the figures, and leaves nothing behind;
--   3  a cycle refills after its 10 hours and not a minute before, and idle time banks nothing;
--   4  the week: the sixteenth is refused with a full cycle to spend, until the reset, or until the next
--      cycle when that opens later;
--   5  Monday grants a new week and leaves the cycle running;
--   6  an upgrade lifts the open week at once; Pro sends five a cycle and 45 a week;
--   7  a team's pool is its own: one member spending it leaves the other member's proposals alone;
--   8  withdrawing returns the week's unit and not the cycle's;
--   9  every figure is a dial: the cycle's length, what it holds, the plans' limits and the switch, which
--      turned off lets an application past a limit through and records it.
--
-- Time is moved by moving the row, since now() stands still in a transaction. A clean run prints only PASS
-- notices; the first failed check raises `FAIL …` and aborts the run.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures and helpers (as postgres)
DO $$
DECLARE
    v_user uuid;
    v_team uuid;
    v_mate uuid;
    v_projects uuid[];
BEGIN
    -- A first-rung freelancer on Free, and a team on Free: neither has a bonus on top.
    SELECT fp.user_id INTO v_user FROM org.freelancer_profiles fp
     WHERE finance.fn_effective_limit('user', fp.user_id, 'weekly_proposals') = 15
       AND NOT EXISTS (SELECT 1 FROM finance.allowance_periods a WHERE a.subject_id = fp.user_id)
       AND NOT EXISTS (SELECT 1 FROM projects.project_applications pa WHERE pa.applicant_user_id = fp.user_id)
     ORDER BY fp.user_id LIMIT 1;
    SELECT t.id, (SELECT m.user_id FROM org.team_members m WHERE m.team_id = t.id ORDER BY m.user_id LIMIT 1)
      INTO v_team, v_mate FROM org.teams t
     WHERE finance.fn_effective_limit('team', t.id, 'weekly_proposals') = 15
       AND NOT EXISTS (SELECT 1 FROM finance.allowance_periods a WHERE a.subject_id = t.id)
     ORDER BY t.id LIMIT 1;
    SELECT array_agg(p.id ORDER BY p.id) INTO v_projects FROM projects.projects p
     WHERE p.owner_user_id NOT IN (v_user, v_mate) AND p.owner_team_id IS DISTINCT FROM v_team;
    IF v_user IS NULL OR v_mate IS NULL OR COALESCE(cardinality(v_projects), 0) < 8 THEN
        RAISE EXCEPTION 'FAIL 0 fixtures: person %, team %, member %, projects % (npm run db:reset)',
            v_user, v_team, v_mate, cardinality(v_projects);
    END IF;
    PERFORM set_config('probe.u', v_user::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.mate', v_mate::text, true);
    PERFORM set_config('probe.projects', v_projects::text, true);
    PERFORM set_config('probe.n', '0', true);
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.' || p_key)::uuid $$;

CREATE FUNCTION pg_temp.eq(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got «%», expected «%»', p_label, p_got, p_want; END IF;
END $$;

-- File one application through the metering trigger: `sent`, or the limit that refused it. The refusal's
-- JSON is kept in probe.detail.
CREATE FUNCTION pg_temp.apply(p_type text, p_profile uuid, p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_n integer := current_setting('probe.n')::integer;
    v_projects uuid[] := current_setting('probe.projects')::uuid[];
    v_message text;
    v_detail text;
BEGIN
    PERFORM set_config('probe.n', (v_n + 1)::text, true);
    INSERT INTO projects.project_applications (project_id, applicant_user_id, applicant_type, applicant_profile_id)
    VALUES (v_projects[1 + v_n % cardinality(v_projects)], p_user, p_type, p_profile);
    RETURN 'sent';
EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    PERFORM set_config('probe.detail', v_detail, true);
    RETURN split_part(v_message, ':', 1);
END $$;
CREATE FUNCTION pg_temp.me() RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.apply('freelancer', pg_temp.id('u'), pg_temp.id('u')) $$;

-- The open week as `used/granted ready/cap`, read the way the app reads it.
CREATE FUNCTION pg_temp.meter(p_type text DEFAULT 'user', p_id uuid DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
    SELECT format('%s/%s %s/%s', a.consumed_units, a.granted_units, a.buffer_units, a.buffer_cap)
      FROM finance.fn_current_allowance(p_type, COALESCE(p_id, pg_temp.id('u'))) a
$$;

-- Let time pass for the person's cycle: its clock moves back instead.
CREATE FUNCTION pg_temp.wait(p_for interval) RETURNS void LANGUAGE sql AS $$
    UPDATE finance.allowance_periods SET buffer_refreshed_at = buffer_refreshed_at - p_for WHERE subject_id = pg_temp.id('u')
$$;

CREATE FUNCTION pg_temp.dial(p_key text, p_value jsonb) RETURNS void LANGUAGE sql AS $$
    UPDATE security.platform_params SET value = p_value WHERE key = p_key
$$;
-- #endregion

-- #region 1. Seeds
DO $$
BEGIN
    PERFORM pg_temp.eq('1a the plans', (
        SELECT string_agg(p.code || ' ' || w.limit_value || ' ' || b.limit_value, ', ' ORDER BY p.code)
          FROM finance.plans p
          JOIN finance.plan_entitlements w ON w.plan_id = p.id AND w.entitlement_key = 'weekly_proposals'
          JOIN finance.plan_entitlements b ON b.plan_id = p.id AND b.entitlement_key = 'proposal_buffer_per_10h'),
        'individual_free 15 2, individual_pro 45 5, team_agency 300 18, team_free 15 2, team_pro 45 5');
    PERFORM pg_temp.eq('1b the dials', (
        SELECT string_agg(p.value #>> '{}', ' ' ORDER BY p.key) FROM security.platform_params p
         WHERE p.key IN ('proposal_allowance_enforced', 'proposal_buffer_hold_multiple', 'proposal_buffer_window_hours')),
        'true 1 10');
    RAISE NOTICE 'PASS 1 Free 15 a week and 2 a cycle, Pro 45 and 5, for a person and a team; Agency keeps 300 and 18; the switch is on';
END $$;
-- #endregion

-- #region 2. The cycle stops the third
SAVEPOINT s;
DO $$
DECLARE d jsonb; n integer;
BEGIN
    PERFORM pg_temp.eq('2a first and second', pg_temp.me() || ' ' || pg_temp.me(), 'sent sent');
    SELECT count(*) INTO n FROM projects.project_applications WHERE applicant_user_id = pg_temp.id('u');
    PERFORM pg_temp.eq('2b third', pg_temp.me(), 'buffer_exhausted');
    PERFORM pg_temp.eq('2c nothing left behind', pg_temp.meter() || ' ' ||
        (SELECT count(*) FROM projects.project_applications WHERE applicant_user_id = pg_temp.id('u')), '2/15 0/2 ' || n);
    d := current_setting('probe.detail')::jsonb;
    PERFORM pg_temp.eq('2d the figures', d ->> 'block_reason' || ' ' || (d ->> 'weekly_consumed') || '/' || (d ->> 'weekly_granted')
        || ' ' || (d ->> 'buffer_units') || '/' || (d ->> 'buffer_cap') || ' ' || (d ->> 'buffer_drip') || ' per ' || (d ->> 'buffer_window_hours'),
        'buffer_exhausted 2/15 0/2 2 per 10');
    PERFORM pg_temp.eq('2e when it opens', ((d ->> 'retry_at')::timestamptz - now())::text || ' ' ||
        (d ->> 'retry_at' = d ->> 'next_buffer_refill_at')::text, '10:00:00 true');
    RAISE NOTICE 'PASS 2 two go through; the third is refused by the cycle with 13 of the week left, names the next cycle 10 hours on, and leaves nothing behind';
END $$;
-- #endregion

-- #region 3. A cycle refills on time and banks nothing
DO $$
BEGIN
    PERFORM pg_temp.wait('9 hours 59 minutes');
    PERFORM pg_temp.eq('3a a minute early', pg_temp.me(), 'buffer_exhausted');
    PERFORM pg_temp.wait('1 minute');
    PERFORM pg_temp.eq('3b on time', pg_temp.me() || ' ' || pg_temp.me() || ' ' || pg_temp.me(), 'sent sent buffer_exhausted');
    PERFORM pg_temp.eq('3c four of the week', pg_temp.meter(), '4/15 0/2');
    PERFORM pg_temp.wait('47 hours');
    PERFORM pg_temp.eq('3d two days idle', pg_temp.meter(), '4/15 2/2');
    PERFORM pg_temp.eq('3e still two', pg_temp.me() || ' ' || pg_temp.me() || ' ' || pg_temp.me(), 'sent sent buffer_exhausted');
    RAISE NOTICE 'PASS 3 the next two open at 10 hours and not a minute before, and two days idle still leave two';
END $$;
-- #endregion

-- #region 4. The week stops the sixteenth
DO $$
DECLARE d jsonb; v_end timestamptz := date_trunc('week', now()) + interval '7 days';
BEGIN
    FOR i IN 1..4 LOOP
        PERFORM pg_temp.wait('10 hours');
        PERFORM pg_temp.eq('4a the rest of the week', pg_temp.me() || ' ' || pg_temp.me(), 'sent sent');
    END LOOP;
    PERFORM pg_temp.wait('10 hours');
    PERFORM pg_temp.eq('4b the fifteenth, then the sixteenth', pg_temp.me() || ' ' || pg_temp.me(), 'sent weekly_exhausted');
    d := current_setting('probe.detail')::jsonb;
    PERFORM pg_temp.eq('4c one left in the cycle, none in the week', pg_temp.meter(), '15/15 1/2');
    PERFORM pg_temp.eq('4d opens at the reset', d ->> 'retry_at', to_jsonb(v_end) #>> '{}');

    -- Both spent, and the cycle opens after Monday: that is the moment that counts.
    UPDATE finance.allowance_periods SET buffer_units = 0, buffer_refreshed_at = v_end - interval '1 hour' WHERE subject_id = pg_temp.id('u');
    PERFORM pg_temp.eq('4e both spent', pg_temp.me(), 'weekly_exhausted');
    d := current_setting('probe.detail')::jsonb;
    PERFORM pg_temp.eq('4f opens nine hours into Monday', d ->> 'retry_at', to_jsonb(v_end + interval '9 hours') #>> '{}');
    RAISE NOTICE 'PASS 4 the sixteenth is refused by the week though the cycle has one left, until the reset, or the next cycle when that is later';
END $$;
-- #endregion

-- #region 5. Monday
DO $$
BEGIN
    -- Both were spent four hours ago, and it is now Monday.
    UPDATE finance.allowance_periods
       SET period_start = period_start - interval '7 days', period_end = period_end - interval '7 days',
           buffer_units = 0, buffer_refreshed_at = now() - interval '4 hours'
     WHERE subject_id = pg_temp.id('u');
    PERFORM pg_temp.eq('5a a new week, the same cycle', pg_temp.me(), 'buffer_exhausted');
    PERFORM pg_temp.eq('5b', pg_temp.meter() || ' ' || ((current_setting('probe.detail')::jsonb ->> 'retry_at')::timestamptz - now())::text, '0/15 0/2 06:00:00');
    UPDATE finance.allowance_periods SET buffer_refreshed_at = now() - interval '10 hours'
     WHERE subject_id = pg_temp.id('u') AND period_start = date_trunc('week', now());
    PERFORM pg_temp.eq('5c when it opens', pg_temp.me() || ' ' || pg_temp.me() || ' ' || pg_temp.me(), 'sent sent buffer_exhausted');
    RAISE NOTICE 'PASS 5 Monday gives a new 15 and the cycle runs on, so no more than two can be sent either side of midnight';
END $$;
-- #endregion

-- #region 6. Upgrading
DO $$
BEGIN
    UPDATE finance.subscriptions SET state = 'cancelled' WHERE subject_type = 'user' AND subject_id = pg_temp.id('u');
    INSERT INTO finance.subscriptions (profile_id, subject_type, subject_id, plan_id, state, current_period_end)
    SELECT pg_temp.id('u'), 'user', pg_temp.id('u'), p.id, 'active', now() + interval '30 days' FROM finance.plans p WHERE p.code = 'individual_pro';
    PERFORM pg_temp.eq('6a lifted at once', pg_temp.meter(), '2/45 3/5');
    PERFORM pg_temp.eq('6b three more, then the cycle', (SELECT string_agg(pg_temp.me(), ' ') FROM generate_series(1, 4)), 'sent sent sent buffer_exhausted');
    PERFORM pg_temp.wait('10 hours');
    PERFORM pg_temp.eq('6c five a cycle', (SELECT string_agg(pg_temp.me(), ' ') FROM generate_series(1, 6)), 'sent sent sent sent sent buffer_exhausted');
    UPDATE finance.allowance_periods SET consumed_units = 45, buffer_units = 5 WHERE subject_id = pg_temp.id('u') AND period_start = date_trunc('week', now());
    PERFORM pg_temp.eq('6d the forty-sixth', pg_temp.me(), 'weekly_exhausted');
    RAISE NOTICE 'PASS 6 an upgrade lifts the open week at once (two sent on Free leave three of Pro''s five); Pro sends five a cycle and 45 a week';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 7. A team's pool
DO $$
DECLARE v_team uuid := pg_temp.id('team'); v_mate uuid := pg_temp.id('mate'); v_mine text := pg_temp.meter('user', pg_temp.id('mate'));
BEGIN
    PERFORM pg_temp.eq('7a two from the pool', (SELECT string_agg(pg_temp.apply('team', v_team, v_mate), ' ') FROM generate_series(1, 3)), 'sent sent buffer_exhausted');
    PERFORM pg_temp.eq('7b the pool', pg_temp.meter('team', v_team), '2/15 0/2');
    PERFORM pg_temp.eq('7c the member''s own is untouched', pg_temp.meter('user', v_mate), v_mine);
    RAISE NOTICE 'PASS 7 a team on Free shares one 15 and 2, apart from its members'' own';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 8. Withdrawing
DO $$
BEGIN
    PERFORM pg_temp.eq('8a two sent', pg_temp.me() || ' ' || pg_temp.me(), 'sent sent');
    UPDATE projects.project_applications SET status = 'withdrawn' WHERE id = (
        SELECT id FROM projects.project_applications WHERE applicant_user_id = pg_temp.id('u') ORDER BY id LIMIT 1);
    PERFORM pg_temp.eq('8b the week''s unit is back', pg_temp.meter(), '1/15 0/2');
    PERFORM pg_temp.eq('8c the cycle''s is not', pg_temp.me(), 'buffer_exhausted');
    RAISE NOTICE 'PASS 8 a withdrawn application returns its unit of the week and does not open the cycle';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 9. Every figure is a dial
DO $$
DECLARE v_denied bigint;
BEGIN
    PERFORM pg_temp.dial('proposal_buffer_window_hours', '4');
    PERFORM pg_temp.eq('9a spend a cycle', pg_temp.me() || ' ' || pg_temp.me() || ' ' || pg_temp.me(), 'sent sent buffer_exhausted');
    PERFORM pg_temp.wait('4 hours');
    PERFORM pg_temp.eq('9b a four-hour cycle', pg_temp.me(), 'sent');

    PERFORM pg_temp.dial('proposal_buffer_hold_multiple', '3');
    PERFORM pg_temp.wait('40 hours');
    PERFORM pg_temp.eq('9c three cycles held', pg_temp.meter(), '3/15 6/6');

    UPDATE finance.plan_entitlements e SET limit_value = 20 FROM finance.plans p
     WHERE p.id = e.plan_id AND p.code = 'individual_free' AND e.entitlement_key = 'weekly_proposals';
    PERFORM pg_temp.eq('9d a raised week', pg_temp.meter(), '3/20 6/6');

    PERFORM pg_temp.dial('proposal_allowance_enforced', 'false');
    UPDATE finance.allowance_periods SET buffer_units = 0, buffer_refreshed_at = now() WHERE subject_id = pg_temp.id('u');
    SELECT count(*) INTO v_denied FROM analytics.events WHERE name = 'entitlement.denied' AND subject_id = pg_temp.id('u');
    PERFORM pg_temp.eq('9e switched off', pg_temp.me(), 'sent');
    PERFORM pg_temp.eq('9f recorded, not spent', pg_temp.meter() || ' ' || ((SELECT count(*) FROM analytics.events
        WHERE name = 'entitlement.denied' AND subject_id = pg_temp.id('u')) - v_denied), '3/20 0/6 1');
    RAISE NOTICE 'PASS 9 the cycle''s length, what it holds, the plan''s week and the switch all follow the tables; switched off, a limit is recorded and refuses nobody';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 10. Who may call
DO $$
BEGIN
    PERFORM pg_temp.eq('10 the refusal is the platform''s', (
        SELECT string_agg(has_function_privilege(r, 'finance.fn_refuse_proposal(text, uuid)', 'EXECUTE')::text, ' ')
          FROM unnest(ARRAY['anon', 'authenticated']) r), 'false false');
    RAISE NOTICE 'PASS 10 no client role can call the refusal, which would read anyone''s allowance';
END $$;
-- #endregion

ROLLBACK;
