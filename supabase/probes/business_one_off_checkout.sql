-- =============================================================================================
-- Probe: a business buys a One-Off or a Task at checkout (Decision #751, MK-56; lifts #457's
-- "individuals only"). The business wallet pays under the business spend gate, the business becomes
-- the engagement's paying client, and a later milestone is funded by whoever may fund the project.
--
--   1. The purchase door's signature carries the business, and no client role executes it; the
--      eight-argument form is gone.
--   2. The door's own backstop: a caller who may not purchase for the business is refused PK403, and a
--      quote offer's terms are never bought for a business (PU422).
--   3. Who pays: a business basket's One-Off (milestone 1, with a target date) is paid from the
--      business wallet — the order is the business's, the seller owns the engagement, the BUSINESS is
--      its client (`client_business_id`) and the buying member its client person, ONE held escrow at
--      milestone 1's price and its service fee names the business as payer, the business wallet falls by
--      exactly that, the member's personal wallet does not move, and the buyer's envelope is counted
--      ONCE, by the charge.
--   4. The engagement is the business's: an active member who cannot spend still reads it, and
--      projects.fn_can_fund_project admits the buyer and the business owner but not that member.
--   5. Milestone 2, funded by another funder (the business owner) through projects.fund_ticket: a
--      reserved escrow on milestone 2 with the business as payer, the business wallet debited, the
--      funder's own envelope counted; the member who cannot spend is refused PK403 not_funder. And the
--      way a One-Off's next milestone is usually funded, the Chain Reaction: the seller claims, the
--      buyer completes and approves milestone 1, and milestone 2 opens held on the business wallet,
--      counted on the buyer's envelope.
--   6. The whole-project prepay, a deadline bonus beside a target date (Decision #468 (B)) and a
--      Task, from a business basket.
--   7. Refusals that write nothing: over the buyer's envelope (PA403 over_limit, bound to the basket);
--      while a spend approval for the basket is PENDING the line still waits (PA403) — once another
--      member approves it, the same basket pays, the approval is consumed and the spend counted past
--      the cap; no KYB (PK403); a member who is not a funder (42501); a team basket (PU422); a custom
--      offer in a business basket (PU422).
--   8. The card path: a card top-up of the business wallet that pays the basket (settle_card_payment,
--      as the payer) creates the same engagement under the business.
--   9. Conservation (finance.v_conservation_identity): every move above leaves each currency's
--      imbalance where the fixture left it.
--
-- Each escrow holds its price and the client's service fee, 3.5% of that price and at most 64.00 USD:
-- 120000 + 4200 = 124200, 80000 + 2800 = 82800, the Task 190000 + 6400 (3.5% is 6650) = 196400.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/business_one_off_checkout.sql
--
-- Fixtures are discovered from the seed: a published freelancer-owned One-Off with at least two
-- milestones and a published Direct Deliverable (repriced inside the transaction), an active business
-- with a USD wallet whose owner holds spend and approve_spend on it (made KYB-verified and credited
-- here), and two adults (no platform admin) who sell neither listing, added to it as an admin (the buyer, with an
-- envelope) and as a plain member (who cannot spend). A clean run prints only PASS notices.
-- =============================================================================================

BEGIN;
-- The pg_temp helpers below run as authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region Helpers
CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               CASE WHEN p_uid IS NULL THEN ''
                    ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
$$;

CREATE FUNCTION pg_temp.biz_balance() RETURNS bigint LANGUAGE sql AS $$
    SELECT w.balance_cents FROM finance.wallets w WHERE w.id = pg_temp.s('wallet')::uuid;
$$;

CREATE FUNCTION pg_temp.person_balance(p_user uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT w.balance_cents FROM finance.wallets w
                      WHERE w.owner_id = p_user AND w.owner_type = finance.fn_person_wallet_type(p_user)
                        AND w.currency = 'USD'), 0);
$$;

CREATE FUNCTION pg_temp.spent(p_uid uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT sl.spent_cents FROM finance.spending_limits sl
                      WHERE sl.wallet_id = pg_temp.s('wallet')::uuid AND sl.member_user_id = p_uid), -1);
$$;

CREATE FUNCTION pg_temp.imbalance() RETURNS jsonb LANGUAGE sql AS $$
    SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c;
$$;

-- One basket of its own per line, owned by p_owner_type / p_owner, holding a One-Off or Task line.
CREATE FUNCTION pg_temp.scoped_line(p_owner_type text, p_owner uuid, p_bp uuid, p_kind text, p_meta jsonb)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_basket uuid;
    v_line uuid;
BEGIN
    INSERT INTO finance.baskets (owner_type, owner_id, name)
    VALUES (p_owner_type, p_owner, 'Probe MK-56') RETURNING id INTO v_basket;
    INSERT INTO finance.basket_items (basket_id, item_type, item_id, title, unit_price_minor, currency, metadata)
    VALUES (v_basket, p_kind::finance.purchasable_item_kind, p_bp, 'Probe One-Off', 1, 'USD',
            jsonb_build_object('fundingScope', 'first_stage', 'requirements', 'Probe brief', 'answers', '{}'::jsonb)
                || p_meta)
    RETURNING id INTO v_line;
    RETURN v_line;
END $$;

CREATE FUNCTION pg_temp.basket_of(p_line uuid) RETURNS uuid LANGUAGE sql AS $$
    SELECT bi.basket_id FROM finance.basket_items bi WHERE bi.id = p_line;
$$;

