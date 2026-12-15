-- =============================================================================================
-- Probe: a paid consultation is paid at request and held on the host's hidden Consultations
-- engagement (SCHEDULING audit S-02, §12.1.4; Decision #343, ruling C1, Option C; SCH-WP6).
--
--   0. Reproduced: before the CHECK, nothing stopped a paid call sitting `confirmed` with no money
--      behind it. ck_call_paid_has_sitting now refuses one.
--   1. A paid request through finance.place_wallet_order (a `discovery_call` line) holds exactly ONE
--      escrow, on a one-seat cohort of the host's Consultations engagement (`session_kind =
--      'consultation'`), with ONE sitting the call points at (`session_event_id`, `escrow_id`) and
--      a calendar mirror the call names (`event_id`); the wallet pays exactly the rule's fee and the
--      buyer's 3.5% service fee on it (Decision #764), held with it.
--   2. A second request reuses the ONE engagement (fn_consultation_engagement_for, under an advisory
--      lock per schedule, so two concurrent first requests mint one).
--   3. The host's decline refunds in full, service fee included, and cancels the sitting and its mirror.
--   4. Expiry (fn_expire_discovery_calls) refunds the same and cancels the sitting.
--   5. A confirmed call releases through the session sweep 24 h after its tracked sitting, and the
--      call follows its sitting to `completed`.
--  5b. An agreed call cancelled — by the host, or by the buyer in the late-booking grace — ends
--      through the session's own cancel rule: refunded in full, seat, sitting and mirror cancelled.
--      Every refund (3, 4, 5b) is recorded on the call's order line.
--  5c. A host who never joins the tracked room: the sweep refunds the hold and the call follows its
--      sitting to `no_show`, naming the host.
--  5d. The buyer's no-show report on the call opens the sitting's claim (claim_session_no_show),
--      which the room's record refunds; the call follows its sitting to `no_show`.
--   6. A host who is not payout-ready cannot switch paid calls on (PK403).
--   7. The engagement appears in neither party's project list (read as each, under RLS).
--   8. A direct request_discovery_call('paid') is still refused (`paid_unavailable`).
--   9. scheduling.get_paid_call_quote, read as a guest: the slot's own price and length for a payable
--      host; offered but not payable once that host's payout set-up lapses.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/paid_consultation.sql
--
-- A clean run prints only PASS notices; any failure raises `FAIL …` and aborts. Fixtures come from
-- the seed: a public personal schedule whose host offers paid calls and is payout-ready, a buyer with
-- a wallet in the fee's currency, and the first slots its request gate accepts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

-- #region 0. Fixtures (as postgres)
-- The first `n`-th start after p_after, on a half hour, that the request gate accepts for this requester.
CREATE FUNCTION pg_temp.open_slot(p_schedule uuid, p_requester uuid, p_mins integer, p_skip integer)
RETURNS timestamptz LANGUAGE plpgsql AS $$
DECLARE
    t timestamptz := date_trunc('hour', now()) + interval '2 days';
    seen integer := 0;
BEGIN
    FOR i IN 1 .. 3000 LOOP
        IF scheduling.fn_call_request_refusal(p_schedule, p_requester, 'paid', t, t + make_interval(mins => p_mins)) IS NULL
           AND (SELECT f.fee_amount_minor FROM scheduling.fn_resolved_slot_fee(p_schedule, t) f) > 0 THEN
            IF seen = p_skip THEN
                RETURN t;
            END IF;
            seen := seen + 1;
            t := t + make_interval(mins => p_mins) + interval '2 hours';
        END IF;
        t := t + interval '30 minutes';
    END LOOP;
    RAISE EXCEPTION 'FAIL no fixture: no open paid slot on schedule %', p_schedule;
END $$;

-- The buyer's service fee on a call: 3.5% of its price, truncated, up to the cap in its currency.
CREATE FUNCTION pg_temp.service_fee(p_price bigint, p_currency text) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
    SELECT LEAST(p_price * 350 / 10000,
                 CASE upper(p_currency) WHEN 'GBP' THEN 5000 WHEN 'USD' THEN 6400 WHEN 'EUR' THEN 5900 WHEN 'CAD' THEN 8700 END);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.service_fee(bigint, text) TO authenticated;

-- A basket line for one paid call, in the buyer's basket, on the host's first platform (the one the
-- booking service names when the buyer picks none). Returns the line.
CREATE FUNCTION pg_temp.call_line(p_basket uuid, p_schedule uuid, p_at timestamptz)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_line uuid; v_fee bigint; v_cur text; v_platform text;
BEGIN
    SELECT f.fee_amount_minor, f.fee_currency INTO v_fee, v_cur FROM scheduling.fn_resolved_slot_fee(p_schedule, p_at) f;
    SELECT provider_slug::text INTO v_platform FROM scheduling.call_platforms
     WHERE schedule_id = p_schedule ORDER BY position LIMIT 1;
    INSERT INTO finance.basket_items (basket_id, item_type, item_id, title, unit_price_minor, currency, scheduled_at, timezone, metadata)
    VALUES (p_basket, 'discovery_call', p_schedule, 'Probe paid consultation', v_fee, v_cur, p_at, 'UTC',
            jsonb_strip_nulls(jsonb_build_object('agenda', 'Probe: scope a build', 'providerSlug', v_platform)))
    RETURNING id INTO v_line;
    RETURN v_line;
END $$;

DO $$
DECLARE
    v_schedule uuid; v_host uuid; v_mins integer; v_cur text; v_fee bigint;
    v_buyer uuid; v_wtype text; v_bal bigint; v_basket uuid;
    v_t1 timestamptz; v_t2 timestamptz; v_t3 timestamptz; v_t4 timestamptz; v_t5 timestamptz; v_t6 timestamptz; v_t7 timestamptz;
BEGIN
    SELECT s.id, s.owner_id, cs.paid_duration_minutes INTO v_schedule, v_host, v_mins
      FROM scheduling.schedules s
      JOIN scheduling.call_settings cs ON cs.schedule_id = s.id
     WHERE s.owner_type = 'user' AND cs.paid_enabled AND cs.accepts_calls
       AND scheduling.fn_schedule_is_public(s.id) AND finance.fn_freelancer_payout_ready(s.owner_id)
     ORDER BY s.id LIMIT 1;
    IF v_schedule IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a public personal schedule offering paid calls with a payout-ready host';
    END IF;
    -- Every slot answers to the rule it starts in; the probe pays the schedule's own default.
    SELECT upper(fee_currency) INTO v_cur FROM scheduling.call_settings WHERE schedule_id = v_schedule;
    -- The seed's wallets are all in one currency, and a paid call is priced in its host's (no
    -- conversion, #337 M5), so the buyer — any adult person but the host — is given a wallet in the
    -- call's currency and topped up through the ledger, as a card top-up would.
    SELECT w.owner_id, w.owner_type INTO v_buyer, v_wtype
      FROM finance.wallets w
     WHERE w.owner_type IN ('user', 'freelancer') AND w.owner_id <> v_host
       AND NOT org.fn_is_minor(w.owner_id)
     ORDER BY w.owner_id LIMIT 1;
    IF v_buyer IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need an adult buyer with a personal wallet';
    END IF;
    PERFORM finance.fn_ensure_wallet(v_wtype, v_buyer, v_cur);
    PERFORM finance.fn_wallet_credit(v_buyer, v_wtype, v_cur, 100000, 'topup', NULL, NULL);
    SELECT w.balance_cents INTO v_bal FROM finance.wallets w
     WHERE w.owner_id = v_buyer AND w.owner_type = v_wtype AND w.currency = v_cur;
    v_t1 := pg_temp.open_slot(v_schedule, v_buyer, v_mins, 0);
    v_t2 := pg_temp.open_slot(v_schedule, v_buyer, v_mins, 1);
    v_t3 := pg_temp.open_slot(v_schedule, v_buyer, v_mins, 2);
    v_t4 := pg_temp.open_slot(v_schedule, v_buyer, v_mins, 3);
    v_t5 := pg_temp.open_slot(v_schedule, v_buyer, v_mins, 4);
    v_t6 := pg_temp.open_slot(v_schedule, v_buyer, v_mins, 5);
    v_t7 := pg_temp.open_slot(v_schedule, v_buyer, v_mins, 6);
    SELECT f.fee_amount_minor INTO v_fee FROM scheduling.fn_resolved_slot_fee(v_schedule, v_t1) f;

    INSERT INTO finance.baskets (owner_type, owner_id, name) VALUES (v_wtype, v_buyer, 'Probe calls')
    RETURNING id INTO v_basket;

    PERFORM set_config('probe.schedule', v_schedule::text, true);
    PERFORM set_config('probe.host', v_host::text, true);
    PERFORM set_config('probe.buyer', v_buyer::text, true);
    PERFORM set_config('probe.wtype', v_wtype, true);
    PERFORM set_config('probe.cur', v_cur, true);
    PERFORM set_config('probe.bal0', v_bal::text, true);
    PERFORM set_config('probe.basket', v_basket::text, true);
    PERFORM set_config('probe.mins', v_mins::text, true);
    PERFORM set_config('probe.li1', pg_temp.call_line(v_basket, v_schedule, v_t1)::text, true);
    PERFORM set_config('probe.li2', pg_temp.call_line(v_basket, v_schedule, v_t2)::text, true);
    PERFORM set_config('probe.li3', pg_temp.call_line(v_basket, v_schedule, v_t3)::text, true);
    PERFORM set_config('probe.li4', pg_temp.call_line(v_basket, v_schedule, v_t4)::text, true);
    PERFORM set_config('probe.li5', pg_temp.call_line(v_basket, v_schedule, v_t5)::text, true);
    PERFORM set_config('probe.li6', pg_temp.call_line(v_basket, v_schedule, v_t6)::text, true);
    PERFORM set_config('probe.li7', pg_temp.call_line(v_basket, v_schedule, v_t7)::text, true);
END $$;

-- 0. Reproduced: a paid call with nothing held is refused at the table.
DO $$
BEGIN
    BEGIN
        INSERT INTO scheduling.discovery_calls (host_schedule_id, host_user_id, requester_user_id, call_type, status,
            proposed_start, proposed_end, confirmed_start, confirmed_end, fee_amount_minor, fee_currency)
        VALUES (current_setting('probe.schedule')::uuid, current_setting('probe.host')::uuid,
                current_setting('probe.buyer')::uuid, 'paid', 'confirmed', now() + interval '9 days',
                now() + interval '9 days 45 minutes', now() + interval '9 days', now() + interval '9 days 45 minutes',
                5000, current_setting('probe.cur'));
        RAISE EXCEPTION 'FAIL 0: a confirmed paid call with no money behind it was stored';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS 0: a paid call with nothing held is refused (ck_call_paid_has_sitting) [%]', SQLERRM;
    END;
END $$;
-- #endregion

-- #region 1–2. Pay for three calls, as the buyer
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.buyer'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    li text;
    v_fee bigint;
BEGIN
    FOREACH li IN ARRAY ARRAY[current_setting('probe.li1'), current_setting('probe.li2'), current_setting('probe.li3'),
                              current_setting('probe.li4'), current_setting('probe.li5'), current_setting('probe.li6'),
                              current_setting('probe.li7')] LOOP
        SELECT unit_price_minor INTO v_fee FROM finance.basket_items WHERE id = li::uuid;
        PERFORM finance.place_wallet_order(
            current_setting('probe.basket')::uuid, ARRAY[li::uuid], current_setting('probe.cur'),
            jsonb_build_object(li, v_fee), NULL, 'probe-call-' || li,
            v_fee + pg_temp.service_fee(v_fee, current_setting('probe.cur')));
    END LOOP;
END $$;

-- 8. The request door still refuses a paid call.
DO $$
BEGIN
    BEGIN
        PERFORM scheduling.request_discovery_call(current_setting('probe.schedule')::uuid, 'paid',
            now() + interval '20 days', now() + interval '20 days 45 minutes');
        RAISE EXCEPTION 'FAIL 8: request_discovery_call booked a paid call';
    EXCEPTION WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%paid_unavailable%' THEN RAISE; END IF;
        RAISE NOTICE 'PASS 8: a direct paid request is still refused [%]', SQLERRM;
    END;
END $$;

-- 7. Neither party lists the engagement (the buyer's half).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM projects.projects WHERE session_kind = 'consultation') THEN
        RAISE EXCEPTION 'FAIL 7: the buyer can read the host''s Consultations engagement';
    END IF;
    RAISE NOTICE 'PASS 7: the buyer reads no consultation engagement';
END $$;
RESET ROLE;

DO $$
DECLARE
    v_bal bigint;
    v_fees bigint;
    r record;
    v_projects integer;
BEGIN
    SELECT COALESCE(sum(unit_price_minor + pg_temp.service_fee(unit_price_minor, currency)), 0) INTO v_fees FROM finance.basket_items
     WHERE id IN (current_setting('probe.li1')::uuid, current_setting('probe.li2')::uuid, current_setting('probe.li3')::uuid,
                  current_setting('probe.li4')::uuid, current_setting('probe.li5')::uuid, current_setting('probe.li6')::uuid,
                  current_setting('probe.li7')::uuid);
    SELECT balance_cents INTO v_bal FROM finance.wallets
     WHERE owner_id = current_setting('probe.buyer')::uuid AND owner_type = current_setting('probe.wtype')
       AND currency = current_setting('probe.cur');
    IF v_bal <> current_setting('probe.bal0')::bigint - v_fees THEN
        RAISE EXCEPTION 'FAIL 1: the wallet paid % (expected the seven fees and the service fee on each, %)', current_setting('probe.bal0')::bigint - v_bal, v_fees;
    END IF;

    FOR r IN
        SELECT c.*, se.start_time, se.cohort_id, p.session_kind, p.owner_user_id, p.id AS project_id,
               (SELECT count(*) FROM finance.escrows e WHERE e.cohort_membership_id = cm.id) AS escrows,
               (SELECT e.status FROM finance.escrows e WHERE e.id = c.escrow_id) AS escrow_status,
               (SELECT e.amount_cents = c.fee_amount_minor
                       AND e.client_fee_cents = pg_temp.service_fee(c.fee_amount_minor, c.fee_currency)
                  FROM finance.escrows e WHERE e.id = c.escrow_id) AS hold_ok,
               (SELECT e.session_event_id FROM finance.escrows e WHERE e.id = c.escrow_id) AS escrow_sitting,
               ev.source_session_event_id AS mirror_sitting
          FROM scheduling.discovery_calls c
          JOIN projects.session_events se ON se.id = c.session_event_id
          JOIN projects.cohorts co ON co.id = se.cohort_id
          JOIN projects.cohort_memberships cm ON cm.cohort_id = co.id
          JOIN projects.projects p ON p.id = co.project_id
          LEFT JOIN scheduling.events ev ON ev.id = c.event_id
         WHERE c.requester_user_id = current_setting('probe.buyer')::uuid
           AND c.host_schedule_id = current_setting('probe.schedule')::uuid
           AND c.call_type = 'paid'
    LOOP
        IF r.session_kind <> 'consultation' OR r.owner_user_id <> current_setting('probe.host')::uuid
           OR r.escrows <> 1 OR r.escrow_status <> 'held' OR r.hold_ok IS NOT TRUE OR r.escrow_sitting <> r.session_event_id
           OR r.mirror_sitting IS DISTINCT FROM r.session_event_id OR r.status <> 'proposed'
           OR r.start_time <> r.proposed_start THEN
            RAISE EXCEPTION 'FAIL 1: a paid call is not one held escrow on one consultation sitting: %', row_to_json(r);
        END IF;
    END LOOP;
    SELECT count(DISTINCT p.id) INTO v_projects
      FROM scheduling.discovery_calls c
      JOIN projects.session_events se ON se.id = c.session_event_id
      JOIN projects.cohorts co ON co.id = se.cohort_id
      JOIN projects.projects p ON p.id = co.project_id
     WHERE c.host_schedule_id = current_setting('probe.schedule')::uuid AND c.call_type = 'paid';
    IF v_projects <> 1 OR (SELECT count(*) FROM scheduling.discovery_calls
                             WHERE requester_user_id = current_setting('probe.buyer')::uuid AND call_type = 'paid'
                               AND host_schedule_id = current_setting('probe.schedule')::uuid) <> 7 THEN
        RAISE EXCEPTION 'FAIL 2: seven paid calls did not share the host''s one engagement (% engagements)', v_projects;
    END IF;
    IF pg_get_functiondef('projects.fn_consultation_engagement_for(uuid, text)'::regprocedure)
       NOT LIKE '%pg_advisory_xact_lock%consultation-engagement:%' THEN
        RAISE EXCEPTION 'FAIL 2: the engagement is not minted under a per-schedule advisory lock';
    END IF;
    RAISE NOTICE 'PASS 1: each paid request holds exactly one escrow on one sitting of the host''s Consultations engagement, and the wallet paid each fee with its service fee';
    RAISE NOTICE 'PASS 2: the requests share ONE engagement, minted under a per-schedule advisory lock';

    SELECT c.id INTO r FROM scheduling.discovery_calls c WHERE c.requester_user_id = current_setting('probe.buyer')::uuid
       AND c.call_type = 'paid' AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start LIMIT 1;
    PERFORM set_config('probe.c1', (SELECT c.id::text FROM scheduling.discovery_calls c
        WHERE c.requester_user_id = current_setting('probe.buyer')::uuid AND c.call_type = 'paid'
          AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start LIMIT 1), true);
    PERFORM set_config('probe.c2', (SELECT c.id::text FROM scheduling.discovery_calls c
        WHERE c.requester_user_id = current_setting('probe.buyer')::uuid AND c.call_type = 'paid'
          AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start OFFSET 1 LIMIT 1), true);
    PERFORM set_config('probe.c3', (SELECT c.id::text FROM scheduling.discovery_calls c
        WHERE c.requester_user_id = current_setting('probe.buyer')::uuid AND c.call_type = 'paid'
          AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start OFFSET 2 LIMIT 1), true);
    PERFORM set_config('probe.c4', (SELECT c.id::text FROM scheduling.discovery_calls c
        WHERE c.requester_user_id = current_setting('probe.buyer')::uuid AND c.call_type = 'paid'
          AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start OFFSET 3 LIMIT 1), true);
    PERFORM set_config('probe.c5', (SELECT c.id::text FROM scheduling.discovery_calls c
        WHERE c.requester_user_id = current_setting('probe.buyer')::uuid AND c.call_type = 'paid'
          AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start OFFSET 4 LIMIT 1), true);
    PERFORM set_config('probe.c6', (SELECT c.id::text FROM scheduling.discovery_calls c
        WHERE c.requester_user_id = current_setting('probe.buyer')::uuid AND c.call_type = 'paid'
          AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start OFFSET 5 LIMIT 1), true);
    PERFORM set_config('probe.c7', (SELECT c.id::text FROM scheduling.discovery_calls c
        WHERE c.requester_user_id = current_setting('probe.buyer')::uuid AND c.call_type = 'paid'
          AND c.host_schedule_id = current_setting('probe.schedule')::uuid ORDER BY c.proposed_start OFFSET 6 LIMIT 1), true);
END $$;
-- #endregion

-- #region 3. The host declines call 1; 7. the host lists no consultation either
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.host'), 'role', 'authenticated')::text, true);
SELECT scheduling.decline_discovery_call(current_setting('probe.c1')::uuid, 'Probe: not this week');
-- And confirms call 3.
SELECT scheduling.confirm_discovery_call(current_setting('probe.c3')::uuid);
SELECT scheduling.confirm_discovery_call(current_setting('probe.c4')::uuid);
SELECT scheduling.confirm_discovery_call(current_setting('probe.c5')::uuid);
SELECT scheduling.confirm_discovery_call(current_setting('probe.c6')::uuid);
SELECT scheduling.confirm_discovery_call(current_setting('probe.c7')::uuid);
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM projects.projects WHERE session_kind = 'consultation') THEN
        RAISE EXCEPTION 'FAIL 7: the host can read their own Consultations engagement as a project';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.projects WHERE owner_user_id = auth.uid()) THEN
        RAISE NOTICE 'note 7: the host owns no other project to contrast with';
    END IF;
    RAISE NOTICE 'PASS 7: the host reads no consultation engagement either';
END $$;
RESET ROLE;

DO $$
DECLARE r record;
BEGIN
    SELECT c.status, c.refund_amount_minor, c.fee_amount_minor, c.fee_currency, e.status AS escrow_status, se.status AS sitting_status,
           ev.status AS mirror_status
      INTO r
      FROM scheduling.discovery_calls c
      JOIN finance.escrows e ON e.id = c.escrow_id
      JOIN projects.session_events se ON se.id = c.session_event_id
      JOIN scheduling.events ev ON ev.id = c.event_id
     WHERE c.id = current_setting('probe.c1')::uuid;
    IF r.status <> 'declined' OR r.escrow_status <> 'refunded'
       OR r.refund_amount_minor <> r.fee_amount_minor + pg_temp.service_fee(r.fee_amount_minor, r.fee_currency)
       OR r.sitting_status <> 'cancelled_by_freelancer' OR r.mirror_status <> 'cancelled' THEN
        RAISE EXCEPTION 'FAIL 3: a declined paid call did not refund in full and cancel its sitting: %', row_to_json(r);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.order_lines l
                    JOIN projects.cohort_memberships cm ON cm.order_line_id = l.id
                    JOIN projects.session_events se ON se.cohort_id = cm.cohort_id
                    JOIN scheduling.discovery_calls c ON c.session_event_id = se.id
                   WHERE c.id = current_setting('probe.c1')::uuid AND l.item_type = 'discovery_call'
                     AND l.refunded_minor = c.fee_amount_minor + pg_temp.service_fee(c.fee_amount_minor, c.fee_currency)
                     AND l.status = 'cancelled') THEN
        RAISE EXCEPTION 'FAIL 3: the call''s order line does not record the full refund';
    END IF;
    RAISE NOTICE 'PASS 3: a decline refunds the hold in full, records it on the order line, and cancels the sitting and its calendar entry';

    SELECT c.status, ev.status AS mirror_status, ev.starts_at, c.confirmed_start INTO r
      FROM scheduling.discovery_calls c JOIN scheduling.events ev ON ev.id = c.event_id
     WHERE c.id = current_setting('probe.c3')::uuid;
    IF r.status <> 'confirmed' OR r.mirror_status <> 'confirmed' OR r.starts_at <> r.confirmed_start THEN
        RAISE EXCEPTION 'FAIL 5: a confirmed paid call did not confirm its sitting''s mirror: %', row_to_json(r);
    END IF;
END $$;
-- #endregion

-- #region 4. Call 2 expires unanswered
UPDATE scheduling.discovery_calls SET proposed_at = now() - interval '73 hours'
 WHERE id = current_setting('probe.c2')::uuid;
SELECT scheduling.fn_expire_discovery_calls();
DO $$
DECLARE r record;
BEGIN
    SELECT c.status, e.status AS escrow_status, se.status AS sitting_status INTO r
      FROM scheduling.discovery_calls c
      JOIN finance.escrows e ON e.id = c.escrow_id
      JOIN projects.session_events se ON se.id = c.session_event_id
     WHERE c.id = current_setting('probe.c2')::uuid;
    IF r.status <> 'expired' OR r.escrow_status <> 'refunded' OR r.sitting_status <> 'cancelled_by_freelancer' THEN
        RAISE EXCEPTION 'FAIL 4: an expired paid call did not refund and cancel its sitting: %', row_to_json(r);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.order_lines l
                    JOIN projects.cohort_memberships cm ON cm.order_line_id = l.id
                    JOIN projects.session_events se ON se.cohort_id = cm.cohort_id
                    JOIN scheduling.discovery_calls c ON c.session_event_id = se.id
                   WHERE c.id = current_setting('probe.c2')::uuid AND l.item_type = 'discovery_call'
                     AND l.refunded_minor = c.fee_amount_minor + pg_temp.service_fee(c.fee_amount_minor, c.fee_currency)
                     AND l.status = 'cancelled') THEN
        RAISE EXCEPTION 'FAIL 4: the call''s order line does not record the full refund';
    END IF;
    RAISE NOTICE 'PASS 4: expiry refunds the hold in full, records it on the order line, and cancels the sitting';
END $$;
-- #endregion

-- #region 5. Call 3 happens, and releases 24 h after its tracked sitting
DO $$
DECLARE
    v_sitting uuid;
    v_mins integer := current_setting('probe.mins')::integer;
    r record;
BEGIN
    SELECT session_event_id INTO v_sitting FROM scheduling.discovery_calls WHERE id = current_setting('probe.c3')::uuid;
    -- The clock cannot move, so the sitting is moved back: it ended 25 hours ago.
    UPDATE projects.session_events
       SET start_time = now() - interval '25 hours' - make_interval(mins => v_mins), end_time = now() - interval '25 hours'
     WHERE id = v_sitting;
    INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
    SELECT se.id, u, se.start_time, 'confirmed'
      FROM projects.session_events se
     CROSS JOIN unnest(ARRAY[current_setting('probe.host')::uuid, current_setting('probe.buyer')::uuid]) AS u
     WHERE se.id = v_sitting;
    PERFORM finance.auto_release_session_escrow(now());

    SELECT c.status, e.status AS escrow_status, se.status AS sitting_status,
           e.client_fee_cents > 0 AND e.client_fee_earned_cents = e.client_fee_cents AND e.platform_fee_cents > 0 AS fees_earned
      INTO r
      FROM scheduling.discovery_calls c
      JOIN finance.escrows e ON e.id = c.escrow_id
      JOIN projects.session_events se ON se.id = c.session_event_id
     WHERE c.id = current_setting('probe.c3')::uuid;
    IF r.escrow_status <> 'released' OR r.fees_earned IS NOT TRUE OR r.sitting_status <> 'completed' OR r.status <> 'completed' THEN
        RAISE EXCEPTION 'FAIL 5: a confirmed paid call did not release through the sweep after its tracked sitting: %', row_to_json(r);
    END IF;
    RAISE NOTICE 'PASS 5: a confirmed paid call releases through the session sweep 24 h after its tracked sitting, and the call completes with it';
END $$;
-- #endregion

-- #region 5b. Agreed calls cancelled: call 4 by the host, call 5 by the buyer (inside the late-booking
-- grace, weeks ahead): each ends through the session's own cancel rule, which refunds both in full.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.host'), 'role', 'authenticated')::text, true);
SELECT scheduling.cancel_discovery_call(current_setting('probe.c4')::uuid, 'Probe: the host cannot make it');
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.buyer'), 'role', 'authenticated')::text, true);
SELECT scheduling.cancel_discovery_call(current_setting('probe.c5')::uuid, 'Probe: the buyer changed plans');
RESET ROLE;
DO $$
DECLARE r record;
BEGIN
    FOR r IN
        SELECT c.id, c.status, c.cancelled_by, c.fee_amount_minor, c.fee_currency, e.status AS escrow_status,
               se.status AS sitting_status, ev.status AS mirror_status, cm.status AS seat_status,
               (SELECT COALESCE(sum(t.amount_cents), 0) FROM finance.transactions t
                 WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.reason = 'escrow_refund' AND t.direction = 'credit') AS refunded,
               (SELECT COALESCE(sum(t.amount_cents), 0) FROM finance.transactions t
                 WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.reason = 'service_fee_refund' AND t.direction = 'credit') AS service_fee_back
          FROM scheduling.discovery_calls c
          JOIN finance.escrows e ON e.id = c.escrow_id
          JOIN projects.session_events se ON se.id = c.session_event_id
          JOIN projects.cohort_memberships cm ON cm.cohort_id = se.cohort_id
          JOIN scheduling.events ev ON ev.id = c.event_id
         WHERE c.id IN (current_setting('probe.c4')::uuid, current_setting('probe.c5')::uuid)
    LOOP
        IF r.status <> 'cancelled' OR r.escrow_status <> 'refunded' OR r.refunded <> r.fee_amount_minor
           OR r.service_fee_back <> pg_temp.service_fee(r.fee_amount_minor, r.fee_currency)
           OR r.seat_status <> 'cancelled' OR r.mirror_status <> 'cancelled'
           OR r.sitting_status NOT IN ('cancelled_by_freelancer', 'cancelled_by_client')
           OR r.cancelled_by::text <> (CASE WHEN r.id = current_setting('probe.c4')::uuid THEN 'host' ELSE 'requester' END) THEN
            RAISE EXCEPTION 'FAIL 5b: an agreed paid call cancelled did not end through the session rule: %', row_to_json(r);
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM finance.order_lines l
                    JOIN projects.cohort_memberships cm ON cm.order_line_id = l.id
                    JOIN projects.session_events se ON se.cohort_id = cm.cohort_id
                    JOIN scheduling.discovery_calls c ON c.session_event_id = se.id
                   WHERE c.id = current_setting('probe.c4')::uuid AND l.item_type = 'discovery_call'
                     AND l.refunded_minor = c.fee_amount_minor + pg_temp.service_fee(c.fee_amount_minor, c.fee_currency)
                     AND l.status = 'cancelled') THEN
        RAISE EXCEPTION 'FAIL 5b: the call''s order line does not record the full refund';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.order_lines l
                    JOIN projects.cohort_memberships cm ON cm.order_line_id = l.id
                    JOIN projects.session_events se ON se.cohort_id = cm.cohort_id
                    JOIN scheduling.discovery_calls c ON c.session_event_id = se.id
                   WHERE c.id = current_setting('probe.c5')::uuid AND l.item_type = 'discovery_call'
                     AND l.refunded_minor = c.fee_amount_minor + pg_temp.service_fee(c.fee_amount_minor, c.fee_currency)
                     AND l.status = 'cancelled') THEN
        RAISE EXCEPTION 'FAIL 5b: the call''s order line does not record the full refund';
    END IF;
    RAISE NOTICE 'PASS 5b: an agreed paid call cancelled by the host, or by the buyer in the grace, refunds in full through the session''s cancel rule';
END $$;
-- #endregion

-- #region 5c. Call 6: the host never joins its tracked room — the sweep refunds the hold, and the call
-- follows its sitting to `no_show`, naming the host (projects.fn_session_presence, the sweep's own rule).
DO $$
DECLARE
    v_sitting uuid;
    v_mins integer := current_setting('probe.mins')::integer;
    r record;
BEGIN
    SELECT session_event_id INTO v_sitting FROM scheduling.discovery_calls WHERE id = current_setting('probe.c6')::uuid;
    UPDATE projects.session_events
       SET start_time = now() - interval '2 hours' - make_interval(mins => v_mins), end_time = now() - interval '2 hours',
           meeting_provider = 'zoom', provider_meeting_id = 'probe-meeting-c6'
     WHERE id = v_sitting;
    INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
    SELECT se.id, current_setting('probe.buyer')::uuid, se.start_time + interval '1 minute', 'webhook'
      FROM projects.session_events se WHERE se.id = v_sitting;
    PERFORM finance.auto_release_session_escrow(now());

    SELECT c.status, c.no_show_party, e.status AS escrow_status, se.status AS sitting_status INTO r
      FROM scheduling.discovery_calls c
      JOIN finance.escrows e ON e.id = c.escrow_id
      JOIN projects.session_events se ON se.id = c.session_event_id
     WHERE c.id = current_setting('probe.c6')::uuid;
    IF r.status <> 'no_show' OR r.no_show_party IS DISTINCT FROM 'host' OR r.escrow_status <> 'refunded'
       OR r.sitting_status <> 'completed' THEN
        RAISE EXCEPTION 'FAIL 5c: a host no-show on a paid call did not refund and mark the call: %', row_to_json(r);
    END IF;
    RAISE NOTICE 'PASS 5c: a host who never joins the tracked room is refunded by the sweep, and the call follows its sitting to no_show (host)';
END $$;
-- #endregion

-- #region 5d. Call 7: the buyer reports the host missing from the call — the report opens the sitting's
-- no-show claim (projects.claim_session_no_show), which the room's record decides at once: refunded.
-- The call follows its sitting to `no_show` when the sweep ends it.
DO $$
DECLARE
    v_sitting uuid;
    v_mins integer := current_setting('probe.mins')::integer;
BEGIN
    SELECT session_event_id INTO v_sitting FROM scheduling.discovery_calls WHERE id = current_setting('probe.c7')::uuid;
    UPDATE projects.session_events
       SET start_time = now() - interval '3 hours' - make_interval(mins => v_mins), end_time = now() - interval '3 hours',
           meeting_provider = 'zoom', provider_meeting_id = 'probe-meeting-c7'
     WHERE id = v_sitting;
    INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
    SELECT se.id, current_setting('probe.buyer')::uuid, se.start_time + interval '1 minute', 'webhook'
      FROM projects.session_events se WHERE se.id = v_sitting;
    PERFORM set_config('probe.s7', v_sitting::text, true);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.buyer'), 'role', 'authenticated')::text, true);
SELECT scheduling.mark_call_no_show(current_setting('probe.c7')::uuid, 'host');
RESET ROLE;
DO $$
DECLARE r record;
BEGIN
    PERFORM finance.auto_release_session_escrow(now());
    SELECT c.status, c.no_show_party, e.status AS escrow_status,
           (SELECT d.status FROM finance.disputes d WHERE d.escrow_id = e.id
             AND d.session_event_id = current_setting('probe.s7')::uuid ORDER BY d.created_at DESC LIMIT 1) AS dispute_status
      INTO r
      FROM scheduling.discovery_calls c JOIN finance.escrows e ON e.id = c.escrow_id
     WHERE c.id = current_setting('probe.c7')::uuid;
    IF r.dispute_status IS NULL OR r.escrow_status <> 'refunded' OR r.status <> 'no_show'
       OR r.no_show_party IS DISTINCT FROM 'host' THEN
        RAISE EXCEPTION 'FAIL 5d: the buyer''s report did not open the sitting''s claim and refund: %', row_to_json(r);
    END IF;
    RAISE NOTICE 'PASS 5d: the buyer''s no-show report opens the sitting''s claim, the room''s record refunds it, and the call follows to no_show';
END $$;
-- #endregion

-- #region 6. A host who is not payout-ready cannot switch paid calls on
DO $$
DECLARE v_schedule uuid; v_owner uuid;
BEGIN
    SELECT s.id, s.owner_id INTO v_schedule, v_owner
      FROM scheduling.schedules s
      JOIN scheduling.call_settings cs ON cs.schedule_id = s.id
     WHERE s.owner_type = 'user' AND NOT cs.paid_enabled AND NOT finance.fn_freelancer_payout_ready(s.owner_id)
     ORDER BY s.id LIMIT 1;
    IF v_schedule IS NULL THEN
        RAISE NOTICE 'SKIP 6: no seeded host who is not payout-ready has paid calls off';
        RETURN;
    END IF;
    PERFORM set_config('probe.unready_schedule', v_schedule::text, true);
    PERFORM set_config('probe.unready', v_owner::text, true);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', COALESCE(NULLIF(current_setting('probe.unready', true), ''), current_setting('probe.buyer')), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    IF COALESCE(current_setting('probe.unready_schedule', true), '') = '' THEN RETURN; END IF;
    BEGIN
        UPDATE scheduling.call_settings SET paid_enabled = true, fee_amount_minor = 5000, fee_currency = 'GBP'
         WHERE schedule_id = current_setting('probe.unready_schedule')::uuid;
        RAISE EXCEPTION 'FAIL 6: a host who is not payout-ready switched paid calls on';
    EXCEPTION WHEN SQLSTATE 'PK403' THEN
        RAISE NOTICE 'PASS 6: a host who is not payout-ready cannot enable paid calls [%]', SQLERRM;
    END;
END $$;
RESET ROLE;
-- #endregion

-- #region 9. The quote the offer, the basket and checkout price a paid call by, read as a guest
SET LOCAL ROLE anon;
DO $$
DECLARE
    q jsonb;
    v_at timestamptz := now() + interval '30 days';
    v_fee bigint;
    v_team uuid;
BEGIN
    q := scheduling.get_paid_call_quote(current_setting('probe.schedule')::uuid, v_at);
    SELECT f.fee_amount_minor INTO v_fee FROM scheduling.fn_resolved_slot_fee(current_setting('probe.schedule')::uuid, v_at) f;
    IF q IS NULL OR NOT (q ->> 'offered')::boolean OR NOT (q ->> 'payable')::boolean
       OR (q ->> 'fee_amount_minor')::bigint IS DISTINCT FROM v_fee
       OR (q ->> 'duration_minutes')::integer <> current_setting('probe.mins')::integer THEN
        RAISE EXCEPTION 'FAIL 9: the payout-ready host''s quote does not price the slot as checkout does: %', q;
    END IF;
    RAISE NOTICE 'PASS 9: a guest reads the paid call''s quote at the slot''s own price and length';
END $$;
RESET ROLE;
-- The host's payout set-up lapses (a fixture, rolled back): paid calls stay switched on, but no guest is
-- offered one checkout would refuse.
UPDATE org.freelancer_profiles SET payout_ready = false WHERE user_id = current_setting('probe.host')::uuid;
SET LOCAL ROLE anon;
DO $$
DECLARE q jsonb;
BEGIN
    q := scheduling.get_paid_call_quote(current_setting('probe.schedule')::uuid, NULL);
    IF q IS NULL OR NOT (q ->> 'offered')::boolean OR (q ->> 'payable')::boolean THEN
        RAISE EXCEPTION 'FAIL 9: a host who is no longer payout-ready still reads as payable: %', q;
    END IF;
    RAISE NOTICE 'PASS 9: a host whose payout set-up lapsed still offers paid calls but cannot take one';
END $$;
RESET ROLE;
-- #endregion

ROLLBACK;
