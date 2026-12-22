-- deadline_bonus.sql — a deadline bonus is held with its escrow and paid only when the deadline is met
-- (Decision #337, ruling M7 (A); Decisions #468 (A), #572; FBP DB13; FCA N4; FDD D-11). It carries
-- neither of the fees a price does (Decision #764): the seller's commission and the client's 3.5% service
-- fee are worked out on the price alone.
--
-- A ticket whose project allows deadline bonuses and whose stage (else the ticket) has a due date holds
-- price + ⌊price × deadline_bonus_bp / 10000⌋ + the client's service fee in ONE hold. Release pays the bonus when the submission
-- the release settles was SENT before 00:00 UTC on the day after the due date; otherwise the payee is
-- paid price − fee and the bonus goes back to the payer at once, fee-free (`deadline_bonus_refund`).
-- Every other exit refunds it. Rolled back; writes nothing:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/deadline_bonus.sql
--   1. The dial: deadline_bonus_bp = 1000, floored; the cut-off is the stage's own date, else the
--      ticket's, at 00:00 UTC the next day; no bonus without the terms or without a date; a bought
--      One-Off has the terms only when its buyer added the bonus (FBP DB13b).
--   2. Every quote (the stage's funding need, the ticket's funding quote) shows price + bonus + service fee.
--   3. The hold: one debit of price + bonus + service fee, one escrow row recording each and the cut-off.
--   4. On time: the payee is credited price + bonus − fee, the fee on the price alone; `paid`.
--   5. Late: the payee is credited price − fee; the payer gets the bonus back fee-free; `refunded`.
--   6. A release with no submission (a removal mid-work) did not meet the deadline.
--   7. Fair Exit refunds the bonus whole beside the unearned share, and the service fee in proportion.
--   8. A refund of the escrow (removal before work, the claim TTL) returns price, bonus and service fee.
--   9. The claim fixes the deadline: a later date edit does not move it, and a date cleared before
--      the claim gives the bonus back at once.
--  10. A later stage prepaid ahead holds that stage's own bonus, judged against that stage's date.
--  11. Conservation: no step moves finance.v_conservation_identity's imbalance.
--  12. A dispute ruling that releases the escrow is a release: it pays the bonus on work sent on time
--      and returns it on late work. A split or a refund returns it whole, before or after approval
--      (Decision #795 (b)).
\set ON_ERROR_STOP on
\set QUIET on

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


-- #region Helpers and fixtures (as postgres)
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

-- The conservation imbalance in one currency.
CREATE OR REPLACE FUNCTION pg_temp.imbalance(p_currency text) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT c.imbalance_minor FROM finance.v_conservation_identity c
                      WHERE c.currency = upper(p_currency)), 0)::bigint;
$$;

-- What an escrow's release credited its payee: pending rows plus any immediate release credit.
CREATE OR REPLACE FUNCTION pg_temp.paid_out(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT sum(p.amount_cents) FROM finance.pending_releases p WHERE p.escrow_id = p_escrow), 0)
         + COALESCE((SELECT sum(t.amount_cents) FROM finance.transactions t
                      WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow AND t.direction = 'credit'
                        AND t.reason IN ('escrow_release', 'fair_exit_release')), 0);
$$;

-- What the payer was credited back for an escrow under one reason.
CREATE OR REPLACE FUNCTION pg_temp.back(p_escrow uuid, p_reason text) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE(sum(t.amount_cents), 0)::bigint FROM finance.transactions t
     WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow AND t.direction = 'credit' AND t.reason = p_reason;
$$;

-- A ticket in a stage, with its own date and/or a dated stage element, briefed so it can be funded.
CREATE OR REPLACE FUNCTION pg_temp.ticket(p_title text, p_stage uuid, p_stages jsonb, p_due timestamptz)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_id uuid;
BEGIN
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, status,
                                  required_stages, due_date)
    VALUES (current_setting('probe.project')::uuid, p_stage, p_title, '{"html": "<p>A brief.</p>"}'::jsonb,
            'A brief.', 'todo', p_stages, p_due)
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;