-- Pay one line at its shown unit (the price, with any deadline bonus) and the shown total (the unit and
-- the service fee of every escrow the line holds).
CREATE FUNCTION pg_temp.pay(p_line uuid, p_unit bigint, p_total bigint, p_key text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT finance.place_wallet_order(pg_temp.basket_of(p_line), ARRAY[p_line], 'USD',
        jsonb_build_object(p_line::text, p_unit), NULL, p_key, p_total);
$$;
-- #endregion

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_oneoff record;
    v_task record;
    v_biz record;
    v_buyer uuid;
    v_member uuid;
    v_team uuid;
    v_team_payer uuid;
    v_admin_role uuid;
    v_member_role uuid;
BEGIN
    SELECT sb.id, sb.freelancer_profile_id AS seller INTO v_oneoff
      FROM marketplace.service_blueprints sb
     WHERE sb.delivery_model = 'one_off' AND sb.is_published AND sb.owner_team_id IS NULL
       AND sb.currency = 'USD' AND jsonb_array_length(sb.stage_template) >= 2
       AND NOT org.fn_is_minor(sb.freelancer_profile_id)
     ORDER BY sb.slug LIMIT 1;
    SELECT sb.id, sb.freelancer_profile_id AS seller INTO v_task
      FROM marketplace.service_blueprints sb
     WHERE sb.delivery_model = 'direct_deliverable' AND sb.is_published AND sb.owner_team_id IS NULL
       AND sb.currency = 'USD' AND sb.price_cents > 0 AND NOT org.fn_is_minor(sb.freelancer_profile_id)
     ORDER BY sb.slug LIMIT 1;
    IF v_oneoff.id IS NULL OR v_task.id IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: one_off=% task=% — run deno task db:reset', v_oneoff.id, v_task.id;
    END IF;

    -- A business whose owner already holds spend and approve_spend on its USD wallet.
    SELECT b.id, b.owner_user_id AS owner, w.id AS wallet INTO v_biz
      FROM org.business_profiles b
      JOIN finance.wallets w ON w.owner_type = 'business' AND w.owner_id = b.id AND w.currency = 'USD'
      JOIN finance.vault_permissions vp ON vp.wallet_id = w.id AND vp.member_user_id = b.owner_user_id
     WHERE b.status = 'active' AND b.owner_user_id NOT IN (v_oneoff.seller, v_task.seller)
       AND 'spend'::finance.vault_capability = ANY (vp.capabilities)
       AND 'approve_spend'::finance.vault_capability = ANY (vp.capabilities)
     ORDER BY (b.kyb_status = 'verified') DESC, b.id LIMIT 1;
    IF v_biz.id IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: no active business with a USD wallet its owner spends from — run deno task db:reset';
    END IF;

    -- Two adults who sell neither listing and are not yet in this business.
    SELECT u.user_id INTO v_buyer FROM org.users_public u
     WHERE u.user_id NOT IN (v_oneoff.seller, v_task.seller, v_biz.owner)
       AND NOT org.fn_is_minor(u.user_id)
       AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.business_members bm WHERE bm.business_id = v_biz.id AND bm.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm JOIN marketplace.service_blueprints sb
                         ON sb.owner_team_id = tm.team_id WHERE tm.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    SELECT u.user_id INTO v_member FROM org.users_public u
     WHERE u.user_id NOT IN (v_oneoff.seller, v_task.seller, v_biz.owner, v_buyer)
       AND NOT org.fn_is_minor(u.user_id)
       AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.business_members bm WHERE bm.business_id = v_biz.id AND bm.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
     ORDER BY u.user_id DESC LIMIT 1;
    IF v_buyer IS NULL OR v_member IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no adult buyer / member'; END IF;

    SELECT r.id INTO v_admin_role FROM org.business_roles r WHERE r.business_id = v_biz.id AND r.preset = 'admin';
    SELECT r.id INTO v_member_role FROM org.business_roles r WHERE r.business_id = v_biz.id AND r.preset = 'member';
    INSERT INTO org.business_members (business_id, user_id, role_id, role, status)
    VALUES (v_biz.id, v_buyer, v_admin_role, 'admin', 'active'),
           (v_biz.id, v_member, v_member_role, 'member', 'active');
    -- The buyer buys for the business: `purchase` on the workspace, `spend` on the vault.
    UPDATE org.business_members SET granted_capabilities = ARRAY['purchase']::org.workspace_capability[]
     WHERE business_id = v_biz.id AND user_id = v_buyer;
    INSERT INTO finance.vault_permissions (wallet_id, member_user_id, capabilities)
    VALUES (v_biz.wallet, v_buyer, ARRAY['view', 'add_funds', 'spend', 'approve_spend']::finance.vault_capability[])
    ON CONFLICT (wallet_id, member_user_id) DO UPDATE SET capabilities = EXCLUDED.capabilities;
    -- The plain member reads the business's work and moves none of its money.
    INSERT INTO finance.vault_permissions (wallet_id, member_user_id, capabilities)
    VALUES (v_biz.wallet, v_member, ARRAY['view']::finance.vault_capability[])
    ON CONFLICT (wallet_id, member_user_id) DO UPDATE SET capabilities = EXCLUDED.capabilities;

    -- The buyer's envelope: US$5,000 a transaction, US$10,000 in all, nothing spent. The owner's own
    -- envelope is uncapped and empty, so a count against it shows.
    DELETE FROM finance.spending_limits WHERE wallet_id = v_biz.wallet AND member_user_id IN (v_buyer, v_biz.owner);
    INSERT INTO finance.spending_limits (wallet_id, member_user_id, cap_cents, per_transaction_cents, period_interval, spent_cents)
    VALUES (v_biz.wallet, v_buyer, 1000000, 500000, 'total', 0),
           (v_biz.wallet, v_biz.owner, NULL, NULL, 'total', 0);

    -- KYB verified, no threshold (the wallet's or the platform's), and money to spend.
    UPDATE org.business_profiles SET kyb_status = 'verified' WHERE id = v_biz.id;
    UPDATE finance.wallets SET approval_threshold_cents = NULL WHERE id = v_biz.wallet;
    UPDATE security.platform_params SET value = '{"default": 0}'::jsonb WHERE key = 'vault_approval_threshold_cents';
    PERFORM finance.fn_wallet_credit(v_biz.id, 'business', 'USD', 5000000, 'topup', 'inbound_payments', gen_random_uuid());

    -- Every charged milestone priced: milestone 1 US$1,200, each later one US$800; the Task US$1,900.
    UPDATE marketplace.service_blueprints
       SET stage_template = (
           SELECT jsonb_agg(CASE WHEN s.ord = 1 THEN s.value || '{"priceCents": 120000}'::jsonb
                                 ELSE s.value || '{"priceCents": 80000}'::jsonb END ORDER BY s.ord)
             FROM jsonb_array_elements(stage_template) WITH ORDINALITY AS s (value, ord))
     WHERE id = v_oneoff.id;
    UPDATE marketplace.service_blueprints SET price_cents = 190000 WHERE id = v_task.id;

    -- A team and one of its members who spends from its USD wallet (so its basket is theirs to pay).
    SELECT w.owner_id, vp.member_user_id INTO v_team, v_team_payer
      FROM finance.wallets w
      JOIN finance.vault_permissions vp ON vp.wallet_id = w.id
      JOIN org.team_members tm ON tm.team_id = w.owner_id AND tm.user_id = vp.member_user_id AND tm.status = 'active'
     WHERE w.owner_type = 'team' AND w.currency = 'USD'
       AND 'spend'::finance.vault_capability = ANY (vp.capabilities)
       AND vp.member_user_id <> v_task.seller AND NOT org.fn_is_minor(vp.member_user_id)
     ORDER BY w.owner_id, vp.member_user_id LIMIT 1;

    -- The fixture's credit has no payment behind it, so the identity is measured from here on.
    PERFORM set_config('probe.imbalance', pg_temp.imbalance()::text, true);
    PERFORM set_config('probe.oneoff', v_oneoff.id::text, true);
    PERFORM set_config('probe.seller', v_oneoff.seller::text, true);
    PERFORM set_config('probe.task', v_task.id::text, true);
    PERFORM set_config('probe.biz', v_biz.id::text, true);
    PERFORM set_config('probe.owner', v_biz.owner::text, true);
    PERFORM set_config('probe.wallet', v_biz.wallet::text, true);
    PERFORM set_config('probe.buyer', v_buyer::text, true);
    PERFORM set_config('probe.member', v_member::text, true);
    PERFORM set_config('probe.team', COALESCE(v_team::text, ''), true);
    PERFORM set_config('probe.team_payer', COALESCE(v_team_payer::text, ''), true);
    RAISE NOTICE 'fixture one_off=% seller=% task=% business=% owner=% wallet=% buyer=% member=% team=% (paid by %)',
        v_oneoff.id, v_oneoff.seller, v_task.id, v_biz.id, v_biz.owner, v_biz.wallet, v_buyer, v_member, v_team, v_team_payer;
END $$;
-- #endregion

-- #region 1. The door's signature and grants
DO $$
DECLARE
    v_args text[];
BEGIN
    SELECT array_agg(pg_catalog.pg_get_function_identity_arguments(p.oid)) INTO v_args
      FROM pg_catalog.pg_proc p
     WHERE p.proname = 'fn_buy_scoped_service' AND p.pronamespace = 'marketplace'::regnamespace;
    IF pg_catalog.cardinality(v_args) <> 1 OR v_args[1] !~ 'p_client_business_id uuid$' THEN
        RAISE EXCEPTION 'FAIL 1 fn_buy_scoped_service overloads: %', v_args;
    END IF;
    IF has_function_privilege('authenticated',
           'marketplace.fn_buy_scoped_service(uuid, text, jsonb, date, boolean, text, jsonb, boolean, uuid)', 'EXECUTE')
       OR has_function_privilege('anon',
           'marketplace.fn_buy_scoped_service(uuid, text, jsonb, date, boolean, text, jsonb, boolean, uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 1 a client role may execute the purchase door';
    END IF;
    RAISE NOTICE 'PASS 1 one purchase door, carrying the business, executable by no client role';
END $$;
-- #endregion

-- #region 2. The door's own backstop
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.s('member')::uuid);
    BEGIN
        PERFORM marketplace.fn_buy_scoped_service(pg_temp.s('task')::uuid, 'Probe brief', '{}', NULL, false,
            'probe-mk56-2a', NULL, false, pg_temp.s('biz')::uuid);
        RAISE EXCEPTION 'FAIL 2 a member who may not purchase bought for the business';
    EXCEPTION WHEN SQLSTATE 'PK403' THEN
        RAISE NOTICE 'PASS 2 a caller who may not purchase for the business is refused PK403 (%)', SQLERRM;
    END;
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);
    BEGIN
        PERFORM marketplace.fn_buy_scoped_service(pg_temp.s('oneoff')::uuid, 'Probe brief', '{}', NULL, true,
            'probe-mk56-2b', '[{"ord": 1, "price": 1000}]'::jsonb, false, pg_temp.s('biz')::uuid);
        RAISE EXCEPTION 'FAIL 2 a quote offer''s terms were bought for a business';
    EXCEPTION WHEN SQLSTATE 'PU422' THEN
        RAISE NOTICE 'PASS 2 a custom offer is never bought for a business (PU422)';
    END;
