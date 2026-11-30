-- =============================================================================================
-- Probe: a signed transfer record is requested once a ticket escrow's money has finally cleared to
-- its payee, and never for money that went back (LEGAL_COMPLIANCE LG4, Decisions #530, #643;
-- PRODUCT_SPEC §Identity, Taxes & Compliance 4; PRD-M4).
--
--   1  shape: projects.ip_transfer_deeds has RLS on, one SELECT policy and no client write grant; it
--      is append-only and untruncatable; the job's doors are the service role's; the internals are
--      nobody's; the public check and the key list are open to anon.
--   2  a matured individual release under exclusive_transfer records exactly one request, at the
--      sweep and not at the release; a second sweep adds none; nothing about the IP is set yet.
--   3  a team release that clears as several rows records one request, when its LAST row matures.
--   4  a refunded ticket records none.
--   5  a card dispute: while it holds the clearing rows nothing is recorded; lost, the recovered rows
--      record none; won, the rows clear at their date and record one.
--   6  a Fair Exit records none, individual or team (told apart by its `fair_exit_refund`).
--   7  zero-day window (`pending_release_days` 0): a release records its request at the immediate
--      credit; a Fair Exit through its contest window records none; one settled outside every marker
--      is withdrawn by the job's claim and never issued.
--   8  the claim hands out the facts (the effective IP setting: a stage's override wins) and the issue
--      door writes only a payload that names exactly those facts with a matching SHA-256; once issued
--      the record never changes, and both parties are told.
--   9  reads: the payee and the paying business's manager read an issued record; a stranger, a 13–17
--      account and anon read none; a request still being issued is read by nobody.
--  10  the public check answers only valid + issued date for the right slug and hash, else not valid.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/ip_transfer_deeds.sql
-- Fixtures (seeded): an individual and a team ticket escrow held by one business payer each, one held
-- escrow per ticket. Card payments are inserted as postgres in the shape settle_card_payment leaves
-- them, as dispute_window.sql does. Each section sits between a SAVEPOINT and a ROLLBACK TO.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below also run as authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers + fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
$$;

-- Act as p_user (authenticated) or, with NULL, as postgres with no JWT.
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('role', 'postgres', true);
        PERFORM set_config('request.jwt.claims', '', true);
        PERFORM set_config('request.jwt.claim.sub', '', true);
    ELSE
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

-- How many transfer requests or records an escrow has, in any state.
CREATE FUNCTION pg_temp.deeds(p_escrow uuid) RETURNS integer LANGUAGE sql AS $$
    SELECT pg_catalog.count(*)::integer FROM projects.ip_transfer_deeds WHERE escrow_id = p_escrow;
$$;

CREATE FUNCTION pg_temp.rows_in(p_escrow uuid, p_state text) RETURNS integer LANGUAGE sql AS $$
    SELECT pg_catalog.count(*)::integer FROM finance.pending_releases
     WHERE escrow_id = p_escrow AND state::text = p_state;
$$;

-- Push an escrow's clearing rows (all, or only those not in p_keep) past their date.
CREATE FUNCTION pg_temp.age(p_escrow uuid, p_keep uuid[] DEFAULT '{}') RETURNS void LANGUAGE sql AS $$
    UPDATE finance.pending_releases
       SET released_at = pg_catalog.now() - interval '8 days', available_at = pg_catalog.now() - interval '1 minute'
     WHERE escrow_id = p_escrow AND state <> 'available' AND NOT (id = ANY (p_keep));
$$;

CREATE FUNCTION pg_temp.sweep() RETURNS integer LANGUAGE sql AS $$
    SELECT finance.fn_mature_pending_releases(1000);
$$;

-- A settled card payment into the payer business's wallet, locked to p_escrows, as dispute_window.sql
-- writes one; its dispute helpers below follow that probe.
CREATE FUNCTION pg_temp.settled(p_key text, p_amount bigint, p_escrows uuid[]) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_w finance.wallets;
    v_id uuid;
    v_tx uuid;
BEGIN
    SELECT * INTO v_w FROM finance.wallets WHERE id = pg_temp.s('bwallet')::uuid;
    INSERT INTO finance.inbound_payments (purpose, wallet_id, amount_cents, currency, status, lock_status,
        provider, provider_ref, idempotency_key, created_by)
    VALUES ('escrow_lock', v_w.id, p_amount, pg_catalog.upper(v_w.currency), 'processing', 'pending',
        'stripe', 'pi_probe_lg4_' || p_key, 'probe-lg4-' || p_key, pg_temp.s('payer_owner')::uuid)
    RETURNING id INTO v_id;
    PERFORM finance.fn_wallet_credit(v_w.owner_id, v_w.owner_type, v_w.currency, p_amount, 'topup', 'inbound_payments', v_id);
    SELECT t.id INTO v_tx FROM finance.transactions t
     WHERE t.ref_table = 'inbound_payments' AND t.ref_id = v_id ORDER BY t.created_at DESC LIMIT 1;
    UPDATE finance.inbound_payments
       SET status = 'succeeded', succeeded_at = pg_catalog.now(), transaction_id = v_tx,
           amount_received_cents = p_amount, lock_status = 'locked', locked_escrow_ids = p_escrows
     WHERE id = v_id;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.opened(p_key text, p_amount bigint) RETURNS jsonb LANGUAGE sql AS $$
    SELECT finance.record_dispute_opened('evt_probe_lg4_' || p_key || '_created', 'du_probe_lg4_' || p_key,
        'pi_probe_lg4_' || p_key, p_amount, pg_temp.s('currency'), 'fraudulent', false);
$$;

CREATE FUNCTION pg_temp.closed(p_key text, p_status text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT finance.record_dispute_closed('evt_probe_lg4_' || p_key || '_closed', 'du_probe_lg4_' || p_key, p_status, false,
        'pi_probe_lg4_' || p_key, NULL, pg_temp.s('currency'), 'fraudulent');
$$;

-- The payload the issue job would sign for a claimed request: its facts, less the claim's own keys and
-- each file's storage address, plus the record's envelope and a SHA-256 for each stored file.
CREATE FUNCTION pg_temp.payload(p_facts jsonb, p_key_id text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT (p_facts - 'deedId' - 'attempt' - 'files')
        || pg_catalog.jsonb_build_object(
               'type', 'projective.ip-transfer-record', 'version', 1, 'keyId', p_key_id,
               'issuedAt', pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'files', COALESCE((
                   SELECT pg_catalog.jsonb_agg(
                       (f - 'bucket' - 'path')
                       || CASE WHEN (f ->> 'stored')::boolean
                               THEN pg_catalog.jsonb_build_object('sha256', pg_catalog.repeat('ab', 32))
                               ELSE '{}'::jsonb END)
                     FROM pg_catalog.jsonb_array_elements(p_facts -> 'files') f), '[]'::jsonb));
$$;

CREATE FUNCTION pg_temp.sha(p_text text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_text, 'UTF8')), 'hex');
$$;

DO $$
DECLARE
    v_a finance.escrows;
    v_t finance.escrows;
    v_bw uuid;
    v_owner uuid;
    v_stranger uuid;
    v_file uuid;
    v_sub uuid;
BEGIN
    SELECT * INTO v_a FROM finance.escrows e
     WHERE e.status = 'held' AND e.ticket_id IS NOT NULL AND e.revision_id IS NULL AND e.payer_business_id IS NOT NULL
       AND e.payee_type = 'freelancer'::assignment_type AND e.cohort_membership_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM finance.escrows o WHERE o.ticket_id = e.ticket_id AND o.status = 'held' AND o.id <> e.id)
     ORDER BY e.id LIMIT 1;
    SELECT * INTO v_t FROM finance.escrows e
     WHERE e.status = 'held' AND e.ticket_id IS NOT NULL AND e.revision_id IS NULL
       AND e.payee_type = 'team'::assignment_type AND e.cohort_membership_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM finance.escrows o WHERE o.ticket_id = e.ticket_id AND o.status = 'held' AND o.id <> e.id)
     ORDER BY e.id LIMIT 1;
    IF v_a.id IS NULL OR v_t.id IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixtures: need a held individual and a held team ticket escrow (run deno task db:reset)';
    END IF;
    SELECT w.id INTO v_bw FROM finance.wallets w
     WHERE w.owner_type = 'business' AND w.owner_id = v_a.payer_business_id AND w.currency = v_a.currency;
    SELECT bp.owner_user_id INTO v_owner FROM org.business_profiles bp WHERE bp.id = v_a.payer_business_id;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id NOT IN (v_a.payee_id, v_owner)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.business_members m WHERE m.business_id = v_a.payer_business_id AND m.user_id = u.user_id)
       AND NOT org.fn_is_minor(u.user_id)
     ORDER BY u.username LIMIT 1;
    SELECT i.id INTO v_file FROM files.items i
     WHERE i.source = 'supabase' AND i.status = 'uploaded' ORDER BY i.created_at, i.id LIMIT 1;
    IF v_bw IS NULL OR v_owner IS NULL OR v_stranger IS NULL OR v_file IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixtures: the payer wallet, its owner, a stranger or a stored file is missing';
    END IF;
    -- The individual ticket's delivered work: an accepted submission for its escrow's stage, one file.
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at)
    VALUES (v_a.project_stage_id, v_a.ticket_id, v_a.payee_id, 'Probe delivery (LG4)', 'accepted', pg_catalog.now())
    RETURNING id INTO v_sub;
    INSERT INTO projects.submission_files (submission_id, file_id) VALUES (v_sub, v_file);
    -- exclusive_transfer on the project, with no stage override.
    UPDATE projects.projects p SET ip_ownership_mode = 'exclusive_transfer'
      FROM projects.project_stages s WHERE s.id = v_a.project_stage_id AND p.id = s.project_id;
    UPDATE projects.project_stages SET ip_ownership_override = NULL WHERE id = v_a.project_stage_id;

    PERFORM pg_catalog.set_config('probe.a', v_a.id::text, true);
    PERFORM pg_catalog.set_config('probe.a_ticket', v_a.ticket_id::text, true);
    PERFORM pg_catalog.set_config('probe.a_stage', v_a.project_stage_id::text, true);
    PERFORM pg_catalog.set_config('probe.a_amount', v_a.amount_cents::text, true);
    PERFORM pg_catalog.set_config('probe.payee', v_a.payee_id::text, true);
    PERFORM pg_catalog.set_config('probe.business', v_a.payer_business_id::text, true);
    PERFORM pg_catalog.set_config('probe.t', v_t.id::text, true);
    PERFORM pg_catalog.set_config('probe.t_ticket', v_t.ticket_id::text, true);
    PERFORM pg_catalog.set_config('probe.t_stage', v_t.project_stage_id::text, true);
    PERFORM pg_catalog.set_config('probe.currency', pg_catalog.upper(v_a.currency), true);
    PERFORM pg_catalog.set_config('probe.bwallet', v_bw::text, true);
    PERFORM pg_catalog.set_config('probe.payer_owner', v_owner::text, true);
    PERFORM pg_catalog.set_config('probe.stranger', v_stranger::text, true);
    PERFORM pg_catalog.set_config('probe.file', v_file::text, true);