-- Claim a funded ticket as the probe's freelancer (binds the prepaid escrow) and start it.
CREATE OR REPLACE FUNCTION pg_temp.claim(p_ticket uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE projects.tickets SET current_assignee_id = current_setting('probe.freelancer')::uuid, status = 'claimed'
     WHERE id = p_ticket;
    UPDATE projects.tickets SET status = 'in_progress' WHERE id = p_ticket;
END $$;

-- An accepted submission on a ticket's stage, sent at p_sent.
CREATE OR REPLACE FUNCTION pg_temp.accepted(p_ticket uuid, p_stage uuid, p_sent timestamptz) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at,
                                            reviewed_at, created_at)
    VALUES (p_stage, p_ticket, current_setting('probe.freelancer')::uuid, 'probe: delivery', 'accepted', p_sent,
            p_sent + interval '9 days', p_sent - interval '1 day');
END $$;

DO $$
DECLARE
    v_owner uuid;
    v_free uuid;
    v_project uuid;
    v_type text;
    v_currency text;
BEGIN
    SELECT p.owner_user_id INTO STRICT v_owner FROM projects.projects p ORDER BY p.created_at LIMIT 1;
    SELECT f.user_id INTO STRICT v_free FROM org.freelancer_profiles f
     WHERE f.user_id <> v_owner ORDER BY f.user_id LIMIT 1;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_project := (pg_temp.create_project(jsonb_build_object(
        'title', 'probe: deadline bonus', 'format', 'pipeline', 'structure_variation', 'standard',
        'stages', jsonb_build_array(jsonb_build_object('name', 'Design'), jsonb_build_object('name', 'Build'))
    )) ->> 'id')::uuid;
    PERFORM set_config('request.jwt.claims', '', true);
    -- In USD, whatever the owner's own currency: the commission below walks its brackets.
    UPDATE projects.projects SET allow_deadline_bonuses = true, client_business_id = NULL, currency = 'USD' WHERE id = v_project;
    UPDATE projects.project_stages SET unit_price_cents = 40000, status = 'open' WHERE project_id = v_project;
    SELECT upper(COALESCE(p.currency, 'USD')) INTO v_currency FROM projects.projects p WHERE p.id = v_project;
    -- From nothing released: 12% to 130000, then 10%.
    PERFORM pg_temp.ok(v_currency = 'USD' AND NOT EXISTS (
            SELECT 1 FROM finance.client_seller_totals c WHERE c.client_id = v_owner AND c.seller_id = v_free),
        'fixture: a USD project whose client has released nothing to this freelancer');

    v_type := finance.fn_person_wallet_type(v_owner);
    PERFORM finance.fn_ensure_wallet(v_type, v_owner, v_currency);
    PERFORM finance.fn_wallet_credit(v_owner, v_type, v_currency, 10000000, 'topup', NULL, NULL);

    PERFORM set_config('probe.owner', v_owner::text, true);
    PERFORM set_config('probe.owner_type', v_type, true);
    PERFORM set_config('probe.freelancer', v_free::text, true);
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.currency', v_currency, true);
    PERFORM set_config('probe.design', (
        SELECT s.id::text FROM projects.project_stages s WHERE s.project_id = v_project ORDER BY s.sort_order LIMIT 1), true);
    PERFORM set_config('probe.build', (
        SELECT s.id::text FROM projects.project_stages s WHERE s.project_id = v_project ORDER BY s.sort_order OFFSET 1 LIMIT 1), true);
    PERFORM set_config('probe.imbalance', pg_temp.imbalance(v_currency)::text, true);
END $$;
-- #endregion

-- #region 1. The dial and the cut-off
DO $$
DECLARE
    v_design uuid := current_setting('probe.design')::uuid;
    v_build uuid := current_setting('probe.build')::uuid;
    v_t uuid;