END $$;
-- #endregion

-- #region 3. Who pays: the business, under the spend gate's one count
DO $$
DECLARE
    v_line uuid;
    v_out jsonb;
    v_ol record;
    v_p record;
    v_e record;
    v_b0 bigint := pg_temp.biz_balance();
    v_personal0 bigint := pg_temp.person_balance(pg_temp.s('buyer')::uuid);
    v_spent0 bigint := pg_temp.spent(pg_temp.s('buyer')::uuid);
    v_order record;
BEGIN
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);
    v_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('oneoff')::uuid, 'one_off_service',
        jsonb_build_object('targetDate', to_char(current_date + 21, 'YYYY-MM-DD')));
    v_out := pg_temp.pay(v_line, 120000, 124200, 'probe-mk56-3');
    SELECT * INTO v_order FROM finance.orders WHERE id = (v_out ->> 'order_id')::uuid;
    SELECT * INTO v_ol FROM finance.order_lines WHERE order_id = v_order.id;
    SELECT * INTO v_p FROM projects.projects WHERE id = v_ol.project_id;
    SELECT * INTO v_e FROM finance.escrows WHERE id = v_ol.escrow_id;

    IF v_order.owner_type <> 'business' OR v_order.owner_id <> pg_temp.s('biz')::uuid OR v_order.total_minor <> 124200
       OR v_order.client_fee_minor <> 4200 THEN
        RAISE EXCEPTION 'FAIL 3 the order is not the business''s: %', to_jsonb(v_order);
    END IF;
    IF v_p.owner_user_id <> pg_temp.s('seller')::uuid OR v_p.client_business_id IS DISTINCT FROM pg_temp.s('biz')::uuid
       OR v_p.client_user_id IS DISTINCT FROM pg_temp.s('buyer')::uuid OR v_p.status <> 'active'
       OR v_p.format <> 'one_off' THEN
        RAISE EXCEPTION 'FAIL 3 engagement owner=% client_business=% client_user=% status=%',
            v_p.owner_user_id, v_p.client_business_id, v_p.client_user_id, v_p.status;
    END IF;
    RAISE NOTICE 'PASS 3 the seller owns the engagement, the business is its client, the buyer its client person';
    IF v_e.status <> 'held' OR v_e.amount_cents <> 120000 OR v_e.client_fee_cents <> 4200
       OR v_e.payer_business_id IS DISTINCT FROM pg_temp.s('biz')::uuid
       OR v_e.payer_user_id IS NOT NULL OR v_e.payee_id IS NOT NULL OR v_e.project_stage_id <> v_ol.stage_id
       OR (SELECT count(*) FROM finance.escrows WHERE ticket_id = v_ol.ticket_id) <> 1 THEN
        RAISE EXCEPTION 'FAIL 3 escrow %', to_jsonb(v_e);
    END IF;
    RAISE NOTICE 'PASS 3 one escrow held on milestone 1 at 120000 + 4200, the business its payer, unclaimed';
    IF pg_temp.biz_balance() <> v_b0 - 124200
       OR pg_temp.person_balance(pg_temp.s('buyer')::uuid) <> v_personal0 THEN
        RAISE EXCEPTION 'FAIL 3 wallets: business % -> %, buyer % -> %', v_b0, pg_temp.biz_balance(),
            v_personal0, pg_temp.person_balance(pg_temp.s('buyer')::uuid);
    END IF;
    RAISE NOTICE 'PASS 3 the business wallet fell by exactly 124200; the buyer''s own wallet did not move';
    IF pg_temp.spent(pg_temp.s('buyer')::uuid) <> v_spent0 + 124200 THEN
        RAISE EXCEPTION 'FAIL 3 envelope: % -> % (want +124200, counted once)', v_spent0, pg_temp.spent(pg_temp.s('buyer')::uuid);
    END IF;
    RAISE NOTICE 'PASS 3 the buyer''s envelope counted the charge once (+124200)';
    IF v_ol.fulfilment <> 'engagement' OR v_ol.ticket_id IS NULL
       OR (SELECT due_date::date FROM projects.tickets WHERE id = v_ol.ticket_id) <> current_date + 21
       OR (SELECT owner_user_id FROM projects.tickets WHERE id = v_ol.ticket_id) <> pg_temp.s('buyer')::uuid THEN
        RAISE EXCEPTION 'FAIL 3 order line %', to_jsonb(v_ol);
    END IF;
    RAISE NOTICE 'PASS 3 the line links the engagement; the master ticket is the buyer''s, due on the target date';

    PERFORM set_config('probe.project', v_p.id::text, true);
    PERFORM set_config('probe.ticket', v_ol.ticket_id::text, true);
