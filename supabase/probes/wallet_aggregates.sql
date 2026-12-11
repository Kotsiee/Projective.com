-- =============================================================================================
-- Probe: the wallet's figures are SQL aggregates over the whole ledger, never a fold of its newest
-- 1,000 lines, and a filtered ledger page is full while more matching lines exist (O·WP11; Decision
-- #341, ruling E1 Q13; audit D-03, D-20).
--
--   1. finance.ledger_totals sums 1,200 earning credits exactly where the newest 1,000 lines (the
--      retired LEDGER_WINDOW) understate them, and its first_at is the oldest earning, older than that
--      window reaches (the Income Smoother's history gate). Every currency, direction and reason
--      matches a direct sum.
--   2. A half-open window sums money in, money out and fees exactly (the invoices panel's
--      month-to-date statement facts read the window from the first of the month).
--   3. finance.ledger_project_flow attributes every escrow-backed line to its project from a calendar
--      day in the viewer's zone: each project's 600 lines sum exactly (Analytics' "Moved").
--   4. finance.list_ledger filters by line category (each direction's reason codes), fund state and
--      project BEFORE the keyset LIMIT: where the newest 41 lines hold fewer than 40 earnings while
--      1,200 exist, the category page is full, and so are the fund-state and project pages.
--   5. Paging list_ledger to the end, as the CSV export does, returns every line exactly once,
--      filtered or not.
--   6. All three are SECURITY INVOKER: a stranger reads nothing of the wallet through them, and anon
--      may not execute them.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/wallet_aggregates.sql
--
-- Fixtures: the seeded freelancer paid through escrows on the most projects (at least two), a fresh
-- CHF wallet of theirs, and any other non-admin person as the stranger. The probe writes 1,550 lines
-- of its own on that wallet: 1,200 escrow releases alternating between two projects (every tenth
-- one `locked`), 300 top-ups interleaved with the newest, 40 order payments and 10 conversion fees.
-- A clean run prints only `ok`.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below run as anon and authenticated, and 00002500 gives a new function no PUBLIC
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

CREATE FUNCTION pg_temp.as_user(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true),
           pg_catalog.set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN ''
               ELSE pg_catalog.json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
$$;

DO $$
DECLARE
    v_owner uuid;
    v_a uuid;
    v_b uuid;
    v_p1 text;
    v_p2 text;
    v_stranger uuid;
    v_wallet uuid;
BEGIN
    -- The freelancer paid through escrows on the most projects, and one escrow on each of two of them.
    SELECT e.payee_id INTO v_owner
      FROM finance.escrows e
      JOIN projects.project_stages s ON s.id = e.project_stage_id
     WHERE e.payee_type = 'freelancer'
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = e.payee_id)
     GROUP BY e.payee_id
    HAVING pg_catalog.count(DISTINCT s.project_id) >= 2
     ORDER BY pg_catalog.count(DISTINCT s.project_id) DESC, e.payee_id
     LIMIT 1;
    SELECT x.id, x.slug INTO v_a, v_p1 FROM (
        SELECT e.id, p.slug FROM finance.escrows e
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          JOIN projects.projects p ON p.id = s.project_id
         WHERE e.payee_type = 'freelancer' AND e.payee_id = v_owner
         ORDER BY p.slug, e.id LIMIT 1) x;
    SELECT x.id, x.slug INTO v_b, v_p2 FROM (
        SELECT e.id, p.slug FROM finance.escrows e
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          JOIN projects.projects p ON p.id = s.project_id
         WHERE e.payee_type = 'freelancer' AND e.payee_id = v_owner AND p.slug <> v_p1
         ORDER BY p.slug, e.id LIMIT 1) x;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id <> v_owner AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    IF v_owner IS NULL OR v_b IS NULL OR v_stranger IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixtures missing (a freelancer paid through escrows on two projects, a stranger): run deno task db:reset';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.wallets w WHERE w.owner_id = v_owner AND w.currency = 'CHF') THEN
        RAISE EXCEPTION 'PROBE FAIL: the owner already holds a CHF wallet; the probe needs a fresh one';
    END IF;
    v_wallet := finance.fn_ensure_wallet(finance.fn_person_wallet_type(v_owner), v_owner, 'CHF');

    -- 1,200 escrow releases an hour apart, alternating between the two projects, every tenth locked.
    INSERT INTO finance.transactions
        (wallet_id, direction, amount_cents, currency, reason, ref_table, ref_id, balance_after_cents,
         fund_state, created_at)
    SELECT v_wallet, 'credit', 1000, 'CHF', 'escrow_release', 'escrows',
           CASE WHEN i % 2 = 0 THEN v_a ELSE v_b END, 0,
           CASE WHEN i % 10 = 0 THEN 'locked' ELSE 'available' END::finance.fund_state,
           pg_catalog.now() - i * interval '1 hour'
      FROM pg_catalog.generate_series(1, 1200) AS i;
    -- 300 top-ups, each half an hour older than an earning, so the newest page mixes the two.
    INSERT INTO finance.transactions
        (wallet_id, direction, amount_cents, currency, reason, balance_after_cents, created_at)
    SELECT v_wallet, 'credit', 500, 'CHF', 'topup', 0,
           pg_catalog.now() - i * interval '1 hour' - interval '30 minutes'
      FROM pg_catalog.generate_series(1, 300) AS i;
    -- 40 order payments a day apart, and 10 conversion fees a day and a half apart.
    INSERT INTO finance.transactions
        (wallet_id, direction, amount_cents, currency, reason, balance_after_cents, created_at)
    SELECT v_wallet, 'debit', 250, 'CHF', 'order_payment', 0,
           pg_catalog.now() - i * interval '1 day' - interval '15 minutes'
      FROM pg_catalog.generate_series(1, 40) AS i;
    INSERT INTO finance.transactions
        (wallet_id, direction, amount_cents, currency, reason, balance_after_cents, created_at)
    SELECT v_wallet, 'debit', 7, 'CHF', 'fx_spread', 0,
           pg_catalog.now() - i * interval '36 hours' - interval '10 minutes'
      FROM pg_catalog.generate_series(1, 10) AS i;

    PERFORM pg_catalog.set_config('probe.owner', v_owner::text, true);
    PERFORM pg_catalog.set_config('probe.stranger', v_stranger::text, true);
    PERFORM pg_catalog.set_config('probe.wallet', v_wallet::text, true);
    PERFORM pg_catalog.set_config('probe.a', v_a::text, true);
    PERFORM pg_catalog.set_config('probe.p1', v_p1, true);
    PERFORM pg_catalog.set_config('probe.p2', v_p2, true);
END $$;

-- The owner can read both escrows, their stages and their projects: attribution has something to join.
SELECT pg_temp.as_user(pg_temp.s('owner')::uuid);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.ok((
        SELECT pg_catalog.count(DISTINCT p.slug) FROM finance.escrows e
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          JOIN projects.projects p ON p.id = s.project_id
         WHERE p.slug IN (pg_temp.s('p1'), pg_temp.s('p2'))
           AND e.payee_type = 'freelancer' AND e.payee_id = pg_temp.s('owner')::uuid
    ) = 2, 'fixture: the owner reads both projects'' escrows, stages and projects');
    PERFORM pg_temp.ok(
        (SELECT pg_catalog.count(*) FROM finance.transactions WHERE wallet_id = pg_temp.s('wallet')::uuid) = 1550,
        'fixture: the owner reads all 1,550 lines of the CHF wallet');
END $$;
RESET ROLE;
SELECT pg_temp.as_user(NULL);
-- #endregion

-- #region The oracles (as postgres): direct sums over every line
DO $$
DECLARE
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_from timestamptz := pg_catalog.now() - interval '7 days';
    v_to timestamptz := pg_catalog.now() - interval '1 day';
    v_tz text := 'Pacific/Kiritimati';
    v_day date := (pg_catalog.now() AT TIME ZONE 'Pacific/Kiritimati')::date - 20;
BEGIN
    PERFORM pg_catalog.set_config('probe.from', v_from::text, true);
    PERFORM pg_catalog.set_config('probe.to', v_to::text, true);
    PERFORM pg_catalog.set_config('probe.tz', v_tz, true);
    PERFORM pg_catalog.set_config('probe.day', v_day::text, true);
    PERFORM pg_catalog.set_config('probe.totals', COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(currency, direction, reason, total, lines, first_at)
                                    ORDER BY currency, direction, reason)
          FROM (SELECT t.currency::text AS currency, t.direction, t.reason,
                       pg_catalog.sum(t.amount_cents)::bigint AS total, pg_catalog.count(*)::integer AS lines,
                       pg_catalog.min(t.created_at) AS first_at
                  FROM finance.transactions t WHERE t.wallet_id = v_wallet GROUP BY 1, 2, 3) x
    ), '[]'::jsonb)::text, true);
    PERFORM pg_catalog.set_config('probe.window_totals', COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(currency, direction, reason, total, lines, first_at)
                                    ORDER BY currency, direction, reason)
          FROM (SELECT t.currency::text AS currency, t.direction, t.reason,
                       pg_catalog.sum(t.amount_cents)::bigint AS total, pg_catalog.count(*)::integer AS lines,
                       pg_catalog.min(t.created_at) AS first_at
                  FROM finance.transactions t
                 WHERE t.wallet_id = v_wallet AND t.created_at >= v_from AND t.created_at < v_to
                 GROUP BY 1, 2, 3) x
    ), '[]'::jsonb)::text, true);
    PERFORM pg_catalog.set_config('probe.projects', COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(slug, title, currency, reason, total)
                                    ORDER BY slug, currency, reason)
          FROM (SELECT p.slug, p.title, t.currency::text AS currency, t.reason,
                       pg_catalog.sum(t.amount_cents)::bigint AS total
                  FROM finance.transactions t
                  JOIN finance.escrows e ON e.id = t.ref_id
                  JOIN projects.project_stages s ON s.id = e.project_stage_id
                  JOIN projects.projects p ON p.id = s.project_id
                 WHERE t.wallet_id = v_wallet AND t.ref_table = 'escrows'
                   AND (t.created_at AT TIME ZONE v_tz)::date >= v_day
                 GROUP BY p.id, p.slug, p.title, t.currency, t.reason) x
    ), '[]'::jsonb)::text, true);
    PERFORM pg_catalog.set_config('probe.earned', (
        SELECT pg_catalog.sum(amount_cents) FROM finance.transactions
         WHERE wallet_id = v_wallet AND direction = 'credit' AND reason = 'escrow_release')::text, true);
    PERFORM pg_catalog.set_config('probe.first_earning', (
        SELECT pg_catalog.min(created_at) FROM finance.transactions
         WHERE wallet_id = v_wallet AND direction = 'credit' AND reason = 'escrow_release')::text, true);

    PERFORM pg_temp.ok(pg_temp.s('earned')::bigint = 1200000, 'oracle: 1,200 earnings of CHF 10.00 sum to CHF 12,000.00');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(pg_temp.s('window_totals')::jsonb) >= 3,
        'oracle: the half-open window holds earnings, top-ups and payments');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(pg_temp.s('projects')::jsonb) = 2,
        'oracle: the zoned window attributes lines to both projects');