BEGIN
    PERFORM pg_temp.ok((SELECT (value #>> '{}')::integer FROM security.platform_params WHERE key = 'deadline_bonus_bp') = 1000,
        '1: deadline_bonus_bp is 1000 (+10%, the starting dial)');
    PERFORM pg_temp.ok(projects.fn_deadline_bonus_minor(40000) = 4000 AND projects.fn_deadline_bonus_minor(12345) = 1234
                       AND projects.fn_deadline_bonus_minor(9) = 0 AND projects.fn_deadline_bonus_minor(NULL) = 0,
        '1: the bonus is floored: 40000 → 4000, 12345 → 1234, 9 → 0');

    v_t := pg_temp.ticket('probe: two dates', v_design, jsonb_build_array(
               jsonb_build_object('stage_id', v_design, 'order', 0, 'due_at', '2030-06-10'),
               jsonb_build_object('stage_id', v_build, 'order', 1, 'due_at', '2030-06-20')), NULL);
    PERFORM pg_temp.ok(projects.fn_ticket_stage_bonus_cutoff(v_t, v_design) = '2030-06-11 00:00:00+00'::timestamptz,
        '1: a stage is judged against its own date, until 00:00 UTC the day after (#572 (a), (b))');
    PERFORM pg_temp.ok(projects.fn_ticket_stage_bonus_cutoff(v_t, v_build) = '2030-06-21 00:00:00+00'::timestamptz,
        '1: the later stage is judged against its own, later date');

    v_t := pg_temp.ticket('probe: ticket date', v_design, jsonb_build_array(
               jsonb_build_object('stage_id', v_design, 'order', 0)), '2030-07-01 00:00:00+00');
    PERFORM pg_temp.ok(projects.fn_ticket_stage_bonus_cutoff(v_t, v_design) = '2030-07-02 00:00:00+00'::timestamptz,
        '1: a stage with no date of its own falls back to the ticket''s due date');

    v_t := pg_temp.ticket('probe: undated', v_design, jsonb_build_array(
               jsonb_build_object('stage_id', v_design, 'order', 0)), NULL);
    PERFORM pg_temp.ok(projects.fn_ticket_stage_bonus(v_t, v_design, 40000) = 0,
        '1: a ticket with no due date carries no bonus');
    PERFORM set_config('probe.undated', v_t::text, true);
END $$;

-- No terms, no bonus; a bought One-Off holds one only when its buyer added it (FBP DB13b, #468 (B)).
SAVEPOINT terms;
DO $$
DECLARE
    v_t uuid;
BEGIN
    v_t := pg_temp.ticket('probe: no terms', current_setting('probe.design')::uuid, '[]'::jsonb, '2030-07-01 00:00:00+00');
    UPDATE projects.projects SET allow_deadline_bonuses = false WHERE id = current_setting('probe.project')::uuid;
    PERFORM pg_temp.ok(projects.fn_ticket_stage_bonus(v_t, current_setting('probe.design')::uuid, 40000) = 0,
        '1: a project without the bonus terms holds no bonus');
    UPDATE projects.projects
       SET allow_deadline_bonuses = false, format = 'one_off', structure_variation = 'one_off',
           source_blueprint_id = (SELECT sb.id FROM marketplace.service_blueprints sb ORDER BY sb.id LIMIT 1)
     WHERE id = current_setting('probe.project')::uuid;
    UPDATE projects.tickets SET due_date = '2030-07-03 00:00:00+00' WHERE id = v_t;
    PERFORM pg_temp.ok(projects.fn_ticket_stage_bonus(v_t, current_setting('probe.design')::uuid, 40000) = 0,
        '1: a bought One-Off''s target date is a due date without the terms, and carries no bonus');
    UPDATE projects.projects SET allow_deadline_bonuses = true WHERE id = current_setting('probe.project')::uuid;
    PERFORM pg_temp.ok(projects.fn_ticket_stage_bonus(v_t, current_setting('probe.design')::uuid, 40000) = 4000,
        '1: a bought One-Off whose buyer added the bonus holds it like any project (#468 (B))');
END $$;
ROLLBACK TO SAVEPOINT terms;
-- #endregion

-- #region 2 + 3. The quotes and the hold
DO $$
DECLARE
    v_design uuid := current_setting('probe.design')::uuid;
    v_t uuid;
    v_need jsonb;
    v_quote jsonb;
    v_wallet_before bigint;
    v_wallet_after bigint;
    e finance.escrows;
    v_debits integer;
BEGIN
    -- Park every other probe ticket in this stage so the need reads one ticket.
    UPDATE projects.tickets SET current_stage_id = current_setting('probe.build')::uuid
     WHERE project_id = current_setting('probe.project')::uuid;
    v_t := pg_temp.ticket('probe: on time', v_design, jsonb_build_array(
               jsonb_build_object('stage_id', v_design, 'order', 0, 'due_at', '2030-06-10')), NULL);
    PERFORM set_config('probe.on_time', v_t::text, true);

    v_need := projects.fn_stage_funding_need(v_design);
    -- 40000 + its 10% bonus, 4000 + its 3.5% service fee, 1400.
    PERFORM pg_temp.ok((v_need ->> 'amount_cents')::bigint = 45400 AND (v_need ->> 'bonus_cents')::bigint = 4000
                       AND (v_need ->> 'client_fee_cents')::bigint = 1400,
        format('2: the stage''s funding need is price + bonus + service fee (45400, bonus 4000, fee 1400): %s', v_need));

    PERFORM set_config('request.jwt.claims', json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
    v_quote := projects.get_ticket_funding_quote(current_setting('probe.project')::uuid, v_t);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM pg_temp.ok((v_quote ->> 'amount_cents')::bigint = 45400 AND (v_quote ->> 'bonus_cents')::bigint = 4000
                       AND (v_quote ->> 'client_fee_cents')::bigint = 1400
                       AND (v_quote -> 'stages' -> 0 ->> 'amount_cents')::bigint = 45400
                       AND (v_quote -> 'stages' -> 0 ->> 'price_cents')::bigint = 40000,
        '2: the ticket''s funding quote shows the same 45400 (bonus 4000, service fee 1400), on the ticket and on its stage');

    SELECT w.balance_cents INTO v_wallet_before FROM finance.wallets w
     WHERE w.owner_id = current_setting('probe.owner')::uuid AND w.owner_type = current_setting('probe.owner_type')
       AND w.currency = current_setting('probe.currency');
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    SELECT * INTO e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.status = 'held';
    SELECT w.balance_cents INTO v_wallet_after FROM finance.wallets w
     WHERE w.owner_id = current_setting('probe.owner')::uuid AND w.owner_type = current_setting('probe.owner_type')
       AND w.currency = current_setting('probe.currency');
    SELECT count(*) INTO v_debits FROM finance.transactions t
     WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.direction = 'debit';

    PERFORM pg_temp.ok(e.amount_cents = 40000 AND e.deadline_bonus_cents = 4000 AND e.client_fee_cents = 1400
                       AND e.bonus_deadline_at = '2030-06-11 00:00:00+00'::timestamptz AND e.deadline_bonus_outcome IS NULL,
        '3: one escrow row holds the price 40000, the bonus 4000 and the service fee 1400, judged against 2030-06-11 00:00 UTC');
    PERFORM pg_temp.ok(v_wallet_before - v_wallet_after = 45400 AND v_debits = 1
                       AND (SELECT t.amount_cents FROM finance.transactions t
                             WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.direction = 'debit') = 45400,
        '3: the payer is debited once, 45400 (escrow_hold)');
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        '11: the hold conserves (the bonus is in held_escrows)');
    PERFORM set_config('probe.on_time_escrow', e.id::text, true);
END $$;
-- #endregion

-- #region 4. On time: paid with the release
DO $$
DECLARE
    v_t uuid := current_setting('probe.on_time')::uuid;
    e finance.escrows;
    v_fee bigint := 4800;  -- 12% of 40000, the pair's first release
BEGIN
    PERFORM pg_temp.claim(v_t);
    SELECT * INTO e FROM finance.escrows WHERE id = current_setting('probe.on_time_escrow')::uuid;
    PERFORM pg_temp.ok(e.payee_id = current_setting('probe.freelancer')::uuid AND e.deadline_bonus_cents = 4000,
        '4: the claim binds the escrow, bonus and all');
    PERFORM pg_temp.accepted(v_t, current_setting('probe.design')::uuid, '2030-06-10 23:59:00+00');
    PERFORM finance.fn_release_ticket_escrow(v_t);
    SELECT * INTO e FROM finance.escrows WHERE id = e.id;
    PERFORM pg_temp.ok(e.status = 'released' AND e.deadline_bonus_outcome = 'paid',
        '4: sent 23:59 UTC on the due date (approved nine days later): the bonus is paid');
    PERFORM pg_temp.ok(e.platform_fee_cents = v_fee,
        format('4: the fee is on the price alone (%s)', v_fee));
    PERFORM pg_temp.ok(pg_temp.paid_out(e.id) = 44000 - v_fee,
        format('4: the payee is credited price + bonus − fee (%s)', pg_temp.paid_out(e.id)));
    PERFORM pg_temp.ok(pg_temp.back(e.id, 'deadline_bonus_refund') = 0 AND pg_temp.back(e.id, 'service_fee_refund') = 0
                       AND e.client_fee_earned_cents = 1400, '4: nothing goes back to the payer');
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        '11: a paid bonus conserves');
END $$;
-- #endregion

-- #region 5. Late: refunded fee-free to the payer
DO $$
DECLARE
    v_t uuid;
    e finance.escrows;
    v_fee bigint := 4800;  -- 12% again: 40000 released before, 80000 after
BEGIN
    v_t := pg_temp.ticket('probe: late', current_setting('probe.design')::uuid, jsonb_build_array(
               jsonb_build_object('stage_id', current_setting('probe.design'), 'order', 0, 'due_at', '2030-06-10')), NULL);
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    PERFORM pg_temp.claim(v_t);
    PERFORM pg_temp.accepted(v_t, current_setting('probe.design')::uuid, '2030-06-11 00:00:00+00');
    PERFORM finance.fn_release_ticket_escrow(v_t);
    SELECT * INTO e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.revision_id IS NULL;
    PERFORM pg_temp.ok(e.status = 'released' AND e.deadline_bonus_outcome = 'refunded',
        '5: sent at 00:00 UTC the day after: the deadline was missed');
    PERFORM pg_temp.ok(pg_temp.paid_out(e.id) = 40000 - v_fee AND e.platform_fee_cents = v_fee,
        format('5: the payee is credited price − fee (%s)', pg_temp.paid_out(e.id)));
    PERFORM pg_temp.ok(pg_temp.back(e.id, 'deadline_bonus_refund') = 4000
                       AND pg_temp.back(e.id, 'service_fee_refund') = 0 AND e.client_fee_earned_cents = 1400,
        '5: the payer gets the bonus back at once, fee-free (deadline_bonus_refund 4000); the service fee on the whole price is earned');
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        '11: a refunded bonus conserves');
END $$;
-- #endregion

-- #region 6. A release with no submission
DO $$
DECLARE
    v_t uuid;
    e finance.escrows;
BEGIN
    v_t := pg_temp.ticket('probe: removed', current_setting('probe.design')::uuid, jsonb_build_array(
               jsonb_build_object('stage_id', current_setting('probe.design'), 'order', 0, 'due_at', '2030-06-10')), NULL);
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    PERFORM pg_temp.claim(v_t);
    PERFORM finance.fn_release_ticket_escrow(v_t);
    SELECT * INTO e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.revision_id IS NULL;
    PERFORM pg_temp.ok(e.status = 'released' AND e.deadline_bonus_outcome = 'refunded'
                       AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000,
        '6: released before the date but with no submission sent: the bonus goes back to the payer');
END $$;
-- #endregion

-- #region 7. Fair Exit
DO $$
DECLARE
    v_t uuid;
    e finance.escrows;
BEGIN
    v_t := pg_temp.ticket('probe: fair exit', current_setting('probe.design')::uuid, jsonb_build_array(
               jsonb_build_object('stage_id', current_setting('probe.design'), 'order', 0, 'due_at', '2030-06-10')), NULL);
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    PERFORM pg_temp.claim(v_t);
    PERFORM finance.fn_fair_exit_release(v_t, 5000);
    SELECT * INTO e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.revision_id IS NULL;
    PERFORM pg_temp.ok(e.status = 'released' AND e.deadline_bonus_outcome = 'refunded',
        '7: a Fair Exit settles the escrow and gives the bonus back');
    -- Three releases of 40000 came before it, so the half starts at 120000: 10000 at 12%, 10000 at 10%.
    PERFORM pg_temp.ok(e.platform_fee_cents = 2200 AND pg_temp.paid_out(e.id) = 17800,
        '7: the payee is paid half the price, net of its fee (2200, across two brackets), and no bonus');
    PERFORM pg_temp.ok(pg_temp.back(e.id, 'fair_exit_refund') = 20000 AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000
                       AND pg_temp.back(e.id, 'service_fee_refund') = 700,
        '7: the payer gets the unearned half (fair_exit_refund 20000), the bonus whole (deadline_bonus_refund 4000) and half their service fee (service_fee_refund 700)');
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        '11: a Fair Exit conserves');
END $$;
-- #endregion

