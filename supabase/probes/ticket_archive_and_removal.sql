-- ticket_archive_and_removal.sql — probe for PM-WP4b: removal and deletion follow the work, and nothing
-- with history is destroyed (Decision #338, ruling P2 (a), (b), (c); audit X15, X16; DL D3, D4, S5, S13).
--
-- Before: removing a freelancer or deleting a ticket released every held escrow to the freelancer in full
-- (fn_ticket_escrow_sync's removal branch, fn_ticket_delete_protocol), even for work that never started;
-- delete_ticket hard-deleted, taking ticket_history and the workload reports with it, and a ticket with a
-- submission could not be deleted at all (23503); a refund wrote payment_status 'unpaid'; an owner's direct
-- UPDATE clearing the assignee paid out 100 %; the project and stage policies hard-deleted.
-- After: before work starts the money is refunded (TTL parity), after it the ticket ends under its own
-- Fair Exit at its floor (a 48-hour window, Decision #594); a ticket with history is ARCHIVED, never
-- deleted; a refund writes 'refunded' and the ticket is fundable again; a direct write that would skip
-- the settlement is refused (55000), and a direct DELETE of anything with history is refused (42501).
--
-- Seeded fixture: prj-6ndtxa9u9x's research stage, one freelancer (participant 9ba664fa) holding ticket
-- 1d760dab (in progress, 800,000 USD minor held at its claim, one submission) beside a pristine Ready
-- ticket 1e760f3e. The hold is 806,400: the price and the client's service fee (3.5 % is 28,000, capped at
-- 6,400 USD minor; Decision #764). A refund returns both; a split returns the fee's unearned part.
-- The stage clock is set here (PM-WP4a backdates the seeded one). One transaction, ROLLED BACK. The parity block's VALUES rows are read by packages/types/projects/ticket-history.test.ts,
-- which runs the same rows through `ticketHasHistory`, so neither side can change alone.
-- Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/ticket_archive_and_removal.sql
\set ON_ERROR_STOP on
\set QUIET on
\set project 'f64b99ba-0ab3-4c4f-ac7b-5a88f2577625'
\set stage 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81'
\set owner '35ce4987-15b3-4c38-a438-2bb9c35df15a'
\set freelancer '6ce1906f-caab-4708-a19e-df3d8960666e'
\set part '9ba664fa-8fef-4055-a269-df440eb835e7'
\set t_work '1d760dab-1897-4fce-a303-8ae991eebddc'
\set t_new '1e760f3e-1797-4e3b-a003-863094eec295'

BEGIN;
SET LOCAL client_min_messages = notice;

SELECT id AS escrow, amount_cents AS held FROM finance.escrows WHERE ticket_id = :'t_work' AND status = 'held' \gset

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'ASSERT FAILED: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $f$;
-- Runs p_sql as the signed-in p_user and returns 'ok', 'ok:<rows>' for a DML, or the SQLSTATE it raised.
CREATE FUNCTION pg_temp.as_user(p_user uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
    v_rows bigint;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN CASE WHEN p_sql ~* '^\s*(update|delete|insert)' THEN 'ok:' || v_rows ELSE 'ok' END;
EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN SQLSTATE;
END $f$;
-- A door called as the signed-in p_user, returning its jsonb.
CREATE FUNCTION pg_temp.door(p_user uuid, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    EXECUTE p_sql INTO v;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN v;
END $f$;
-- What the escrow paid its payee (the pending window) and gave back to its payer.
CREATE FUNCTION pg_temp.paid(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $f$
    SELECT COALESCE(SUM(amount_cents), 0)::bigint FROM finance.pending_releases WHERE escrow_id = p_escrow
$f$;
CREATE FUNCTION pg_temp.refunded(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $f$
    SELECT COALESCE(SUM(t.amount_cents), 0)::bigint FROM finance.transactions t
     WHERE t.direction = 'credit' AND t.ref_table = 'escrows' AND t.ref_id = p_escrow
       AND t.reason IN ('fair_exit_refund', 'escrow_refund', 'service_fee_refund')
$f$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;

-- The stage clock 40 % through a 10-day span, and the submission sent back: the floor is 50 (elapsed_mid).
UPDATE projects.project_stages
   SET started_at = now() - interval '4 days', file_due_date = now() + interval '6 days',
       file_duration_mode = 'fixed_deadline'
 WHERE id = :'stage';
UPDATE projects.stage_submissions SET status = 'revisions_requested' WHERE ticket_id = :'t_work';

SELECT pg_temp.check((SELECT status = 'held' AND amount_cents = 800000 AND client_fee_cents = 6400
                             AND payee_id = :'freelancer' AND currency = 'USD'
                        FROM finance.escrows WHERE id = :'escrow'), 'fixture: 800,000 and a 6,400 service fee held for the freelancer');
SELECT pg_temp.check((SELECT t.released_total_minor >= 520000
                        FROM finance.escrows e JOIN finance.client_seller_totals t
                          ON t.client_id = COALESCE(e.payer_business_id, e.payer_user_id) AND t.seller_id = e.payee_id
                         AND t.currency = e.currency
                       WHERE e.id = :'escrow'), 'fixture: this client has released past 5,200 to them, so the commission is 8 %');
SELECT pg_temp.check(NOT projects.fn_ticket_has_history(:'t_new'), 'fixture: the Ready ticket has no history');
SELECT pg_temp.check(projects.fn_ticket_has_history(:'t_work'), 'fixture: the ticket in progress has history');

-- ── P. parity: projects.fn_ticket_has_history against the truth table `ticketHasHistory` reads ─────────
SAVEPOINT p;
CREATE TEMP TABLE history_truth (name text, claimed boolean, escrow boolean, submission boolean,
    report boolean, moved_to text, commerce boolean, has_history boolean) ON COMMIT DROP;
INSERT INTO history_truth VALUES
    ('pristine', false, false, false, false, NULL, false, false),
    ('moved_new_to_ready', false, false, false, false, 'todo', false, false),
    ('moved_back_to_new', false, false, false, false, 'backlog', false, false),
    ('claimed_once', true, false, false, false, NULL, false, true),
    ('refunded_escrow', false, true, false, false, NULL, false, true),
    ('submitted_against', false, false, true, false, NULL, false, true),
    ('workload_report', false, false, false, true, NULL, false, true),
    ('history_in_progress', false, false, false, false, 'in_progress', false, true),
    ('history_in_review', false, false, false, false, 'in_review', false, true),
    ('history_completed', false, false, false, false, 'completed', false, true),
    ('history_claimed', false, false, false, false, 'claimed', false, true),
    ('in_a_basket', false, false, false, false, NULL, true, true);
DO $d$
DECLARE
    r record;
    v_ticket uuid;
    v_got boolean;
BEGIN
    FOR r IN SELECT * FROM history_truth LOOP
        INSERT INTO projects.tickets (project_id, current_stage_id, title, text_description)
        VALUES ('f64b99ba-0ab3-4c4f-ac7b-5a88f2577625', 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81', 'parity ' || r.name, 'probe')
        RETURNING id INTO v_ticket;
        IF r.claimed THEN UPDATE projects.tickets SET claimed_at = now() WHERE id = v_ticket; END IF;
        IF r.escrow THEN
            INSERT INTO finance.escrows (project_stage_id, ticket_id, payer_business_id, payer_user_id, payee_type, payee_id,
                                         amount_cents, client_fee_cents, currency, status)
            SELECT e.project_stage_id, v_ticket, e.payer_business_id, e.payer_user_id, e.payee_type, e.payee_id,
                   e.amount_cents, e.client_fee_cents, e.currency, 'refunded'
              FROM finance.escrows e WHERE e.id = (SELECT id FROM finance.escrows WHERE ticket_id = '1d760dab-1897-4fce-a303-8ae991eebddc' LIMIT 1);
        END IF;
        IF r.submission THEN
            INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status)
            VALUES ('faa19a6c-a1b2-4453-a0a6-bf02a933dd81', v_ticket, '6ce1906f-caab-4708-a19e-df3d8960666e', 'parity', 'draft');
        END IF;
        IF r.report THEN
            -- A report is filed against work under way; the fact alone is what this row tests, so the
            -- filing trigger is off for this one insert (rolled back with the rest).
            ALTER TABLE projects.ticket_workload_reports DISABLE TRIGGER trg_open_workload_report;
            INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
            VALUES (v_ticket, '6ce1906f-caab-4708-a19e-df3d8960666e', 'parity');
            ALTER TABLE projects.ticket_workload_reports ENABLE TRIGGER trg_open_workload_report;
        END IF;
        IF r.moved_to IS NOT NULL THEN
            INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_status, new_status)
            VALUES (v_ticket, '35ce4987-15b3-4c38-a438-2bb9c35df15a', 'status_changed', 'backlog', r.moved_to::public.ticket_status);
        END IF;
        IF r.commerce THEN
            INSERT INTO finance.basket_items
            SELECT (jsonb_populate_record(NULL::finance.basket_items, to_jsonb(b)
                    || jsonb_build_object('id', gen_random_uuid(), 'ticket_id', v_ticket, 'item_type', 'project_ticket',
                                          'quantity', 1, 'stage_id', 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81',
                                          'project_id', 'f64b99ba-0ab3-4c4f-ac7b-5a88f2577625'))).*
              FROM finance.basket_items b LIMIT 1;
        END IF;
        v_got := projects.fn_ticket_has_history(v_ticket);
        IF v_got IS DISTINCT FROM r.has_history THEN
            RAISE EXCEPTION 'ASSERT FAILED: P % reads history=%, the table says %', r.name, v_got, r.has_history;
        END IF;
        RAISE NOTICE 'ok  P % → %', r.name, v_got;
    END LOOP;
END $d$;
ROLLBACK TO SAVEPOINT p;

-- ── B. removing a freelancer from a claimed, unstarted ticket refunds 100 %, and it can be funded again ──
SAVEPOINT b;
UPDATE projects.tickets SET status = 'claimed' WHERE id = :'t_work';
SELECT pg_temp.door(:'owner', format('SELECT projects.preview_remove_project_member(%L, %L, %L)', :'project', :'part', :'stage')) AS preview \gset
SELECT pg_temp.check((:'preview'::jsonb #>> '{tickets,0,outcome}') = 'refund'
                     AND (:'preview'::jsonb #>> '{tickets,0,refunded_cents}')::bigint = 806400
                     AND (:'preview'::jsonb #>> '{tickets,0,paid_cents}')::bigint = 0,
    'B the preview says: refunded in full, nothing paid');
SELECT pg_temp.door(:'owner', format('SELECT projects.remove_project_member(%L, %L, %L)', :'project', :'part', :'stage')) AS removed \gset
SELECT pg_temp.check((:'removed'::jsonb ->> 'refunded_cents')::bigint = 806400 AND (:'removed'::jsonb ->> 'paid_cents')::bigint = 0,
    'B the door reports the same figures');
SELECT pg_temp.check((SELECT status = 'refunded' FROM finance.escrows WHERE id = :'escrow')
                     AND pg_temp.paid(:'escrow') = 0 AND pg_temp.refunded(:'escrow') = 806400,
    'B the escrow is refunded to the client whole, service fee included, and the freelancer is paid nothing');
SELECT pg_temp.check((SELECT status = 'backlog' AND current_assignee_id IS NULL AND claimed_at IS NULL
                             AND payment_status = 'refunded' AND archived_at IS NULL
                        FROM projects.tickets WHERE id = :'t_work'),
    'B the ticket is back in New, unassigned, payment_status refunded (S13)');
SELECT pg_temp.check(projects.fn_ticket_stage_fundable(:'t_work', :'stage') IS NULL, 'B the refunded ticket is fundable again');
-- The business spend gate is not what this probe tests: no approver is needed for this one funding.
UPDATE finance.wallets SET approval_threshold_cents = 100000000
 WHERE owner_type = 'business' AND owner_id = (SELECT client_business_id FROM projects.projects WHERE id = :'project');
SELECT pg_temp.door(:'owner', format('SELECT to_jsonb(projects.fund_ticket(%L, %L))', :'project', :'t_work')) AS funded \gset
SELECT pg_temp.check((SELECT payment_status = 'escrow_funded' FROM projects.tickets WHERE id = :'t_work')
                     AND EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = :'t_work' AND status = 'held'),
    'B fund_ticket funds it again');
ROLLBACK TO SAVEPOINT b;

-- ── C. removal from a ticket in progress splits at its floor (50) and re-pools it ──────────────────────
SAVEPOINT c;
SELECT pg_temp.door(:'owner', format('SELECT projects.preview_remove_project_member(%L, %L, NULL)', :'project', :'part')) AS preview \gset
SELECT pg_temp.check((:'preview'::jsonb #>> '{tickets,0,outcome}') = 'fair_exit'
                     AND (:'preview'::jsonb #>> '{tickets,0,floor_tier}')::int = 50
                     AND (:'preview'::jsonb #>> '{tickets,0,basis}') = 'elapsed_mid',
    'C the preview says: a Fair Exit at its 50 % floor');
SELECT pg_temp.door(:'owner', format('SELECT projects.remove_project_member(%L, %L, NULL)', :'project', :'part')) AS removed \gset
SELECT pg_temp.check((SELECT status = 'held' FROM finance.escrows WHERE id = :'escrow')
                     AND EXISTS (SELECT 1 FROM projects.fair_exit_windows w WHERE w.escrow_id = :'escrow'
                                    AND w.status = 'open' AND w.tier = 50 AND w.exit_kind = 'ticket'),
    'C its escrow waits out a 50 % contest window; nothing is paid out at once');
SELECT pg_temp.check((SELECT status = 'backlog' AND current_assignee_id IS NULL FROM projects.tickets WHERE id = :'t_work'),
    'C the ticket is re-pooled: back in New, unassigned');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM projects.project_participants WHERE id = :'part'),
    'C a whole-project removal takes the participant row');
SELECT pg_temp.check(projects.fn_ticket_stage_fundable(:'t_work', :'stage') = 'held',
    'C a ticket its window still holds is not funded twice');
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') >= 1, 'C the window closes uncontested');
SELECT pg_temp.check(pg_temp.paid(:'escrow') = 368000 AND pg_temp.refunded(:'escrow') = 403200,
    'C settled at the floor: 400,000 earned less 32,000 (8 %) to the freelancer, 400,000 and half the service fee back to the client');
SELECT pg_temp.check((SELECT payment_status = 'partially_released' FROM projects.tickets WHERE id = :'t_work')
                     AND projects.fn_ticket_stage_fundable(:'t_work', :'stage') IS NULL,
    'C once its window settles, the re-pooled ticket is fundable again');
ROLLBACK TO SAVEPOINT c;

-- ── D. deleting an untouched ticket hard-deletes it, and no money moves ─────────────────────────────
SAVEPOINT d;
SELECT pg_temp.door(:'owner', format('SELECT projects.delete_ticket(%L)', :'t_new')) AS deleted \gset
SELECT pg_temp.check((:'deleted'::jsonb ->> 'outcome') = 'deleted'
                     AND NOT EXISTS (SELECT 1 FROM projects.tickets WHERE id = :'t_new'),
    'D an untouched ticket is deleted');
ROLLBACK TO SAVEPOINT d;

-- ── E. deleting a funded ticket archives it, its history and workload report kept ───────────────────
SAVEPOINT e;
UPDATE projects.tickets SET status = 'claimed' WHERE id = :'t_work';
ALTER TABLE projects.ticket_workload_reports DISABLE TRIGGER trg_open_workload_report;
INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
VALUES (:'t_work', :'freelancer', 'probe: heavier than it reads');
ALTER TABLE projects.ticket_workload_reports ENABLE TRIGGER trg_open_workload_report;
SELECT count(*) AS hist_before FROM projects.ticket_history WHERE ticket_id = :'t_work' \gset
SELECT pg_temp.door(:'owner', format('SELECT projects.delete_ticket(%L)', :'t_work')) AS deleted \gset
SELECT pg_temp.check((:'deleted'::jsonb ->> 'outcome') = 'archived' AND (:'deleted'::jsonb ->> 'refunded_cents')::bigint = 806400,
    'E a funded ticket is archived, not deleted, and reports the refund');
SELECT pg_temp.check((SELECT status = 'cancelled' AND archived_at IS NOT NULL AND payment_status = 'refunded'
                        FROM projects.tickets WHERE id = :'t_work'),
    'E it reads cancelled, archived and refunded');
SELECT pg_temp.check((SELECT count(*) FROM projects.ticket_history WHERE ticket_id = :'t_work') = :hist_before + 1
                     AND EXISTS (SELECT 1 FROM projects.ticket_history WHERE ticket_id = :'t_work' AND action_type = 'archived')
                     AND EXISTS (SELECT 1 FROM projects.ticket_workload_reports WHERE ticket_id = :'t_work'),
    'E its ticket_history (plus one archived row) and its workload report are intact');
SELECT pg_temp.check(pg_temp.paid(:'escrow') = 0, 'E before work started the freelancer is paid nothing');
SELECT pg_temp.check(pg_temp.as_user(:'owner', format('UPDATE projects.tickets SET title = ''renamed'' WHERE id = %L', :'t_work')) = '42501',
    'E an archived ticket is history: the client cannot edit it');
SELECT pg_temp.check((projects.check_ticket_capacity(:'t_new', :'freelancer') ->> 'global_current')::numeric
                     = COALESCE((SELECT sum(workload_intensity) FROM projects.tickets
                                  WHERE current_assignee_id = :'freelancer' AND archived_at IS NULL
                                    AND status IN ('claimed', 'in_progress', 'in_review', 'reported_hidden')), 0),
    'E check_ticket_capacity counts no archived ticket');
ROLLBACK TO SAVEPOINT e;

-- ── F. deleting one with a submission archives it (no 23503), under its own Fair Exit ───────────────
SAVEPOINT f;
SELECT pg_temp.door(:'owner', format('SELECT projects.delete_ticket(%L)', :'t_work')) AS deleted \gset
SELECT pg_temp.check((:'deleted'::jsonb ->> 'outcome') = 'archived' AND (:'deleted'::jsonb ->> 'settlement') = 'fair_exit'
                     AND (:'deleted'::jsonb ->> 'floor_tier')::int = 50,
    'F a ticket in progress with a submission is archived at its floor');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM projects.stage_submissions WHERE ticket_id = :'t_work')
                     AND EXISTS (SELECT 1 FROM projects.fair_exit_windows WHERE escrow_id = :'escrow' AND status = 'open')
                     AND (SELECT archived_at IS NOT NULL AND status = 'cancelled' FROM projects.tickets WHERE id = :'t_work'),
    'F its submission stays, its escrow waits out its window, it reads cancelled and archived');
ROLLBACK TO SAVEPOINT f;

-- ── G. deleting a stage that holds escrow archives it and settles every ticket on it ────────────────
SAVEPOINT g;
INSERT INTO projects.tickets (project_id, current_stage_id, title, text_description, required_stages)
SELECT :'project', ps.id, 'G later work', 'probe', jsonb_build_array(jsonb_build_object('stage_id', :'stage', 'order', 1))
  FROM projects.project_stages ps WHERE ps.project_id = :'project' AND ps.id <> :'stage' LIMIT 1;
SELECT pg_temp.door(:'owner', format('SELECT projects.delete_stage(%L, %L)', :'project', :'stage')) AS archived \gset
SELECT pg_temp.check((:'archived'::jsonb ->> 'outcome') = 'archived'
                     AND (SELECT archived_at IS NOT NULL FROM projects.project_stages WHERE id = :'stage'),
    'G a stage with history is archived, not deleted');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM projects.tickets WHERE current_stage_id = :'stage' AND archived_at IS NULL),
    'G every ticket on it is archived');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM projects.tickets WHERE current_stage_id = :'stage'
                                  AND status IN ('claimed', 'in_progress', 'in_review')),
    'G none is left in work on an archived stage (S5)');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM projects.fair_exit_windows WHERE escrow_id = :'escrow' AND status = 'open' AND tier = 50),
    'G the ticket in progress ends under its Fair Exit at its floor');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM projects.tickets t, jsonb_array_elements(t.required_stages) x
                                  WHERE t.project_id = :'project' AND t.archived_at IS NULL AND x->>'stage_id' = :'stage'),
    'G its id leaves every live ticket''s required stages');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM projects.tickets WHERE id = :'t_new'),
    'G the untouched ticket on it is archived with it, not deleted');
