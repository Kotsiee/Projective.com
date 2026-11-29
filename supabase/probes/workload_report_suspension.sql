-- =============================================================================================
-- Probe: a workload report suspends the ticket and moves no money (Decision #290).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/workload_report_suspension.sql
--
-- THE DEFECT, reproduced by execution on 2026-10-17 against the seed (rolled back). The "File workload
-- report" policy lets a ticket's assignee INSERT into projects.ticket_workload_reports — `projects` is
-- exposed to PostgREST and `authenticated` holds INSERT on the table. trg_open_workload_report →
-- projects.fn_open_workload_report then cleared the ticket's current_assignee_id, and
-- projects.fn_ticket_escrow_sync's "freelancer removed mid-work" branch paid the whole held escrow to
-- that same freelancer through finance.fn_release_ticket_escrow. On the seeded ticket: 800000 held →
-- `released` with a 40000 fee, 760000 queued to the reporter's pending balance, the ticket back in the
-- backlog — one INSERT by the payee, no client action anywhere in the chain. PRODUCT_SPEC §Dispute
-- Mechanism: Workload Intensity Reporting says a report hides the ticket and suspends the work until
-- the client adjusts W_i; nothing in it pays anybody.
--
-- What is asserted: filing suspends the ticket (`reported_hidden`, assignee and held escrow kept,
-- nothing credited); the reporter can neither lift the suspension, move the disputed W_i nor file
-- again; each way out — the client raising W_i, the expiry sweep, a bad-faith dismissal — resumes the
-- work with the escrow still held; Fair Exit and the owner's member removal settle a suspended ticket
-- as they settle any held one. A Fair Exit closes the ticket at once and holds its escrow for the
-- 48-hour contest window at the higher of the chosen tier and the ticket's floor; the window sweep
-- (projects.fn_settle_fair_exit_windows) then pays it, every cent accounted for (Decision #594, PM-WP4a).
--
-- The expiry sweep (Decision #519, OPS3), regions 9-12. THE DEFECT (DL §3 W4), reproduced on
-- 2026-11-19 against the seed (rolled back): the client settled the suspended ticket under Fair Exit,
-- which left the report open, and once its window lapsed the sweep closed it `expired_penalized` and
-- wrote a penalty against the client for a ticket they had settled. Now a lapsed report whose ticket
-- has left reported_hidden, or carries a later report, closes `acknowledged` with no penalty and the
-- ticket untouched; a live lapse is penalised exactly once; p_limit takes the oldest window first; a
-- second run closes nothing; and only the service role can fire the sweep, whose job runs every 15
-- minutes. Regions 9-11 pass an injected p_now in 2001, so no real report is ever a candidate.
--
-- PM-WP5a (Decision #597) moved three of those facts, and the regions follow: a settlement now closes
-- the report `acknowledged` at once (trg_close_settled_workload_report; region 9 (a), while 9 (b) keeps
-- the sweep-time close for a report left open before that trigger, built with it off); a second open
-- report is refused by uq_workload_reports_open (regions 3 and 10, where the superseded case can no
-- longer arise); and a lapse penalises both sides (regions 5 and 11). The doors, the answer, the
-- penalty sizes and the unfunded resume are workload_report_lifecycle.sql's.
--
-- A clean run prints only PASS notices; the first failed check raises
-- `FAIL …` and aborts the run. Fixtures are discovered from the seed (deno task db:reset); no ids are
-- hard-coded. Each way out runs between a SAVEPOINT and a ROLLBACK TO, so none sees another.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
-- A ticket under way (claimed / in_progress) holding escrow bound to an individual payee, whose assignee
-- holds no review authority on the project and which carries a description (resuming into work needs one).
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN
        SELECT t.id AS ticket, t.project_id AS project, t.current_stage_id AS stage,
               t.current_assignee_id AS assignee, p.owner_user_id AS owner, t.workload_intensity AS wi,
               h.payer_user_id, h.payer_business_id
        FROM projects.tickets t
        JOIN projects.projects p ON p.id = t.project_id
        JOIN LATERAL (
            SELECT e.payer_user_id, e.payer_business_id
            FROM finance.escrows e
            WHERE e.ticket_id = t.id AND e.status = 'held'
            ORDER BY e.id
            LIMIT 1
        ) h ON true
        WHERE t.status IN ('claimed'::ticket_status, 'in_progress'::ticket_status)
            AND t.current_assignee_id IS NOT NULL
            AND t.current_assignee_id <> p.owner_user_id
            AND t.workload_intensity IS NOT NULL
            AND NOT projects.fn_is_personal_project(t.project_id)
            AND NOT EXISTS (
                SELECT 1 FROM finance.escrows u
                WHERE u.ticket_id = t.id AND u.status = 'held'
                    AND (u.payee_id IS NULL OR u.payee_type = 'team'::assignment_type)
            )
            AND (NULLIF(btrim(t.text_description), '') IS NOT NULL
                OR (t.description IS NOT NULL AND t.description <> '{}'::jsonb))
        ORDER BY t.id
    LOOP
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', c.assignee, 'role', 'authenticated')::text, true);
        CONTINUE WHEN projects.can_review_project(c.project);
        PERFORM set_config('request.jwt.claims', '', true);

        PERFORM set_config('probe.ticket', c.ticket::text, true);
        PERFORM set_config('probe.project', c.project::text, true);
        PERFORM set_config('probe.stage', c.stage::text, true);
        PERFORM set_config('probe.assignee', c.assignee::text, true);
        PERFORM set_config('probe.owner', c.owner::text, true);
        PERFORM set_config('probe.wi', c.wi::text, true);
        PERFORM set_config('probe.parties', concat_ws(',', c.assignee, c.owner, c.payer_user_id, c.payer_business_id), true);
        RAISE NOTICE 'fixture ticket=% project=% stage=% assignee=% owner=% wi=%',
            c.ticket, c.project, c.stage, c.assignee, c.owner, c.wi;
        RETURN;
    END LOOP;
    RAISE EXCEPTION 'FAIL no fixture: need a seeded ticket under way, holding bound escrow, whose assignee is not a reviewer (deno task db:reset)';
END $$;

-- Every money fact the report could touch: the parties' wallet balances, their ledger and pending rows,
-- the ticket's escrows, and the ticket's paid-to-date and payment status.
CREATE FUNCTION pg_temp.probe_money() RETURNS text LANGUAGE sql AS $$
    WITH parties AS (
        SELECT w.id FROM finance.wallets w
        WHERE w.owner_id = ANY (string_to_array(current_setting('probe.parties'), ',')::uuid[])
    )
    SELECT concat_ws(' | ',
        'wallets ' || (SELECT string_agg(w.id || '=' || w.balance_cents, ',' ORDER BY w.id)
                        FROM finance.wallets w WHERE w.id IN (SELECT id FROM parties)),
        'ledger ' || (SELECT count(*) FROM finance.transactions x WHERE x.wallet_id IN (SELECT id FROM parties)),
        'pending ' || (SELECT count(*) FROM finance.pending_releases r WHERE r.wallet_id IN (SELECT id FROM parties)),
        'escrows ' || (SELECT string_agg(e.id || ':' || e.status || ':' || e.amount_cents, ',' ORDER BY e.id)
                        FROM finance.escrows e WHERE e.ticket_id = current_setting('probe.ticket')::uuid),
        'ticket ' || (SELECT t.total_amount_paid || ':' || t.payment_status
                       FROM projects.tickets t WHERE t.id = current_setting('probe.ticket')::uuid)
    );
$$;

SELECT set_config('probe.money', pg_temp.probe_money(), true);

-- The money is unchanged since the fixture was read; `label` names the step in the failure.
CREATE FUNCTION pg_temp.assert_no_money_moved(label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF pg_temp.probe_money() IS DISTINCT FROM current_setting('probe.money') THEN
        RAISE EXCEPTION 'FAIL money moved (%): before [%] after [%]',
            label, current_setting('probe.money'), pg_temp.probe_money();
    END IF;
    RAISE NOTICE 'PASS no money moved (%)', label;
END;
$$;

-- The ticket is back at work with its assignee: `in_progress`, unhidden.
CREATE FUNCTION pg_temp.assert_resumed(label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    t record;
BEGIN
    SELECT status, current_assignee_id, hidden_until INTO t
    FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    IF t.status <> 'in_progress'::ticket_status
        OR t.current_assignee_id IS DISTINCT FROM current_setting('probe.assignee')::uuid
        OR t.hidden_until IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL ticket did not resume (%): status=% assignee=% hidden_until=%',
            label, t.status, t.current_assignee_id, t.hidden_until;
    END IF;
    RAISE NOTICE 'PASS ticket resumed in_progress with its assignee (%)', label;
END;
$$;
-- #endregion

-- #region 1. Only the assignee files — the owner is refused by the policy
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
        VALUES (current_setting('probe.ticket')::uuid, current_setting('probe.owner')::uuid, 'probe: owner');
        RAISE EXCEPTION 'FAIL the project owner filed a workload report on a ticket they do not hold';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS owner refused [%]', SQLERRM;
    END;
END $$;
RESET ROLE;
-- #endregion

-- #region 2. The assignee files — through the table, the PostgREST path — and nothing is paid
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.assignee'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_report uuid;
BEGIN
    INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reported_intensity, reason)
    VALUES (current_setting('probe.ticket')::uuid, current_setting('probe.assignee')::uuid, NULL,
            'probe: the weighting is too low for the work')
    RETURNING id INTO v_report;
    PERFORM set_config('probe.report', v_report::text, true);
    RAISE NOTICE 'PASS assignee filed report %', v_report;
END $$;
RESET ROLE;

SELECT pg_temp.assert_no_money_moved('report filed');

DO $$
DECLARE
    t record;
    v_report_until timestamptz;
BEGIN
    SELECT status, current_assignee_id, hidden_until, workload_report_id INTO t
    FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    SELECT hidden_until INTO v_report_until
    FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;

    IF t.status <> 'reported_hidden'::ticket_status THEN
        RAISE EXCEPTION 'FAIL filed ticket is % — expected reported_hidden (suspended)', t.status;
    END IF;
    IF t.current_assignee_id IS DISTINCT FROM current_setting('probe.assignee')::uuid THEN
        RAISE EXCEPTION 'FAIL filing changed the assignee to % — the report must not evict', t.current_assignee_id;
    END IF;
    IF t.hidden_until IS NULL OR t.hidden_until <= now() THEN
        RAISE EXCEPTION 'FAIL filed ticket has no open window (hidden_until=%)', t.hidden_until;
    END IF;
    IF t.workload_report_id IS DISTINCT FROM current_setting('probe.report')::uuid THEN
        RAISE EXCEPTION 'FAIL ticket.workload_report_id=% is not the filed report', t.workload_report_id;
    END IF;
    IF v_report_until IS DISTINCT FROM t.hidden_until THEN
        RAISE EXCEPTION 'FAIL report.hidden_until=% differs from the ticket''s % — the expiry sweep reads the report',
            v_report_until, t.hidden_until;
    END IF;
    RAISE NOTICE 'PASS ticket suspended: reported_hidden, assignee kept, window to %', t.hidden_until;
END $$;
-- #endregion

-- #region 3. The suspension holds against the reporter; the client's W_i stays locked except upward
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.assignee'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_sql text;
BEGIN
    FOREACH v_sql IN ARRAY ARRAY[
        format('UPDATE projects.tickets SET status = ''in_progress'' WHERE id = %L', current_setting('probe.ticket')),
        format('UPDATE projects.tickets SET status = ''in_review'' WHERE id = %L', current_setting('probe.ticket')),
        format('UPDATE projects.tickets SET workload_intensity = workload_intensity + 1 WHERE id = %L',
               current_setting('probe.ticket'))
    ] LOOP
        BEGIN
            EXECUTE v_sql;
            RAISE EXCEPTION 'FAIL reporter lifted their own suspension: %', v_sql;
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS reporter refused [%]: %', SQLERRM, v_sql;
        END;
    END LOOP;

    -- One open report per ticket (PM-WP5a, W10): uq_workload_reports_open refuses the row before the
    -- trigger's work-under-way check would.
    BEGIN
        INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
        VALUES (current_setting('probe.ticket')::uuid, current_setting('probe.assignee')::uuid, 'probe: again');
        RAISE EXCEPTION 'FAIL a second report was filed on a suspended ticket';
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'PASS second report refused [%]', SQLERRM;
    END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        UPDATE projects.tickets SET workload_intensity = workload_intensity / 2
        WHERE id = current_setting('probe.ticket')::uuid;
        RAISE EXCEPTION 'FAIL the client LOWERED W_i on a claimed ticket';
    EXCEPTION WHEN raise_exception THEN
        RAISE NOTICE 'PASS client lowering W_i refused [%]', SQLERRM;
    END;
END $$;
RESET ROLE;

SELECT pg_temp.assert_no_money_moved('refused attempts');
SAVEPOINT suspended;
-- #endregion

-- #region 4. Way out (a): the client raises W_i — the report is adjusted and the work resumes
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_rows integer;
BEGIN
    UPDATE projects.tickets SET workload_intensity = workload_intensity + 1
    WHERE id = current_setting('probe.ticket')::uuid;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'FAIL the client could not raise W_i on the suspended ticket (rows=%)', v_rows;
    END IF;
END $$;
RESET ROLE;

DO $$
DECLARE
    v_status projects.workload_report_status;
    v_wi numeric;
BEGIN
    SELECT status INTO v_status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF v_status <> 'adjusted'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL report is % after the client raised W_i — expected adjusted', v_status;
    END IF;
    SELECT workload_intensity INTO v_wi FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    IF v_wi <> current_setting('probe.wi')::numeric + 1 THEN
        RAISE EXCEPTION 'FAIL W_i is % — expected the raised %', v_wi, current_setting('probe.wi')::numeric + 1;
    END IF;
    RAISE NOTICE 'PASS report adjusted, W_i now %', v_wi;
END $$;
SELECT pg_temp.assert_resumed('client raised W_i');
SELECT pg_temp.assert_no_money_moved('client raised W_i');
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 5. Way out (b): the window lapses — the sweep penalises both sides and the work resumes
UPDATE projects.ticket_workload_reports SET hidden_until = now() - interval '1 minute'
WHERE id = current_setting('probe.report')::uuid;
DO $$
DECLARE
    v_n integer;
    v_status projects.workload_report_status;
BEGIN
    v_n := projects.fn_resolve_expired_workload_reports();
    SELECT status INTO v_status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF v_n < 1 OR v_status <> 'expired_penalized'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL the expiry sweep resolved % report(s); ours is %', v_n, v_status;
    END IF;
    -- "Both parties incur a penalty" (PM-WP5a, W3): the client on trust_score, the reporter on discovery_rank.
    IF (SELECT count(*) FROM security.penalties
         WHERE source_type = 'workload_report' AND source_id = current_setting('probe.report')::uuid) <> 2
       OR NOT EXISTS (SELECT 1 FROM security.penalties
                       WHERE source_id = current_setting('probe.report')::uuid AND penalty_type = 'discovery_rank'
                         AND subject_id = current_setting('probe.assignee')::uuid) THEN
        RAISE EXCEPTION 'FAIL the expiry sweep did not record one penalty per side for the report';
    END IF;
    RAISE NOTICE 'PASS expiry sweep resolved the report (expired_penalized, one penalty per side)';
END $$;
SELECT pg_temp.assert_resumed('window lapsed');
SELECT pg_temp.assert_no_money_moved('window lapsed');
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 6. Way out (c): the report is dismissed as bad faith — the work resumes at the old W_i
DO $$
DECLARE
    v_status projects.workload_report_status;
BEGIN
    PERFORM projects.fn_flag_bad_faith_report(current_setting('probe.report')::uuid);
    SELECT status INTO v_status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF v_status <> 'dismissed_bad_faith'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL report is % after a bad-faith dismissal', v_status;
    END IF;
    RAISE NOTICE 'PASS report dismissed as bad faith';
END $$;
SELECT pg_temp.assert_resumed('dismissed as bad faith');
SELECT pg_temp.assert_no_money_moved('dismissed as bad faith');
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 7. The client ends the stage under Fair Exit — the suspended ticket closes with it
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_quote jsonb;
BEGIN
    v_quote := projects.preview_stage_fair_exit(current_setting('probe.project')::uuid, current_setting('probe.stage')::uuid);
    IF (v_quote->>'tickets_to_cancel')::integer < 1 THEN
        RAISE EXCEPTION 'FAIL the Fair Exit preview counts no ticket to cancel: %', v_quote;
    END IF;
    PERFORM projects.cancel_stage_fair_exit(current_setting('probe.project')::uuid, current_setting('probe.stage')::uuid, 50);
END $$;
RESET ROLE;
DO $$
DECLARE
    t record;
BEGIN
    SELECT status, hidden_until INTO t FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    IF t.status <> 'cancelled'::ticket_status OR t.hidden_until IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL Fair Exit left the suspended ticket % (hidden_until=%) — expected cancelled, unhidden',
            t.status, t.hidden_until;
    END IF;
    -- Its escrow waits out the contest window (Decision #594): held, each escrow owned by an open window
    -- at the higher of the chosen 50 and the ticket's floor. Read as postgres (no client privilege).
    IF EXISTS (SELECT 1 FROM finance.escrows e
                WHERE e.ticket_id = current_setting('probe.ticket')::uuid AND e.status = 'held'
                  AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                                   WHERE w.escrow_id = e.id AND w.status = 'open' AND w.chosen_tier = 50
                                     AND w.tier = GREATEST(50, w.floor_tier)))
        OR NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                        WHERE w.ticket_id = current_setting('probe.ticket')::uuid AND w.status = 'open') THEN
        RAISE EXCEPTION 'FAIL Fair Exit did not hold the suspended ticket''s escrow in an open contest window at 50%% or its floor';
    END IF;
    RAISE NOTICE 'PASS Fair Exit cancelled the suspended ticket; its escrow waits out the contest window';
END $$;
DO $$
DECLARE
    v_bad jsonb;
BEGIN
    IF projects.fn_settle_fair_exit_windows(now() + interval '49 hours') < 1 THEN
        RAISE EXCEPTION 'FAIL the window sweep settled nothing once the suspended ticket''s window had closed';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = current_setting('probe.ticket')::uuid AND status = 'held') THEN
        RAISE EXCEPTION 'FAIL Fair Exit left escrow held on the suspended ticket after its window closed';
    END IF;
    -- Every escrow the window owned: paid (pending or matured) + fee + refunded to the payer = held.
    SELECT jsonb_agg(jsonb_build_object('escrow', e.id, 'status', e.status, 'held', e.amount_cents,
                                        'paid', m.paid, 'fee', e.platform_fee_cents, 'refunded', m.refunded))
      INTO v_bad
      FROM projects.fair_exit_windows w
      JOIN finance.escrows e ON e.id = w.escrow_id
     CROSS JOIN LATERAL (
        SELECT (SELECT COALESCE(SUM(pr.amount_cents), 0) FROM finance.pending_releases pr WHERE pr.escrow_id = e.id)
             + (SELECT COALESCE(SUM(x.amount_cents), 0) FROM finance.transactions x
                 WHERE x.direction = 'credit' AND x.ref_table = 'escrows' AND x.ref_id = e.id
                   AND x.reason NOT IN ('fair_exit_refund', 'escrow_refund')
                   AND NOT EXISTS (SELECT 1 FROM finance.pending_releases pr WHERE pr.transaction_id = x.id)) AS paid,
               (SELECT COALESCE(SUM(x.amount_cents), 0) FROM finance.transactions x
                 WHERE x.direction = 'credit' AND x.ref_table = 'escrows' AND x.ref_id = e.id
                   AND x.reason IN ('fair_exit_refund', 'escrow_refund')) AS refunded
     ) m
     WHERE w.ticket_id = current_setting('probe.ticket')::uuid
       AND (w.status <> 'settled' OR e.status <> 'released'
            OR m.paid + COALESCE(e.platform_fee_cents, 0) + m.refunded <> e.amount_cents);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL the window did not settle the suspended ticket''s escrow to the cent: %', v_bad;
    END IF;
    RAISE NOTICE 'PASS the window settled the suspended ticket''s escrow: paid + fee + refunded = held';
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 8. The owner removes the reporter — the suspended ticket is settled like any held one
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
    ORDER BY pp.id
    LIMIT 1;
    IF v_participant IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: the assignee has no freelancer participant row on the project';
    END IF;
    PERFORM projects.remove_project_member(current_setting('probe.project')::uuid, v_participant,
                                           current_setting('probe.stage')::uuid);
END $$;
RESET ROLE;
DO $$
DECLARE
    t record;
BEGIN
    SELECT status, current_assignee_id INTO t FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    IF t.status <> 'backlog'::ticket_status OR t.current_assignee_id IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL removal left the suspended ticket % with assignee % — expected backlog, unassigned',
            t.status, t.current_assignee_id;
    END IF;
    -- Started work ends under its own Fair Exit at its floor (PM-WP4b): what is still held is owned by
    -- its contest window, and nothing is released to the freelancer in full.
    IF EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = current_setting('probe.ticket')::uuid
                  AND e.status = 'held' AND NOT projects.fn_escrow_in_fair_exit_window(e.id))
       OR EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = current_setting('probe.ticket')::uuid AND status = 'released') THEN
        RAISE EXCEPTION 'FAIL removal left escrow unsettled, or paid it out in full, on the suspended ticket';
    END IF;
    RAISE NOTICE 'PASS owner removal settled the suspended ticket under its Fair Exit (PRODUCT_SPEC §Freelancer Removal Mid-Ticket)';
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 9. W4: the client settles the suspended ticket while the report is open — the report closes
-- `acknowledged`, nobody is penalised and the settled ticket is left alone (Decision #519; PM-WP5a)
-- (a) Since PM-WP5a the settlement closes it at once: trg_close_settled_workload_report.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    PERFORM projects.cancel_stage_fair_exit(current_setting('probe.project')::uuid, current_setting('probe.stage')::uuid, 50);
END $$;
RESET ROLE;
DO $$
DECLARE
    w record;
BEGIN
    SELECT status, resolved_at INTO w FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF w.status <> 'acknowledged'::projects.workload_report_status OR w.resolved_at IS NULL THEN
        RAISE EXCEPTION 'FAIL the Fair Exit left the report % — the settle-time trigger should close it acknowledged', w.status;
    END IF;
    IF EXISTS (SELECT 1 FROM security.penalties WHERE source_id = current_setting('probe.report')::uuid) THEN
        RAISE EXCEPTION 'FAIL closing a settled ticket''s report penalised somebody';
    END IF;
    IF projects.fn_resolve_expired_workload_reports('2999-01-01 00:00:00+00') < 0
       OR (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid)
          <> 'acknowledged'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL the sweep reopened or re-closed the settled ticket''s report';
    END IF;
    RAISE NOTICE 'PASS a Fair Exit closes the open report acknowledged at once; the sweep leaves it alone';
END $$;
ROLLBACK TO SAVEPOINT suspended;

-- (b) A report left open before that trigger existed (a hosted database's legacy row): built here with
-- the trigger off, and the sweep still closes it `acknowledged` (OPS3).
ALTER TABLE projects.tickets DISABLE TRIGGER trg_close_settled_workload_report;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    PERFORM projects.cancel_stage_fair_exit(current_setting('probe.project')::uuid, current_setting('probe.stage')::uuid, 50);
END $$;
RESET ROLE;
ALTER TABLE projects.tickets ENABLE TRIGGER trg_close_settled_workload_report;
DO $$
DECLARE
    v_now CONSTANT timestamptz := '2001-01-01 00:01:00+00';
    v_money text;
    v_n integer;
    w record;
    v_ticket_status ticket_status;
BEGIN
    SELECT status INTO w FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF w.status <> 'open'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL fixture: with the trigger off the settlement still closed the report (%)', w.status;
    END IF;
    UPDATE projects.ticket_workload_reports SET hidden_until = v_now - interval '1 minute'
    WHERE id = current_setting('probe.report')::uuid;
    v_money := pg_temp.probe_money();

    v_n := projects.fn_resolve_expired_workload_reports(v_now);
    SELECT status, resolved_at INTO w FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF v_n <> 1 OR w.status <> 'acknowledged'::projects.workload_report_status OR w.resolved_at IS DISTINCT FROM v_now THEN
        RAISE EXCEPTION 'FAIL the sweep closed % report(s) on the settled ticket; ours is % (resolved_at %) — expected acknowledged at %',
            v_n, w.status, w.resolved_at, v_now;
    END IF;
    IF EXISTS (SELECT 1 FROM security.penalties
                WHERE source_type = 'workload_report' AND source_id = current_setting('probe.report')::uuid) THEN
        RAISE EXCEPTION 'FAIL the sweep penalised the client for a ticket they had settled (W4)';
    END IF;
    SELECT status INTO v_ticket_status FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    IF v_ticket_status <> 'cancelled'::ticket_status THEN
        RAISE EXCEPTION 'FAIL the sweep moved the settled ticket to %', v_ticket_status;
    END IF;
    IF pg_temp.probe_money() IS DISTINCT FROM v_money THEN
        RAISE EXCEPTION 'FAIL the sweep moved money on the settled ticket: before [%] after [%]', v_money, pg_temp.probe_money();
    END IF;
    v_n := projects.fn_resolve_expired_workload_reports(v_now);
    IF v_n <> 0 THEN
        RAISE EXCEPTION 'FAIL a second run closed % report(s) — expected 0', v_n;
    END IF;
    RAISE NOTICE 'PASS a lapsed report on a settled ticket closes acknowledged: no penalty, the ticket and money untouched, a second run closes nothing';
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 10. A resumed ticket's report is closed, so a later report is the only open one, and the
-- sweep leaves both alone (PM-WP5a, W10)
-- Before PM-WP5a the work could resume while the first report stayed open (as a move out of Hidden
-- left it) and a second report could be filed beside it, which the sweep then closed `acknowledged`.
-- Now the resume closes the first report (trg_close_settled_workload_report) and uq_workload_reports_open
-- allows one open report per ticket, so the superseded case cannot arise.
SELECT projects.fn_resume_reported_ticket(current_setting('probe.ticket')::uuid, current_setting('probe.report')::uuid);
DO $$
BEGIN
    IF (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid)
       <> 'acknowledged'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL the ticket left Hidden with its report still %',
            (SELECT status FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid);
    END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.assignee'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_report uuid;
BEGIN
    INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
    VALUES (current_setting('probe.ticket')::uuid, current_setting('probe.assignee')::uuid, 'probe: a second report')
    RETURNING id INTO v_report;
    PERFORM set_config('probe.report2', v_report::text, true);
END $$;
RESET ROLE;
DO $$
DECLARE
    v_now CONSTANT timestamptz := '2001-01-01 00:01:00+00';
    v_n integer;
    w record;
    t record;
BEGIN
    UPDATE projects.ticket_workload_reports SET hidden_until = v_now - interval '1 minute'
    WHERE id = current_setting('probe.report')::uuid;

    v_n := projects.fn_resolve_expired_workload_reports(v_now);
    SELECT status INTO w FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    IF v_n <> 0 OR w.status <> 'acknowledged'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL the sweep closed % report(s); the first report is % — expected it closed already, nothing swept', v_n, w.status;
    END IF;
    IF EXISTS (SELECT 1 FROM security.penalties
                WHERE source_type = 'workload_report'
                  AND source_id IN (current_setting('probe.report')::uuid, current_setting('probe.report2')::uuid)) THEN
        RAISE EXCEPTION 'FAIL the sweep penalised the client for a superseded report';
    END IF;
    SELECT status INTO w FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report2')::uuid;
    SELECT status, workload_report_id, hidden_until INTO t FROM projects.tickets WHERE id = current_setting('probe.ticket')::uuid;
    IF w.status <> 'open'::projects.workload_report_status
       OR t.status <> 'reported_hidden'::ticket_status
       OR t.workload_report_id IS DISTINCT FROM current_setting('probe.report2')::uuid
       OR t.hidden_until IS NULL THEN
        RAISE EXCEPTION 'FAIL closing the superseded report touched the live one: report2 % ticket % (report %, hidden_until %)',
            w.status, t.status, t.workload_report_id, t.hidden_until;
    END IF;
    RAISE NOTICE 'PASS the resumed ticket''s report is closed; the later report is the only open one and still suspends the ticket';
END $$;
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 11. p_limit is honoured, the oldest window goes first, each lapse penalises each side once and
-- a second run closes nothing
-- A second lapsed report, filed by the service role against another ticket under way.
DO $$
DECLARE
    v_ticket uuid;
    v_assignee uuid;
    v_report uuid;
BEGIN
    SELECT t.id, t.current_assignee_id INTO v_ticket, v_assignee
    FROM projects.tickets t
    WHERE t.status IN ('claimed'::ticket_status, 'in_progress'::ticket_status)
        AND t.current_assignee_id IS NOT NULL
        AND t.id <> current_setting('probe.ticket')::uuid
    ORDER BY EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t.id AND e.status = 'held') DESC, t.id
    LIMIT 1;
    IF v_ticket IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a second seeded ticket under way (deno task db:reset)';
    END IF;
    INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
    VALUES (v_ticket, v_assignee, 'probe: a second ticket''s report')
    RETURNING id INTO v_report;
    PERFORM set_config('probe.report_b', v_report::text, true);
END $$;
DO $$
DECLARE
    v_now CONSTANT timestamptz := '2001-01-01 00:01:00+00';
    v_n integer;
    v_a projects.workload_report_status;
    v_b projects.workload_report_status;
    v_pen integer;
BEGIN
    UPDATE projects.ticket_workload_reports SET hidden_until = v_now - interval '60 seconds'
    WHERE id = current_setting('probe.report')::uuid;
    UPDATE projects.ticket_workload_reports SET hidden_until = v_now - interval '30 seconds'
    WHERE id = current_setting('probe.report_b')::uuid;

    v_n := projects.fn_resolve_expired_workload_reports(v_now, 1);
    SELECT status INTO v_a FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report')::uuid;
    SELECT status INTO v_b FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report_b')::uuid;
    IF v_n <> 1 OR v_a <> 'expired_penalized'::projects.workload_report_status OR v_b <> 'open'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL p_limit 1 closed % report(s): the older is %, the newer % — expected the older alone', v_n, v_a, v_b;
    END IF;

    v_n := projects.fn_resolve_expired_workload_reports(v_now, 1);
    SELECT status INTO v_b FROM projects.ticket_workload_reports WHERE id = current_setting('probe.report_b')::uuid;
    IF v_n <> 1 OR v_b <> 'expired_penalized'::projects.workload_report_status THEN
        RAISE EXCEPTION 'FAIL the next run closed % report(s); the newer is % — expected expired_penalized', v_n, v_b;
    END IF;

    v_n := projects.fn_resolve_expired_workload_reports(v_now);
    IF v_n <> 0 THEN
        RAISE EXCEPTION 'FAIL a run after both lapses closed % report(s) — expected 0', v_n;
    END IF;

    SELECT count(*) INTO v_pen FROM security.penalties
    WHERE source_type = 'workload_report' AND source_id = current_setting('probe.report')::uuid;
    IF v_pen <> 2 THEN
        RAISE EXCEPTION 'FAIL the older lapse recorded % penalties — expected 2 (one per side)', v_pen;
    END IF;
    SELECT count(*) INTO v_pen FROM security.penalties
    WHERE source_type = 'workload_report' AND source_id = current_setting('probe.report_b')::uuid;
    IF v_pen <> 2 THEN
        RAISE EXCEPTION 'FAIL the newer lapse recorded % penalties — expected 2 (one per side)', v_pen;
    END IF;
    IF EXISTS (SELECT 1 FROM ops.log_entries WHERE client_id LIKE 'scheduler:projects-resolve-workload-reports:%') THEN
        RAISE EXCEPTION 'FAIL the sweep logged a skip or a failure: %',
            (SELECT string_agg(message, ' | ') FROM ops.log_entries WHERE client_id LIKE 'scheduler:projects-resolve-workload-reports:%');
    END IF;
    RAISE NOTICE 'PASS p_limit honoured oldest first; each lapse penalised each side once; a third run closes nothing';
END $$;
SELECT pg_temp.assert_resumed('the sweep at p_now, p_limit 1');
ROLLBACK TO SAVEPOINT suspended;
-- #endregion

-- #region 12. The sweep is the service role's, has one signature, and its job runs every 15 minutes
DO $$
BEGIN
    IF to_regprocedure('projects.fn_resolve_expired_workload_reports()') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL the zero-argument signature still exists beside (p_now, p_limit)';
    END IF;
    IF has_function_privilege('anon', 'projects.fn_resolve_expired_workload_reports(timestamp with time zone, integer)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'projects.fn_resolve_expired_workload_reports(timestamp with time zone, integer)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'projects.fn_resolve_expired_workload_reports(timestamp with time zone, integer)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL the penalty sweep must be executable by the service role alone';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ops.scheduled_jobs j
                    WHERE j.name = 'projects-resolve-workload-reports' AND j.enabled AND j.kind = 'sql'
                      AND j.command = 'SELECT projects.fn_resolve_expired_workload_reports();') THEN
        RAISE EXCEPTION 'FAIL the projects-resolve-workload-reports job row is missing or not enabled';
    END IF;
    IF to_regclass('cron.job') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM cron.job c
                        WHERE c.jobname = 'projects-resolve-workload-reports' AND c.schedule = '6,21,36,51 * * * *' AND c.active) THEN
        RAISE EXCEPTION 'FAIL pg_cron has no projects-resolve-workload-reports job at 6,21,36,51';
    END IF;
    RAISE NOTICE 'PASS service_role only, one signature, the job enabled and scheduled every 15 minutes';
END $$;
-- #endregion

ROLLBACK;