END $$;
-- #endregion

-- #region 4. The engagement is the business's
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(pg_temp.s('member')::uuid);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM projects.projects WHERE id = pg_temp.s('project')::uuid) THEN
        RAISE EXCEPTION 'FAIL 4 an active member of the business cannot read its engagement';
    END IF;
    IF projects.fn_can_fund_project(pg_temp.s('project')::uuid) THEN
        RAISE EXCEPTION 'FAIL 4 a member who cannot spend may fund the engagement';
    END IF;
    RAISE NOTICE 'PASS 4 an active member who cannot spend reads the engagement and may not fund it';
END $$;
SELECT pg_temp.act(pg_temp.s('owner')::uuid);
DO $$
BEGIN
    IF NOT projects.fn_can_fund_project(pg_temp.s('project')::uuid) THEN
        RAISE EXCEPTION 'FAIL 4 the business owner may not fund the business''s engagement';
    END IF;
    RAISE NOTICE 'PASS 4 the business owner (vault spend) may fund it';
END $$;
SELECT pg_temp.act(pg_temp.s('buyer')::uuid);
DO $$
BEGIN
    IF NOT projects.fn_can_fund_project(pg_temp.s('project')::uuid) THEN
        RAISE EXCEPTION 'FAIL 4 the buyer may not fund the engagement they bought';
    END IF;
    RAISE NOTICE 'PASS 4 the buyer may fund it';