END $$;
-- #endregion

-- #region 1. Shape
DO $$
BEGIN
    PERFORM pg_temp.ok((SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'projects.ip_transfer_deeds'::regclass),
        '1 RLS is on');
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM pg_catalog.pg_policies
                         WHERE schemaname = 'projects' AND tablename = 'ip_transfer_deeds') = 1
                       AND (SELECT pg_catalog.bool_and(cmd = 'SELECT') FROM pg_catalog.pg_policies
                             WHERE schemaname = 'projects' AND tablename = 'ip_transfer_deeds'),
        '1 one policy, a SELECT');
    PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', 'projects.ip_transfer_deeds', 'INSERT')
                       AND NOT has_table_privilege('authenticated', 'projects.ip_transfer_deeds', 'UPDATE')
                       AND NOT has_table_privilege('authenticated', 'projects.ip_transfer_deeds', 'DELETE')
                       AND NOT has_table_privilege('anon', 'projects.ip_transfer_deeds', 'SELECT')
                       AND NOT has_column_privilege('authenticated', 'projects.ip_transfer_deeds', 'last_error', 'SELECT')
                       AND has_column_privilege('authenticated', 'projects.ip_transfer_deeds', 'payload_canonical', 'SELECT'),
        '1 no client write; anon reads nothing; the job''s bookkeeping is unread');
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger
                         WHERE tgrelid = 'projects.ip_transfer_deeds'::regclass AND NOT tgisinternal
                           AND tgname IN ('trg_ip_transfer_deeds_guard', 'trg_ip_transfer_deeds_no_truncate',
                                          'trg_ip_transfer_deeds_slug')) = 3,
        '1 the guard, the truncate guard and the slug trigger');
    PERFORM pg_temp.ok(has_function_privilege('service_role', 'projects.claim_ip_transfer_requests(integer)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.claim_ip_transfer_requests(integer)', 'EXECUTE')
                       AND has_function_privilege('service_role', 'projects.issue_ip_transfer_deed(uuid, text, text, text, text, text)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.issue_ip_transfer_deed(uuid, text, text, text, text, text)', 'EXECUTE')
                       AND NOT has_function_privilege('anon', 'projects.fail_ip_transfer_deed(uuid, text)', 'EXECUTE'),
        '1 the job''s doors are the service role''s');
    PERFORM pg_temp.ok(NOT has_function_privilege('service_role', 'projects.fn_record_ip_transfer_request(uuid, text, uuid)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.fn_ip_deed_facts(uuid)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.fn_ip_deed_escrow_final(uuid)', 'EXECUTE'),
        '1 the internals are nobody''s');
    PERFORM pg_temp.ok(has_function_privilege('anon', 'projects.verify_ip_transfer_deed(text, text)', 'EXECUTE')
                       AND has_function_privilege('anon', 'projects.list_ip_deed_keys()', 'EXECUTE')
                       AND NOT has_function_privilege('anon', 'projects.fn_ip_deed_reader(uuid, uuid, uuid, uuid)', 'EXECUTE'),
        '1 the public check and the key list are open to anon');