END $$;
-- #endregion

-- #region 1. The old reads: the window understates the lifetime, a post-LIMIT filter pages short
DO $$
DECLARE
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_window bigint;
    v_window_first timestamptz;
    v_match integer;
BEGIN
    SELECT pg_catalog.sum(amount_cents) FILTER (WHERE direction = 'credit' AND reason = 'escrow_release'),
           pg_catalog.min(created_at) FILTER (WHERE direction = 'credit' AND reason = 'escrow_release')
      INTO v_window, v_window_first
      FROM (SELECT * FROM finance.transactions WHERE wallet_id = v_wallet
             ORDER BY created_at DESC, id DESC LIMIT 1000) newest;
    PERFORM pg_temp.ok(v_window < pg_temp.s('earned')::bigint,
        pg_catalog.format('the newest 1,000 lines understate the lifetime earnings (%s of %s)', v_window, pg_temp.s('earned')));
    PERFORM pg_temp.ok(v_window_first > pg_temp.s('first_earning')::timestamptz,
        'the newest 1,000 lines miss the first earning');

    -- The old read: the newest 41 lines, filtered after the LIMIT, hold fewer than a page of earnings.
    SELECT pg_catalog.count(*) FILTER (WHERE reason = 'escrow_release') INTO v_match
      FROM finance.list_ledger(ARRAY[v_wallet], 41);
    PERFORM pg_temp.ok(v_match < 40,
        pg_catalog.format('a page filtered after the LIMIT is short: %s earnings of 41 lines while 1,200 exist', v_match));
