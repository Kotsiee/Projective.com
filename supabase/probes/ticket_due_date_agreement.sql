-- =============================================================================================
-- Probe: a claimed ticket's due date changes only by agreement (PM-WP6 step 6; Decision #338, ruling
-- P5 (c); Decision #596 (b), (c); PRODUCT_SPEC §Editing & Reordering Restrictions).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/ticket_due_date_agreement.sql
--
-- THE DEFECT (D16-b): once a ticket was claimed, a ticket dated as a whole kept a `due_date` either side
-- could edit alone, and a held deadline bonus kept judging against the date its escrow was bound with.
--
-- What is asserted:
--   1. A claimed ticket's date is frozen to both sides: neither the client nor the freelancer moves a
--      ticket's `due_date` or a stage's `due_at` alone, and no statement writes a proposal.
--   2. The freelancer proposes one stage's date; the client side is told; one proposal waits at a time;
--      the proposer cannot answer it; the client accepts: that stage's date moves, the ticket's own date
--      stays derived from its stages, the held bonus is re-judged against the new date, the proposal
--      clears, a history row is written and the freelancer is told.
--   3. The client proposes a whole-dated ticket's date (no stage); the freelancer declines: nothing moves.
--   4. Refusals: a past date, the date it already has, a stage on a whole-dated ticket, no stage on a
--      stage-dated one, a stranger, an unclaimed ticket (its date stays the client's to edit directly).
--   5. A proposal lapses when the ticket leaves work.
-- A clean run prints only PASS notices; the first failed check raises `FAIL …`.
-- =============================================================================================

BEGIN;
-- @prelude (in-flight definitions are spliced here when probing before a reset)

-- #region Helpers and fixtures (as postgres)
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', p_what; END IF;
    RAISE NOTICE 'PASS %', p_what;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.as_user(p_who text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.' || p_who), 'role', 'authenticated')::text, true);
END $$;

-- `p_who` running `p_sql` is refused with `p_state` (a SQLSTATE); returns the message.
CREATE OR REPLACE FUNCTION pg_temp.refused(p_who text, p_sql text, p_state text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg text;
BEGIN
    BEGIN
        PERFORM pg_temp.as_user(p_who);
        SET LOCAL ROLE authenticated;
        EXECUTE p_sql;
        RESET ROLE;
        PERFORM set_config('request.jwt.claims', '', true);
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
        RESET ROLE;
        PERFORM set_config('request.jwt.claims', '', true);
        IF v_state IS DISTINCT FROM p_state THEN
            RAISE EXCEPTION 'FAIL % was refused with % (%), expected %: %', p_who, v_state, v_msg, p_state, p_sql;
        END IF;
        RETURN v_msg;
    END;
    RAISE EXCEPTION 'FAIL % was allowed: %', p_who, p_sql;
END $$;

-- `p_who` running `p_sql` succeeds; returns its jsonb result, if any.
CREATE OR REPLACE FUNCTION pg_temp.run(p_who text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v jsonb;
BEGIN
    PERFORM pg_temp.as_user(p_who);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql INTO v;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN v;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.ticket(p_title text, p_stages jsonb, p_due timestamptz) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
    v_id uuid;
BEGIN
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, status,
                                  required_stages, due_date, workload_intensity)
    VALUES (current_setting('probe.project')::uuid, current_setting('probe.design')::uuid, p_title,
            '{"html": "<p>A brief.</p>"}'::jsonb, 'A brief.', 'todo', p_stages, p_due, 1)
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;

-- Fund (hold the escrow, bonus and all), then claim and start it as the probe's freelancer.
CREATE OR REPLACE FUNCTION pg_temp.claimed(p_ticket uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM finance.fn_hold_ticket_escrow(p_ticket);
    UPDATE projects.tickets SET current_assignee_id = current_setting('probe.freelancer')::uuid, status = 'claimed'
     WHERE id = p_ticket;
    UPDATE projects.tickets SET status = 'in_progress' WHERE id = p_ticket;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.stage_due(p_ticket uuid, p_stage uuid) RETURNS text LANGUAGE sql AS $$
    SELECT e->>'due_at' FROM projects.tickets t, jsonb_array_elements(t.required_stages) e
     WHERE t.id = p_ticket AND e->>'stage_id' = p_stage::text;
$$;

CREATE OR REPLACE FUNCTION pg_temp.notices(p_user text, p_type text, p_ticket uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT count(*) FROM comms.notifications n
     WHERE n.user_id = current_setting('probe.' || p_user)::uuid AND n.type = p_type AND n.entity_id = p_ticket;
$$;

DO $$
DECLARE
    v_owner uuid;
    v_free uuid;
    v_stranger uuid;
    v_project uuid;
    v_type text;
    v_currency text;
BEGIN
    SELECT p.owner_user_id INTO STRICT v_owner FROM projects.projects p ORDER BY p.created_at LIMIT 1;
    SELECT f.user_id INTO STRICT v_free FROM org.freelancer_profiles f
     WHERE f.user_id <> v_owner ORDER BY f.user_id LIMIT 1;
    SELECT f.user_id INTO STRICT v_stranger FROM org.freelancer_profiles f
     WHERE f.user_id NOT IN (v_owner, v_free) ORDER BY f.user_id LIMIT 1;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    -- The public-copy door is the service role's since T&S SN4 (#651): postgres calls it for the owner.
    v_project := (projects.create_project(v_owner, jsonb_build_object(
        'title', 'probe: due-date agreement', 'format', 'pipeline', 'structure_variation', 'standard',
        'stages', jsonb_build_array(jsonb_build_object('name', 'Design'), jsonb_build_object('name', 'Build'))
    )) ->> 'id')::uuid;
    PERFORM set_config('request.jwt.claims', '', true);
    UPDATE projects.projects SET allow_deadline_bonuses = true, client_business_id = NULL WHERE id = v_project;
    UPDATE projects.project_stages SET unit_price_cents = 40000, status = 'open' WHERE project_id = v_project;
    SELECT upper(COALESCE(p.currency, 'USD')) INTO v_currency FROM projects.projects p WHERE p.id = v_project;
    v_type := finance.fn_person_wallet_type(v_owner);
    PERFORM finance.fn_ensure_wallet(v_type, v_owner, v_currency);
    PERFORM finance.fn_wallet_credit(v_owner, v_type, v_currency, 10000000, 'topup', NULL, NULL);
    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
    VALUES (v_project, 'freelancer', v_free, 'member') ON CONFLICT DO NOTHING;

    PERFORM set_config('probe.owner', v_owner::text, true);
    PERFORM set_config('probe.freelancer', v_free::text, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.design', (
        SELECT s.id::text FROM projects.project_stages s WHERE s.project_id = v_project ORDER BY s.sort_order LIMIT 1), true);
    PERFORM set_config('probe.build', (
        SELECT s.id::text FROM projects.project_stages s WHERE s.project_id = v_project ORDER BY s.sort_order OFFSET 1 LIMIT 1), true);
END $$;

-- A stage-dated ticket (Design 2030-06-10, Build 2030-07-10) and a whole-dated one (2030-06-10), both
-- funded with their bonus held, claimed and under way.
DO $$
DECLARE
    v_design text := current_setting('probe.design');
    v_build text := current_setting('probe.build');
    v_staged uuid;
    v_whole uuid;
BEGIN
    v_staged := pg_temp.ticket('probe: staged', jsonb_build_array(
        jsonb_build_object('stage_id', v_design, 'order', 0, 'due_at', '2030-06-10'),
        jsonb_build_object('stage_id', v_build, 'order', 1, 'due_at', '2030-07-10')), NULL);
    v_whole := pg_temp.ticket('probe: whole', jsonb_build_array(
        jsonb_build_object('stage_id', v_design, 'order', 0)), '2030-06-10 00:00:00+00');
    PERFORM pg_temp.claimed(v_staged);
    PERFORM pg_temp.claimed(v_whole);
    PERFORM set_config('probe.staged', v_staged::text, true);
    PERFORM set_config('probe.whole', v_whole::text, true);
    PERFORM pg_temp.ok(
        (SELECT e.bonus_deadline_at FROM finance.escrows e WHERE e.ticket_id = v_staged AND e.status = 'held')
            = '2030-06-11 00:00:00+00'::timestamptz,
        'fixture: the staged ticket''s held bonus is judged against Design''s 2030-06-10');
END $$;
-- #endregion

-- #region 1. A claimed ticket's dates are frozen to both sides
DO $$
DECLARE
    v_whole text := current_setting('probe.whole');
    v_staged text := current_setting('probe.staged');
BEGIN
    PERFORM pg_temp.refused('owner', format(
        'UPDATE projects.tickets SET due_date = ''2030-06-20 00:00:00+00'' WHERE id = %L', v_whole), 'P0001');
    PERFORM pg_temp.ok((SELECT due_date FROM projects.tickets WHERE id = v_whole::uuid) = '2030-06-10 00:00:00+00',
        '1: the client cannot move a claimed whole-dated ticket''s date alone');
    PERFORM pg_temp.refused('owner', format(
        'UPDATE projects.tickets SET required_stages = jsonb_set(required_stages, ''{0,due_at}'', ''"2030-06-20"'') WHERE id = %L',
        v_staged), 'P0001');
    PERFORM pg_temp.ok(pg_temp.stage_due(v_staged::uuid, current_setting('probe.design')::uuid) = '2030-06-10',
        '1: the client cannot move a claimed ticket''s stage date alone');
    PERFORM pg_temp.refused('owner', format(
        'UPDATE projects.tickets SET due_date_proposed = ''2030-06-20'', due_date_proposed_at = now() WHERE id = %L',
        v_whole), '42501');
    PERFORM pg_temp.ok((SELECT due_date_proposed_at IS NULL FROM projects.tickets WHERE id = v_whole::uuid),
        '1: no statement writes a proposal');
END $$;
-- #endregion

-- #region 2. The freelancer proposes one stage's date; the client accepts
DO $$
DECLARE
    v_staged text := current_setting('probe.staged');
    v_design text := current_setting('probe.design');
    v_p jsonb;
    t projects.tickets;
BEGIN
    v_p := pg_temp.run('freelancer', format(
        'SELECT projects.propose_ticket_due_date(%L, %L, ''2030-06-20'', ''The brief grew.'')', v_staged, v_design));
    SELECT * INTO t FROM projects.tickets WHERE id = v_staged::uuid;
    PERFORM pg_temp.ok(t.due_date_proposed = '2030-06-20' AND t.due_date_proposed_stage_id = v_design::uuid
                       AND t.due_date_proposed_by = current_setting('probe.freelancer')::uuid
                       AND t.due_date_proposed_note = 'The brief grew.' AND v_p ->> 'side' = 'freelancer'
                       AND v_p ->> 'from' = '2030-06-10',
        '2: the freelancer proposes Design''s date 2030-06-20, recorded on the ticket');
    PERFORM pg_temp.ok(pg_temp.stage_due(v_staged::uuid, v_design::uuid) = '2030-06-10',
        '2: a proposal moves nothing until it is accepted');
    PERFORM pg_temp.ok(pg_temp.notices('owner', 'ticket.due_date_proposed', v_staged::uuid) = 1,
        '2: the client is told (ticket.due_date_proposed)');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.ticket_id = v_staged::uuid
                                AND h.action_type = 'due_date_proposed'),
        '2: a due_date_proposed history row is written');

    PERFORM pg_temp.refused('owner', format(
        'SELECT projects.propose_ticket_due_date(%L, %L, ''2030-06-25'')', v_staged, v_design), 'PS409');
    PERFORM pg_temp.ok(true, '2: one proposal waits at a time (PS409)');
    PERFORM pg_temp.refused('freelancer', format('SELECT projects.answer_ticket_due_date(%L, true)', v_staged), '42501');
    PERFORM pg_temp.ok(true, '2: the proposer cannot answer their own proposal (42501)');
    PERFORM pg_temp.refused('stranger', format('SELECT projects.answer_ticket_due_date(%L, true)', v_staged), 'P0002');
    PERFORM pg_temp.ok(true, '2: a stranger to the project cannot answer it');

    v_p := pg_temp.run('owner', format('SELECT projects.answer_ticket_due_date(%L, true)', v_staged));
    SELECT * INTO t FROM projects.tickets WHERE id = v_staged::uuid;
    PERFORM pg_temp.ok(pg_temp.stage_due(v_staged::uuid, v_design::uuid) = '2030-06-20'
                       AND pg_temp.stage_due(v_staged::uuid, current_setting('probe.build')::uuid) = '2030-07-10',
        '2: accepting moves Design''s date to 2030-06-20 and leaves Build''s');
    PERFORM pg_temp.ok(t.due_date = '2030-07-10 00:00:00+00'::timestamptz,
        '2: the ticket''s own date stays derived from its stages (the latest, 2030-07-10)');
    PERFORM pg_temp.ok(t.due_date_proposed IS NULL AND t.due_date_proposed_at IS NULL AND t.due_date_proposed_by IS NULL,
        '2: the proposal clears');
    PERFORM pg_temp.ok(
        (SELECT e.bonus_deadline_at FROM finance.escrows e WHERE e.ticket_id = v_staged::uuid AND e.status = 'held')
            = '2030-06-21 00:00:00+00'::timestamptz,
        '2: the held bonus is re-judged against the agreed date (2030-06-21 00:00 UTC)');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.ticket_id = v_staged::uuid
                                AND h.action_type = 'due_date_agreed' AND h.changes ->> 'to' = '2030-06-20'),
        '2: a due_date_agreed history row is written');
    PERFORM pg_temp.ok(pg_temp.notices('freelancer', 'ticket.due_date_answered', v_staged::uuid) = 1,
        '2: the freelancer is told (ticket.due_date_answered)');