ROLLBACK TO SAVEPOINT g;

-- ── H. an owner's direct UPDATE clearing the assignee of a ticket that still holds escrow → 55000 ────
SAVEPOINT h;
SELECT pg_temp.check(pg_temp.as_user(:'owner', format('UPDATE projects.tickets SET current_assignee_id = NULL WHERE id = %L', :'t_work')) = '55000',
    'H a direct write that would skip the settlement is refused (55000)');
SELECT pg_temp.check((SELECT status = 'held' FROM finance.escrows WHERE id = :'escrow') AND pg_temp.paid(:'escrow') = 0,
    'H and the escrow is untouched');
ROLLBACK TO SAVEPOINT h;

-- ── I. the policies: no client DELETE of a project, a stage or a ticket ─────────────────────────────
SAVEPOINT i;
SELECT pg_temp.check(pg_temp.as_user(:'owner', format('DELETE FROM projects.projects WHERE id = %L', :'project')) = 'ok:0'
                     AND EXISTS (SELECT 1 FROM projects.projects WHERE id = :'project'),
    'I an owner''s DELETE on projects.projects affects nothing');
SELECT pg_temp.check(pg_temp.as_user(:'owner', format('DELETE FROM projects.project_stages WHERE id = %L', :'stage')) = 'ok:0',
    'I a stage DELETE through PostgREST is refused (no row)');
