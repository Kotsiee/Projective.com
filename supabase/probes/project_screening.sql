-- =============================================================================================
-- Probe: a project's screening questions are answered through the apply door (Decision #779).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/project_screening.sql
--
-- What is asserted: an application that leaves a required question blank is refused 22023 naming
-- it; answers that are not an object are refused 22023; a follow-up question (it has a condition) is
-- never required by the door; an accepted application stores only the answers to questions asked,
-- beside the questions as they stood; a later edit of the project's questions does not touch it. A
-- clean run prints only PASS notices; the first failed check raises `FAIL …`. Fixtures are discovered
-- from the seed (npm run db:reset).
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
-- X owns a new active public project with one hiring stage and three questions: a required text, an
-- optional yes/no, and a required follow-up shown only on a Yes. A is a payout-ready freelancer.
DO $$
DECLARE
    v_owner uuid;
    v_applicant uuid;
    v_project uuid := gen_random_uuid();
    v_slug text;
    v_stage text;
BEGIN
    SELECT p.owner_user_id INTO v_owner FROM projects.projects p
     WHERE p.client_user_id IS NULL ORDER BY p.created_at LIMIT 1;
    SELECT fp.user_id INTO v_applicant FROM org.freelancer_profiles fp
     WHERE fp.user_id <> v_owner AND NOT org.fn_is_minor(fp.user_id)
     ORDER BY fp.payout_ready DESC, fp.user_id LIMIT 1;
    IF v_owner IS NULL OR v_applicant IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a project owner and a freelancer (npm run db:reset)';
    END IF;
    UPDATE org.freelancer_profiles SET kyc_status = 'verified', payout_ready = true WHERE user_id = v_applicant;
    INSERT INTO projects.projects (id, owner_user_id, title, status, visibility, currency, budget_type, screening_questions)
    VALUES (v_project, v_owner, 'Probe screened brief', 'active', 'public', 'USD', 'fixed_price', jsonb_build_array(
        jsonb_build_object('id', 'portfolio', 'kind', 'text', 'label', 'Portfolio link', 'required', true),
        jsonb_build_object('id', 'weekdays', 'kind', 'boolean', 'label', 'Available on weekdays', 'required', false),
        jsonb_build_object('id', 'hours', 'kind', 'number', 'label', 'Hours a week', 'required', true,
                           'condition', jsonb_build_object('fieldId', 'weekdays', 'equals', true))));
    INSERT INTO projects.project_stages (project_id, name, sort_order, hire_trigger_active, status)
    VALUES (v_project, 'Build', 1, true, 'open') RETURNING slug INTO v_stage;
    SELECT p.slug INTO v_slug FROM projects.projects p WHERE p.id = v_project;
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.slug', v_slug, true);
    PERFORM set_config('probe.stage', v_stage, true);
    PERFORM set_config('probe.applicant', v_applicant::text, true);
    RAISE NOTICE 'fixture project=% applicant=%', v_slug, v_applicant;
END $$;

CREATE FUNCTION pg_temp.as_applicant(p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.applicant'), 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql INTO v;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_needle text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        PERFORM pg_temp.as_applicant(p_sql);
    EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        PERFORM set_config('request.jwt.claims', '', true);
        IF SQLSTATE <> p_state OR position(p_needle IN SQLERRM) = 0 THEN
            RAISE EXCEPTION 'FAIL got [%] %, expected [%] "%": %', SQLSTATE, SQLERRM, p_state, p_needle, p_sql;
        END IF;
        RAISE NOTICE 'PASS refused [%] %', SQLSTATE, SQLERRM;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL was not refused: %', p_sql;
END $$;
-- #endregion

-- #region 1. The door's rule
SELECT pg_temp.refused(
    format('SELECT projects.apply_to_project(%L, %L, NULL, NULL, NULL, %L::jsonb)',
        current_setting('probe.slug'), current_setting('probe.stage'), '{"weekdays": false}'),
    '22023', 'Portfolio link is required');
SELECT pg_temp.refused(
    format('SELECT projects.apply_to_project(%L, %L, NULL, NULL, NULL, %L::jsonb)',
        current_setting('probe.slug'), current_setting('probe.stage'), '{"portfolio": "   "}'),
    '22023', 'Portfolio link is required');
SELECT pg_temp.refused(
    format('SELECT projects.apply_to_project(%L, %L, NULL, NULL, NULL, %L::jsonb)',
        current_setting('probe.slug'), current_setting('probe.stage'), '["portfolio"]'),
    '22023', 'wrong_shape');
-- #endregion

-- #region 2. What is stored
DO $$
DECLARE
    v jsonb;
    r record;
BEGIN
    v := pg_temp.as_applicant(format(
        'SELECT projects.apply_to_project(%L, %L, NULL, %L, NULL, %L::jsonb)',
        current_setting('probe.slug'), current_setting('probe.stage'), 'Keen to help',
        '{"portfolio": "https://example.test/work", "weekdays": false, "invented": "dropped"}'));
    SELECT a.screening_questions, a.screening_answers INTO r
      FROM projects.project_applications a WHERE a.id = (v ->> 'id')::uuid;
    IF r.screening_answers <> '{"portfolio": "https://example.test/work", "weekdays": false}'::jsonb THEN
        RAISE EXCEPTION 'FAIL stored answers %', r.screening_answers;
    END IF;
    IF jsonb_array_length(r.screening_questions) <> 3 THEN
        RAISE EXCEPTION 'FAIL stored questions %', r.screening_questions;
    END IF;
    RAISE NOTICE 'PASS only answers to questions asked are kept, beside the questions as asked';

    UPDATE projects.projects SET screening_questions = '[]'::jsonb WHERE id = current_setting('probe.project')::uuid;
    IF jsonb_array_length((SELECT a.screening_questions FROM projects.project_applications a
                            WHERE a.id = (v ->> 'id')::uuid)) <> 3 THEN
        RAISE EXCEPTION 'FAIL a later edit rewrote what was asked';
    END IF;
    RAISE NOTICE 'PASS a later edit of the project''s questions leaves the application as it was';
END $$;
-- #endregion

ROLLBACK;
