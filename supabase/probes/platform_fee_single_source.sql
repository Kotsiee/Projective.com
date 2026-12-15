-- =============================================================================================
-- Probe: every fee has one source and one rounding rule (Decisions #187 and #764).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/platform_fee_single_source.sql
--
-- The published price (finance-model.md §1): a seller's stage commission is 12% of the first £1,000 a
-- client has released to them, 10% to £4,000 and 8% above, at least £1 and never above the share; the
-- client pays a 3.5% service fee, capped at £50 an escrow; a product sale pays its seller's 8%, at least
-- £1 a line. Everything truncates. A payer's negotiated rate replaces the brackets and the minimum. Then:
--   1. finance.place_wallet_order, for a KYB-verified business on a negotiated 300 bp, records that rate
--      on the order (the rate an escrow release charges), while a product line pays its SELLER's
--      commission instead (Decision #337, ruling M1): 164 on 2,060 at 8% (164.8 truncated), never the
--      payer's 300 (61) and never half-up (165), at every Standing rung; and its minimum on a small one.
--   2. finance.get_purchase_owner hands that rate to a member of the payer, and to nobody else.
--   3. finance.preview_team_split projects a team release from where that client stands with the team,
--      and finance.fn_release_ticket_escrow then charges exactly that.
--   4. Each way an escrow is paid out (a ticket release, a Fair Exit split, a seat release, a seat
--      split) charges finance.fn_stage_fee_minor from the pair's position and counts the share once.
--   5. The client's service fee is finance.fn_client_fee_minor, earned as the share released.
--   6. Nothing else works a fee out: only those functions read the published rates, every function that
--      releases an escrow charges through finance.fn_charge_escrow_fee, every function that opens one
--      holds finance.fn_client_fee_minor, and no function body hard-codes a rate.
-- Every figure is worked out here from the published price, never read back from the database. Each check
-- raises; a clean run prints only PASS.
-- =============================================================================================

BEGIN;

CREATE TEMP TABLE probe_ctx (
    business uuid,
    buyer uuid,
    outsider uuid,
    currency text,
    product uuid,
    seller uuid
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'PASS %', p_what;
END $$;

-- Where a client stands with a seller before the release being tested.
CREATE FUNCTION pg_temp.stand(p_client uuid, p_seller uuid, p_currency text, p_released bigint) RETURNS void
LANGUAGE sql AS $$
    INSERT INTO finance.client_seller_totals (client_id, seller_id, currency, released_total_minor)
    VALUES (p_client, p_seller, p_currency, p_released)
    ON CONFLICT (client_id, seller_id, currency) DO UPDATE SET released_total_minor = EXCLUDED.released_total_minor;
$$;

CREATE FUNCTION pg_temp.standing(p_client uuid, p_seller uuid, p_currency text) RETURNS bigint LANGUAGE sql AS $$
    SELECT released_total_minor FROM finance.client_seller_totals
     WHERE client_id = p_client AND seller_id = p_seller AND currency = p_currency;
$$;

-- #region 1. place_wallet_order
DO $$
DECLARE
    v_business uuid;
    v_buyer uuid;
    v_currency text;
    v_product uuid;
    v_seller uuid;
    v_outsider uuid;
    v_basket uuid;
    v_line uuid;
    v_order jsonb;
    v_o finance.orders;
    v_l finance.order_lines;
    v_credit bigint;
    c record;
BEGIN
    SELECT b.id, b.owner_user_id, w.currency
      INTO v_business, v_buyer, v_currency
      FROM org.business_profiles b
      JOIN finance.wallets w ON w.owner_type = 'business' AND w.owner_id = b.id AND w.balance_cents >= 10000
     WHERE b.kyb_status = 'verified' AND b.owner_user_id IS NOT NULL AND w.currency = 'USD'
     ORDER BY b.id
     LIMIT 1;
    IF v_business IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no verified business with a funded USD wallet'; END IF;

    SELECT p.id, p.owner_user_id INTO v_product, v_seller
      FROM catalogue.products p
      JOIN catalogue.listings l ON l.product_id = p.id AND l.status = 'published'
     WHERE p.owner_team_id IS NULL AND p.owner_user_id <> v_buyer AND upper(p.currency) = v_currency
     ORDER BY p.id
     LIMIT 1;
    IF v_product IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no published single-owner product in %', v_currency; END IF;

    v_outsider := CASE WHEN NOT EXISTS (
        SELECT 1 FROM org.business_members m WHERE m.business_id = v_business AND m.user_id = v_seller
    ) THEN v_seller END;

    INSERT INTO probe_ctx VALUES (v_business, v_buyer, v_outsider, v_currency, v_product, v_seller);

    INSERT INTO finance.negotiated_rates (subject_type, subject_id, platform_fee_bp, contract_ref, starts_at)
    VALUES ('business', v_business, 300, 'PROBE-187', now() - interval '1 day');

    FOR c IN SELECT * FROM (VALUES
        (1, 2060, 164),         -- 8% is 164.8
        (3, 2060, 164),         -- the same at every rung
        (5, 2060, 164),
        (5, 1050, 130)          -- 8% is 84, raised to the $1.30 minimum
    ) AS v(level, price, fee)
    LOOP
        UPDATE catalogue.products SET price_cents = c.price WHERE id = v_product;
        INSERT INTO org.entity_standing (subject_type, subject_id, level) VALUES ('freelancer', v_seller, c.level)
        ON CONFLICT (subject_type, subject_id) DO UPDATE SET level = EXCLUDED.level;

        INSERT INTO finance.baskets (owner_type, owner_id, name) VALUES ('business', v_business, 'Probe 187')
        RETURNING id INTO v_basket;
        INSERT INTO finance.basket_items (basket_id, item_type, item_id, title, unit_price_minor, currency, destination_email)
        VALUES (v_basket, 'digital_product', v_product, 'Probe product', c.price, v_currency, 'probe@example.com')
        RETURNING id INTO v_line;

        PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
        v_order := finance.place_wallet_order(v_basket, ARRAY[v_line], v_currency,
            jsonb_build_object(v_line::text, c.price), NULL, 'probe-187-' || gen_random_uuid(), c.price);
        PERFORM set_config('request.jwt.claims', NULL, true);

        SELECT * INTO v_o FROM finance.orders WHERE id = (v_order ->> 'order_id')::uuid;
        SELECT * INTO v_l FROM finance.order_lines WHERE order_id = v_o.id;
        -- A product sale is an earned credit: it waits out the pending window in finance.pending_releases
        -- (Decision #191) and reaches finance.transactions only at maturity, so read both, once each.
        SELECT (SELECT COALESCE(SUM(pr.amount_cents), 0) FROM finance.pending_releases pr
                 WHERE pr.order_id = v_o.id AND pr.reason = 'product_sale')
             + (SELECT COALESCE(SUM(t.amount_cents), 0) FROM finance.transactions t
                 WHERE t.ref_table = 'orders' AND t.ref_id = v_o.id
                   AND t.reason = 'product_sale' AND t.direction = 'credit'
                   AND NOT EXISTS (SELECT 1 FROM finance.pending_releases pr WHERE pr.transaction_id = t.id))
          INTO v_credit;

        PERFORM pg_temp.ok(v_o.platform_fee_bp = 300,
            format('1 the order records the payer''s negotiated rate, 300 bp (got %s)', v_o.platform_fee_bp));
        PERFORM pg_temp.ok(v_l.platform_fee_bp = 800 AND v_l.platform_fee_minor = c.fee AND v_o.platform_fee_minor = c.fee,
            format('1 an L%s seller''s line pays %s on %s at 800 bp, not the payer''s 300 (got %s at %s, order %s)',
                c.level, c.fee, c.price, v_l.platform_fee_minor, v_l.platform_fee_bp, v_o.platform_fee_minor));
        PERFORM pg_temp.ok(v_credit = c.price - c.fee,
            format('1 and the seller is credited %s (got %s)', c.price - c.fee, v_credit));
        PERFORM pg_temp.ok(v_o.client_fee_minor = 0 AND v_o.total_minor = c.price,
            format('1 and the buyer pays the price alone (got a service fee of %s, total %s)', v_o.client_fee_minor, v_o.total_minor));
    END LOOP;
END;
$$;
-- #endregion

-- #region 2. get_purchase_owner
DO $$
DECLARE
    c probe_ctx;
    v_out jsonb;
BEGIN
    SELECT * INTO c FROM probe_ctx;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', c.buyer, 'role', 'authenticated')::text, true);
    v_out := finance.get_purchase_owner('business', c.business);
    PERFORM pg_temp.ok((v_out ->> 'platform_fee_bp')::integer = 300,
        format('2 get_purchase_owner hands a member the effective rate, 300 (got %s)', v_out ->> 'platform_fee_bp'));

    v_out := finance.get_purchase_owner('user', c.buyer);
    PERFORM pg_temp.ok((v_out ->> 'platform_fee_bp')::integer = 1200,
        format('2 a personal owner gets the first bracket''s 1200 (got %s)', v_out ->> 'platform_fee_bp'));

    IF c.outsider IS NULL THEN RAISE EXCEPTION 'FAIL fixture: the seller is a member of the buying business'; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c.outsider, 'role', 'authenticated')::text, true);
    v_out := finance.get_purchase_owner('business', c.business);
    PERFORM pg_temp.ok(v_out IS NOT NULL AND v_out ->> 'platform_fee_bp' IS NULL,
        format('2 a non-member sees the public face without the negotiated rate (got %s)', v_out));
    PERFORM set_config('request.jwt.claims', NULL, true);
END;
$$;
-- #endregion

-- #region 3. preview_team_split, and the release it projects
-- The team's oldest held escrow, re-priced to £200.00 from a client who had already released £950.00 to
-- the team: 12% of the 5,000 left in the first bracket is 600, 10% of the other 15,000 is 1,500.
DO $$
DECLARE
    e finance.escrows;
    v_member uuid;
    v_out jsonb;
    v_fee bigint;
    v_client uuid;
    c record;
BEGIN
    SELECT x.* INTO e FROM (
        SELECT DISTINCT ON (y.payee_id) y.* FROM finance.escrows y
         WHERE y.payee_type = 'team' AND y.status = 'held'
         ORDER BY y.payee_id, y.created_at, y.id) x
     WHERE x.payer_business_id IS NOT NULL AND x.ticket_id IS NOT NULL
     ORDER BY x.payee_id LIMIT 1;
    IF e.id IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: no team whose oldest held escrow has a business payer';
    END IF;
    v_client := e.payer_business_id;
    -- The owner: the projection is answered to manage_finances holders only (Decision #233 (b)).
    SELECT t.owner_user_id INTO v_member FROM org.teams t WHERE t.id = e.payee_id;
    UPDATE finance.escrows SET amount_cents = 20000, currency = 'GBP', client_fee_cents = 700, deadline_bonus_cents = 0
     WHERE id = e.id;

    FOR c IN SELECT * FROM (VALUES
        (false, 95000::bigint, 2100::bigint, NULL::integer),      -- two brackets, so no single rate
        (false, 100000, 2000, 1000),                              -- wholly in the second
        (true, 95000, 600, 300)                                   -- the payer's flat 300 bp instead
    ) AS v(negotiated, position, fee, bp)
    LOOP
        BEGIN
            DELETE FROM finance.negotiated_rates WHERE subject_id = v_client;
            IF c.negotiated THEN
                INSERT INTO finance.negotiated_rates (subject_type, subject_id, platform_fee_bp, contract_ref, starts_at)
                VALUES ('business', v_client, 300, 'PROBE-187', now() - interval '1 day');
            END IF;
            PERFORM pg_temp.stand(v_client, e.payee_id, 'GBP', c.position);

            PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
            v_out := finance.preview_team_split(e.payee_id);
            PERFORM set_config('request.jwt.claims', NULL, true);
            PERFORM finance.fn_release_ticket_escrow(e.ticket_id);
            SELECT x.platform_fee_cents INTO v_fee FROM finance.escrows x WHERE x.id = e.id;
            RAISE EXCEPTION USING ERRCODE = 'PR0BE';
        EXCEPTION WHEN SQLSTATE 'PR0BE' THEN NULL;
        END;
        PERFORM pg_temp.ok((v_out ->> 'escrow_id')::uuid = e.id AND (v_out ->> 'gross_minor')::bigint = 20000
                AND (v_out ->> 'fee_minor')::bigint = c.fee AND (v_out ->> 'fee_bp')::integer IS NOT DISTINCT FROM c.bp,
            format('3 preview_team_split projects %s on 20,000 after %s%s (got %s at %s bp)', c.fee, c.position,
                CASE WHEN c.negotiated THEN ', at the payer''s 300 bp' ELSE '' END, v_out ->> 'fee_minor', COALESCE(v_out ->> 'fee_bp', 'no single')));
        PERFORM pg_temp.ok(v_fee = c.fee, format('3 and the release charges exactly that (got %s)', v_fee));
    END LOOP;
END;
$$;
-- #endregion

-- #region 4. Every way an escrow is paid out
-- One £-priced ticket escrow and one £-priced seat escrow, each paid out by each door at shares that
-- cross a bracket, fall under the minimum, are smaller than the minimum itself, or are the payer's
-- negotiated rate. `share` is what the door releases of `amount`.
DO $$
DECLARE
    t finance.escrows;
    s finance.escrows;
    e finance.escrows;
    x finance.escrows;
    c record;
    d record;
    v_client uuid := (SELECT business FROM probe_ctx);
    v_host uuid;
    v_project uuid;
    v_stage uuid;
    v_attendee uuid;
    v_cohort uuid;
    v_seat uuid;
    v_total bigint;
    v_again bigint;
    v_credited bigint;
    v_count integer := 0;
BEGIN
    SELECT * INTO t FROM finance.escrows
     WHERE status = 'held' AND ticket_id IS NOT NULL AND payee_type = 'freelancer' AND payee_id IS NOT NULL
     ORDER BY id LIMIT 1;
    IF t.id IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no held ticket escrow with a freelancer payee'; END IF;
    -- The seller's clearing rows are counted below, so the ticket holds nothing but this escrow.
    DELETE FROM finance.escrows o WHERE o.ticket_id = t.ticket_id AND o.id <> t.id AND o.status = 'held';
    UPDATE finance.escrows SET payer_business_id = v_client, payer_user_id = NULL WHERE id = t.id;

    SELECT p.id, ps.id, p.owner_user_id INTO v_project, v_stage, v_host
      FROM projects.projects p JOIN projects.project_stages ps ON ps.project_id = p.id
     WHERE p.owner_user_id IS NOT NULL AND p.owner_team_id IS NULL AND p.status::text NOT IN ('completed', 'cancelled', 'archived')
     ORDER BY p.id, ps.id LIMIT 1;
    SELECT u.user_id INTO v_attendee FROM org.users_public u
     WHERE u.user_id <> v_host AND NOT org.fn_is_minor(u.user_id) ORDER BY u.user_id LIMIT 1;
    INSERT INTO projects.cohorts (project_id, project_stage_id, name)
    VALUES (v_project, v_stage, 'Probe 764') RETURNING id INTO v_cohort;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id) VALUES (v_cohort, v_attendee) RETURNING id INTO v_seat;
    INSERT INTO finance.escrows (project_stage_id, cohort_membership_id, payer_business_id, payee_type, payee_id,
                                 amount_cents, currency, status)
    VALUES (v_stage, v_seat, v_client, 'freelancer', v_host, 10000, 'GBP', 'held') RETURNING * INTO s;

    FOR d IN SELECT * FROM (VALUES ('ticket release', 10000), ('Fair Exit split', 5000), ('seat release', 10000),
        ('seat split', 5000)) AS v(door, bp)
    LOOP
        e := CASE WHEN d.door LIKE 'seat%' THEN s ELSE t END;
        FOR c IN SELECT * FROM (VALUES
            (0::bigint, 10000::bigint, false, 1200::bigint),  -- 12% of 10,000
            (95000, 10000, false, 1100),                      -- 12% of 5,000 + 10% of 5,000
            (395000, 10000, false, 900),                      -- 10% of 5,000 + 8% of 5,000
            (400000, 10000, false, 800),                      -- 8%
            (100000, 10009, false, 1000),                     -- 10% is 1,000.9, truncated
            (400000, 999, false, 100),                        -- 8% is 79, raised to the £1 minimum
            (0, 60, false, 60),                               -- the minimum never passes the share
            (0, 10009, true, 300),                            -- the payer's 300 bp: 300.27, truncated
            (0, 999, true, 29)                                -- 29.97, with no minimum
        ) AS v(position, share, negotiated, fee)
        LOOP
            BEGIN
                DELETE FROM finance.negotiated_rates WHERE subject_id = v_client;
                IF c.negotiated THEN
                    INSERT INTO finance.negotiated_rates (subject_type, subject_id, platform_fee_bp, contract_ref, starts_at)
                    VALUES ('business', v_client, 300, 'PROBE-187', now() - interval '1 day');
                END IF;
                UPDATE finance.escrows
                   SET amount_cents = c.share * 10000 / d.bp, client_fee_cents = 10, currency = 'GBP',
                       deadline_bonus_cents = 0, bonus_deadline_at = NULL
                 WHERE id = e.id;
                PERFORM pg_temp.stand(v_client, e.payee_id, 'GBP', c.position);

                CASE d.door
                    WHEN 'ticket release' THEN PERFORM finance.fn_release_ticket_escrow(e.ticket_id);
                    WHEN 'Fair Exit split' THEN PERFORM finance.fn_fair_exit_release(e.ticket_id, d.bp);
                    WHEN 'seat release' THEN PERFORM finance.fn_release_seat_escrow(e.id);
                    ELSE PERFORM finance.fn_split_seat_escrow(e.id, d.bp);
                END CASE;
                SELECT * INTO x FROM finance.escrows WHERE id = e.id;
                v_total := pg_temp.standing(v_client, e.payee_id, 'GBP');
                SELECT COALESCE(sum(pr.amount_cents), 0) INTO v_credited FROM finance.pending_releases pr WHERE pr.escrow_id = e.id;
                -- Charged and counted once, whatever calls it again.
                v_again := finance.fn_charge_escrow_fee(e.id, c.share);
                v_again := v_again + pg_temp.standing(v_client, e.payee_id, 'GBP') - v_total;
                RAISE EXCEPTION USING ERRCODE = 'PR0BE';
            EXCEPTION WHEN SQLSTATE 'PR0BE' THEN NULL;
            END;
            IF (x.status, x.platform_fee_cents, x.released_cents, x.fee_position_minor, v_total, v_credited, v_again)
               IS DISTINCT FROM ('released'::text, c.fee, c.share, c.position, c.position + c.share, c.share - c.fee, c.fee) THEN
                RAISE EXCEPTION 'PROBE FAIL: 4 a % of % after %: status %, fee % (expected %), share %, position %, total %, credited %, a second charge %',
                    d.door, c.share, c.position || CASE WHEN c.negotiated THEN ' at 300 bp' ELSE '' END,
                    x.status, x.platform_fee_cents, c.fee, x.released_cents, x.fee_position_minor, v_total, v_credited, v_again;
            END IF;
            v_count := v_count + 1;
        END LOOP;
        RAISE NOTICE 'PASS 4 a % charges each bracket, the minimum or the negotiated rate from the pair''s position, and counts the share once', d.door;
    END LOOP;
    PERFORM pg_temp.ok(v_count = 36, '4 every door at every share (36)');
END;
$$;
-- #endregion

-- #region 5. The client's service fee
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN SELECT * FROM (VALUES
        (0::bigint, 'GBP', 0::bigint),
        (28, 'GBP', 0),                     -- 0.98
        (500, 'GBP', 17),                   -- 17.5
        (999, 'GBP', 34),                   -- 34.965
        (142857, 'GBP', 4999),              -- 4,999.995
        (142858, 'GBP', 5000),              -- 5,000.03: the £50 cap
        (50000000, 'GBP', 5000),
        (50000000, 'EUR', 5900),            -- each currency's own cap
        (50000000, 'USD', 6400)
    ) AS v(price, currency, fee)
    LOOP
        IF finance.fn_client_fee_minor(c.price, c.currency) IS DISTINCT FROM c.fee THEN
            RAISE EXCEPTION 'PROBE FAIL: 5 the service fee on % % is %, expected %', c.price, c.currency,
                finance.fn_client_fee_minor(c.price, c.currency), c.fee;
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS 5 the service fee is 3.5%% truncated, capped at £50, €59 or $64 an escrow';

    FOR c IN SELECT * FROM (VALUES
        (350::bigint, 10000::bigint, 10000::bigint, 350::bigint),
        (350, 5000, 10000, 175),
        (350, 3333, 10000, 116),            -- 116.655: the client keeps the odd penny
        (350, 0, 10000, 0)
    ) AS v(fee, share, price, earned)
    LOOP
        IF finance.fn_client_fee_earned(c.fee, c.share, c.price) IS DISTINCT FROM c.earned THEN
            RAISE EXCEPTION 'PROBE FAIL: 5 releasing % of % earns % of a % service fee, expected %', c.share, c.price,
                finance.fn_client_fee_earned(c.fee, c.share, c.price), c.fee, c.earned;
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS 5 it is earned in the proportion of the price released, truncated';
END;
$$;
-- #endregion

-- #region 6. Nothing else works a fee out
-- A function body without its comments, and then without its string literals.
CREATE FUNCTION pg_temp.code(p_src text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT regexp_replace(regexp_replace(p_src, '/\*.*?\*/', ' ', 'g'), '--[^\n]*', ' ', 'g');
$$;

-- The rates a body hard-codes: a percentage worked out on a literal, or a literal that is (or was) one of
-- the platform's rates in basis points, in a body that deals in fees. A LIMIT, a text length and a
-- milliseconds figure are none of those.
CREATE FUNCTION pg_temp.hard_coded(p_src text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(array_agg(DISTINCT m.hit[1] ORDER BY m.hit[1]), '{}')
      FROM (SELECT regexp_replace(pg_temp.code(p_src), '''(?:[^'']|'''')*''', '''''', 'g') AS body) b,
           regexp_matches(
               regexp_replace(b.body, '\mLIMIT\M[^;\n]*|\m(left|length|char_length)\s*\([^;\n]*|\*\s*1000\s*,\s*2\s*\)', ' ', 'gi'),
               '\*\s*\(?\s*[0-9.]+\s*\)?\s*/\s*100(?:00)?\M|\*\s*0?\.[0-9]+|\m(?:1200|1000|800|750|700|650|500|350|250)\M',
               'g') AS m(hit)
     WHERE b.body ~* 'fee|commission';
$$;

CREATE TEMP VIEW probe_functions AS
    SELECT n.nspname || '.' || p.proname AS fn, p.prosrc, pg_temp.code(p.prosrc) AS body
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang AND l.lanname IN ('sql', 'plpgsql')
     WHERE n.nspname IN ('analytics', 'catalogue', 'comms', 'community', 'editorial', 'files', 'finance', 'integrations',
                         'marketplace', 'ops', 'org', 'projects', 'public', 'reviews', 'scheduling', 'search', 'security');

-- Every function whose code matches a pattern, sorted.
CREATE FUNCTION pg_temp.matching(p_pattern text) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE(string_agg(DISTINCT fn, ', ' ORDER BY fn), 'none') FROM probe_functions WHERE body ~* p_pattern;
$$;

DO $$
DECLARE
    c record;
    v_got text;
    v_released constant text :=
        'UPDATE\s+finance\.escrows(\s+(AS\s+)?\w+)?\s+SET\s((?!WHERE|;).)*status\s*=\s*''released''';
    v_opened constant text := 'INSERT\s+INTO\s+finance\.escrows';
BEGIN
    -- Who reads each published rate. finance.public_metrics shows them on /pricing and charges nothing;
    -- finance.get_purchase_owner only names the answer's key, from the one resolver.
    FOR c IN SELECT * FROM (VALUES
        ('platform_fee_tiers', 'finance.fn_fee_terms, finance.public_metrics'),
        ('min_platform_fee_minor', 'finance.fn_fee_terms, finance.fn_sale_commission_minor, finance.public_metrics'),
        ('platform_fee_bp', 'finance.fn_effective_platform_fee_bp, finance.get_purchase_owner, finance.public_metrics'),
        ('client_fee_bp', 'finance.fn_client_fee_minor, finance.public_metrics'),
        ('client_fee_cap_minor', 'finance.fn_client_fee_minor, finance.public_metrics')
    ) AS v(param, readers)
    LOOP
        v_got := pg_temp.matching('''' || c.param || '''');
        PERFORM pg_temp.ok(v_got = c.readers, format('6 %s is read by %s (got %s)', c.param, c.readers, v_got));
    END LOOP;

    v_got := pg_temp.matching(v_released);
    PERFORM pg_temp.ok(
        v_got = 'finance.fn_fair_exit_release, finance.fn_release_seat_escrow, finance.fn_release_ticket_escrow, finance.fn_split_seat_escrow',
        '6 four functions release an escrow, the four region 4 pays out with (got ' || v_got || ')');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM probe_functions f
            WHERE f.body ~* v_released AND f.body !~ 'fn_charge_escrow_fee\s*\('),
        '6 and each charges through finance.fn_charge_escrow_fee');
    PERFORM pg_temp.ok((SELECT body ~ 'fn_stage_fee_minor\s*\(' AND body ~ 'fn_fee_terms\s*\(' AND body ~ 'client_seller_totals'
                          FROM probe_functions WHERE fn = 'finance.fn_charge_escrow_fee'),
        '6 which prices the share with fn_stage_fee_minor, at fn_fee_terms, from the pair''s running total');
    v_got := pg_temp.matching('released_total_minor\s*=');
    PERFORM pg_temp.ok(v_got = 'finance.fn_charge_escrow_fee, finance.fn_return_released_share',
        '6 only a release and a ruling that takes one back move that total (got ' || v_got || ')');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM probe_functions f
            WHERE f.body ~* v_opened AND NOT (f.body ~ 'fn_client_fee_minor\s*\(' AND f.body ~ 'client_fee_cents'))
            AND (SELECT count(*) FROM probe_functions f WHERE f.body ~* v_opened) >= 6,
        '6 every function that opens an escrow holds the client''s fn_client_fee_minor in it (' || pg_temp.matching(v_opened) || ')');

    -- The scan sees a rate written in: as a product, as a percentage, as a decimal and as a fallback.
    PERFORM pg_temp.ok(
        pg_temp.hard_coded('v_fee := (p_amount * 500) / 10000;') <> '{}'
        AND pg_temp.hard_coded('v_fee := p_amount * 12 / 100;') <> '{}'
        AND pg_temp.hard_coded('v_fee := p_amount * 0.05;') <> '{}'
        AND pg_temp.hard_coded('v_fee_bp := COALESCE(v_bp, 1200);') <> '{}'
        AND pg_temp.hard_coded('v_fee := 0; -- 500 bp') = '{}',
        '6 the scan finds a rate written into a body, and ignores one in a comment');
    -- The one literal left is finance.fn_effective_commission_bp's last resort, the published 8% itself,
    -- for a rung finance.standing_commission_tiers does not list; it lists them all, so no sale reaches it.
    SELECT COALESCE(string_agg(fn || ' ' || pg_temp.hard_coded(prosrc)::text, ', ' ORDER BY fn), 'none') INTO v_got
      FROM probe_functions
     WHERE pg_temp.hard_coded(prosrc) <> '{}'
       AND NOT (fn = 'finance.fn_effective_commission_bp' AND pg_temp.hard_coded(prosrc) = '{800}');
    PERFORM pg_temp.ok(v_got = 'none', '6 no function body hard-codes a fee rate, that last resort aside (got ' || v_got || ')');
    PERFORM pg_temp.ok((SELECT count(*) = 5 AND bool_and(t.marketplace_commission_bp = 800)
                          FROM org.standing_levels l
                          JOIN finance.standing_commission_tiers t ON t.level = l.level),
        '6 every Standing rung has its commission row, and each says 8%');
END;
$$;
-- #endregion

ROLLBACK;