END $$;
-- #endregion

-- #region 2. An individual release under exclusive_transfer
SAVEPOINT s2;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
    d projects.ip_transfer_deeds;
BEGIN
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('a_ticket')::uuid);
    PERFORM pg_temp.ok(pg_temp.rows_in(v_a, 'pending') >= 1, '2 fixture: the release left its payout clearing');
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 0, '2 the release itself records no request');
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 0, '2 a sweep before the date records none');
    PERFORM pg_temp.age(v_a);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 1, '2 the maturing sweep records exactly one request');
    SELECT * INTO d FROM projects.ip_transfer_deeds WHERE escrow_id = v_a;
    PERFORM pg_temp.ok(d.state = 'requested' AND d.slug ~ '^ipt-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'
                       AND d.assignor_user_id = pg_temp.s('payee')::uuid AND d.assignor_team_id IS NULL
                       AND d.assignee_business_id = pg_temp.s('business')::uuid AND d.assignee_user_id IS NULL
                       AND d.ticket_id = pg_temp.s('a_ticket')::uuid AND d.stage_id = pg_temp.s('a_stage')::uuid
                       AND d.pending_release_id IS NOT NULL,
        '2 the request names the escrow, the ticket, the stage, the payee and the paying business');
    PERFORM pg_temp.ok(d.ip_mode IS NULL AND d.payload_canonical IS NULL AND d.issued_at IS NULL,
        '2 nothing about the IP is fixed before issue');
    PERFORM pg_temp.sweep();
    PERFORM projects.fn_record_ip_transfer_request(v_a, 'escrow_release', NULL);
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 1, '2 a second sweep and a replay add none');
END $$;
ROLLBACK TO s2;
-- #endregion