-- #region 8. A refund of the escrow
DO $$
DECLARE
    v_t uuid;
    e finance.escrows;
BEGIN
    v_t := pg_temp.ticket('probe: refunded', current_setting('probe.design')::uuid, jsonb_build_array(
               jsonb_build_object('stage_id', current_setting('probe.design'), 'order', 0, 'due_at', '2030-06-10')), NULL);
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    PERFORM pg_temp.claim(v_t);
    PERFORM finance.fn_refund_ticket_escrow(v_t);
    SELECT * INTO e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.revision_id IS NULL;
    PERFORM pg_temp.ok(e.status = 'refunded' AND e.deadline_bonus_outcome = 'refunded'
                       AND pg_temp.back(e.id, 'escrow_refund') = 40000 AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000
                       AND pg_temp.back(e.id, 'service_fee_refund') = 1400,
        '8: a refunded escrow returns the price (escrow_refund), the bonus (deadline_bonus_refund) and the service fee (service_fee_refund), fee-free');
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        '11: a refund conserves');
END $$;
-- #endregion

-- #region 9. The claim fixes the deadline
DO $$
DECLARE
    v_t uuid;
    e finance.escrows;
BEGIN
    -- Moved before the claim: the claim takes the new date.
    v_t := pg_temp.ticket('probe: moved', current_setting('probe.design')::uuid, jsonb_build_array(
               jsonb_build_object('stage_id', current_setting('probe.design'), 'order', 0)), '2030-06-10 00:00:00+00');
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    UPDATE projects.tickets SET due_date = '2030-06-15 00:00:00+00' WHERE id = v_t;
    PERFORM pg_temp.claim(v_t);
    SELECT * INTO e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.revision_id IS NULL;
    PERFORM pg_temp.ok(e.bonus_deadline_at = '2030-06-16 00:00:00+00'::timestamptz,
        '9: a date the client moved before the claim is the one the claim fixes');
    -- Moved after the claim: the escrow keeps the date it was bound with (#572 (c)).
    UPDATE projects.tickets SET due_date = '2030-06-01 00:00:00+00' WHERE id = v_t;
    SELECT * INTO e FROM finance.escrows x WHERE x.id = e.id;
    PERFORM pg_temp.ok(e.bonus_deadline_at = '2030-06-16 00:00:00+00'::timestamptz,
        '9: a date moved after the claim does not move the deadline the bonus is judged against');

    -- Cleared before the claim: the bonus goes back at once and the escrow stays held.
    v_t := pg_temp.ticket('probe: cleared', current_setting('probe.design')::uuid, jsonb_build_array(
               jsonb_build_object('stage_id', current_setting('probe.design'), 'order', 0)), '2030-06-10 00:00:00+00');
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    UPDATE projects.tickets SET due_date = NULL WHERE id = v_t;
    PERFORM pg_temp.claim(v_t);
    SELECT * INTO e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.revision_id IS NULL;
    PERFORM pg_temp.ok(e.status = 'held' AND e.deadline_bonus_outcome = 'refunded'
                       AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000,
        '9: a due date cleared before the claim gives the bonus back at the claim; the escrow stays held');
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        '11: an early bonus refund conserves (held_escrows no longer counts it)');
    PERFORM finance.fn_release_ticket_escrow(v_t);
    PERFORM pg_temp.ok(pg_temp.back(e.id, 'deadline_bonus_refund') = 4000,
        '9: its later release refunds nothing twice');