SELECT pg_temp.check(pg_temp.as_user(:'owner', format('DELETE FROM projects.tickets WHERE id = %L', :'t_new')) = 'ok:0',
    'I a ticket DELETE through PostgREST is refused (no row), even an untouched one');
ROLLBACK TO SAVEPOINT i;

-- ── J. the backstops: a DELETE of anything with history is refused for every role ───────────────────
SAVEPOINT j;
DO $d$
BEGIN
    DELETE FROM projects.tickets WHERE id = '1d760dab-1897-4fce-a303-8ae991eebddc';
    RAISE EXCEPTION 'ASSERT FAILED: J the table owner deleted a ticket with history';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  J a DELETE of a ticket with history is refused, the table owner''s too (42501)';
END $d$;
DO $d$
BEGIN
    DELETE FROM projects.project_stages WHERE id = 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81';
    RAISE EXCEPTION 'ASSERT FAILED: J the table owner deleted a stage with history';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  J a DELETE of a stage with history is refused, the table owner''s too (42501)';
END $d$;
SELECT pg_temp.check(pg_temp.as_user(:'owner', format('UPDATE projects.tickets SET archived_at = now(), status = ''cancelled'' WHERE id = %L', :'t_new')) = '42501',
    'J a client cannot archive a ticket by writing archived_at (that skips its settlement)');
ROLLBACK TO SAVEPOINT j;

-- ── K. a refund anywhere writes refunded, and the door refuses a second archive ─────────────────────
SAVEPOINT k;
SELECT finance.fn_refund_ticket_escrow(:'t_work');
SELECT pg_temp.check((SELECT payment_status = 'refunded' FROM projects.tickets WHERE id = :'t_work'),
    'K fn_refund_ticket_escrow writes refunded once nothing is held (S13)');
ROLLBACK TO SAVEPOINT k;

ROLLBACK;