END $$;
RESET ROLE;
-- #endregion

-- #region 5. Milestone 2, funded by another funder
DO $$
DECLARE
    v_m2 uuid;
    v_out jsonb;
    v_e record;
    v_b0 bigint := pg_temp.biz_balance();
    v_owner0 bigint := pg_temp.spent(pg_temp.s('owner')::uuid);
    v_buyer0 bigint := pg_temp.spent(pg_temp.s('buyer')::uuid);
BEGIN
    SELECT ps.id INTO v_m2 FROM projects.project_stages ps
     WHERE ps.project_id = pg_temp.s('project')::uuid ORDER BY ps.sort_order OFFSET 1 LIMIT 1;
    PERFORM pg_temp.act(pg_temp.s('member')::uuid);
    BEGIN
        PERFORM projects.fund_ticket(pg_temp.s('project')::uuid, pg_temp.s('ticket')::uuid, ARRAY[v_m2]);
        RAISE EXCEPTION 'FAIL 5 a member who cannot spend funded milestone 2';
    EXCEPTION WHEN SQLSTATE 'PK403' THEN
        RAISE NOTICE 'PASS 5 a member who is not a funder is refused PK403 (%)', SQLERRM;
    END;

    PERFORM pg_temp.act(pg_temp.s('owner')::uuid);
    v_out := projects.fund_ticket(pg_temp.s('project')::uuid, pg_temp.s('ticket')::uuid, ARRAY[v_m2]);
    SELECT * INTO v_e FROM finance.escrows
     WHERE ticket_id = pg_temp.s('ticket')::uuid AND project_stage_id = v_m2;
    IF v_e.status <> 'reserved' OR v_e.amount_cents <> 80000 OR v_e.client_fee_cents <> 2800
       OR v_e.payer_business_id IS DISTINCT FROM pg_temp.s('biz')::uuid
       OR pg_temp.biz_balance() <> v_b0 - 82800 THEN
        RAISE EXCEPTION 'FAIL 5 milestone 2: % (balance % -> %)', to_jsonb(v_e), v_b0, pg_temp.biz_balance();
    END IF;
    IF pg_temp.spent(pg_temp.s('owner')::uuid) <> v_owner0 + 82800
       OR pg_temp.spent(pg_temp.s('buyer')::uuid) <> v_buyer0 THEN
        RAISE EXCEPTION 'FAIL 5 envelopes: funder % -> %, buyer % -> %', v_owner0, pg_temp.spent(pg_temp.s('owner')::uuid),
            v_buyer0, pg_temp.spent(pg_temp.s('buyer')::uuid);
    END IF;
    RAISE NOTICE 'PASS 5 the owner funded milestone 2: reserved at 80000 + 2800 from the business wallet, counted against the funder alone';
END $$;