END $$;
-- #endregion

-- #region 10. A later stage prepaid ahead
DO $$
DECLARE
    v_design uuid := current_setting('probe.design')::uuid;
    v_build uuid := current_setting('probe.build')::uuid;
    v_t uuid;
    v_res uuid;
    e finance.escrows;
BEGIN
    v_t := pg_temp.ticket('probe: prepaid', v_design, jsonb_build_array(
               jsonb_build_object('stage_id', v_design, 'order', 0, 'due_at', '2030-06-10'),
               jsonb_build_object('stage_id', v_build, 'order', 1, 'due_at', '2030-06-20')), NULL);
    v_res := finance.fn_reserve_ticket_stage_escrow(v_t, v_build);
    SELECT * INTO e FROM finance.escrows WHERE id = v_res;
    PERFORM pg_temp.ok(e.status = 'reserved' AND e.amount_cents = 40000 AND e.deadline_bonus_cents = 4000
                       AND e.client_fee_cents = 1400
                       AND e.bonus_deadline_at = '2030-06-21 00:00:00+00'::timestamptz,
        '10: the prepaid later stage holds its own bonus, judged against that stage''s date');
    PERFORM finance.fn_refund_ticket_reservations(v_t, v_build, 'refunded_by_payer');
    PERFORM pg_temp.ok(pg_temp.back(e.id, 'escrow_refund') = 40000 AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000
                       AND pg_temp.back(e.id, 'service_fee_refund') = 1400,
        '10: a reservation taken back returns price, bonus and service fee');
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        '11: the reservation conserves');
END $$;
-- #endregion

