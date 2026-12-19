-- =============================================================================================
-- Probe: a personal stage of a hired project (Decision #779) is the client side's own work. It
-- carries no price, nobody is hired onto it, only the client side claims its tickets, work there
-- starts with nothing held, and the stage settles by itself once its tickets are done.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/personal_stage.sql
--
-- What is asserted: the database nulls a personal stage's price whatever is written; an open seat
-- on it is refused PM403; a seated freelancer's claim there is refused 42501 and the client's
-- passes with no escrow held; an unclaimed ticket there moves into work with no PF402; the stage
-- flips to `paid` once its last ticket is Done; a stage with tickets on it keeps its kind (PM403).
-- A clean run prints only PASS notices; the first failed check raises `FAIL …`. Fixtures are
-- discovered from the seed (npm run db:reset); no ids are hard-coded.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
-- An active hired project whose freelancer F holds a live seat on one of its stages; a new personal
-- stage P is added to it, with two described tickets on it.
DO $$
DECLARE
    c record;
    v_stage uuid;
    v_id uuid;
BEGIN
    FOR c IN
        SELECT p.id AS project, COALESCE(p.client_user_id, p.owner_user_id) AS client,
               sa.freelancer_profile_id AS freelancer
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        JOIN projects.projects p ON p.id = ps.project_id
        WHERE sa.assignee_type = 'freelancer' AND sa.status IN ('assigned', 'accepted')
            AND p.status = 'active' AND p.format = 'pipeline'
            AND sa.freelancer_profile_id <> COALESCE(p.client_user_id, p.owner_user_id)
            AND NOT projects.fn_is_personal_project(p.id)
        ORDER BY p.id, sa.id
    LOOP
        CONTINUE WHEN NOT projects.fn_is_client_side(c.project, c.client)
            OR projects.fn_is_client_side(c.project, c.freelancer);
        PERFORM set_config('probe.project', c.project::text, true);
        PERFORM set_config('probe.client', c.client::text, true);
        PERFORM set_config('probe.freelancer', c.freelancer::text, true);

        -- Written with a price on purpose: the guard must drop it.
        INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents, is_personal)
        VALUES (c.project, 'Probe personal stage', 995, 'open', 25000, true) RETURNING id INTO v_stage;
        PERFORM set_config('probe.stage', v_stage::text, true);

        INSERT INTO projects.tickets (project_id, title, status, current_stage_id, text_description, description)
        VALUES (c.project, 'Probe: personal one', 'todo', v_stage, 'Probe ticket', '{"html": "<p>Probe</p>"}'::jsonb)
        RETURNING id INTO v_id;
        PERFORM set_config('probe.ticket_one', v_id::text, true);
        INSERT INTO projects.tickets (project_id, title, status, current_stage_id, text_description, description)
        VALUES (c.project, 'Probe: personal two', 'todo', v_stage, 'Probe ticket', '{"html": "<p>Probe</p>"}'::jsonb)
        RETURNING id INTO v_id;
        PERFORM set_config('probe.ticket_two', v_id::text, true);

        RAISE NOTICE 'fixture project=% client=% freelancer=% stage=%', c.project, c.client, c.freelancer, v_stage;
        RETURN;
    END LOOP;
    RAISE EXCEPTION 'FAIL no fixture: need an active hired project with a seated freelancer (npm run db:reset)';
END $$;