END $$;

SELECT pg_temp.as_user(pg_temp.s('owner')::uuid);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_got jsonb;
    v_earned bigint;
    v_first timestamptz;
BEGIN
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(currency, direction, reason, total_cents, line_count, first_at)
                                         ORDER BY currency, direction, reason), '[]'::jsonb)
      INTO v_got FROM finance.ledger_totals(ARRAY[v_wallet]);
    PERFORM pg_temp.ok(v_got = pg_temp.s('totals')::jsonb,
        'ledger_totals: every currency, direction and reason matches a direct sum over all 1,550 lines');
    SELECT pg_catalog.sum(total_cents) FILTER (WHERE direction = 'credit' AND reason = 'escrow_release'),
           pg_catalog.min(first_at) FILTER (WHERE direction = 'credit' AND reason = 'escrow_release')
      INTO v_earned, v_first FROM finance.ledger_totals(ARRAY[v_wallet]);
    PERFORM pg_temp.ok(v_earned = 1200000, 'ledger_totals: the 1,200 earnings sum exactly to CHF 12,000.00');
    PERFORM pg_temp.ok(v_first = pg_temp.s('first_earning')::timestamptz,
        'ledger_totals: first_at is the oldest earning, 1,200 hours back');
END $$;
-- #endregion

-- #region 2. A half-open window: money in, money out and fees
DO $$
DECLARE
    v_got jsonb;