-- #region 3. A team release that clears as several rows
SAVEPOINT s3;
DO $$
DECLARE
    v_t uuid := pg_temp.s('t')::uuid;
    v_last uuid;
    v_rows integer;
BEGIN
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('t_ticket')::uuid);
    v_rows := pg_temp.rows_in(v_t, 'pending');
    PERFORM pg_temp.ok(v_rows >= 2, pg_catalog.format('3 fixture: the team release clears as %s rows', v_rows));
    SELECT id INTO v_last FROM finance.pending_releases WHERE escrow_id = v_t ORDER BY id DESC LIMIT 1;
    PERFORM pg_temp.age(v_t, ARRAY[v_last]);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.ok(pg_temp.rows_in(v_t, 'pending') = 1 AND pg_temp.deeds(v_t) = 0,
        '3 every row but one cleared: no request yet');
    PERFORM pg_temp.age(v_t);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.ok(pg_temp.deeds(v_t) = 1, '3 the last row clears: exactly one request for the escrow');
    PERFORM pg_temp.ok((SELECT assignor_team_id IS NOT NULL AND assignor_user_id IS NULL
                          FROM projects.ip_transfer_deeds WHERE escrow_id = v_t),
        '3 the team is the assignor');
END $$;
ROLLBACK TO s3;
-- #endregion