-- Milestone 2 by the Chain Reaction, the way a One-Off's next milestone is funded: a fresh engagement
-- (nothing prepaid), the seller claims its ticket, the buyer accepts milestone 1's work and approves the
-- stage, which opens milestone 2 and holds it at once from the BUSINESS wallet, counted on the buyer's
-- envelope (the client person spends, Decision #427).
DO $$
DECLARE
    v_line uuid;
    v_out jsonb;
    v_ticket uuid;
    v_project uuid;
    v_m1 uuid;
    v_m2 uuid;
    v_e1 record;
    v_e2 record;
    v_b0 bigint;
    v_spent0 bigint;
    v_outcome text;
BEGIN
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);
    v_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('oneoff')::uuid, 'one_off_service', '{}');
    v_out := pg_temp.pay(v_line, 120000, 124200, 'probe-mk56-5b');
    SELECT ol.ticket_id, ol.project_id, ol.stage_id INTO v_ticket, v_project, v_m1
      FROM finance.order_lines ol WHERE ol.order_id = (v_out ->> 'order_id')::uuid;
    SELECT ps.id INTO v_m2 FROM projects.project_stages ps
     WHERE ps.project_id = v_project ORDER BY ps.sort_order OFFSET 1 LIMIT 1;

    PERFORM pg_temp.act(pg_temp.s('seller')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM projects.claim_ticket(v_ticket, pg_temp.s('seller')::uuid);
    RESET ROLE;

    v_b0 := pg_temp.biz_balance();
    v_spent0 := pg_temp.spent(pg_temp.s('buyer')::uuid);
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM projects.force_complete_stage(v_ticket);
    PERFORM projects.approve_stage(v_project, v_m1);
    RESET ROLE;

    SELECT * INTO v_e1 FROM finance.escrows WHERE ticket_id = v_ticket AND project_stage_id = v_m1;
    SELECT * INTO v_e2 FROM finance.escrows WHERE ticket_id = v_ticket AND project_stage_id = v_m2;
    SELECT h.action_type INTO v_outcome FROM projects.ticket_history h
     WHERE h.ticket_id = v_ticket AND h.action_type LIKE 'chain%' ORDER BY h.created_at DESC LIMIT 1;
    IF v_e1.status <> 'released' OR v_e1.payee_id IS DISTINCT FROM pg_temp.s('seller')::uuid THEN
        RAISE EXCEPTION 'FAIL 5 milestone 1 was not released to the seller: %', to_jsonb(v_e1);
    END IF;
    IF v_e2.status IS DISTINCT FROM 'held' OR v_e2.amount_cents <> 80000 OR v_e2.client_fee_cents <> 2800
       OR v_e2.payer_business_id IS DISTINCT FROM pg_temp.s('biz')::uuid OR v_e2.payer_user_id IS NOT NULL
       OR pg_temp.biz_balance() <> v_b0 - 82800 THEN
        RAISE EXCEPTION 'FAIL 5 the Chain Reaction did not hold milestone 2 on the business (outcome %): % (balance % -> %)',
            v_outcome, to_jsonb(v_e2), v_b0, pg_temp.biz_balance();
    END IF;
    IF pg_temp.spent(pg_temp.s('buyer')::uuid) <> v_spent0 + 82800 THEN
        RAISE EXCEPTION 'FAIL 5 the chain''s hold was not counted on the buyer''s envelope: % -> %',
            v_spent0, pg_temp.spent(pg_temp.s('buyer')::uuid);
    END IF;
    RAISE NOTICE 'PASS 5 the Chain Reaction: approving milestone 1 paid the seller and opened milestone 2, held at 80000 + 2800 from the business wallet and counted on the buyer''s envelope';
END $$;
-- #endregion

-- #region 6. The whole-project prepay, a deadline bonus and a Task, from a business basket
DO $$
DECLARE
    v_n integer;
    v_line uuid;
    v_out jsonb;
    v_ol record;
BEGIN
    SELECT jsonb_array_length(stage_template) INTO v_n FROM marketplace.service_blueprints WHERE id = pg_temp.s('oneoff')::uuid;
    -- The buyer's envelope is raised for the larger charges; its counting was proved in 3.
    UPDATE finance.spending_limits SET per_transaction_cents = NULL, cap_cents = NULL
     WHERE wallet_id = pg_temp.s('wallet')::uuid AND member_user_id = pg_temp.s('buyer')::uuid;
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);

    v_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('oneoff')::uuid, 'one_off_service',
        '{"fundingScope": "whole_project"}');
    v_out := pg_temp.pay(v_line, 120000 + 80000 * (v_n - 1), 124200 + 82800 * (v_n - 1), 'probe-mk56-6a');
    SELECT * INTO v_ol FROM finance.order_lines WHERE order_id = (v_out ->> 'order_id')::uuid;
    IF v_ol.subtitle <> 'Every milestone funded'
       OR (SELECT count(*) FROM finance.escrows WHERE ticket_id = v_ol.ticket_id AND status = 'reserved'
              AND payer_business_id = pg_temp.s('biz')::uuid) <> v_n - 1
       OR (SELECT client_business_id FROM projects.projects WHERE id = v_ol.project_id) IS DISTINCT FROM pg_temp.s('biz')::uuid THEN
        RAISE EXCEPTION 'FAIL 6 whole-project order line %', to_jsonb(v_ol);
    END IF;
    RAISE NOTICE 'PASS 6 the whole-project prepay: milestone 1 held, % reserved, all on the business', v_n - 1;

    -- A deadline bonus beside the target date: the line charges milestone 1 and its 10% bonus, the order
    -- adds the service fee on the milestone's price alone, and the business's escrow holds all three.
    v_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('oneoff')::uuid, 'one_off_service',
        jsonb_build_object('targetDate', to_char(current_date + 21, 'YYYY-MM-DD'), 'deadlineBonus', true));
    v_out := pg_temp.pay(v_line, 132000, 136200, 'probe-mk56-6c');
    SELECT * INTO v_ol FROM finance.order_lines WHERE order_id = (v_out ->> 'order_id')::uuid;
    IF v_ol.line_total_minor <> 132000 OR v_ol.client_fee_minor <> 4200
       OR NOT (SELECT allow_deadline_bonuses FROM projects.projects WHERE id = v_ol.project_id)
       OR (SELECT client_business_id FROM projects.projects WHERE id = v_ol.project_id) IS DISTINCT FROM pg_temp.s('biz')::uuid
       OR NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = v_ol.escrow_id AND e.status = 'held'
                       AND e.payer_business_id = pg_temp.s('biz')::uuid AND e.amount_cents = 120000
                       AND e.deadline_bonus_cents = 12000 AND e.client_fee_cents = 4200
                       AND e.hold_total_cents = 136200 AND e.bonus_deadline_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL 6 bonus order line %', to_jsonb(v_ol);
    END IF;
    RAISE NOTICE 'PASS 6 a deadline bonus from a business basket: 136200 charged, the escrow holds 120000, its 12000 bonus and the 4200 fee on the 120000';

    v_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('task')::uuid, 'single_service_task', '{}');
    v_out := pg_temp.pay(v_line, 190000, 196400, 'probe-mk56-6b');
    SELECT * INTO v_ol FROM finance.order_lines WHERE order_id = (v_out ->> 'order_id')::uuid;
    IF v_ol.project_id IS NULL OR v_ol.line_total_minor <> 190000
       OR (SELECT structure_variation FROM projects.projects WHERE id = v_ol.project_id) <> 'single_task'
       OR (SELECT client_business_id FROM projects.projects WHERE id = v_ol.project_id) IS DISTINCT FROM pg_temp.s('biz')::uuid
       OR NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = v_ol.escrow_id AND e.status = 'held'
                       AND e.payer_business_id = pg_temp.s('biz')::uuid AND e.amount_cents = 190000
                       AND e.client_fee_cents = 6400) THEN
        RAISE EXCEPTION 'FAIL 6 Task order line %', to_jsonb(v_ol);
    END IF;
    RAISE NOTICE 'PASS 6 a Task from a business basket: single_task, held at 190000 and the capped 6400 fee on the business';

    -- Back to the fixture's envelope for 7.
    UPDATE finance.spending_limits SET per_transaction_cents = 500000, cap_cents = 1000000, spent_cents = 0
     WHERE wallet_id = pg_temp.s('wallet')::uuid AND member_user_id = pg_temp.s('buyer')::uuid;
END $$;
-- #endregion