BEGIN
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(currency, direction, reason, total_cents, line_count, first_at)
                                         ORDER BY currency, direction, reason), '[]'::jsonb)
      INTO v_got
      FROM finance.ledger_totals(ARRAY[pg_temp.s('wallet')::uuid], pg_temp.s('from')::timestamptz, pg_temp.s('to')::timestamptz);
    PERFORM pg_temp.ok(v_got = pg_temp.s('window_totals')::jsonb,
        'ledger_totals [from, to): in, out and fees match a direct sum over the window');
END $$;
-- #endregion

-- #region 3. What each project moved, from a calendar day in the viewer's zone
DO $$
DECLARE
    v_got jsonb;
    v_all bigint;
    v_projects integer;
BEGIN
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(project_slug, project_title, currency, reason, total_cents)
                                         ORDER BY project_slug, currency, reason), '[]'::jsonb)
      INTO v_got
      FROM finance.ledger_project_flow(ARRAY[pg_temp.s('wallet')::uuid], pg_temp.s('day')::date, pg_temp.s('tz'));
    PERFORM pg_temp.ok(v_got = pg_temp.s('projects')::jsonb,
        'ledger_project_flow: each project''s lines from the zoned day match a direct sum');
    SELECT pg_catalog.min(total_cents), pg_catalog.count(*) INTO v_all, v_projects
      FROM finance.ledger_project_flow(ARRAY[pg_temp.s('wallet')::uuid], NULL, 'UTC');
    PERFORM pg_temp.ok(v_projects = 2 AND v_all = 600000,
        'ledger_project_flow: over the whole ledger each project moved exactly 600 lines of CHF 10.00');
END $$;
-- #endregion

-- #region 4. A filtered page is full while more matching lines exist
DO $$
DECLARE
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_n integer;
    v_match integer;
BEGIN
    SELECT pg_catalog.count(*), pg_catalog.count(*) FILTER (WHERE direction = 'credit' AND reason = 'escrow_release')
      INTO v_n, v_match
      FROM finance.list_ledger(ARRAY[v_wallet], 41, p_credit_reasons => ARRAY['escrow_release'],
                               p_debit_reasons => ARRAY[]::text[]);
    PERFORM pg_temp.ok(v_n = 41 AND v_match = 41, 'list_ledger by category: a full page of 41 earnings');

    SELECT pg_catalog.count(*), pg_catalog.count(*) FILTER (WHERE direction = 'debit' AND reason = 'order_payment')
      INTO v_n, v_match
      FROM finance.list_ledger(ARRAY[v_wallet], 41, p_credit_reasons => ARRAY[]::text[],
                               p_debit_reasons => ARRAY['order_payment']);
    PERFORM pg_temp.ok(v_n = 40 AND v_match = 40, 'list_ledger by a debit category: all 40 payments, nothing else');

    SELECT pg_catalog.count(*), pg_catalog.count(*) FILTER (WHERE fund_state = 'locked')
      INTO v_n, v_match
      FROM finance.list_ledger(ARRAY[v_wallet], 41, p_fund_state => 'locked');
    PERFORM pg_temp.ok(v_n = 41 AND v_match = 41, 'list_ledger by fund state: a full page of 41 locked lines');

    SELECT pg_catalog.count(*), pg_catalog.count(*) FILTER (WHERE ref_id = pg_temp.s('a')::uuid)
      INTO v_n, v_match
      FROM finance.list_ledger(ARRAY[v_wallet], 41, p_project => pg_temp.s('p1'));
    PERFORM pg_temp.ok(v_n = 41 AND v_match = 41, 'list_ledger by project: a full page of 41 lines on that project');

    SELECT pg_catalog.count(*) INTO v_n
      FROM finance.list_ledger(ARRAY[v_wallet], 201, p_project => pg_temp.s('p1'), p_fund_state => 'locked');
    PERFORM pg_temp.ok(v_n = 120, 'list_ledger: project and fund state combine (120 locked lines on that project)');