-- #region 4. A refunded ticket
SAVEPOINT s4;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
BEGIN
    PERFORM finance.fn_refund_ticket_escrow(pg_temp.s('a_ticket')::uuid);
    PERFORM pg_temp.sweep();
    PERFORM projects.fn_record_ip_transfer_request(v_a, 'escrow_refund', NULL);
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 0, '4 a refunded ticket records none');
END $$;
ROLLBACK TO s4;
-- #endregion

-- #region 5. A card dispute inside the clearing window (DB6): lost records none, won records one
SAVEPOINT s5;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
    v_amount bigint := pg_temp.s('a_amount')::bigint;
BEGIN
    PERFORM pg_temp.settled('lost', v_amount, ARRAY[v_a]);
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('a_ticket')::uuid);
    PERFORM pg_temp.ok(pg_temp.opened('lost', v_amount) ->> 'outcome' = 'applied', '5 fixture: dispute opened');
    PERFORM pg_temp.ok(pg_temp.rows_in(v_a, 'on_hold') >= 1, '5 fixture: the payee''s clearing rows are on hold');
    PERFORM pg_temp.age(v_a);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 0, '5 held: a sweep past the date records none');
    PERFORM pg_temp.ok(pg_temp.closed('lost', 'lost') ->> 'status' = 'lost', '5 fixture: the dispute is lost');
    PERFORM pg_temp.age(v_a);
    PERFORM pg_temp.sweep();
    PERFORM projects.fn_record_ip_transfer_request(v_a, 'escrow_release', NULL);
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 0, '5 lost: money that went back records none, ever');
END $$;
ROLLBACK TO s5;

SAVEPOINT s5b;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
    v_amount bigint := pg_temp.s('a_amount')::bigint;
BEGIN
    PERFORM pg_temp.settled('won', v_amount, ARRAY[v_a]);
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('a_ticket')::uuid);
    PERFORM pg_temp.opened('won', v_amount);
    PERFORM pg_temp.ok(pg_temp.closed('won', 'won') ->> 'status' = 'won', '5 fixture: the dispute is won');
    PERFORM pg_temp.ok(pg_temp.rows_in(v_a, 'on_hold') = 0 AND pg_temp.rows_in(v_a, 'pending') >= 1,
        '5 won: the rows are clearing again');
    PERFORM pg_temp.age(v_a);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 1, '5 won: the cleared escrow records one request');
END $$;
ROLLBACK TO s5b;
-- #endregion

-- #region 6. A Fair Exit, individual and team
SAVEPOINT s6;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
    v_t uuid := pg_temp.s('t')::uuid;