-- #region 7. Refusals that write nothing, and the approval that lets the line pay
DO $$
DECLARE
    v_line uuid;
    v_basket uuid;
    v_projects bigint;
    v_orders bigint;
    v_escrows bigint;
    v_b0 bigint;
    v_n integer;
    v_unit bigint;
    v_whole bigint;
    v_detail text;
    v_approval uuid;
    v_out jsonb;
    v_sa record;
    v_quote_line uuid;
BEGIN
    SELECT jsonb_array_length(stage_template) INTO v_n FROM marketplace.service_blueprints WHERE id = pg_temp.s('oneoff')::uuid;
    SELECT count(*) INTO v_projects FROM projects.projects;
    SELECT count(*) INTO v_orders FROM finance.orders;
    SELECT count(*) INTO v_escrows FROM finance.escrows;
    v_b0 := pg_temp.biz_balance();
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);

    -- Over the buyer's US$5,000-a-transaction envelope: the whole-project prepay of a One-Off priced
    -- over it is refused, bound to the basket.
    UPDATE marketplace.service_blueprints
       SET stage_template = (
           SELECT jsonb_agg(CASE WHEN s.ord = 1 THEN s.value || '{"priceCents": 120000}'::jsonb
                                 ELSE s.value || '{"priceCents": 450000}'::jsonb END ORDER BY s.ord)
             FROM jsonb_array_elements(stage_template) WITH ORDINALITY AS s (value, ord))
     WHERE id = pg_temp.s('oneoff')::uuid;
    -- 3.5% of 450000 is 15750: each later milestone carries the capped 6400.
    v_unit := 120000 + 450000 * (v_n - 1);
    v_whole := 124200 + 456400 * (v_n - 1);
    v_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('oneoff')::uuid, 'one_off_service',
        '{"fundingScope": "whole_project"}');
    v_basket := pg_temp.basket_of(v_line);
    BEGIN
        PERFORM pg_temp.pay(v_line, v_unit, v_whole, 'probe-mk56-7a');
        RAISE EXCEPTION 'FAIL 7 a charge over the buyer''s envelope was paid';
    EXCEPTION WHEN SQLSTATE 'PA403' THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        IF SQLERRM !~ '^over_limit:' OR (v_detail::jsonb ->> 'ref_table') <> 'baskets'
           OR (v_detail::jsonb ->> 'ref_id')::uuid <> v_basket THEN
            RAISE EXCEPTION 'FAIL 7 over-envelope refusal % / %', SQLERRM, v_detail;
        END IF;
        RAISE NOTICE 'PASS 7 over the envelope: PA403 over_limit, bound to the basket';
    END;

    -- An approval PENDING for the basket: the line still waits, unpaid.
    v_approval := (finance.request_spend_approval(pg_temp.s('wallet')::uuid, v_whole, 'Probe: the whole engagement',
        'baskets', v_basket) ->> 'id')::uuid;
    BEGIN
        PERFORM pg_temp.pay(v_line, v_unit, v_whole, 'probe-mk56-7b');
        RAISE EXCEPTION 'FAIL 7 a line paid while its approval was pending';
    EXCEPTION WHEN SQLSTATE 'PA403' THEN
        RAISE NOTICE 'PASS 7 while the approval is pending the line waits (PA403 %)', split_part(SQLERRM, ':', 1);
    END;
    IF (SELECT purchased_at FROM finance.basket_items WHERE id = v_line) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 7 the pending line left the basket';
    END IF;

    -- No KYB.
    UPDATE org.business_profiles SET kyb_status = 'pending' WHERE id = pg_temp.s('biz')::uuid;
    v_quote_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('task')::uuid, 'single_service_task', '{}');
    BEGIN
        PERFORM pg_temp.pay(v_quote_line, 190000, 196400, 'probe-mk56-7c');
        RAISE EXCEPTION 'FAIL 7 a business without KYB paid';
    EXCEPTION WHEN SQLSTATE 'PK403' THEN
        RAISE NOTICE 'PASS 7 without KYB: PK403 (%)', SQLERRM;
    END;
    UPDATE org.business_profiles SET kyb_status = 'verified' WHERE id = pg_temp.s('biz')::uuid;

    -- A member who is not a funder.
    PERFORM pg_temp.act(pg_temp.s('member')::uuid);
    BEGIN
        PERFORM pg_temp.pay(v_quote_line, 190000, 196400, 'probe-mk56-7d');
        RAISE EXCEPTION 'FAIL 7 a member who cannot spend paid';
    EXCEPTION WHEN SQLSTATE '42501' THEN
        RAISE NOTICE 'PASS 7 a member who is not a funder: 42501 (%)', SQLERRM;
    END;
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);

    -- A team basket, paid by a member who spends from the team's wallet.
    IF pg_temp.s('team') = '' THEN
        RAISE NOTICE 'SKIP 7 no team member spends from a USD team wallet in the seed';
    ELSE
        PERFORM pg_temp.act(pg_temp.s('team_payer')::uuid);
        v_quote_line := pg_temp.scoped_line('team', pg_temp.s('team')::uuid, pg_temp.s('task')::uuid, 'single_service_task', '{}');
        BEGIN
            PERFORM pg_temp.pay(v_quote_line, 190000, 196400, 'probe-mk56-7e');
            RAISE EXCEPTION 'FAIL 7 a team bought a Task';
        EXCEPTION WHEN SQLSTATE 'PU422' THEN
            RAISE NOTICE 'PASS 7 a team basket: PU422 (%)', SQLERRM;
        END;
        PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);
    END IF;

    -- A custom offer in a business basket.
    v_quote_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('oneoff')::uuid, 'one_off_service',
        jsonb_build_object('quoteOfferId', gen_random_uuid()));
    BEGIN
        PERFORM pg_temp.pay(v_quote_line, 120000, 124200, 'probe-mk56-7f');
        RAISE EXCEPTION 'FAIL 7 a custom offer was paid from a business basket';
    EXCEPTION WHEN SQLSTATE 'PU422' THEN
        RAISE NOTICE 'PASS 7 a custom offer in a business basket: PU422 (%)', SQLERRM;
    END;

    IF (SELECT count(*) FROM projects.projects) <> v_projects OR (SELECT count(*) FROM finance.orders) <> v_orders
       OR (SELECT count(*) FROM finance.escrows) <> v_escrows OR pg_temp.biz_balance() <> v_b0 THEN
        RAISE EXCEPTION 'FAIL 7 a refused checkout left a project, an order, an escrow or a debit behind';
    END IF;
    RAISE NOTICE 'PASS 7 every refusal left no project, order, escrow or debit';

    -- Another member with approve_spend approves it; the same basket now pays, and the approval is spent.
    PERFORM pg_temp.act(pg_temp.s('owner')::uuid);
    PERFORM finance.decide_spend_approval(v_approval, 'approve');
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);
    v_out := pg_temp.pay(v_line, v_unit, v_whole, 'probe-mk56-7g');
    SELECT * INTO v_sa FROM finance.spend_approvals WHERE id = v_approval;
    IF v_sa.consumed_at IS NULL OR v_sa.consumed_ref_table <> 'baskets' OR v_sa.consumed_ref_id <> v_basket
       OR pg_temp.spent(pg_temp.s('buyer')::uuid) <> v_whole
       OR pg_temp.biz_balance() <> v_b0 - v_whole
       OR NOT EXISTS (SELECT 1 FROM finance.order_lines ol JOIN projects.projects p ON p.id = ol.project_id
                       WHERE ol.order_id = (v_out ->> 'order_id')::uuid AND p.client_business_id = pg_temp.s('biz')::uuid) THEN
        RAISE EXCEPTION 'FAIL 7 approved payment: approval % spent % balance % -> %', to_jsonb(v_sa),
            pg_temp.spent(pg_temp.s('buyer')::uuid), v_b0, pg_temp.biz_balance();
    END IF;
    RAISE NOTICE 'PASS 7 once approved the basket pays (%): the approval is consumed and the spend counted past the cap', v_whole;