END $$;
-- #endregion

-- #region 3. The client proposes a whole-dated ticket's date; the freelancer declines
DO $$
DECLARE
    v_whole text := current_setting('probe.whole');
    v_msg text;
    t projects.tickets;
BEGIN
    v_msg := pg_temp.refused('owner', format(
        'SELECT projects.propose_ticket_due_date(%L, %L, ''2030-06-20'')', v_whole, current_setting('probe.design')), '22023');
    PERFORM pg_temp.ok(true, '3: a whole-dated ticket''s proposal names no stage: ' || v_msg);
    PERFORM pg_temp.run('owner', format('SELECT projects.propose_ticket_due_date(%L, NULL, ''2030-05-30'')', v_whole));
    PERFORM pg_temp.ok(pg_temp.notices('freelancer', 'ticket.due_date_proposed', v_whole::uuid) = 1,
        '3: the freelancer is told the client proposes 2030-05-30');
    PERFORM pg_temp.refused('owner', format('SELECT projects.answer_ticket_due_date(%L, true)', v_whole), '42501');
    PERFORM pg_temp.ok(true, '3: the client cannot answer the client''s own proposal');
    PERFORM pg_temp.run('freelancer', format('SELECT projects.answer_ticket_due_date(%L, false)', v_whole));
    SELECT * INTO t FROM projects.tickets WHERE id = v_whole::uuid;
    PERFORM pg_temp.ok(t.due_date = '2030-06-10 00:00:00+00'::timestamptz AND t.due_date_proposed_at IS NULL,
        '3: declining leaves the date at 2030-06-10 and clears the proposal');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.ticket_id = v_whole::uuid
                                AND h.action_type = 'due_date_declined'),
        '3: a due_date_declined history row is written');
    PERFORM pg_temp.ok(pg_temp.notices('owner', 'ticket.due_date_answered', v_whole::uuid) = 1,
        '3: the client is told it was declined');

    PERFORM pg_temp.run('freelancer', format('SELECT projects.propose_ticket_due_date(%L, NULL, ''2030-06-30'')', v_whole));
    PERFORM pg_temp.run('owner', format('SELECT projects.answer_ticket_due_date(%L, true)', v_whole));
    PERFORM pg_temp.ok((SELECT due_date FROM projects.tickets WHERE id = v_whole::uuid) = '2030-06-30 00:00:00+00',
        '3: an accepted whole-dated proposal writes the ticket''s due_date');
