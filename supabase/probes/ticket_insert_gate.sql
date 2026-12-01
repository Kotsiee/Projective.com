-- =============================================================================================
-- Probe: no ticket is born in work (FCA N6, FBP DB14). Entering work needs a held escrow and somebody
-- to do the work (Decisions #165, #466): projects.fn_ticket_escrow_sync judges that on UPDATE only, so
-- before DB14 an INSERT could write a ticket already claimed, in progress or in review, with or without
-- an assignee, and skip the escrow gate, the claim and fn_assign_ticket_core's payout-ready check.
-- projects.fn_ticket_insert_work_gate (BEFORE INSERT) refuses it with the UPDATE gate's own code:
-- PF402, DETAIL reason `not_held` for a ticket somebody holds, `unclaimed` for one nobody does.
--   1 the platform (no JWT, as a seed or a definer door writes) inserts an assigned ticket in work: PF402
--     `not_held`, for each of claimed, in_progress and in_review
--   2 the platform inserts an unassigned ticket in work: PF402 `unclaimed`
--   2b nor is a ticket born finished or suspended (Decision #574, ruling (d)): `completed` and
--      `reported_hidden`, assigned or not, are refused 42501, as a move into a door-owned state is
--   3 the project owner, as PostgREST runs a statement (role authenticated), inserts one in work: PF402
--   4 a personal project carries no money (Decision #192), so the gate passes it, as the UPDATE gate does
--   5 the normal path passes: created in the backlog, funded, claimed through the board, then started;
--     it holds exactly one escrow, bound to the claimant
--   6 the seed's path: inserted unassigned and out of work, then moved into work by an UPDATE as the
--     platform, which the existing gates judge: an unpriced ticket's hold is refused (PF402), a priced
--     one is held at the move, a funded one binds its escrow and debits nothing more
--   7 nowhere in the database is a non-personal ticket in work without a held escrow
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a seeded local DB:
--   deno task test:probes ticket_insert_gate
-- A clean run prints only PASS.
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;

-- The public-copy doors are the service role's since T&S SN4 (#621 (C)): these shims call each for
-- auth.uid(), as the write service does, so the checks below run unchanged.
CREATE FUNCTION pg_temp.create_project(payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := projects.create_project(auth.uid(), payload);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.create_project(payload jsonb) TO PUBLIC;


-- Every claimant has accepted the IP Transfer Deed: this probe is about the work gate, not the
-- first-claim ask (legal_commit_acceptance.sql).
INSERT INTO org.legal_acceptances (user_id, document_slug, version, kind, surface)
SELECT u.user_id, 'ip-transfer-deed', org.fn_current_legal_version('ip-transfer-deed'), 'accepted', 'claim'
  FROM org.users_public u
 WHERE NOT EXISTS (
    SELECT 1 FROM org.legal_acceptances a
     WHERE a.user_id = u.user_id AND a.document_slug = 'ip-transfer-deed'
       AND a.version = org.fn_current_legal_version('ip-transfer-deed'));

-- #region Helpers
CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'PROBE FAIL: %', p_label;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END;
$$;

-- Runs one statement and answers `ok`, or the refusal as `<SQLSTATE>:<DETAIL reason>`. The statement's
-- writes stay only when it succeeded.
CREATE FUNCTION pg_temp.outcome(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_detail text;
BEGIN
    BEGIN
        EXECUTE p_sql;
        RETURN 'ok';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL;
        RETURN v_state || ':' || COALESCE((NULLIF(v_detail, '')::jsonb) ->> 'reason', '');
    END;
END;
$$;
-- Case 3 runs it as PostgREST's role; new functions grant nobody EXECUTE (00002500).
GRANT EXECUTE ON FUNCTION pg_temp.outcome(text) TO authenticated;

-- An INSERT of one ticket on the stage, in the given status, with or without an assignee.
CREATE FUNCTION pg_temp.insert_sql(p_project uuid, p_stage uuid, p_status text, p_assignee uuid) RETURNS text
LANGUAGE sql AS $$
    SELECT format(
        'INSERT INTO projects.tickets (project_id, current_stage_id, current_assignee_id, title, description, '
        'text_description, status, unit_price_cents) VALUES (%L, %L, %L, %L, %L, %L, %L, 20000)',
        p_project, p_stage, p_assignee, 'Probe born ' || p_status, '{"t":"x"}', 'A description.', p_status);
$$;
-- #endregion

DO $$
DECLARE
    v_project uuid;
    v_owner uuid;
    v_biz uuid;
    v_currency text;
    v_fl uuid;
    v_stage uuid;
    v_personal uuid;
    v_pstage uuid;
    v_ticket uuid;
    v_out text;
    v_status text;
    v_n integer;
    r record;
BEGIN
    -- #region Fixture (as postgres): a business pipeline project whose owner can spend, a priced stage
    FOR r IN
        SELECT p.id, p.owner_user_id, p.client_business_id, upper(COALESCE(p.currency, 'USD')) AS currency
          FROM projects.projects p
         WHERE p.client_business_id IS NOT NULL AND p.format = 'pipeline' AND p.structure_variation = 'standard'
           AND p.status = 'active'
         ORDER BY p.id
    LOOP
        PERFORM set_config('request.jwt.claims', json_build_object('sub', r.owner_user_id, 'role', 'authenticated')::text, true);
        IF finance.fn_owner_capability('business', r.client_business_id, 'spend'::finance.vault_capability) THEN
            v_project := r.id; v_owner := r.owner_user_id; v_biz := r.client_business_id; v_currency := r.currency;
            EXIT;
        END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM pg_temp.check(v_project IS NOT NULL, 'fixture: a business pipeline project whose owner can spend');
    SELECT fp.user_id INTO v_fl FROM org.freelancer_profiles fp
     WHERE fp.user_id <> v_owner AND finance.fn_freelancer_payout_ready(fp.user_id)
     ORDER BY fp.user_id LIMIT 1;
    PERFORM pg_temp.check(v_fl IS NOT NULL, 'fixture: a payout-ready freelancer');

    UPDATE org.business_profiles SET kyb_status = 'verified' WHERE id = v_biz;
    PERFORM finance.fn_ensure_wallet('business', v_biz, v_currency);
    PERFORM finance.fn_wallet_credit(v_biz, 'business', v_currency, 1000000, 'topup', 'inbound_payments', gen_random_uuid());

    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe insert-gate stage', 980, 'open', 20000) RETURNING id INTO v_stage;
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, is_client_managed, status)
    VALUES (v_stage, 'freelancer', v_fl, v_owner, false, 'assigned');
    -- #endregion

    -- #region 1–2. The platform: born in work is refused, assigned or not
    FOREACH v_status IN ARRAY ARRAY['claimed', 'in_progress', 'in_review'] LOOP
        v_out := pg_temp.outcome(pg_temp.insert_sql(v_project, v_stage, v_status, v_fl));
        PERFORM pg_temp.check(v_out = 'PF402:not_held',
            format('1 the platform inserts an assigned ticket %s: refused PF402 not_held (got %s)', v_status, v_out));
        v_out := pg_temp.outcome(pg_temp.insert_sql(v_project, v_stage, v_status, NULL));
        PERFORM pg_temp.check(v_out = 'PF402:unclaimed',
            format('2 the platform inserts an unassigned ticket %s: refused PF402 unclaimed (got %s)', v_status, v_out));
    END LOOP;
    FOREACH v_status IN ARRAY ARRAY['completed', 'reported_hidden'] LOOP
        v_out := pg_temp.outcome(pg_temp.insert_sql(v_project, v_stage, v_status, v_fl));
        PERFORM pg_temp.check(v_out = '42501:',
            format('2b the platform inserts an assigned ticket %s: refused 42501 (got %s)', v_status, v_out));
        v_out := pg_temp.outcome(pg_temp.insert_sql(v_project, v_stage, v_status, NULL));
        PERFORM pg_temp.check(v_out = '42501:',
            format('2b the platform inserts an unassigned ticket %s: refused 42501 (got %s)', v_status, v_out));
    END LOOP;
    -- #endregion

    -- #region 3. The owner through PostgREST's role
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_out := pg_temp.insert_sql(v_project, v_stage, 'in_progress', NULL);
    PERFORM set_config('role', 'authenticated', true);
    v_out := pg_temp.outcome(v_out);
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.check(v_out = 'PF402:unclaimed',
        format('3 the owner (role authenticated) inserts a ticket in progress: refused PF402 (got %s)', v_out));
    v_out := pg_temp.insert_sql(v_project, v_stage, 'completed', NULL);
    PERFORM set_config('role', 'authenticated', true);
    v_out := pg_temp.outcome(v_out);
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.check(v_out = '42501:',
        format('3 the owner (role authenticated) inserts a completed ticket: refused 42501 (got %s)', v_out));
    v_out := pg_temp.insert_sql(v_project, v_stage, 'backlog', NULL);
    PERFORM set_config('role', 'authenticated', true);
    v_out := pg_temp.outcome(v_out);
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.check(v_out = 'ok', format('3 the owner may still insert a backlog ticket (got %s)', v_out));
    PERFORM set_config('request.jwt.claims', '', true);
    -- #endregion

    -- #region 4. A personal project carries no money (Decision #192)
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_personal := (pg_temp.create_project(jsonb_build_object(
        'title', 'Probe personal board', 'format', 'pipeline', 'currency', v_currency, 'is_personal', true)) ->> 'id')::uuid;
    PERFORM set_config('request.jwt.claims', '', true);
    INSERT INTO projects.project_stages (project_id, name, sort_order, status)
    VALUES (v_personal, 'Probe personal stage', 1, 'open') RETURNING id INTO v_pstage;
    v_out := pg_temp.outcome(format(
        'INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, status) '
        'VALUES (%L, %L, %L, %L, %L, %L)', v_personal, v_pstage, 'Probe personal card', '{"t":"x"}',
        'A description.', 'in_progress'));
    PERFORM pg_temp.check(v_out = 'ok', format('4 a personal project''s ticket may be written in progress (got %s)', v_out));
    v_out := pg_temp.outcome(format(
        'INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, status) '
        'VALUES (%L, %L, %L, %L, %L, %L)', v_personal, v_pstage, 'Probe personal done card', '{"t":"x"}',
        'A description.', 'completed'));
    PERFORM pg_temp.check(v_out = 'ok', format('4 a personal project''s ticket may be written completed (got %s)', v_out));
    -- #endregion

    -- #region 5. The normal path: create in the backlog, fund, claim, start
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, unit_price_cents)
    VALUES (v_project, v_stage, 'Probe normal path', '{"t":"x"}', 'A description.', 20000) RETURNING id INTO v_ticket;
    PERFORM projects.fund_ticket(v_project, v_ticket);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    PERFORM pg_temp.check(projects.claim_ticket(v_ticket, v_fl) IS NOT NULL, '5 the freelancer claims the funded ticket');
    PERFORM projects.move_ticket(v_ticket, 'in_progress'::ticket_status, v_stage);
    PERFORM set_config('request.jwt.claims', '', true);
    SELECT count(*) INTO v_n FROM finance.escrows e
     WHERE e.ticket_id = v_ticket AND e.status = 'held' AND e.payee_id = v_fl;
    PERFORM pg_temp.check(
        (SELECT status FROM projects.tickets WHERE id = v_ticket) = 'in_progress' AND v_n = 1
            AND (SELECT count(*) FROM finance.escrows e WHERE e.ticket_id = v_ticket) = 1,
        '5 create, fund, claim, start: in progress on one held escrow bound to the claimant');
    -- #endregion

    -- #region 6. The seed's path: inserted unassigned and out of work, moved in by UPDATE through the gates
    -- A ticket the hold cannot price is refused at the move (the claim's hold, Decision #165).
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe insert-gate unpriced', 981, 'open', NULL) RETURNING id INTO v_pstage;
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, is_client_managed, status)
    VALUES (v_pstage, 'freelancer', v_fl, v_owner, false, 'assigned');
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, status)
    VALUES (v_project, v_pstage, 'Probe seed path unpriced', '{"t":"x"}', 'A description.', 'todo') RETURNING id INTO v_ticket;
    v_out := pg_temp.outcome(format(
        'UPDATE projects.tickets SET current_assignee_id = %L, status = %L WHERE id = %L', v_fl, 'in_progress', v_ticket));
    PERFORM pg_temp.check(v_out LIKE 'PF402:%'
            AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = v_ticket),
        format('6 an unpriced ticket moved into work by UPDATE: the hold refuses PF402, nothing held (got %s)', v_out));
    -- A priced one is held at the move, from the payer's wallet, and bound to the assignee.
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, status, unit_price_cents)
    VALUES (v_project, v_stage, 'Probe seed path held', '{"t":"x"}', 'A description.', 'todo', 20000) RETURNING id INTO v_ticket;
    v_out := pg_temp.outcome(format(
        'UPDATE projects.tickets SET current_assignee_id = %L, status = %L WHERE id = %L', v_fl, 'in_progress', v_ticket));
    PERFORM pg_temp.check(v_out = 'ok'
            AND EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = v_ticket AND e.status = 'held'
                         AND e.payee_id = v_fl AND e.amount_cents = 20000),
        format('6 a priced ticket moved into work by UPDATE is held at the move, bound to the assignee (got %s)', v_out));
    -- A funded one (as the seed's escrows are) binds what is held and debits nothing more.
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, status, unit_price_cents)
    VALUES (v_project, v_stage, 'Probe seed path funded', '{"t":"x"}', 'A description.', 'todo', 20000) RETURNING id INTO v_ticket;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    PERFORM projects.fund_ticket(v_project, v_ticket);
    PERFORM set_config('request.jwt.claims', '', true);
    v_n := (SELECT balance_cents FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency);
    v_out := pg_temp.outcome(format(
        'UPDATE projects.tickets SET current_assignee_id = %L, status = %L WHERE id = %L', v_fl, 'in_progress', v_ticket));
    PERFORM pg_temp.check(v_out = 'ok'
            AND (SELECT count(*) FROM finance.escrows e WHERE e.ticket_id = v_ticket) = 1
            AND EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = v_ticket AND e.status = 'held' AND e.payee_id = v_fl)
            AND (SELECT balance_cents FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz
                    AND currency = v_currency) = v_n,
        format('6 a funded ticket moved into work by UPDATE binds its one escrow and debits nothing more (got %s)', v_out));
    -- #endregion

    -- #region 7. The database holds no unfunded non-personal ticket in work
    SELECT count(*) INTO v_n
      FROM projects.tickets t
     WHERE t.status IN ('claimed', 'in_progress', 'in_review')
       AND NOT projects.fn_is_personal_project(t.project_id)
       AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t.id AND e.status = 'held');
    PERFORM pg_temp.check(v_n = 0, format('7 no non-personal ticket is in work without a held escrow (%s found)', v_n));
    -- #endregion
END;
$$;

ROLLBACK;