END $$;
-- #endregion

-- #region 8. The card path: a top-up of the business wallet that pays the basket
DO $$
DECLARE
    v_line uuid;
    v_payment uuid;
    v_out jsonb;
    v_p finance.inbound_payments;
    v_b0 bigint := pg_temp.biz_balance();
BEGIN
    UPDATE finance.spending_limits SET spent_cents = 0
     WHERE wallet_id = pg_temp.s('wallet')::uuid AND member_user_id = pg_temp.s('buyer')::uuid;
    PERFORM pg_temp.act(pg_temp.s('buyer')::uuid);
    v_line := pg_temp.scoped_line('business', pg_temp.s('biz')::uuid, pg_temp.s('task')::uuid, 'single_service_task', '{}');
    PERFORM pg_temp.act(NULL);
    INSERT INTO finance.inbound_payments (
        purpose, wallet_id, amount_cents, currency, status, lock_status, provider, provider_ref,
        idempotency_key, created_by, checkout
    ) VALUES (
        'wallet_topup', pg_temp.s('wallet')::uuid, 196400, 'USD', 'processing', 'not_applicable', 'stripe',
        'pi_probe_mk56_card', 'probe-mk56-card', pg_temp.s('buyer')::uuid,
        jsonb_build_object('basket_id', pg_temp.basket_of(v_line), 'item_ids', jsonb_build_array(v_line),
            'currency', 'USD', 'units', jsonb_build_object(v_line::text, 190000), 'promo_code', NULL,
            'order_key', 'probe-mk56-card-order')
    ) RETURNING id INTO v_payment;
    v_out := finance.settle_card_payment('evt_probe_mk56_card', 'pi_probe_mk56_card', 196400, 'USD', false);
    SELECT * INTO v_p FROM finance.inbound_payments WHERE id = v_payment;
    IF v_p.status::text <> 'succeeded' OR v_p.order_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM finance.order_lines ol JOIN projects.projects p ON p.id = ol.project_id
                       JOIN finance.escrows e ON e.id = ol.escrow_id
                       WHERE ol.order_id = v_p.order_id AND p.client_business_id = pg_temp.s('biz')::uuid
                         AND p.client_user_id = pg_temp.s('buyer')::uuid AND e.status = 'held'
                         AND e.payer_business_id = pg_temp.s('biz')::uuid AND e.hold_total_cents = 196400)
       OR pg_temp.biz_balance() <> v_b0 THEN
        RAISE EXCEPTION 'FAIL 8 card settlement: status % order % error % balance % -> %',
            v_p.status, v_p.order_id, v_p.order_error, v_b0, pg_temp.biz_balance();
    END IF;
    RAISE NOTICE 'PASS 8 a card top-up of the business wallet placed the order: the Task is the business''s engagement, held at 190000 + 6400, the top-up spent exactly';
END $$;
-- #endregion

-- #region 9. Conservation
DO $$
BEGIN
    IF pg_temp.imbalance() IS DISTINCT FROM pg_temp.s('imbalance')::jsonb THEN
        RAISE EXCEPTION 'FAIL 9 conservation: the identity moved from % to %', pg_temp.s('imbalance'), pg_temp.imbalance();
    END IF;
    RAISE NOTICE 'PASS 9 conservation: every purchase, funding and refusal above left each currency''s imbalance where it was';
END $$;
-- #endregion

ROLLBACK;