END $$;
-- #endregion

-- #region 4. Refusals
DO $$
DECLARE
    v_staged text := current_setting('probe.staged');
    v_design text := current_setting('probe.design');
    v_open uuid;
BEGIN
    PERFORM pg_temp.refused('freelancer', format(
        'SELECT projects.propose_ticket_due_date(%L, %L, ''2001-01-01'')', v_staged, v_design), '22023');
    PERFORM pg_temp.ok(true, '4: a past date is refused');
    PERFORM pg_temp.refused('freelancer', format(
        'SELECT projects.propose_ticket_due_date(%L, %L, ''2030-06-20'')', v_staged, v_design), '22023');
    PERFORM pg_temp.ok(true, '4: the date the stage already has is refused');
    PERFORM pg_temp.refused('freelancer', format(
        'SELECT projects.propose_ticket_due_date(%L, NULL, ''2030-08-01'')', v_staged), '22023');
    PERFORM pg_temp.ok(true, '4: a stage-dated ticket''s proposal names its stage');
    PERFORM pg_temp.refused('stranger', format(
        'SELECT projects.propose_ticket_due_date(%L, %L, ''2030-08-01'')', v_staged, v_design), 'P0002');
    PERFORM pg_temp.ok(true, '4: a stranger to the project proposes nothing');
    PERFORM pg_temp.refused('freelancer', format('SELECT projects.answer_ticket_due_date(%L, true)', v_staged), '55000');
    PERFORM pg_temp.ok(true, '4: answering with nothing waiting is refused (55000)');

    v_open := pg_temp.ticket('probe: open', jsonb_build_array(
        jsonb_build_object('stage_id', v_design, 'order', 0)), '2030-06-10 00:00:00+00');
    PERFORM pg_temp.refused('owner', format(
        'SELECT projects.propose_ticket_due_date(%L, NULL, ''2030-06-20'')', v_open), '55000');
    PERFORM pg_temp.ok(true, '4: an unclaimed ticket takes no proposal');
    PERFORM pg_temp.run('owner', format(
        'UPDATE projects.tickets SET due_date = ''2030-06-20 00:00:00+00'' WHERE id = %L RETURNING NULL::jsonb', v_open));
    PERFORM pg_temp.ok((SELECT due_date FROM projects.tickets WHERE id = v_open) = '2030-06-20 00:00:00+00',
        '4: an unclaimed ticket''s date stays the client''s to edit directly');
END $$;
-- #endregion

-- #region 5. A proposal lapses when the ticket leaves work
DO $$
DECLARE
    v_staged text := current_setting('probe.staged');
BEGIN
    PERFORM pg_temp.run('freelancer', format(
        'SELECT projects.propose_ticket_due_date(%L, %L, ''2030-08-01'')', v_staged, current_setting('probe.build')));
    PERFORM pg_temp.run('freelancer', format('SELECT projects.move_ticket(%L, ''todo'')', v_staged));
    PERFORM pg_temp.ok((SELECT due_date_proposed_at IS NOT NULL FROM projects.tickets WHERE id = v_staged::uuid),
        '5: parking the claimed ticket in To do keeps its proposal');
    UPDATE projects.tickets SET status = 'backlog' WHERE id = v_staged::uuid;
    PERFORM pg_temp.ok((SELECT due_date_proposed IS NULL AND due_date_proposed_at IS NULL AND due_date_proposed_by IS NULL
                          FROM projects.tickets WHERE id = v_staged::uuid),
        '5: the proposal lapses when the ticket leaves work');
END $$;
-- #endregion

ROLLBACK;