CREATE FUNCTION pg_temp.run_as(p_who text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.' || p_who), 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
END $$;

CREATE FUNCTION pg_temp.refused(p_who text, p_sql text, p_state text, p_needle text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        IF p_who = 'postgres' THEN
            EXECUTE p_sql;
        ELSE
            PERFORM pg_temp.run_as(p_who, p_sql);
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        PERFORM set_config('request.jwt.claims', '', true);
        IF SQLSTATE <> p_state OR position(p_needle IN SQLERRM) = 0 THEN
            RAISE EXCEPTION 'FAIL % got [%] %, expected [%] "%": %', p_who, SQLSTATE, SQLERRM, p_state, p_needle, p_sql;
        END IF;
        RAISE NOTICE 'PASS % refused [%] %', p_who, SQLSTATE, SQLERRM;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL % was not refused: %', p_who, p_sql;
END $$;

CREATE FUNCTION pg_temp.allowed(p_who text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.run_as(p_who, p_sql);
    RAISE NOTICE 'PASS % allowed: %', p_who, p_sql;
EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RAISE EXCEPTION 'FAIL % was refused [%] %: %', p_who, SQLSTATE, SQLERRM, p_sql;
END $$;
-- #endregion

-- #region 1. No price, no hiring
DO $$
BEGIN
    IF (SELECT unit_price_cents FROM projects.project_stages WHERE id = current_setting('probe.stage')::uuid) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a personal stage kept a price';
    END IF;
    UPDATE projects.project_stages SET unit_price_cents = 9000 WHERE id = current_setting('probe.stage')::uuid;
    IF (SELECT unit_price_cents FROM projects.project_stages WHERE id = current_setting('probe.stage')::uuid) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a personal stage was repriced';
    END IF;
    RAISE NOTICE 'PASS a personal stage carries no price, written or rewritten';
END $$;

SELECT pg_temp.refused('postgres',
    format('INSERT INTO projects.stage_open_seats (project_stage_id, description_of_need) VALUES (%L, ''Probe seat'')',
        current_setting('probe.stage')),
    'PM403', 'personal stage');

SELECT pg_temp.refused('postgres',
    format('UPDATE projects.project_stages SET is_personal = false WHERE id = %L', current_setting('probe.stage')),
    'PM403', 'stays personal or paid');
-- #endregion

-- #region 2. Only the client side claims, and nothing is held
SELECT pg_temp.refused('freelancer',
    format('SELECT projects.claim_ticket(%L, %L)', current_setting('probe.ticket_one'), current_setting('probe.freelancer')),
    '42501', 'works on this stage themselves');

SELECT pg_temp.allowed('client',
    format('SELECT projects.claim_ticket(%L, %L)', current_setting('probe.ticket_one'), current_setting('probe.client')));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = current_setting('probe.ticket_one')::uuid) THEN
        RAISE EXCEPTION 'FAIL a claim on a personal stage held escrow';
    END IF;
    IF (SELECT current_assignee_id FROM projects.tickets WHERE id = current_setting('probe.ticket_one')::uuid)
        IS DISTINCT FROM current_setting('probe.client')::uuid THEN
        RAISE EXCEPTION 'FAIL the client''s claim did not assign the ticket to them';
    END IF;
    RAISE NOTICE 'PASS the client side claimed a personal-stage ticket with nothing held';
END $$;

SELECT pg_temp.refused('postgres',
    format('UPDATE projects.tickets SET current_assignee_id = %L WHERE id = %L',
        current_setting('probe.freelancer'), current_setting('probe.ticket_two')),
    'PM403', 'only the client side works a personal stage');
-- #endregion

-- #region 3. Work starts unheld; the stage settles when its tickets are done
SELECT pg_temp.allowed('client',
    format('SELECT projects.move_ticket(%L, ''in_progress''::public.ticket_status)', current_setting('probe.ticket_two')));

SELECT pg_temp.allowed('client',
    format('SELECT projects.move_ticket(%L, ''completed''::public.ticket_status)', current_setting('probe.ticket_two')));

DO $$
BEGIN
    IF (SELECT status FROM projects.project_stages WHERE id = current_setting('probe.stage')::uuid) = 'paid' THEN
        RAISE EXCEPTION 'FAIL the personal stage settled with a ticket still open on it';
    END IF;
    RAISE NOTICE 'PASS the personal stage waits while a ticket is still open';
END $$;

SELECT pg_temp.allowed('client',
    format('SELECT projects.move_ticket(%L, ''completed''::public.ticket_status)', current_setting('probe.ticket_one')));

DO $$
BEGIN
    IF (SELECT status FROM projects.project_stages WHERE id = current_setting('probe.stage')::uuid) <> 'paid' THEN
        RAISE EXCEPTION 'FAIL the personal stage did not settle once its tickets were done';
    END IF;
    RAISE NOTICE 'PASS the personal stage settled by itself once its last ticket was done';
END $$;
-- #endregion

ROLLBACK;
