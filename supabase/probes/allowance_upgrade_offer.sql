-- =============================================================================================
-- Probe: the proposal allowance's upgrade offer names its plan by code (SBP S5; audits/subscriptions.md
-- §4.2). `finance.get_proposal_allowance` returns `upgrade_plan_code` beside `upgrade_plan_label`, both
-- from ONE catalogue row (the subject's audience's public Pro plan), so the meter's "Accelerate volume
-- with Pro" link opens `/pricing?target=<code>` on the plan the sentence names. A paid plan is offered
-- nothing: the code, label and weekly base are all null.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing beyond what the read itself opens
-- (the week's allowance row), and that is rolled back too. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/allowance_upgrade_offer.sql
--
-- Fixture (seeded data, read only): a person on `individual_free`, a person on `individual_pro`, and an
-- active member of a team on `team_free`. Every case runs and reports; a clean run prints only PASS
-- notices, and any FAIL aborts the run at the end.
-- =============================================================================================

BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
CREATE TEMP TABLE probe_fails (label text);

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

CREATE FUNCTION pg_temp.fail(p_label text, p_why text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO probe_fails VALUES (p_label);
    RAISE NOTICE 'FAIL % — %', p_label, p_why;
END $$;

-- One report against the expected offer: `p_code` NULL means "no upgrade offered".
CREATE FUNCTION pg_temp.expect(p_label text, p_report jsonb, p_code text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_label text;
BEGIN
    IF p_code IS NULL THEN
        IF p_report->'upgrade_plan_code' IS DISTINCT FROM 'null'::jsonb
           OR p_report->'upgrade_plan_label' IS DISTINCT FROM 'null'::jsonb THEN
            PERFORM pg_temp.fail(p_label, format('offered %s / %s (expected nothing)',
                p_report->'upgrade_plan_code', p_report->'upgrade_plan_label'));
        ELSE
            RAISE NOTICE 'PASS % (no upgrade offered on %)', p_label, p_report->>'plan_code';
        END IF;
        RETURN;
    END IF;
    SELECT p.label INTO v_label FROM finance.plans p WHERE p.code = p_code;
    IF NOT (p_report ? 'upgrade_plan_code') THEN
        PERFORM pg_temp.fail(p_label, 'the report carries no upgrade_plan_code');
    ELSIF p_report->>'upgrade_plan_code' IS DISTINCT FROM p_code THEN
        PERFORM pg_temp.fail(p_label, format('upgrade_plan_code %s (expected %s)', p_report->'upgrade_plan_code', p_code));
    ELSIF p_report->>'upgrade_plan_label' IS DISTINCT FROM v_label THEN
        PERFORM pg_temp.fail(p_label, format('label %s is not %s''s (%s)', p_report->'upgrade_plan_label', p_code, v_label));
    ELSE
        RAISE NOTICE 'PASS % (% offers % "%")', p_label, p_report->>'plan_code', p_code, v_label;
    END IF;
END $$;
-- #endregion

-- #region Fixture
INSERT INTO probe_ids
SELECT 'free_person', u.id
FROM auth.users u
WHERE finance.fn_active_plan('user', u.id) = (SELECT id FROM finance.plans WHERE code = 'individual_free')
ORDER BY u.created_at
LIMIT 1;

INSERT INTO probe_ids
SELECT 'pro_person', u.id
FROM auth.users u
WHERE finance.fn_active_plan('user', u.id) = (SELECT id FROM finance.plans WHERE code = 'individual_pro')
ORDER BY u.created_at
LIMIT 1;

INSERT INTO probe_ids
SELECT k, v FROM (
    SELECT t.id AS team_id, m.user_id
    FROM org.teams t
    JOIN org.team_members m ON m.team_id = t.id AND m.status = 'active'
    WHERE finance.fn_active_plan('team', t.id) = (SELECT id FROM finance.plans WHERE code = 'team_free')
    ORDER BY t.created_at, m.joined_at
    LIMIT 1
) f
CROSS JOIN LATERAL (VALUES ('free_team', f.team_id), ('team_member', f.user_id)) AS kv(k, v);

DO $$
BEGIN
    IF (SELECT count(*) FROM probe_ids) <> 4 THEN
        RAISE EXCEPTION 'fixture incomplete: %', (SELECT string_agg(k, ', ') FROM probe_ids);
    END IF;
END $$;
-- #endregion

-- #region The offer names its plan
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('free_person'));
    PERFORM pg_temp.expect('a free person is offered Individual Pro', finance.get_proposal_allowance(NULL), 'individual_pro');

    PERFORM pg_temp.act(pg_temp.id('team_member'));
    PERFORM pg_temp.expect('a free team is offered Pro Team', finance.get_proposal_allowance(pg_temp.id('free_team')), 'team_pro');

    PERFORM pg_temp.act(pg_temp.id('pro_person'));
    PERFORM pg_temp.expect('a Pro person is offered nothing', finance.get_proposal_allowance(NULL), NULL);
END $$;
-- #endregion

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM probe_fails) THEN
        RAISE EXCEPTION 'allowance_upgrade_offer: % case(s) failed', (SELECT count(*) FROM probe_fails);
    END IF;
END $$;

ROLLBACK;