-- #region 12. A dispute ruling
-- p_sent: when the work was sent. p_approved: whether it was approved (so the payment is Pending) before
-- the client disputes it, or still awaits review. Then an operator rules through the real door.
CREATE OR REPLACE FUNCTION pg_temp.ruled(p_title text, p_sent timestamptz, p_approved boolean, p_outcome text, p_bp integer)
RETURNS finance.escrows LANGUAGE plpgsql AS $$
DECLARE
    v_design uuid := current_setting('probe.design')::uuid;
    v_operator uuid;
    v_t uuid;
    v_out jsonb;
    e finance.escrows;
BEGIN
    SELECT a.user_id INTO STRICT v_operator FROM ops.admin_users a ORDER BY a.user_id LIMIT 1;
    v_t := pg_temp.ticket(p_title, v_design, jsonb_build_array(
               jsonb_build_object('stage_id', v_design, 'order', 0, 'due_at', '2030-06-10')), NULL);
    PERFORM finance.fn_hold_ticket_escrow(v_t);
    PERFORM pg_temp.claim(v_t);
    UPDATE projects.tickets SET status = 'in_review' WHERE id = v_t;
    IF p_approved THEN
        PERFORM pg_temp.accepted(v_t, v_design, p_sent);
        PERFORM finance.fn_release_ticket_escrow(v_t);
    ELSE
        INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at)
        VALUES (v_design, v_t, current_setting('probe.freelancer')::uuid, 'probe: delivery', 'pending_review', p_sent);
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
    v_out := finance.open_ticket_dispute(v_t, v_design, 'The delivered work does not meet the brief.', 'Two deliverables are missing.');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_operator, 'role', 'authenticated')::text, true);
    PERFORM finance.resolve_dispute((v_out ->> 'dispute_id')::uuid, p_outcome, p_bp, 'probe: ruling');
    PERFORM set_config('request.jwt.claims', '', true);
    SELECT * INTO STRICT e FROM finance.escrows x WHERE x.ticket_id = v_t AND x.revision_id IS NULL;
    PERFORM pg_temp.ok(pg_temp.imbalance(current_setting('probe.currency')) = current_setting('probe.imbalance')::bigint,
        format('11: a ruling conserves (%s)', p_title));
    RETURN e;