BEGIN
    PERFORM finance.fn_fair_exit_release(pg_temp.s('a_ticket')::uuid, 5000);
    PERFORM finance.fn_fair_exit_release(pg_temp.s('t_ticket')::uuid, 5000);
    PERFORM pg_temp.ok(pg_temp.rows_in(v_a, 'pending') >= 1 AND pg_temp.rows_in(v_t, 'pending') >= 1,
        '6 fixture: both Fair Exits left a part clearing');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM finance.pending_releases WHERE escrow_id = v_t AND reason = 'team_split'),
        '6 fixture: the team Fair Exit''s member rows carry team_split, as a full release''s do');
    PERFORM pg_temp.age(v_a);
    PERFORM pg_temp.age(v_t);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 0 AND pg_temp.deeds(v_t) = 0, '6 a Fair Exit records none, individual or team');
END $$;
ROLLBACK TO s6;
-- #endregion

-- #region 7. The zero-day window
SAVEPOINT s7;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
    v_t uuid := pg_temp.s('t')::uuid;
    v_claimed jsonb;
BEGIN
    UPDATE security.platform_params SET value = '0'::jsonb WHERE key = 'pending_release_days';
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('a_ticket')::uuid);
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM finance.pending_releases WHERE escrow_id = v_a),
        '7 fixture: a zero-day release credits at once and writes no clearing row');
    PERFORM pg_temp.ok(pg_temp.deeds(v_a) = 1
                       AND (SELECT pending_release_id IS NULL FROM projects.ip_transfer_deeds WHERE escrow_id = v_a),
        '7 the immediate credit records exactly one request');

    -- A Fair Exit settled through its contest window, as projects.fn_settle_fair_exit_windows does.
    INSERT INTO projects.fair_exit_windows (escrow_id, ticket_id, stage_id, exit_kind, chosen_tier, floor_tier,
        basis, tier, ends_at)
    VALUES (v_t, pg_temp.s('t_ticket')::uuid, pg_temp.s('t_stage')::uuid, 'ticket', 50, 50, 'elapsed_mid', 50,
        pg_catalog.now() + interval '48 hours');
    PERFORM finance.fn_fair_exit_release(pg_temp.s('t_ticket')::uuid, 5000);
    PERFORM pg_temp.ok(pg_temp.deeds(v_t) = 0, '7 a zero-day Fair Exit through its window records none');
END $$;
ROLLBACK TO s7;

SAVEPOINT s7b;
DO $$
DECLARE
    v_t uuid := pg_temp.s('t')::uuid;
    v_claimed jsonb;
BEGIN
    UPDATE security.platform_params SET value = '0'::jsonb WHERE key = 'pending_release_days';
    -- A split settled outside every marker the credit can see (no window, no ruling).
    PERFORM finance.fn_fair_exit_release(pg_temp.s('t_ticket')::uuid, 5000);
    v_claimed := projects.claim_ip_transfer_requests(50);
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v_claimed) f
                                    WHERE (f -> 'escrow' ->> 'id')::uuid = v_t),
        '7 the claim never hands out a split that settled at the zero-day credit');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM projects.ip_transfer_deeds WHERE escrow_id = v_t AND state <> 'withdrawn'),
        '7 any request it recorded is withdrawn, never issued');
END $$;
ROLLBACK TO s7b;
-- #endregion

-- #region 8–10. Claim, issue, read, check
SAVEPOINT s8;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
    v_claimed jsonb;
    v_facts jsonb;
    v_body jsonb;
    v_text text;
    v_out jsonb;
    d projects.ip_transfer_deeds;
    v_seen integer;