END $$;
-- #endregion

-- #region 5. Paging to the end returns every line once
CREATE FUNCTION pg_temp.page_all(p_wallet uuid, p_credit text[], p_debit text[]) RETURNS TABLE (lines integer, distinct_ids integer, ordered boolean)
LANGUAGE plpgsql AS $$
DECLARE
    v_after_at timestamptz;
    v_after_id uuid;
    v_rows finance.transactions[];
    v_all uuid[] := '{}';
    v_prev_at timestamptz;
    v_prev_id uuid;
    v_ordered boolean := true;
    r finance.transactions;
BEGIN
    LOOP
        SELECT pg_catalog.array_agg(l ORDER BY l.created_at DESC, l.id DESC) INTO v_rows
          FROM finance.list_ledger(ARRAY[p_wallet], 201, v_after_at, v_after_id,
                                   p_credit_reasons => p_credit, p_debit_reasons => p_debit) l;
        EXIT WHEN v_rows IS NULL;
        FOREACH r IN ARRAY v_rows LOOP
            IF v_prev_at IS NOT NULL AND (r.created_at, r.id) >= (v_prev_at, v_prev_id) THEN v_ordered := false; END IF;
            v_prev_at := r.created_at;
            v_prev_id := r.id;
            v_all := v_all || r.id;
        END LOOP;
        EXIT WHEN pg_catalog.cardinality(v_rows) < 201;
        v_after_at := v_rows[pg_catalog.cardinality(v_rows)].created_at;
        v_after_id := v_rows[pg_catalog.cardinality(v_rows)].id;
    END LOOP;
    RETURN QUERY SELECT pg_catalog.cardinality(v_all),
        (SELECT pg_catalog.count(DISTINCT x)::integer FROM pg_catalog.unnest(v_all) x), v_ordered;
END $$;

DO $$
DECLARE
    v record;
BEGIN
    SELECT * INTO v FROM pg_temp.page_all(pg_temp.s('wallet')::uuid, NULL, NULL);
    PERFORM pg_temp.ok(v.lines = 1550 AND v.distinct_ids = 1550 AND v.ordered,
        pg_catalog.format('paging list_ledger to the end returns all 1,550 lines once, newest first (%s, %s)', v.lines, v.distinct_ids));
    SELECT * INTO v FROM pg_temp.page_all(pg_temp.s('wallet')::uuid, ARRAY['escrow_release'], ARRAY[]::text[]);
    PERFORM pg_temp.ok(v.lines = 1200 AND v.distinct_ids = 1200 AND v.ordered,
        'paging a category to the end returns all 1,200 earnings once');
END $$;
RESET ROLE;
SELECT pg_temp.as_user(NULL);
-- #endregion

-- #region 6. A stranger reads nothing through them; anon may not execute them
SELECT pg_temp.as_user(pg_temp.s('stranger')::uuid);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_wallet uuid := pg_temp.s('wallet')::uuid;
BEGIN
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM finance.ledger_totals(ARRAY[v_wallet])),
        'a stranger''s ledger_totals over the wallet is empty');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM finance.ledger_project_flow(ARRAY[v_wallet], NULL, 'UTC')),
        'a stranger''s ledger_project_flow over the wallet is empty');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM finance.list_ledger(ARRAY[v_wallet], 41, p_fund_state => 'locked')),
        'a stranger''s filtered list_ledger over the wallet is empty');
END $$;
RESET ROLE;
SELECT pg_temp.as_user(NULL);

SET LOCAL ROLE anon;
DO $$
DECLARE
    v_state text;
BEGIN
    BEGIN
        PERFORM 1 FROM finance.ledger_totals(ARRAY[pg_temp.s('wallet')::uuid]);
    EXCEPTION WHEN OTHERS THEN v_state := SQLSTATE;
    END;
    PERFORM pg_temp.ok(v_state = '42501', 'anon may not execute ledger_totals');
    v_state := NULL;
    BEGIN
        PERFORM 1 FROM finance.ledger_project_flow(ARRAY[pg_temp.s('wallet')::uuid], NULL, 'UTC');
    EXCEPTION WHEN OTHERS THEN v_state := SQLSTATE;
    END;
    PERFORM pg_temp.ok(v_state = '42501', 'anon may not execute ledger_project_flow');
END $$;
RESET ROLE;
-- #endregion

ROLLBACK;