END $$;

-- What the freelancer still has of an escrow's release: its clearing rows, less what a ruling took back.
CREATE OR REPLACE FUNCTION pg_temp.kept(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE(sum(p.amount_cents - p.recovered_cents), 0)::bigint FROM finance.pending_releases p
     WHERE p.escrow_id = p_escrow;
$$;

DO $$
DECLARE
    v_on_time timestamptz := '2030-06-10 23:59:00+00';
    v_late timestamptz := '2030-06-11 00:00:00+00';
    e finance.escrows;
BEGIN
    e := pg_temp.ruled('probe: ruled release', v_on_time, false, 'release', NULL);
    PERFORM pg_temp.ok(e.status = 'released' AND e.deadline_bonus_outcome = 'paid'
                       AND pg_temp.kept(e.id) = 44000 - e.platform_fee_cents
                       AND pg_temp.back(e.id, 'deadline_bonus_refund') = 0,
        '12: a ruling that releases work sent on time pays the bonus with it (Decision #795 (b))');

    e := pg_temp.ruled('probe: ruled release, late', v_late, false, 'release', NULL);
    PERFORM pg_temp.ok(e.status = 'released' AND e.deadline_bonus_outcome = 'refunded'
                       AND pg_temp.kept(e.id) = 40000 - e.platform_fee_cents
                       AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000,
        '12: a ruling that releases work sent late pays the price and returns the bonus');

    e := pg_temp.ruled('probe: ruled split', v_on_time, false, 'split', 5000);
    PERFORM pg_temp.ok(e.deadline_bonus_outcome = 'refunded' AND pg_temp.kept(e.id) = 20000 - e.platform_fee_cents
                       AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000,
        '12: a split pays half the price and returns the bonus whole, though the work was on time');

    e := pg_temp.ruled('probe: ruled refund', v_on_time, false, 'refund', NULL);
    PERFORM pg_temp.ok(e.status = 'refunded' AND e.deadline_bonus_outcome = 'refunded' AND pg_temp.kept(e.id) = 0
                       AND pg_temp.back(e.id, 'deadline_bonus_refund') = 4000,
        '12: a refund returns the bonus');

    e := pg_temp.ruled('probe: pending, ruled release', v_on_time, true, 'release', NULL);
    PERFORM pg_temp.ok(e.deadline_bonus_outcome = 'paid' AND pg_temp.kept(e.id) = 44000 - e.platform_fee_cents
                       AND pg_temp.back(e.id, 'escrow_refund') = 0,
        '12: after approval, a ruling for the freelancer leaves the bonus they were paid');

    e := pg_temp.ruled('probe: pending, ruled split', v_on_time, true, 'split', 5000);
    PERFORM pg_temp.ok(pg_temp.kept(e.id) = 20000 - (e.platform_fee_cents - e.commission_returned_cents)
                       AND pg_temp.back(e.id, 'escrow_refund') = 24000,
        format('12: after approval, a split takes the bonus back with half the price (kept %s, back %s)',
            pg_temp.kept(e.id), pg_temp.back(e.id, 'escrow_refund')));
END $$;
-- #endregion

ROLLBACK;