BEGIN
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('a_ticket')::uuid);
    PERFORM pg_temp.age(v_a);
    PERFORM pg_temp.sweep();

    -- (f): the effective setting, the stage's override over the project's mode.
    UPDATE projects.project_stages SET ip_ownership_override = 'shared_ownership' WHERE id = pg_temp.s('a_stage')::uuid;
    v_claimed := projects.claim_ip_transfer_requests(50);
    SELECT f INTO v_facts FROM pg_catalog.jsonb_array_elements(v_claimed) f WHERE (f -> 'escrow' ->> 'id')::uuid = v_a;
    PERFORM pg_temp.ok(v_facts IS NOT NULL AND (v_facts ->> 'attempt')::integer = 1, '8 the claim hands out the request');
    PERFORM pg_temp.ok(v_facts -> 'ip' ->> 'mode' = 'shared_ownership', '8 the stage''s override is the effective setting');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(v_facts -> 'files') = 1
                       AND (v_facts -> 'files' -> 0 ->> 'id')::uuid = pg_temp.s('file')::uuid
                       AND (v_facts -> 'files' -> 0 ->> 'stored')::boolean
                       AND v_facts -> 'files' -> 0 ? 'path',
        '8 the facts list the accepted submission''s stored file, with where its bytes are');
    PERFORM pg_temp.ok(v_facts -> 'deed' ->> 'version' = org.fn_current_legal_version('ip-transfer-deed')
                       AND v_facts -> 'assignor' ->> 'kind' = 'person' AND v_facts -> 'assignee' ->> 'kind' = 'business',
        '8 the deed version in effect and both parties');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(projects.claim_ip_transfer_requests(50)) = 0,
        '8 a leased request is not handed out twice');

    v_body := pg_temp.payload(v_facts, 'k-probe');
    v_body := pg_catalog.jsonb_set(v_body, '{slug}', pg_catalog.to_jsonb(
        (SELECT slug FROM projects.ip_transfer_deeds WHERE escrow_id = v_a)));
    v_text := v_body::text;
    SELECT * INTO d FROM projects.ip_transfer_deeds WHERE escrow_id = v_a;

    v_out := projects.issue_ip_transfer_deed(d.id, v_text, pg_catalog.repeat('0', 64), 'sig', 'k-probe', 'pk');
    PERFORM pg_temp.ok(v_out ->> 'reason' = 'hash_mismatch', '8 a wrong SHA-256 is refused');
    v_out := projects.issue_ip_transfer_deed(d.id,
        pg_catalog.jsonb_set(v_body, '{ip,mode}', '"exclusive_transfer"')::text,
        pg_temp.sha(pg_catalog.jsonb_set(v_body, '{ip,mode}', '"exclusive_transfer"')::text), 'sig', 'k-probe', 'pk');
    PERFORM pg_temp.ok(v_out ->> 'reason' = 'facts_changed', '8 a payload naming another IP setting is refused');
    v_out := projects.issue_ip_transfer_deed(d.id,
        (v_body #- '{files,0,sha256}')::text, pg_temp.sha((v_body #- '{files,0,sha256}')::text), 'sig', 'k-probe', 'pk');
    PERFORM pg_temp.ok(v_out ->> 'reason' = 'manifest_mismatch', '8 a stored file without its hash is refused');
    PERFORM pg_temp.ok((SELECT state FROM projects.ip_transfer_deeds WHERE id = d.id) = 'requested',
        '8 a refusal writes nothing');

    v_out := projects.issue_ip_transfer_deed(d.id, v_text, pg_temp.sha(v_text), 'sig', 'k-probe', 'pk');
    PERFORM pg_temp.ok((v_out ->> 'issued')::boolean, '8 the matching payload is issued');
    SELECT * INTO d FROM projects.ip_transfer_deeds WHERE id = d.id;
    PERFORM pg_temp.ok(d.state = 'issued' AND d.ip_mode = 'shared_ownership' AND d.payload_sha256 = pg_temp.sha(v_text)
                       AND d.payload_canonical = v_text AND d.key_id = 'k-probe'
                       AND d.document_version = org.fn_current_legal_version('ip-transfer-deed')
                       AND pg_catalog.jsonb_array_length(d.manifest) = 1,
        '8 the record holds the setting, the version, the manifest, the payload and its hash');
    PERFORM pg_temp.ok((projects.issue_ip_transfer_deed(d.id, v_text, pg_temp.sha(v_text), 'sig', 'k-probe', 'pk')
                        ->> 'reason') = 'not_requested',
        '8 a record is issued once');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM comms.notifications n WHERE n.type = 'ip_transfer.issued'
                                  AND n.entity_id = d.id AND n.user_id = pg_temp.s('payee')::uuid)
                       AND EXISTS (SELECT 1 FROM comms.notifications n WHERE n.type = 'ip_transfer.issued'
                                  AND n.entity_id = d.id AND n.user_id = pg_temp.s('payer_owner')::uuid),
        '8 both parties are told');

    UPDATE projects.project_stages SET ip_ownership_override = 'licensed_use' WHERE id = pg_temp.s('a_stage')::uuid;
    PERFORM pg_temp.ok((SELECT ip_mode FROM projects.ip_transfer_deeds WHERE id = d.id) = 'shared_ownership',
        '8 a later change of setting leaves the issued record as it was');
    BEGIN
        UPDATE projects.ip_transfer_deeds SET signature = 'forged' WHERE id = d.id;
        RAISE EXCEPTION 'PROBE FAIL: 8 an issued record was rewritten';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        PERFORM pg_temp.ok(true, '8 an issued record never changes');
    END;
    BEGIN
        DELETE FROM projects.ip_transfer_deeds WHERE id = d.id;
        RAISE EXCEPTION 'PROBE FAIL: 8 a record was deleted';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        PERFORM pg_temp.ok(true, '8 nothing is deleted');
    END;

    -- 9. Reads.
    PERFORM pg_temp.act(pg_temp.s('payee')::uuid);
    SELECT pg_catalog.count(*) INTO v_seen FROM projects.ip_transfer_deeds WHERE id = d.id;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_seen = 1, '9 the payee reads the issued record');
    PERFORM pg_temp.act(pg_temp.s('payer_owner')::uuid);
    SELECT pg_catalog.count(*) INTO v_seen FROM projects.ip_transfer_deeds WHERE id = d.id;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_seen = 1, '9 the paying business''s manager reads it');
    PERFORM pg_temp.act(pg_temp.s('stranger')::uuid);
    SELECT pg_catalog.count(*) INTO v_seen FROM projects.ip_transfer_deeds WHERE id = d.id;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_seen = 0, '9 a stranger reads none');
    UPDATE org.users_public SET dob = (pg_catalog.now() - interval '15 years')::date
     WHERE user_id = pg_temp.s('payee')::uuid;
    PERFORM pg_temp.act(pg_temp.s('payee')::uuid);
    SELECT pg_catalog.count(*) INTO v_seen FROM projects.ip_transfer_deeds WHERE id = d.id;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_seen = 0, '9 a 13–17 account reads none, its own included');

    -- 10. The public check.
    PERFORM pg_catalog.set_config('role', 'anon', true);
    v_out := projects.verify_ip_transfer_deed(d.slug, pg_catalog.upper(d.payload_sha256));
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((v_out ->> 'valid')::boolean AND v_out ? 'issuedAt'
                       AND (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v_out)) = 2,
        '10 the right slug and hash: valid, with its issue date and nothing else');
    PERFORM pg_temp.ok(NOT (projects.verify_ip_transfer_deed(d.slug, pg_temp.sha(v_text || ' ')) ->> 'valid')::boolean
                       AND NOT (projects.verify_ip_transfer_deed('ipt-2222222222', d.payload_sha256) ->> 'valid')::boolean,
        '10 an altered payload''s hash, or another slug: not valid');
    PERFORM pg_temp.ok(projects.list_ip_deed_keys() @> '[{"keyId": "k-probe", "publicKey": "pk"}]'::jsonb,
        '10 the key list names the key the record was signed with');
END $$;
ROLLBACK TO s8;

SAVEPOINT s9;
DO $$
DECLARE
    v_a uuid := pg_temp.s('a')::uuid;
    v_seen integer;
BEGIN
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('a_ticket')::uuid);
    PERFORM pg_temp.age(v_a);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.act(pg_temp.s('payee')::uuid);
    SELECT pg_catalog.count(*) INTO v_seen FROM projects.ip_transfer_deeds WHERE escrow_id = v_a;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_seen = 0, '9 a request still being issued is read by nobody, its payee included');
END $$;
ROLLBACK TO s9;
-- #endregion

ROLLBACK;
