-- ============================================================================
-- 00001210 functions finance kyc wallet
-- Consolidated verbatim from: 20260723091000_finance_verification_kyc.sql, 20260723092000_finance_payment_methods_money_movement.sql, 20260723093000_finance_vault_governance.sql
-- ============================================================================

-- Stripe Connect account id (placeholder; no PII)
-- #endregion

-- #region 5. Gating predicates (the checks the hire/join/fund functions MUST enforce)
-- The earning gate is wired (Decision #196): every door that lands a gig or seats a team member calls
-- finance.fn_assert_payout_ready — apply_to_seat · apply_to_project · redeem_invite_link ·
-- assign_from_application · fn_apply_invitation_decision · fn_assign_ticket_core (claim, manual pin,
-- round-robin, parallel stream) · org.create_workspace (team) · org.respond_to_workspace_invitation
-- (team) · org.transfer_workspace_ownership (team successor). Withdrawing earnings from a `user` or `team` wallet needs it too (finance.begin_payout).
-- Where a seller earns without a ticket (Decision #337, ruling M4) it bites at publishing a product or
-- session listing (catalogue.trg_listings_publish_payout_gate), at switching paid calls on
-- (scheduling.trg_call_settings_paid_gate) and, as finance.fn_assert_seller_payout_ready, at booking a
-- session or seat (projects.reserve_seat · fn_confirm_seat · fn_book_session_slot).

-- A freelancer may earn (land a gig / join a team) only when KYC-verified AND payout-ready.
CREATE OR REPLACE FUNCTION finance.fn_freelancer_payout_ready(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, public
AS $$
    SELECT COALESCE((
        SELECT fp.kyc_status = 'verified'::finance.kyc_status AND fp.payout_ready
        FROM org.freelancer_profiles fp
        WHERE fp.user_id = p_user
    ), false);
$$;

-- The people a team's release would pay a share to (finance.fn_team_split_plan), by the same rules:
-- the template applied is the one the team's plan unlocks (a stored template it no longer holds is
-- co_op, Decision #337 ruling M10 (a)). Every active member holding a contribution stake, plus the
-- finder under an applied finders_fee rule while the finder is still an active member. A team whose
-- applied template is benevolent_dictator pays only its vault, so it has none. plpgsql, not sql:
-- fn_has_entitlement is created later (00001220), and a sql body is checked when it is created.
CREATE OR REPLACE FUNCTION finance.fn_team_shareholders(p_team uuid)
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_finder uuid;
    v_finder_bp integer;
BEGIN
    SELECT r.rule_type::text, r.finder_user_id, COALESCE(r.finder_bp, 0)
      INTO v_type, v_finder, v_finder_bp
      FROM finance.split_rules r WHERE r.team_id = p_team AND r.active;
    v_type := COALESCE(v_type, 'co_op');
    IF v_type <> 'co_op' AND NOT finance.fn_has_entitlement('team', p_team,
            ('split_template_' || v_type)::finance.entitlement_key) THEN
        v_type := 'co_op';
    END IF;
    IF v_type = 'benevolent_dictator' THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT ca.member_user_id
      FROM finance.contribution_agreements ca
      JOIN org.team_members tm
        ON tm.team_id = ca.team_id AND tm.user_id = ca.member_user_id AND tm.status = 'active'
     WHERE ca.team_id = p_team AND ca.percent_bp > 0
    UNION
    SELECT tm.user_id
      FROM org.team_members tm
     WHERE v_type = 'finders_fee' AND v_finder_bp > 0
       AND tm.team_id = p_team AND tm.user_id = v_finder AND tm.status = 'active';
END;
$$;

-- The earning gate (Decision #196). A `freelancer` payee must hold both halves of
-- fn_freelancer_payout_ready; a `team` payee needs every shareholder to. Refuses with PK403 and a
-- `payout_not_ready:` message; HINT says who has to act — `self` (the caller, so the app offers
-- Settings → Verification), `other` (a named freelancer) or `team` (other shareholders). DETAIL lists
-- the unready shareholders' handles to a member who can commit the team to work, and is empty for
-- anyone else.
CREATE OR REPLACE FUNCTION finance.fn_assert_payout_ready(p_payee_type text, p_payee_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_unready uuid[];
    v_handles text;
BEGIN
    IF p_payee_type = 'team' THEN
        SELECT COALESCE(array_agg(s.uid), '{}') INTO v_unready
          FROM finance.fn_team_shareholders(p_payee_id) AS s(uid)
         WHERE NOT finance.fn_freelancer_payout_ready(s.uid);
        IF cardinality(v_unready) = 0 THEN
            RETURN;
        END IF;
        IF v_uid = ANY (v_unready) THEN
            RAISE EXCEPTION USING ERRCODE = 'PK403', HINT = 'self',
                MESSAGE = 'payout_not_ready: verify your identity and add a payout account — your team can take on paid work once everyone with a share has';
        END IF;
        IF org.is_team_lead(p_payee_id) THEN
            SELECT string_agg('@' || u.username, ', ' ORDER BY u.username) INTO v_handles
              FROM org.users_public u WHERE u.user_id = ANY (v_unready);
        END IF;
        RAISE EXCEPTION USING ERRCODE = 'PK403', HINT = 'team', DETAIL = COALESCE(v_handles, ''),
            MESSAGE = 'payout_not_ready: ' || cardinality(v_unready)
                || CASE WHEN cardinality(v_unready) = 1 THEN ' member' ELSE ' members' END
                || ' of this team with a share of its earnings still need to verify their identity and add a payout account';
    END IF;

    IF finance.fn_freelancer_payout_ready(p_payee_id) THEN
        RETURN;
    END IF;
    IF p_payee_id = v_uid THEN
        RAISE EXCEPTION USING ERRCODE = 'PK403', HINT = 'self',
            MESSAGE = 'payout_not_ready: verify your identity and add a payout account before you take on paid work or join a team';
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'PK403', HINT = 'other',
        MESSAGE = 'payout_not_ready: this freelancer needs to verify their identity and add a payout account before they can take on paid work';
END;
$$;

-- The earning gate as a buyer meets it (Decision #337, ruling M4): a session or seat booked from a
-- seller who is not payout-ready — a `team` seller, any shareholder — is refused PK403
-- `payout_not_ready:` with HINT `seller`, because the buyer is not the one who can act. DETAIL is always
-- empty: a buyer is never told who on the seller's side still has to verify. The booking backstop of
-- projects.reserve_seat, fn_confirm_seat and fn_book_session_slot; publishing (the listing triggers)
-- and switching on paid calls keep finance.fn_assert_payout_ready, where the seller is the caller.
CREATE OR REPLACE FUNCTION finance.fn_assert_seller_payout_ready(p_payee_type text, p_payee_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_payee_type = 'team' THEN
        IF NOT EXISTS (
            SELECT 1 FROM finance.fn_team_shareholders(p_payee_id) AS s(uid)
             WHERE NOT finance.fn_freelancer_payout_ready(s.uid)
        ) THEN
            RETURN;
        END IF;
    ELSIF finance.fn_freelancer_payout_ready(p_payee_id) THEN
        RETURN;
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'PK403', HINT = 'seller', DETAIL = '',
        MESSAGE = 'payout_not_ready: this seller can''t take bookings until they have verified their identity and added a payout account';
END;
$$;

-- A wallet holds earnings once it has received earned money by any route (Decision #196 (4), FCA N14):
-- a credit through the pending window (any finance.pending_releases row, Decision #191); an earned
-- credit written at once, which a 0-day window does (finance.fn_is_income_reason: an escrow release, a
-- team share or vault cut, a finder's fee, a fair-exit payout, a product sale); a team distribution;
-- or a transfer in from a wallet that itself holds earnings, followed back through every transfer, so
-- earnings moved through someone's other wallets or a shared vault still count. A top-up, a refund or a
-- transfer from a wallet that never earned does not. Sticky, as #196 flag (c) says.
CREATE OR REPLACE FUNCTION finance.fn_wallet_holds_earnings(p_wallet uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN EXISTS (
        WITH RECURSIVE fed (wallet_id) AS (
            SELECT p_wallet
            UNION
            SELECT t.ref_id
              FROM fed
              JOIN finance.transactions t
                ON t.wallet_id = fed.wallet_id AND t.direction = 'credit' AND t.reason = 'transfer_in'
               AND t.ref_table = 'wallets' AND t.ref_id IS NOT NULL
        )
        SELECT 1 FROM fed
         WHERE EXISTS (SELECT 1 FROM finance.pending_releases pr WHERE pr.wallet_id = fed.wallet_id)
            OR EXISTS (
                SELECT 1 FROM finance.transactions t
                 WHERE t.wallet_id = fed.wallet_id AND t.direction = 'credit'
                   AND (finance.fn_is_income_reason(t.reason) OR t.reason = 'team_distribution')
            )
    );
END;
$$;

-- A pooled Business Wallet may be operated (funds spent/held) only once the business is KYB-verified.
CREATE OR REPLACE FUNCTION finance.fn_business_kyb_verified(p_business uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, public
AS $$
    SELECT COALESCE((
        SELECT bp.kyb_status = 'verified'::finance.kyc_status
        FROM org.business_profiles bp
        WHERE bp.id = p_business
    ), false);
$$;

-- The one KYB predicate a money door asks (FINANCE_AUDIT K4): TRUE for a business or an enterprise that
-- is not verified — a business by its Connect onboarding (fn_business_kyb_verified), an enterprise by
-- `org.enterprises.verification_level` — so its pooled money is neither spent, moved nor paid out.
-- FALSE for every other owner type, which needs no KYB. A missing row reads as not verified.
CREATE OR REPLACE FUNCTION finance.fn_kyb_missing(p_owner_type text, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_owner_type
        WHEN 'business' THEN NOT finance.fn_business_kyb_verified(p_owner_id)
        WHEN 'enterprise' THEN NOT COALESCE((
            SELECT o.verification_level = 'verified'::org.enterprise_verification_level
              FROM org.enterprises o
             WHERE o.id = p_owner_id
        ), false)
        ELSE false
    END;
$$;

-- #region Business spend gate (BUSINESSES_AUDIT BF19, BF21, BF22)
-- The approval threshold that governs ONE vault: its own `approval_threshold_cents`, else the platform's
-- `vault_approval_threshold_cents` in the vault's currency (finance.fn_param_minor, Decision #337,
-- ruling M5 (e)), else 0 (no threshold). A NULL on the wallet is "no local override" (00000017), so
-- every reader falls back the same way — the basket, the spend gate, a spend request and the auto-fund
-- drain read this, never the column.
CREATE OR REPLACE FUNCTION finance.fn_business_threshold(p_wallet uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT COALESCE(w.approval_threshold_cents,
                         finance.fn_param_minor('vault_approval_threshold_cents', w.currency))
           FROM finance.wallets w WHERE w.id = p_wallet),
        0
    );
$$;

-- The ONE gate every door that moves a business's pooled money calls, in the transaction that moves it:
-- the basket, paying on account, a transfer out, fund_stage / fund_ticket / fund_paid_revision, the card
-- escrow lock, and the escrow holds themselves. An enterprise vault is held to (b) alone (FINANCE_AUDIT
-- K4): its envelope stays its door's own check, as place_wallet_order and transfer_funds make it. Any
-- other wallet returns at once (team and personal spending keep their own rules). A business, in order:
--   (a) the business is published — org.fn_assert_business_active, else 55000 `business_not_active:`
--       (BB5): a draft or archived business spends nothing, on any door, counted or not.
--   (b) KYB — the business is verified, else PK403 `kyb_required:`.
--   (c) the ACTOR's envelope (never the project owner's) is counted by fn_check_spending_limit. Over the
--       cap or the per-transaction ceiling, an approved request for this ref may still carry it
--       (finance-model §14: over a member's cap queues for a second approver) — it is redeemed and the
--       spend counted past the cap; with none, PA403 `over_limit:` and the redeemer's DETAIL.
--   (d) the threshold (fn_business_threshold): at or above it, an approved request for this ref is
--       redeemed (finance.fn_redeem_spend_approval), else PA403 `needs_approval:`. One approval clears
--       (c) and (d) for one spend and is consumed once.
-- Counted ONCE. The earliest door the actor touches makes the full check and leaves a transaction-local
-- cover (`finance.spend_cover`, bound to this transaction's id) for the escrow holds beneath it: a
-- basket or a stage, which hold several escrows, opens a budget on the wallet that its door closes when
-- it is done (finance.fn_close_spend_cover); fund_ticket / fund_paid_revision leave their one ref for
-- the hold they call. A hold — or a ticket line of a basket — that the cover still pays for, for no
-- more than was counted, re-asserts KYB and passes without counting again, so a basket ticket line
-- counts once, against the buyer. A refused subtransaction rolls its cover back with it.
-- `p_count_envelope = false` is a CHECK, not a spend (the card escrow lock before anyone is charged):
-- KYB and the threshold are asserted, nothing is counted, consumed or covered; the settlement's
-- fund_stage / fund_ticket / fund_paid_revision run the real gate.
-- Refs name what an approval binds to: baskets · project_stages · tickets · revisions · transfers.
CREATE OR REPLACE FUNCTION finance.fn_assert_business_spend(
    p_wallet uuid,
    p_actor uuid,
    p_amount bigint,
    p_ref_table text,
    p_ref_id uuid,
    p_count_envelope boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_wallet finance.wallets;
    v_tx text := pg_catalog.pg_current_xact_id()::text;
    v_cover jsonb;
    v_ref text := p_wallet::text || '|' || COALESCE(p_ref_table, '') || ':' || COALESCE(p_ref_id::text, '');
    v_budget bigint;
    v_threshold bigint;
    v_redeemed boolean := false;
    v_detail text;
BEGIN
    SELECT * INTO v_wallet FROM finance.wallets w WHERE w.id = p_wallet;
    IF NOT FOUND OR v_wallet.owner_type NOT IN ('business', 'enterprise') OR p_amount IS NULL OR p_amount <= 0 THEN
        RETURN;
    END IF;

    IF v_wallet.owner_type = 'business' THEN
        PERFORM org.fn_assert_business_active(v_wallet.owner_id);
    END IF;

    IF finance.fn_kyb_missing(v_wallet.owner_type, v_wallet.owner_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PK403',
            MESSAGE = 'kyb_required: complete business verification (KYB) before spending from this account',
            DETAIL = pg_catalog.jsonb_build_object('wallet_id', p_wallet, v_wallet.owner_type || '_id', v_wallet.owner_id)::text;
    END IF;
    IF v_wallet.owner_type = 'enterprise' THEN
        RETURN;
    END IF;

    v_threshold := finance.fn_business_threshold(p_wallet);
    IF NOT p_count_envelope THEN
        IF v_threshold > 0 AND p_amount >= v_threshold THEN
            PERFORM finance.fn_redeem_spend_approval(p_wallet, p_actor, p_amount, p_ref_table, p_ref_id, false);
        END IF;
        RETURN;
    END IF;

    -- #region Already counted by an earlier door in this transaction
    v_cover := NULLIF(pg_catalog.current_setting('finance.spend_cover', true), '')::jsonb;
    IF v_cover IS NULL OR v_cover ->> 'tx' IS DISTINCT FROM v_tx THEN
        v_cover := pg_catalog.jsonb_build_object('tx', v_tx, 'budget', '{}'::jsonb, 'refs', '{}'::jsonb);
    END IF;
    IF (v_cover -> 'refs' ->> v_ref)::bigint >= p_amount THEN
        PERFORM pg_catalog.set_config('finance.spend_cover', (v_cover #- ARRAY['refs', v_ref])::text, true);
        RETURN;
    END IF;
    v_budget := COALESCE((v_cover -> 'budget' ->> p_wallet::text)::bigint, 0);
    IF v_budget >= p_amount THEN
        v_cover := pg_catalog.jsonb_set(v_cover, ARRAY['budget', p_wallet::text], pg_catalog.to_jsonb(v_budget - p_amount));
        v_cover := pg_catalog.jsonb_set(v_cover, ARRAY['refs', v_ref], pg_catalog.to_jsonb(p_amount));
        PERFORM pg_catalog.set_config('finance.spend_cover', v_cover::text, true);
        RETURN;
    END IF;
    -- #endregion

    -- #region (c) The actor's envelope
    IF NOT finance.fn_check_spending_limit(p_wallet, p_actor, p_amount) THEN
        BEGIN
            PERFORM finance.fn_redeem_spend_approval(p_wallet, p_actor, p_amount, p_ref_table, p_ref_id, true);
        EXCEPTION WHEN SQLSTATE 'PA403' THEN
            GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
            RAISE EXCEPTION USING
                ERRCODE = 'PA403',
                MESSAGE = 'over_limit: this is over your spending limit for this account',
                DETAIL = (COALESCE(NULLIF(v_detail, '')::jsonb, '{}'::jsonb)
                          || pg_catalog.jsonb_build_object('reason', 'over_limit'))::text;
        END;
        v_redeemed := true;
        -- The approved spend still counts: fn_check_spending_limit has already rolled the period.
        UPDATE finance.spending_limits sl
           SET spent_cents = sl.spent_cents + p_amount
         WHERE sl.wallet_id = p_wallet AND sl.member_user_id = p_actor;
    END IF;
    -- #endregion

    -- #region (d) The threshold
    IF NOT v_redeemed AND v_threshold > 0 AND p_amount >= v_threshold THEN
        PERFORM finance.fn_redeem_spend_approval(p_wallet, p_actor, p_amount, p_ref_table, p_ref_id, true);
    END IF;
    -- #endregion

    IF p_ref_table IN ('baskets', 'project_stages') THEN
        v_cover := pg_catalog.jsonb_set(v_cover, ARRAY['budget', p_wallet::text], pg_catalog.to_jsonb(v_budget + p_amount));
    ELSIF p_ref_table IN ('tickets', 'revisions') THEN
        v_cover := pg_catalog.jsonb_set(v_cover, ARRAY['refs', v_ref], pg_catalog.to_jsonb(p_amount));
    ELSE
        RETURN;
    END IF;
    PERFORM pg_catalog.set_config('finance.spend_cover', v_cover::text, true);
END;
$$;

COMMENT ON FUNCTION finance.fn_assert_business_spend(uuid, uuid, bigint, text, uuid, boolean) IS
'The business spend gate: KYB (PK403 kyb_required), the ACTOR''s envelope counted once per transaction
(PA403 over_limit unless an approval for the ref carries it) and the approval threshold with the platform
fallback (PA403 needs_approval unless an approval for the ref is redeemed). An enterprise vault is held
to KYB only (finance.fn_kyb_missing); any other wallet is a no-op. p_count_envelope = false checks KYB
and the threshold only, counting and consuming nothing.
Internal — called by the money doors and the escrow holds; not executable by clients.';

-- Close what a basket or stage door left of its cover on one wallet, once its holds are made: the
-- unspent budget and any ref a hold did not take. Nothing a later door in the same transaction does is
-- then waved through on this door's count.
CREATE OR REPLACE FUNCTION finance.fn_close_spend_cover(p_wallet uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_cover jsonb := NULLIF(pg_catalog.current_setting('finance.spend_cover', true), '')::jsonb;
    v_key text;
BEGIN
    IF v_cover IS NULL OR p_wallet IS NULL THEN
        RETURN;
    END IF;
    v_cover := v_cover #- ARRAY['budget', p_wallet::text];
    FOR v_key IN SELECT k FROM pg_catalog.jsonb_object_keys(COALESCE(v_cover -> 'refs', '{}'::jsonb)) AS k
                  WHERE k LIKE p_wallet::text || '|%'
    LOOP
        v_cover := v_cover #- ARRAY['refs', v_key];
    END LOOP;
    PERFORM pg_catalog.set_config('finance.spend_cover', v_cover::text, true);
END;
$$;

-- Carry what a door's gate counted on the wallet a conversion drew from over to the wallet it paid into
-- (Decision #435): the budget or the ref the source holds in this transaction moves to the target as
-- `p_to_amount` of the target's currency, so the holds the target pays pass once without counting
-- again, and the source keeps nothing a later door could be waved through on. Nothing to carry, nothing
-- moves. Internal.
CREATE OR REPLACE FUNCTION finance.fn_carry_spend_cover(p_from_wallet uuid, p_to_wallet uuid, p_to_amount bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_cover jsonb := NULLIF(pg_catalog.current_setting('finance.spend_cover', true), '')::jsonb;
    v_key text;
BEGIN
    IF v_cover IS NULL OR p_from_wallet IS NULL OR p_to_wallet IS NULL OR COALESCE(p_to_amount, 0) <= 0
       OR v_cover ->> 'tx' IS DISTINCT FROM pg_catalog.pg_current_xact_id()::text THEN
        RETURN;
    END IF;
    IF COALESCE(v_cover -> 'budget', '{}'::jsonb) ? p_from_wallet::text THEN
        v_cover := pg_catalog.jsonb_set(v_cover #- ARRAY['budget', p_from_wallet::text], ARRAY['budget', p_to_wallet::text],
            pg_catalog.to_jsonb(COALESCE((v_cover -> 'budget' ->> p_to_wallet::text)::bigint, 0) + p_to_amount));
    END IF;
    FOR v_key IN SELECT k FROM pg_catalog.jsonb_object_keys(COALESCE(v_cover -> 'refs', '{}'::jsonb)) AS k
                  WHERE k LIKE p_from_wallet::text || '|%'
    LOOP
        v_cover := pg_catalog.jsonb_set(v_cover #- ARRAY['refs', v_key],
            ARRAY['refs', p_to_wallet::text || pg_catalog.substr(v_key, pg_catalog.length(p_from_wallet::text) + 1)],
            pg_catalog.to_jsonb(p_to_amount));
    END LOOP;
    PERFORM pg_catalog.set_config('finance.spend_cover', v_cover::text, true);
END;
$$;
-- #endregion

-- =============================================================================================
-- 20260723092000_finance_payment_methods_money_movement.sql
-- Wallet & Finance foundation (3/5) — Payment methods (spend vs earn) + money-movement rules.
--
-- ADDITIVE ONLY. New enums, new finance tables, new SECURITY DEFINER wallet-visibility helpers, new
-- platform params. No existing object is altered. Authored, NOT applied to any live database.
--
-- Card data is Stripe-owned and NEVER stored here — only an opaque provider reference + safe display
-- fragments (brand, last4). See finance-model.md §Payment Methods and §Money-Movement Rules.
-- =============================================================================================

-- #region 1. Wallet-visibility helpers (reused by every wallet-scoped RLS policy in 3/4/5)
-- finance.wallets has no RLS policy (definer-only), so a SECURITY DEFINER helper can read it without
-- recursion and resolve "can this caller see/manage this owner's money" once, consistently.

-- Can the current user SEE this owner's finances? (owner scope → membership.)
CREATE OR REPLACE FUNCTION finance.fn_owner_visible(p_owner_type text, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    SELECT
        security.is_admin ()
        OR (p_owner_type IN ('user', 'freelancer') AND p_owner_id = auth.uid ())
        OR (p_owner_type = 'business' AND org.is_active_business_member (p_owner_id))
        OR (p_owner_type = 'team' AND org.is_active_team_member (p_owner_id))
        OR (p_owner_type = 'enterprise' AND org.is_enterprise_member (p_owner_id));
$$;

-- Same question for a wallet id (resolves the wallet's owner, then defers to fn_owner_visible).
CREATE OR REPLACE FUNCTION finance.fn_can_view_wallet(p_wallet uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM finance.wallets w
        WHERE w.id = p_wallet
          AND finance.fn_owner_visible (w.owner_type, w.owner_id)
    );
$$;

-- In-DB capability check. SECURITY DEFINER so money-movement RPCs can gate on it without RLS
-- recursion. An owner-level member (manage_members) implicitly has every capability. The grant rows
-- are a projection of the workspace capabilities (org.fn_sync_vault_permissions), and the answer is
-- additionally conditioned on CURRENT membership of a team or business — so a row that outlived its
-- member for any reason (a direct write, a sync not yet run) authorises nothing. Internal: it answers
-- for an arbitrary user, so no client role may call it directly.
CREATE OR REPLACE FUNCTION finance.fn_has_vault_capability(
    p_wallet uuid, p_user uuid, p_cap finance.vault_capability
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    SELECT
        security.is_admin ()
        OR EXISTS (
            SELECT 1
            FROM finance.vault_permissions vp
            JOIN finance.wallets w ON w.id = vp.wallet_id
            WHERE vp.wallet_id = p_wallet
              AND vp.member_user_id = p_user
              AND (p_cap = ANY (vp.capabilities) OR 'manage_members'::finance.vault_capability = ANY (vp.capabilities))
              AND (
                  w.owner_type NOT IN ('team', 'business')
                  OR EXISTS (SELECT 1 FROM org.fn_member_seat (w.owner_type, w.owner_id, p_user))
              )
        );
$$;

-- May the CALLER read every member's spend envelope and every spend request on this wallet, not
-- only their own? Those who run the policy or decide the queue: `distribute` (workspace
-- manage_finances) or `approve_spend` — and the owner, whose vault manage_members implies both. A
-- plain member reading every colleague's ceiling is a disclosure no screen intended (BUSINESSES_AUDIT
-- BF30). The spending_limits and spend_approvals SELECT policies ask it beside the reader's own rows;
-- definer reads that mirror those screens (org.get_workspace_detail) call it too.
CREATE OR REPLACE FUNCTION finance.fn_reads_wallet_envelopes(p_wallet uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    SELECT finance.fn_has_vault_capability (p_wallet, auth.uid (), 'distribute'::finance.vault_capability)
        OR finance.fn_has_vault_capability (p_wallet, auth.uid (), 'approve_spend'::finance.vault_capability);
$$;

-- #endregion

-- #region 6. Basket & simulation gates (Basket, Wishlist & Saved Cards)
-- Both predicates COMPOSE the §1/§5 helpers above rather than restating membership logic — there is
-- exactly one answer in this schema to "may this caller reach that owner's money", and these narrow
-- it, never re-derive it.

-- May the caller WRITE this owner's basket? Reading a shared basket is ordinary membership
-- (fn_owner_visible); writing one is not, because every line in it is a spend the entity will be
-- asked to authorise. A shared basket therefore requires the `spend` vault capability on one of the
-- owner's wallets — the same grant that would let the member actually pay for the line.
--
-- ⚠️ FAILS CLOSED by design: an entity with no wallet yet, or with no vault_permissions rows,
-- has nobody who may write its basket. That is the correct posture for a spend surface (a silent
-- fallback to "any member" would make the capability decorative), but it means vault provisioning
-- must precede shared-basket use.
CREATE OR REPLACE FUNCTION finance.fn_can_manage_basket(p_owner_type text, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    SELECT
        security.is_admin ()
        OR (p_owner_type IN ('user', 'freelancer') AND p_owner_id = auth.uid ())
        OR (
            p_owner_type IN ('business', 'team', 'enterprise')
            AND finance.fn_owner_visible (p_owner_type, p_owner_id)
            AND EXISTS (
                SELECT 1 FROM finance.wallets w
                WHERE w.owner_type = p_owner_type
                  AND w.owner_id = p_owner_id
                  AND finance.fn_has_vault_capability (w.id, auth.uid (), 'spend'::finance.vault_capability)
            )
        );
$$;

-- May the caller move funds OUT OF (or INTO) this specific wallet? Strictly narrower than
-- fn_can_view_wallet: seeing a business's balance is ordinary membership, moving it is not.
-- A personal wallet is self-only; a shared wallet defers to the `spend` capability grant.
CREATE OR REPLACE FUNCTION finance.fn_can_move_wallet_funds(p_wallet uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM finance.wallets w
        WHERE w.id = p_wallet
          AND (
              (w.owner_type IN ('user', 'freelancer') AND w.owner_id = auth.uid ())
              OR (
                  w.owner_type IN ('business', 'team', 'enterprise')
                  AND finance.fn_has_vault_capability (w.id, auth.uid (), 'spend'::finance.vault_capability)
              )
          )
    );
$$;

-- May the caller exercise a vault capability on behalf of an OWNER (rather than one wallet)? For the
-- owner-keyed settings a shared entity keeps once, not per wallet: its payout schedule (`withdraw` —
-- it decides when money leaves the vault) and its payment instruments (`manage_billing`). Seeing
-- them is ordinary membership (fn_owner_visible); changing them is not, or any member of a team could
-- re-route the team's payouts.
--
-- A personal owner is self-only, as everywhere in this schema. A shared owner qualifies when the
-- caller holds the capability on ANY of its wallets — capabilities are granted per wallet, and an
-- entity may hold one wallet per currency. FAILS CLOSED like fn_can_manage_basket: an entity with no
-- vault permissions has nobody who may change these settings.
CREATE OR REPLACE FUNCTION finance.fn_owner_capability(
    p_owner_type text,
    p_owner_id uuid,
    p_cap finance.vault_capability
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    SELECT
        security.is_admin ()
        OR (p_owner_type IN ('user', 'freelancer') AND p_owner_id = auth.uid ())
        OR (
            p_owner_type IN ('business', 'team', 'enterprise')
            AND finance.fn_owner_visible (p_owner_type, p_owner_id)
            AND EXISTS (
                SELECT 1 FROM finance.wallets w
                WHERE w.owner_type = p_owner_type
                  AND w.owner_id = p_owner_id
                  AND finance.fn_has_vault_capability (w.id, auth.uid (), p_cap)
            )
        );
$$;

-- #endregion

-- #region 7. finance.simulate_wallet_transaction — the PARAM-GATED developer money simulator
--
-- ⚠️⚠️ THIS FUNCTION MOVES REAL MONEY. It is a debugging aid whose whole purpose is to exercise the
-- ledger, so it writes genuine finance.wallets balance changes and genuine finance.transactions
-- lines — there is no shadow ledger. Four independent gates stand in front of it, and every one of
-- them must hold:
--
--   1. `security.platform_params.finance_simulation_enabled` must be true. SEEDED FALSE, and
--      flipping it is a deliberate human decision requiring sign-off — never a side effect of
--      running a migration. This is the same discipline as `storage_quota_enforced` /
--      `proposal_allowance_enforced` (root CLAUDE.md §8, Decision #58), inverted: those fail OPEN
--      while off, this one fails CLOSED while off.
--   2. `auth.uid()` must be present. A service-role or cron context has no owner to check against,
--      so it is refused outright rather than trusted.
--   3. The caller must hold `finance.fn_can_move_wallet_funds` on EVERY wallet touched — both the
--      source AND the destination. The brief asked only for source ownership; requiring it on the
--      destination too is a deliberate widening, because a credit-only type (top_up,
--      escrow_release, refund) with no destination check would let any signed-in caller MINT
--      balance into a stranger's wallet.
--   4. EXECUTE is granted to `authenticated` only — never `anon`, and deliberately not
--      `service_role` (see 00002510).
--
-- Simulated lines are DISTINGUISHABLE FROM REAL ONES: `reason` is always `simulated_<type>` and
-- `ref_table` is always 'simulation', so a simulated movement can be found, audited and reversed
-- without forensics. Every touched wallet also gets a finance.ledger_audit row.
--
-- It never converts currency: both wallets must already be in `p_currency`. A simulator that
-- silently applied an FX rate would make the numbers it exists to explain unexplainable.
CREATE OR REPLACE FUNCTION finance.simulate_wallet_transaction(
    p_from_wallet_id uuid,
    p_to_wallet_id uuid,
    p_amount_minor bigint,
    p_currency text,
    p_type text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_enabled boolean;
    v_caller uuid;
    v_needs_source boolean;
    v_needs_dest boolean;
    v_action finance.vault_action;
    v_reason text;
    v_from record;
    v_to record;
    v_from_after bigint;
    v_to_after bigint;
    v_from_tx uuid;
    v_to_tx uuid;
    v_from_json jsonb := NULL;
    v_to_json jsonb := NULL;
BEGIN
    -- Gate 1: the kill switch.
    SELECT (p.value #>> '{}')::boolean INTO v_enabled
    FROM security.platform_params p
    WHERE p.key = 'finance_simulation_enabled';

    -- FAIL CLOSED: an absent param, a malformed param and an explicit false all mean "refuse".
    IF COALESCE(v_enabled, false) IS NOT TRUE THEN
        RAISE EXCEPTION
            'Wallet simulation is disabled (security.platform_params.finance_simulation_enabled).'
            USING ERRCODE = '42501';
    END IF;

    -- Gate 2: an authenticated caller with an owner identity to check.
    v_caller := auth.uid();
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Wallet simulation requires an authenticated caller.'
            USING ERRCODE = '42501';
    END IF;

    IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN
        RAISE EXCEPTION 'Simulated amount must be a positive minor-unit value.'
            USING ERRCODE = '22023';
    END IF;

    IF p_currency IS NULL OR pg_catalog.length(p_currency) <> 3 THEN
        RAISE EXCEPTION 'Simulated currency must be a 3-letter ISO-4217 code.'
            USING ERRCODE = '22023';
    END IF;

    -- The direction matrix. Which side of a movement a type touches is not a caller decision.
    CASE p_type
        WHEN 'escrow_lock' THEN
            v_needs_source := true;  v_needs_dest := false; v_action := 'spend';
        WHEN 'escrow_release' THEN
            v_needs_source := false; v_needs_dest := true;  v_action := 'add_funds';
        WHEN 'platform_fee' THEN
            v_needs_source := true;  v_needs_dest := false; v_action := 'spend';
        WHEN 'split_payout' THEN
            v_needs_source := true;  v_needs_dest := true;  v_action := 'distribute';
        WHEN 'top_up' THEN
            v_needs_source := false; v_needs_dest := true;  v_action := 'add_funds';
        WHEN 'refund' THEN
            v_needs_source := false; v_needs_dest := true;  v_action := 'add_funds';
        ELSE
            RAISE EXCEPTION
                'Unknown simulation type %. Expected escrow_lock, escrow_release, platform_fee, split_payout, top_up or refund.',
                p_type USING ERRCODE = '22023';
    END CASE;

    IF v_needs_source AND p_from_wallet_id IS NULL THEN
        RAISE EXCEPTION 'Simulation type % requires a source wallet.', p_type USING ERRCODE = '22023';
    END IF;

    IF v_needs_dest AND p_to_wallet_id IS NULL THEN
        RAISE EXCEPTION 'Simulation type % requires a destination wallet.', p_type USING ERRCODE = '22023';
    END IF;

    IF p_from_wallet_id IS NULL AND p_to_wallet_id IS NULL THEN
        RAISE EXCEPTION 'A simulation must touch at least one wallet.' USING ERRCODE = '22023';
    END IF;

    IF p_from_wallet_id IS NOT NULL AND p_from_wallet_id = p_to_wallet_id THEN
        RAISE EXCEPTION 'Source and destination wallet must differ.' USING ERRCODE = '22023';
    END IF;

    -- Lock both rows in a deterministic order so two concurrent simulations cannot deadlock.
    PERFORM 1 FROM finance.wallets w
    WHERE w.id IN (p_from_wallet_id, p_to_wallet_id)
    ORDER BY w.id
    FOR UPDATE;

    -- Gate 3a: the source wallet — exists, matches currency, is the caller's to spend, and holds
    -- enough. The balance is checked explicitly so the caller gets a legible refusal rather than an
    -- opaque `balance_cents >= 0` check violation.
    IF p_from_wallet_id IS NOT NULL THEN
        SELECT w.id, w.owner_type, w.owner_id, w.currency, w.balance_cents
        INTO v_from
        FROM finance.wallets w
        WHERE w.id = p_from_wallet_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Source wallet % not found.', p_from_wallet_id USING ERRCODE = '23503';
        END IF;

        IF v_from.currency <> p_currency THEN
            RAISE EXCEPTION
                'Source wallet is in % but the simulation is in %. The simulator never converts.',
                v_from.currency, p_currency USING ERRCODE = '22023';
        END IF;

        IF NOT finance.fn_can_move_wallet_funds(v_from.id) THEN
            RAISE EXCEPTION 'Not authorised to move funds out of this wallet.' USING ERRCODE = '42501';
        END IF;

        -- The simulator writes the balance itself, so it keeps earmarked money out of reach exactly
        -- as finance.fn_wallet_debit does (Decision #337, ruling M6).
        IF finance.fn_available_cents(v_from.id) < p_amount_minor THEN
            RAISE EXCEPTION
                'Insufficient balance: % available, % requested.',
                finance.fn_available_cents(v_from.id), p_amount_minor USING ERRCODE = '23514';
        END IF;
    END IF;

    -- Gate 3b: the destination wallet. Checked with the same predicate, so a credit-only type can
    -- never mint balance into a wallet the caller does not control.
    IF p_to_wallet_id IS NOT NULL THEN
        SELECT w.id, w.owner_type, w.owner_id, w.currency, w.balance_cents
        INTO v_to
        FROM finance.wallets w
        WHERE w.id = p_to_wallet_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Destination wallet % not found.', p_to_wallet_id USING ERRCODE = '23503';
        END IF;

        IF v_to.currency <> p_currency THEN
            RAISE EXCEPTION
                'Destination wallet is in % but the simulation is in %. The simulator never converts.',
                v_to.currency, p_currency USING ERRCODE = '22023';
        END IF;

        -- A simulation never reaches a state the real doors refuse: an archived business or team
        -- takes no money in (Decision #248 (k), IW-M5). Asked before the authority, which an
        -- archive narrows to `view`, so the refusal says why.
        IF v_to.owner_type = 'business' THEN
            PERFORM org.fn_assert_business_not_archived(v_to.owner_id);
        ELSIF v_to.owner_type = 'team' THEN
            PERFORM org.fn_assert_team_not_archived(v_to.owner_id);
        END IF;

        IF NOT finance.fn_can_move_wallet_funds(v_to.id) THEN
            RAISE EXCEPTION 'Not authorised to move funds into this wallet.' USING ERRCODE = '42501';
        END IF;
    END IF;

    v_reason := 'simulated_' || p_type;

    IF p_from_wallet_id IS NOT NULL THEN
        UPDATE finance.wallets
        SET balance_cents = balance_cents - p_amount_minor
        WHERE id = v_from.id
        RETURNING balance_cents INTO v_from_after;

        INSERT INTO finance.transactions (
            wallet_id, direction, amount_cents, currency, reason, ref_table, ref_id, balance_after_cents
        )
        VALUES (
            v_from.id, 'debit', p_amount_minor, p_currency, v_reason, 'simulation', NULL, v_from_after
        )
        RETURNING id INTO v_from_tx;

        INSERT INTO finance.ledger_audit (
            wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata
        )
        VALUES (
            v_from.id, v_caller, v_action, -p_amount_minor, p_currency::char(3), 'simulation', v_from_tx,
            pg_catalog.jsonb_build_object('simulated', true, 'type', p_type, 'side', 'debit')
        );

        v_from_json := pg_catalog.jsonb_build_object(
            'wallet_id', v_from.id,
            'owner_type', v_from.owner_type,
            'owner_id', v_from.owner_id,
            'currency', v_from.currency,
            'balance_before_cents', v_from.balance_cents,
            'balance_after_cents', v_from_after,
            'transaction_id', v_from_tx
        );
    END IF;

    IF p_to_wallet_id IS NOT NULL THEN
        UPDATE finance.wallets
        SET balance_cents = balance_cents + p_amount_minor
        WHERE id = v_to.id
        RETURNING balance_cents INTO v_to_after;

        INSERT INTO finance.transactions (
            wallet_id, direction, amount_cents, currency, reason, ref_table, ref_id, balance_after_cents
        )
        VALUES (
            v_to.id, 'credit', p_amount_minor, p_currency, v_reason, 'simulation', NULL, v_to_after
        )
        RETURNING id INTO v_to_tx;

        INSERT INTO finance.ledger_audit (
            wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata
        )
        VALUES (
            v_to.id, v_caller, v_action, p_amount_minor, p_currency::char(3), 'simulation', v_to_tx,
            pg_catalog.jsonb_build_object('simulated', true, 'type', p_type, 'side', 'credit')
        );

        v_to_json := pg_catalog.jsonb_build_object(
            'wallet_id', v_to.id,
            'owner_type', v_to.owner_type,
            'owner_id', v_to.owner_id,
            'currency', v_to.currency,
            'balance_before_cents', v_to.balance_cents,
            'balance_after_cents', v_to_after,
            'transaction_id', v_to_tx
        );
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'simulated', true,
        'type', p_type,
        'amount_minor', p_amount_minor,
        'currency', p_currency,
        'executed_at', pg_catalog.now(),
        'from', v_from_json,
        'to', v_to_json
    );
END;
$$;

COMMENT ON FUNCTION finance.simulate_wallet_transaction(uuid, uuid, bigint, text, text) IS
'DEVELOPER SIMULATOR — moves REAL money. Refuses unless security.platform_params
finance_simulation_enabled is true (seeded false; flipping it needs human sign-off), refuses an
unauthenticated caller, and requires finance.fn_can_move_wallet_funds on every wallet touched; never
credits an archived business (55000 business_not_active) or team (55000 team_not_active).
Writes genuine finance.transactions lines tagged reason = simulated_<type>, ref_table = simulation.
Never converts currency. EXECUTE is granted to authenticated only.';
-- #endregion

-- #region 8. Purchase owners — the checkout's identity read (2026-09-23)
-- A basket, a saved card and a checkout each spend ONE principal's money, and the checkout has to
-- say who that is: a name and a face, whether the caller may spend from it, its KYB state, its
-- invoicing terms, and the billing facts the Details form pre-fills. Those facts live on four tables
-- with four different read postures — and `org.business_profiles` carries no client SELECT policy at
-- all — so the web server either reads them with the service-role key or through one guarded door.
-- This is the door: SECURITY DEFINER, and it answers ONLY about the caller themselves and about the
-- entities the caller is an active member of. A non-member gets a team's or business's PUBLIC face
-- (the name and avatar the profile directory already shows) and nothing billable, and only while
-- that face is public: an active, public or unlisted entity (org.fn_profile_visible). A draft,
-- archived or invite-only one is NULL to a non-member, exactly as its `/@handle` is "not found"
-- (PRD-C28, Decision #481). The avatar leaves only while its file is public, uploaded and not
-- deleted (the files.fn_public_media_ref rule), for members too: a stale path names an object
-- nobody may fetch.
--
-- The object shape is the same for every kind so the application maps it once:
--   owner_type · owner_id · name · handle · avatar_bucket · avatar_path · is_member · can_spend ·
--   kyb_status · currency · invoicing_mode · billing_day · billing · person · departments
-- `billing` and `person` are NULL whenever the caller is not entitled to them.

-- One owner's projection, as the CALLER may see it.
CREATE OR REPLACE FUNCTION finance.fn_purchase_owner_json(p_owner_type text, p_owner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
DECLARE
    v_member boolean := finance.fn_owner_visible (p_owner_type, p_owner_id);
    v_spend boolean := finance.fn_can_manage_basket (p_owner_type, p_owner_id);
    v_out jsonb;
BEGIN
    IF p_owner_type IN ('user', 'freelancer') THEN
        -- A person answers only about themselves: fn_owner_visible is self-or-admin for this kind.
        IF NOT v_member THEN
            RETURN NULL;
        END IF;
        SELECT pg_catalog.jsonb_build_object(
            'owner_type', 'user',
            'owner_id', up.user_id,
            'name', COALESCE(
                NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', up.first_name, up.last_name)), ''),
                up.username
            ),
            'handle', up.username,
            'avatar_bucket', av.bucket_id,
            'avatar_path', av.storage_path,
            'is_member', true,
            'can_spend', v_spend,
            'kyb_status', NULL,
            'currency', pr.preferred_display_currency,
            'invoicing_mode', NULL,
            'billing_day', NULL,
            'billing', NULL,
            'person', pg_catalog.jsonb_build_object(
                'first_name', up.first_name,
                'last_name', up.last_name,
                'email', em.email,
                'city', up.city,
                'country', up.country
            ),
            'departments', '[]'::jsonb
        )
        INTO v_out
        FROM org.users_public up
        LEFT JOIN files.items av ON av.id = up.avatar_file_id
            AND av.deleted_at IS NULL AND av.visibility = 'public'::files.file_visibility
            AND av.status = 'uploaded'::files.file_status AND av.source = 'supabase'::files.file_source
        LEFT JOIN org.user_preferences pr ON pr.user_id = up.user_id
        LEFT JOIN LATERAL (
            SELECT ue.email FROM org.user_emails ue
            WHERE ue.user_id = up.user_id
            ORDER BY ue.is_primary DESC, ue.verified_at DESC NULLS LAST, ue.created_at
            LIMIT 1
        ) em ON true
        WHERE up.user_id = p_owner_id;
        RETURN v_out;
    END IF;

    -- A team or business a non-member may not open (draft, archived, invite-only) is not named.
    IF p_owner_type IN ('team', 'business') AND NOT v_member
       AND NOT org.fn_profile_visible (p_owner_type, p_owner_id) THEN
        RETURN NULL;
    END IF;

    IF p_owner_type = 'team' THEN
        SELECT pg_catalog.jsonb_build_object(
            'owner_type', 'team',
            'owner_id', t.id,
            'name', t.name,
            'handle', t.slug,
            'avatar_bucket', av.bucket_id,
            'avatar_path', av.storage_path,
            'is_member', v_member,
            'can_spend', v_spend,
            -- KYB is a BUSINESS gate (finance-model.md §KYC/KYB Gating); a team is not subject to it.
            'kyb_status', NULL,
            'currency', NULL,
            'invoicing_mode', NULL,
            'billing_day', NULL,
            'billing', NULL,
            'person', NULL,
            'departments', '[]'::jsonb
        )
        INTO v_out
        FROM org.teams t
        LEFT JOIN files.items av ON av.id = t.avatar_file_id
            AND av.deleted_at IS NULL AND av.visibility = 'public'::files.file_visibility
            AND av.status = 'uploaded'::files.file_status AND av.source = 'supabase'::files.file_source
        WHERE t.id = p_owner_id;
        RETURN v_out;
    END IF;

    IF p_owner_type = 'business' THEN
        SELECT pg_catalog.jsonb_build_object(
            'owner_type', 'business',
            'owner_id', b.id,
            'name', b.name,
            'handle', b.slug,
            'avatar_bucket', av.bucket_id,
            'avatar_path', av.storage_path,
            'is_member', v_member,
            'can_spend', v_spend,
            'kyb_status', CASE WHEN v_member THEN b.kyb_status::text END,
            'currency', CASE WHEN v_member THEN b.default_currency END,
            'invoicing_mode', CASE WHEN v_member THEN b.invoicing_mode END,
            'billing_day', CASE WHEN v_member THEN b.billing_day END,
            'billing', CASE WHEN v_member THEN pg_catalog.jsonb_build_object(
                'legal_name', COALESCE(b.legal_name, b.name),
                'registration_number', NULL,
                'tax_id', b.tax_id,
                'email', b.billing_email,
                'phone', NULL,
                'address_line_1', b.address_line_1,
                'address_city', b.address_city,
                'address_postcode', b.address_zip,
                'address_country', b.country
            ) END,
            'person', NULL,
            'departments', '[]'::jsonb
        )
        INTO v_out
        FROM org.business_profiles b
        LEFT JOIN files.items av ON av.id = b.logo_file_id
            AND av.deleted_at IS NULL AND av.visibility = 'public'::files.file_visibility
            AND av.status = 'uploaded'::files.file_status AND av.source = 'supabase'::files.file_source
        WHERE b.id = p_owner_id;
        RETURN v_out;
    END IF;

    IF p_owner_type = 'enterprise' THEN
        -- An enterprise has no public directory entry, so a non-member learns nothing — not even
        -- that the id exists.
        IF NOT v_member THEN
            RETURN NULL;
        END IF;
        SELECT pg_catalog.jsonb_build_object(
            'owner_type', 'enterprise',
            'owner_id', o.id,
            'name', COALESCE(o.trading_name, o.legal_name),
            'handle', o.handle,
            'avatar_bucket', av.bucket_id,
            'avatar_path', av.storage_path,
            'is_member', true,
            'can_spend', v_spend,
            'kyb_status', CASE o.verification_level
                WHEN 'verified' THEN 'verified'
                WHEN 'kyb_pending' THEN 'pending'
                ELSE 'unverified'
            END,
            'currency', o.default_currency,
            'invoicing_mode', NULL,
            'billing_day', NULL,
            'billing', pg_catalog.jsonb_build_object(
                'legal_name', o.legal_name,
                'registration_number', o.registration_number,
                'tax_id', NULL,
                'email', COALESCE(o.billing_email, o.corporate_email),
                'phone', o.corporate_phone,
                'address_line_1', o.address_line_1,
                'address_city', o.address_city,
                'address_postcode', o.address_postcode,
                'address_country', o.address_country
            ),
            'person', NULL,
            'departments', pg_catalog.to_jsonb(COALESCE(o.departments, '{}'::text[]))
        )
        INTO v_out
        FROM org.enterprises o
        LEFT JOIN files.items av ON av.id = o.logo_file_id
            AND av.deleted_at IS NULL AND av.visibility = 'public'::files.file_visibility
            AND av.status = 'uploaded'::files.file_status AND av.source = 'supabase'::files.file_source
        WHERE o.id = p_owner_id;
        RETURN v_out;
    END IF;

    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION finance.fn_purchase_owner_json(text, uuid) IS
'The checkout identity of one purchase owner, as the CALLER may see it: a person answers only about
themselves; a team or business answers its public face to a non-member only while it is active and
public or unlisted (org.fn_profile_visible), and its KYB, invoicing and billing facts to members
only; an enterprise answers members only. The avatar is named only while its file is public,
uploaded and not deleted. NULL when there is nothing the caller may know. The shape is identical for
every kind.';

-- The owner a basket or checkout is scoped to, with the stage commission's headline rate for a payment
-- from it (finance.fn_effective_platform_fee_bp: the payer's negotiated rate, else the first bracket's,
-- which place_wallet_order stamps on the order; the seller pays it at release, by the brackets of
-- Decision #764; a product line pays its seller's commission instead, Decision #337 ruling M1) — told
-- only to a caller who can see that owner's finances, since a negotiated rate is a commercial term.
-- plpgsql, not sql: the resolver is declared in a later file (00001220), and a sql body is validated at
-- CREATE.
CREATE OR REPLACE FUNCTION finance.get_purchase_owner(p_owner_type text, p_owner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
DECLARE
    v_out jsonb;
BEGIN
    IF auth.uid () IS NULL THEN
        RETURN NULL;
    END IF;
    v_out := finance.fn_purchase_owner_json (p_owner_type, p_owner_id);
    IF v_out IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN v_out || pg_catalog.jsonb_build_object('platform_fee_bp',
        CASE WHEN finance.fn_owner_visible (p_owner_type, p_owner_id)
             THEN COALESCE(finance.fn_effective_platform_fee_bp (p_owner_type, p_owner_id), 0)
        END);
END;
$$;

COMMENT ON FUNCTION finance.get_purchase_owner(text, uuid) IS
'One purchase owner''s checkout identity for the signed-in caller (see fn_purchase_owner_json), plus
`platform_fee_bp`: the stage commission''s headline rate for a payment from this owner, paid by the seller
(fn_effective_platform_fee_bp: negotiated, else the first bracket''s), or NULL when the caller cannot see
the owner''s finances. NULL for an anonymous caller.';

-- Every identity the caller may buy or bill as: themselves first, then each team, business and
-- enterprise they own or are an ACTIVE member of. The Details step's billing-identity switcher and
-- the checkout's account list read this one answer.
CREATE OR REPLACE FUNCTION finance.list_purchase_owners()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
    WITH me AS (SELECT auth.uid () AS uid),
    entities AS (
        SELECT 'team'::text AS owner_type, t.id AS owner_id, t.name AS label
        FROM org.teams t, me
        WHERE t.owner_user_id = me.uid
           OR EXISTS (SELECT 1 FROM org.team_members tm
                      WHERE tm.team_id = t.id AND tm.user_id = me.uid AND tm.status = 'active')
        UNION
        SELECT 'business', b.id, b.name
        FROM org.business_profiles b, me
        WHERE b.owner_user_id = me.uid
           OR EXISTS (SELECT 1 FROM org.business_members bm
                      WHERE bm.business_id = b.id AND bm.user_id = me.uid AND bm.status = 'active')
        UNION
        SELECT 'enterprise', o.id, COALESCE(o.trading_name, o.legal_name)
        FROM org.enterprises o, me
        WHERE o.owner_user_id = me.uid
           OR EXISTS (SELECT 1 FROM org.enterprise_members om
                      WHERE om.enterprise_id = o.id AND om.user_id = me.uid AND om.status = 'active')
    )
    SELECT CASE
        WHEN (SELECT uid FROM me) IS NULL THEN '[]'::jsonb
        ELSE COALESCE(
            (SELECT pg_catalog.jsonb_agg(ranked.owner ORDER BY ranked.rank, ranked.label)
             FROM (
                 SELECT finance.fn_purchase_owner_json ('user', (SELECT uid FROM me)) AS owner,
                        0 AS rank, '' AS label
                 UNION ALL
                 SELECT finance.fn_purchase_owner_json (e.owner_type, e.owner_id), 1, e.label
                 FROM entities e
             ) ranked
             WHERE ranked.owner IS NOT NULL),
            '[]'::jsonb
        )
    END;
$$;

COMMENT ON FUNCTION finance.list_purchase_owners() IS
'The caller''s purchase identities: themselves, then every team, business and enterprise they own
or are an active member of — each in the fn_purchase_owner_json shape. Empty for an anonymous caller.';
-- #endregion

-- #region 9. Promo codes — what one code is worth, who issued it, and the seller's doors (2026-09-23; CK2)
-- `finance.promo_codes` is definer-only (RLS on, no policy, no client grant): the table is every
-- issuer's marketing book, and a client that could SELECT it could list every code. A buyer only ever
-- needs to know about the ONE code they typed (finance.resolve_promo_code), and a seller about their
-- own (finance.list_own_promo_codes). Only checkout moves `redemption_count`.
--
-- Who issues (Decision #485): a seller issues and archives codes over their own product listings, all
-- of them or chosen ones: a person for their own listings, a team member holding `publish_listings`
-- for the team's. The seller funds the discount, so their commission is taken on the discounted price.
-- A platform code (no issuer) covers every product line and the platform funds it (#485 (a)); it stays
-- operator-only and has no door. A code is never edited: its terms are what buyers were shown, so a
-- seller archives it and issues another.

-- May the caller issue, list and archive codes for this seller? A person for themselves; for a team, a
-- holder of the team's `publish_listings` (org.fn_member_can, the gate catalogue.fn_manages_listing
-- applies to the team's listings, #485 (b)). Internal.
CREATE OR REPLACE FUNCTION finance.fn_can_issue_promo(p_issuer_type text, p_issuer_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid () IS NOT NULL AND p_issuer_id IS NOT NULL AND CASE p_issuer_type
        WHEN 'user' THEN p_issuer_id = auth.uid ()
        WHEN 'team' THEN COALESCE(
            org.fn_member_can ('team', p_issuer_id, 'publish_listings'::org.workspace_capability), false)
        ELSE false
    END;
$$;

COMMENT ON FUNCTION finance.fn_can_issue_promo(text, uuid) IS
'True when the caller may issue, list and archive codes for the seller: a person for themselves, a
holder of publish_listings for a team (Decision #485 (b)). Internal: the gate of the three seller doors.';

-- Does this code discount this product? A platform code covers every product; a seller's code the
-- seller's own (a team's code its team's products, a person's their non-team ones), narrowed to
-- `listing_ids` when it names some. The one rule behind the preview's `covers` and checkout's per-line
-- shares, so the two cannot disagree. Internal.
CREATE OR REPLACE FUNCTION finance.fn_promo_covers(p_promo finance.promo_codes, p_product uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_promo.issuer_type IS NULL
        OR EXISTS (
            SELECT 1
              FROM catalogue.products p
             WHERE p.id = p_product
               AND CASE p_promo.issuer_type
                       WHEN 'team' THEN p.owner_team_id = p_promo.issuer_id
                       ELSE p.owner_team_id IS NULL AND p.owner_user_id = p_promo.issuer_id
                   END
               AND (p_promo.listing_ids IS NULL OR EXISTS (
                       SELECT 1 FROM catalogue.listings l
                        WHERE l.product_id = p.id AND l.id = ANY (p_promo.listing_ids)))
        );
$$;

COMMENT ON FUNCTION finance.fn_promo_covers(finance.promo_codes, uuid) IS
'Whether a promo code discounts a product: a platform code every product, a seller''s code only that
seller''s own, within its listing_ids when set (Decision #485). Internal: resolve_promo_code''s covers
and place_wallet_order''s per-line shares.';

-- One code as its seller reads it (the three doors' answer). Internal.
CREATE OR REPLACE FUNCTION finance.fn_promo_code_json(p_row finance.promo_codes)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.jsonb_build_object(
        'id', p_row.id, 'code', p_row.code, 'label', p_row.label, 'kind', p_row.kind,
        'value_bp', p_row.value_bp, 'value_minor', p_row.value_minor, 'currency', p_row.currency,
        'starts_at', p_row.starts_at, 'expires_at', p_row.expires_at,
        'max_redemptions', p_row.max_redemptions,
        'max_redemptions_per_account', p_row.max_redemptions_per_account,
        'redemption_count', p_row.redemption_count, 'listing_ids', p_row.listing_ids,
        'deactivated_at', p_row.deactivated_at, 'created_at', p_row.created_at
    );
$$;

COMMENT ON FUNCTION finance.fn_promo_code_json(finance.promo_codes) IS
'One promo code as its seller reads it. Internal: the answer of save_promo_code, archive_promo_code and
list_own_promo_codes.';

-- A seller issues a code (Decision #485). Checks the capability itself (fn_can_issue_promo), never a
-- platform code (an issuer is required). The code is upper-cased, 4 to 40 letters, digits or hyphens,
-- and unique across every issuer, because a buyer types it without saying whose it is. A percentage
-- code takes 1 to 10,000 basis points; a fixed one an amount in minor units and its currency. The
-- scope, when given, is product listings of this seller that the caller manages
-- (catalogue.fn_manages_listing); none is every one of theirs. Each account redeems the code once
-- unless `p_max_redemptions_per_account` allows more (NULL: no per-account limit; ruling M8).
-- Refusals: 42501 not this seller's issuer · 22023 a malformed code, label, value, window, limit or
-- scope · PC409 `promo_code_taken`.
CREATE OR REPLACE FUNCTION finance.save_promo_code(
    p_issuer_type text,
    p_issuer_id uuid,
    p_code text,
    p_label text,
    p_kind text,
    p_value_bp integer DEFAULT NULL,
    p_value_minor bigint DEFAULT NULL,
    p_currency text DEFAULT NULL,
    p_listing_ids uuid[] DEFAULT NULL,
    p_starts_at timestamptz DEFAULT NULL,
    p_expires_at timestamptz DEFAULT NULL,
    p_max_redemptions integer DEFAULT NULL,
    p_max_redemptions_per_account integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_code text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_code, '')));
    v_label text := pg_catalog.btrim(COALESCE(p_label, ''));
    v_listings uuid[];
    v_row finance.promo_codes;
BEGIN
    IF NOT finance.fn_can_issue_promo (p_issuer_type, p_issuer_id) THEN
        RAISE EXCEPTION 'You can''t issue codes for this seller' USING ERRCODE = '42501';
    END IF;
    IF v_code !~ '^[A-Z0-9][A-Z0-9-]{3,39}$' THEN
        RAISE EXCEPTION 'A code is 4 to 40 letters, digits or hyphens' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.length(v_label) NOT BETWEEN 1 AND 120 THEN
        RAISE EXCEPTION 'Name the code in 1 to 120 characters' USING ERRCODE = '22023';
    END IF;
    IF p_kind = 'percent' THEN
        IF p_value_bp IS NULL OR p_value_bp NOT BETWEEN 1 AND 10000
           OR p_value_minor IS NOT NULL OR p_currency IS NOT NULL THEN
            RAISE EXCEPTION 'A percentage code takes 0.01%% to 100%% and no amount' USING ERRCODE = '22023';
        END IF;
    ELSIF p_kind = 'flat' THEN
        IF p_value_minor IS NULL OR p_value_minor < 1 OR p_value_bp IS NOT NULL
           OR pg_catalog.upper(COALESCE(p_currency, '')) !~ '^[A-Z]{3}$' THEN
            RAISE EXCEPTION 'A fixed-amount code takes an amount and its currency' USING ERRCODE = '22023';
        END IF;
    ELSE
        RAISE EXCEPTION 'A code is a percentage or a fixed amount' USING ERRCODE = '22023';
    END IF;
    IF p_expires_at IS NOT NULL
       AND (p_expires_at <= pg_catalog.now () OR (p_starts_at IS NOT NULL AND p_expires_at <= p_starts_at)) THEN
        RAISE EXCEPTION 'A code must expire in the future, after it starts' USING ERRCODE = '22023';
    END IF;
    IF (p_max_redemptions IS NOT NULL AND p_max_redemptions < 1)
       OR (p_max_redemptions_per_account IS NOT NULL AND p_max_redemptions_per_account < 1) THEN
        RAISE EXCEPTION 'A redemption limit is at least 1' USING ERRCODE = '22023';
    END IF;
    IF p_listing_ids IS NOT NULL AND pg_catalog.cardinality(p_listing_ids) > 0 THEN
        SELECT pg_catalog.array_agg(DISTINCT x) INTO v_listings FROM pg_catalog.unnest(p_listing_ids) AS x;
        IF pg_catalog.cardinality(v_listings) > 100 OR EXISTS (
            SELECT 1
              FROM pg_catalog.unnest(v_listings) AS x
             WHERE NOT EXISTS (
                   SELECT 1
                     FROM catalogue.listings l
                    WHERE l.id = x
                      AND l.kind = 'product'::catalogue.listing_kind
                      AND CASE p_issuer_type
                              WHEN 'team' THEN l.owner_team_id = p_issuer_id
                              ELSE l.owner_team_id IS NULL AND l.owner_user_id = p_issuer_id
                          END
                      AND catalogue.fn_manages_listing (l.id))
        ) THEN
            RAISE EXCEPTION 'A code covers only your own product listings' USING ERRCODE = '22023';
        END IF;
    END IF;

    BEGIN
        INSERT INTO finance.promo_codes (
            code, label, kind, value_bp, value_minor, currency, starts_at, expires_at, max_redemptions,
            max_redemptions_per_account, issuer_type, issuer_id, listing_ids
        ) VALUES (
            v_code, v_label, p_kind,
            CASE WHEN p_kind = 'percent' THEN p_value_bp END,
            CASE WHEN p_kind = 'flat' THEN p_value_minor END,
            CASE WHEN p_kind = 'flat' THEN pg_catalog.upper(p_currency) END,
            p_starts_at, p_expires_at, p_max_redemptions, p_max_redemptions_per_account,
            p_issuer_type, p_issuer_id, v_listings
        )
        RETURNING * INTO v_row;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'promo_code_taken: That code is taken — choose another' USING ERRCODE = 'PC409';
    END;
    RETURN finance.fn_promo_code_json (v_row);
END;
$$;

COMMENT ON FUNCTION finance.save_promo_code(text, uuid, text, text, text, integer, bigint, text, uuid[], timestamptz, timestamptz, integer, integer) IS
'A seller issues a promo code over their own product listings, all or the listed ones (Decision #485): a
person for themselves, a team''s publish_listings holder for the team. Never a platform code; never an
edit (archive and issue another). Returns the code as its seller reads it. Refusals: 42501 not this
seller''s issuer · 22023 malformed · PC409 promo_code_taken.';

-- A seller archives one of their codes: it stops applying at once, and stays listed with its archive
-- instant and its redemptions (nothing is hard-deleted). Archiving twice answers the same row. A code
-- the caller may not manage (another seller's, a platform code, none) is P0002, so the door does not
-- confirm that it exists.
CREATE OR REPLACE FUNCTION finance.archive_promo_code(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row finance.promo_codes;
BEGIN
    SELECT * INTO v_row FROM finance.promo_codes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_row.issuer_type IS NULL
       OR NOT finance.fn_can_issue_promo (v_row.issuer_type, v_row.issuer_id) THEN
        RAISE EXCEPTION 'No such code' USING ERRCODE = 'P0002';
    END IF;
    IF v_row.deactivated_at IS NULL THEN
        UPDATE finance.promo_codes SET deactivated_at = pg_catalog.now () WHERE id = p_id RETURNING * INTO v_row;
    END IF;
    RETURN finance.fn_promo_code_json (v_row);
END;
$$;

COMMENT ON FUNCTION finance.archive_promo_code(uuid) IS
'A seller archives one of their promo codes (deactivated_at, Decision #485): it no longer applies and
stays listed. Idempotent. P0002 for a code the caller may not manage.';

-- A seller's codes, live first and then archived, newest first, each with its redemptions. Checks the
-- capability itself. Refusal: 42501 not this seller's issuer.
CREATE OR REPLACE FUNCTION finance.list_own_promo_codes(p_issuer_type text, p_issuer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT finance.fn_can_issue_promo (p_issuer_type, p_issuer_id) THEN
        RAISE EXCEPTION 'You can''t see this seller''s codes' USING ERRCODE = '42501';
    END IF;
    RETURN COALESCE((
        SELECT pg_catalog.jsonb_agg(finance.fn_promo_code_json (c)
                   ORDER BY c.deactivated_at IS NOT NULL, c.created_at DESC, c.id)
          FROM finance.promo_codes c
         WHERE c.issuer_type = p_issuer_type AND c.issuer_id = p_issuer_id
    ), '[]'::jsonb);
END;
$$;

COMMENT ON FUNCTION finance.list_own_promo_codes(text, uuid) IS
'A seller''s own promo codes (Decision #485), live then archived, newest first, as their seller reads
them. 42501 unless the caller may issue for the seller.';

-- What ONE code is worth, for the signed-in buyer who typed it. Returns `{ found, code, label, kind,
-- value_bp, value_minor, currency, seller_funded, covers, valid, reason }`. `reason` is the buyer-facing
-- sentence for a refusal, decided here once so the basket and the checkout cannot word the same refusal
-- two ways. Given the basket's owner, it also refuses a code that account has already used up
-- (`max_redemptions_per_account`, finance.fn_promo_uses), the same count place_wallet_order refuses at
-- commit (FBP DB19), so no buyer is shown a saving checkout refuses. It counts only an account the
-- caller may see (finance.fn_owner_visible); any other owner is ignored. Given the basket's products,
-- `covers` is the ones the code discounts (finance.fn_promo_covers: a seller's code only that
-- seller's, Decision #485), and a code that covers none of them is refused; NULL when none were named.
CREATE OR REPLACE FUNCTION finance.resolve_promo_code(
    p_code text,
    p_owner_type text DEFAULT NULL,
    p_owner_id uuid DEFAULT NULL,
    p_product_ids uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_code text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_code, '')));
    v_row finance.promo_codes;
    v_reason text;
    v_used boolean := false;
    v_covers jsonb;
BEGIN
    IF auth.uid () IS NULL OR v_code = '' THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_row FROM finance.promo_codes WHERE code = v_code;
    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object(
            'found', false, 'code', pg_catalog.left(v_code, 40), 'valid', false,
            'reason', 'We don''t recognise that code.'
        );
    END IF;

    IF p_owner_id IS NOT NULL AND v_row.max_redemptions_per_account IS NOT NULL
       AND finance.fn_owner_visible (p_owner_type, p_owner_id) THEN
        v_used := finance.fn_promo_uses (v_row.code, p_owner_type, p_owner_id) >= v_row.max_redemptions_per_account;
    END IF;
    IF p_product_ids IS NOT NULL THEN
        SELECT COALESCE(pg_catalog.jsonb_agg(x ORDER BY n), '[]'::jsonb) INTO v_covers
          FROM pg_catalog.unnest(p_product_ids) WITH ORDINALITY AS t (x, n)
         WHERE finance.fn_promo_covers (v_row, x);
    END IF;

    v_reason := CASE
        WHEN v_row.deactivated_at IS NOT NULL THEN 'This code is no longer active.'
        WHEN v_row.starts_at IS NOT NULL AND v_row.starts_at > pg_catalog.now () THEN
            'This code isn''t active yet.'
        WHEN v_row.expires_at IS NOT NULL AND v_row.expires_at <= pg_catalog.now () THEN
            'This code expired on ' || pg_catalog.to_char(v_row.expires_at AT TIME ZONE 'UTC', 'FMDD FMMonth YYYY') || '.'
        WHEN v_covers = '[]'::jsonb THEN 'This code doesn''t apply to anything in your basket.'
        WHEN v_used THEN 'You''ve already used this code.'
        WHEN v_row.max_redemptions IS NOT NULL AND v_row.redemption_count >= v_row.max_redemptions THEN
            'This code has been fully redeemed.'
        ELSE NULL
    END;

    RETURN pg_catalog.jsonb_build_object(
        'found', true,
        'code', v_row.code,
        'label', v_row.label,
        'kind', v_row.kind,
        'value_bp', v_row.value_bp,
        'value_minor', v_row.value_minor,
        'currency', v_row.currency,
        'seller_funded', v_row.issuer_type IS NOT NULL,
        'covers', v_covers,
        'valid', v_reason IS NULL,
        'reason', v_reason
    );
END;
$$;

COMMENT ON FUNCTION finance.resolve_promo_code(text, text, uuid, uuid[]) IS
'What ONE promotional code is worth, for the signed-in buyer who typed it: its label, kind and value,
which of the named products it discounts (covers; a seller''s code only that seller''s, Decision #485),
and — when it cannot be used — the buyer-facing reason, including an account (one the caller may see)
that has already used it up. Never lists codes and never redeems one.';
-- #endregion

-- #region 9b. Order refunds — the line writer and the order rollup (FBP DB19)
-- An order line moves from `confirmed` to `refunded` or `cancelled` only as its money goes back
-- (Decision #337, ruling M8; Decision #469). Every escrow refund reaches finance.fn_refund_escrow_to_payer
-- (Decision #435 (D)), which calls finance.fn_record_order_line_refund with the escrow and the amount in
-- the escrow's own currency, the line's: the one writer, in the refund's own transaction. A refund of an
-- escrow no order line paid for (a stage funded from the Finance tab) touches no order; neither does a
-- captured card payment whose engagement was refused, which stays in the wallet with no line (#457 (b)).
-- A digital product's refunds are DB21's.

-- How many orders of ONE account used a promo code, in every status: a refund does not give a
-- redemption back. A person's account is one account whichever personal wallet type its basket names.
-- The one count behind finance.place_wallet_order's refusal and finance.resolve_promo_code's preview.
-- Internal.
CREATE OR REPLACE FUNCTION finance.fn_promo_uses(p_code text, p_owner_type text, p_owner_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.count(*)::integer
      FROM finance.orders o
     WHERE o.promo_code = pg_catalog.upper(pg_catalog.btrim(p_code))
       AND o.owner_id = p_owner_id
       AND (o.owner_type = p_owner_type
            OR (o.owner_type IN ('user', 'freelancer') AND p_owner_type IN ('user', 'freelancer')));
$$;

COMMENT ON FUNCTION finance.fn_promo_uses(text, text, uuid) IS
'How many of one account''s orders used a promo code, in every status (a refund does not give a
redemption back). Personal user and freelancer owners count as one account. Internal: the count behind
place_wallet_order''s promo_already_used refusal and resolve_promo_code''s preview of it.';

-- The order line an escrow was bought on, or NULL. Through the links each kind already writes: a One-Off
-- or Task line names its held escrow (`order_lines.escrow_id`, #457); a seat or a 1-1 session's sittings
-- name the membership the line created (`cohort_memberships.order_line_id`); a paid revision's line is
-- the revision itself (`item_id`); a ticket line, and a One-Off's later milestones, are the escrows the
-- order's own transaction held or reserved on the line's ticket (both rows carry that transaction's
-- instant), so a later stage funded from the Finance tab maps to no line. Internal.
CREATE OR REPLACE FUNCTION finance.fn_order_line_of_escrow(p_escrow_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT m.line_id
      FROM finance.escrows e
     CROSS JOIN LATERAL (
            SELECT l.id AS line_id, 1 AS rank FROM finance.order_lines l WHERE l.escrow_id = e.id
            UNION ALL
            SELECT cm.order_line_id, 2 FROM projects.cohort_memberships cm
             WHERE cm.id = e.cohort_membership_id AND cm.order_line_id IS NOT NULL
            UNION ALL
            SELECT l.id, 3 FROM finance.order_lines l
             WHERE e.revision_id IS NOT NULL AND l.item_type = 'paid_revision' AND l.item_id = e.revision_id
            UNION ALL
            SELECT l.id, 4 FROM finance.order_lines l
              JOIN finance.orders o ON o.id = l.order_id
             WHERE e.ticket_id IS NOT NULL AND e.revision_id IS NULL AND e.cohort_membership_id IS NULL
               AND l.ticket_id = e.ticket_id AND o.created_at = e.created_at
         ) m
     WHERE e.id = p_escrow_id
     ORDER BY m.rank, m.line_id
     LIMIT 1;
$$;

COMMENT ON FUNCTION finance.fn_order_line_of_escrow(uuid) IS
'The order line an escrow was bought on, or NULL (a stage funded from the Finance tab): the One-Off line
naming it, the seat or session line its membership names, the paid-revision line of its revision, or
the ticket line whose order''s own transaction held or reserved it. Internal (FBP DB19).';

-- Whether delivery of a line had begun (Decision #469): it decides `refunded` over `cancelled` when the
-- line is refunded in full. A paid revision began when it was resolved; a ticket line (and a One-Off or
-- Task, which carries its master ticket) when its ticket reached in_progress, in_review or completed,
-- now or in its history since the order; a seat or session line when one of its sittings was completed
-- or the buyer joined one; a digital product when a file of it was first delivered in full
-- (catalogue.entitlements.first_delivered_at, ruling A8). A line with no such fact here counts as
-- begun, so nothing is called cancelled that this cannot show. Internal.
CREATE OR REPLACE FUNCTION finance.fn_order_line_delivery_began(p_line_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        -- A digital product began when a file of it was first delivered in full (ruling A8, FBP DB21).
        WHEN l.item_type = 'digital_product' THEN EXISTS (
            SELECT 1 FROM catalogue.entitlements en WHERE en.order_line_id = l.id AND en.first_delivered_at IS NOT NULL)
        WHEN l.item_type = 'paid_revision' THEN EXISTS (
            SELECT 1 FROM projects.stage_revision_requests rv WHERE rv.id = l.item_id AND rv.status = 'resolved')
        WHEN l.ticket_id IS NOT NULL THEN EXISTS (
            SELECT 1 FROM projects.tickets t
             WHERE t.id = l.ticket_id
               AND t.status IN ('in_progress'::public.ticket_status, 'in_review'::public.ticket_status,
                                'completed'::public.ticket_status))
          OR EXISTS (
            SELECT 1 FROM projects.ticket_history h
             WHERE h.ticket_id = l.ticket_id AND h.created_at >= o.created_at
               AND h.new_status IN ('in_progress'::public.ticket_status, 'in_review'::public.ticket_status,
                                    'completed'::public.ticket_status))
        WHEN EXISTS (SELECT 1 FROM projects.cohort_memberships cm WHERE cm.order_line_id = l.id) THEN EXISTS (
            SELECT 1 FROM projects.cohort_memberships cm
              JOIN projects.session_events se ON se.cohort_id = cm.cohort_id
             WHERE cm.order_line_id = l.id
               AND (se.status = 'completed'::projects.session_event_status
                    OR EXISTS (SELECT 1 FROM projects.session_attendance a
                                WHERE a.session_event_id = se.id AND a.user_id = cm.user_id)))
        ELSE true
    END
      FROM finance.order_lines l
      JOIN finance.orders o ON o.id = l.order_id
     WHERE l.id = p_line_id;
$$;

COMMENT ON FUNCTION finance.fn_order_line_delivery_began(uuid) IS
'Whether delivery of an order line had begun (Decision #469): a resolved paid revision; a ticket that
reached in_progress, in_review or completed since the order; a completed or attended sitting. Any other
line counts as begun (a product''s download rule is DB21''s). Internal (FBP DB19).';

-- An order's status from its lines (Decision #469): `cancelled` when every line is cancelled, `refunded`
-- when every line is refunded or cancelled and at least one is refunded; otherwise it keeps its status
-- (`confirmed`, or `invoiced` for an on-account order). Returns the status the order has after. Internal.
CREATE OR REPLACE FUNCTION finance.fn_roll_up_order_status(p_order_id uuid)
RETURNS finance.order_status
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_next finance.order_status;
    v_now finance.order_status;
BEGIN
    SELECT CASE WHEN pg_catalog.bool_and(l.status = 'cancelled'::finance.order_status) THEN 'cancelled'
                WHEN pg_catalog.bool_and(l.status IN ('refunded'::finance.order_status,
                                                      'cancelled'::finance.order_status)) THEN 'refunded'
           END::finance.order_status
      INTO v_next
      FROM finance.order_lines l
     WHERE l.order_id = p_order_id;
    IF v_next IS NOT NULL THEN
        UPDATE finance.orders o
           SET status = v_next, updated_at = pg_catalog.now()
         WHERE o.id = p_order_id AND o.status IS DISTINCT FROM v_next;
    END IF;
    SELECT o.status INTO v_now FROM finance.orders o WHERE o.id = p_order_id;
    RETURN v_now;
END;
$$;

COMMENT ON FUNCTION finance.fn_roll_up_order_status(uuid) IS
'Rolls an order''s status up from its lines (Decision #469): cancelled when every line is cancelled,
refunded when every line is refunded or cancelled with at least one refunded; otherwise unchanged.
Internal (FBP DB19).';

-- The line writer: a refund of `p_amount` (in the line's currency) adds to the line, capped at what the
-- buyer paid for it. Refunded in full, the line becomes `refunded` when its delivery had begun and
-- `cancelled` when it had not, and the order rolls up. A line already refunded or cancelled changes
-- nothing. Returns the line, or NULL when there is none. Internal: the escrow writer below and the
-- product refund doors (FBP DB21) call it.
CREATE OR REPLACE FUNCTION finance.fn_record_line_refund(p_line_id uuid, p_amount bigint)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_line finance.order_lines;
    v_charge bigint;
    v_total bigint;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_line FROM finance.order_lines l WHERE l.id = p_line_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_charge := GREATEST(v_line.line_total_minor - v_line.promo_discount_minor, 0) + v_line.client_fee_minor;
    IF v_line.status <> 'confirmed'::finance.order_status OR v_charge = 0 THEN
        RETURN v_line.id;
    END IF;
    v_total := LEAST(v_line.refunded_minor + p_amount, v_charge);
    UPDATE finance.order_lines l
       SET refunded_minor = v_total,
           refunded_at = pg_catalog.clock_timestamp(),
           status = CASE WHEN v_total < v_charge THEN 'confirmed'::finance.order_status
                         WHEN finance.fn_order_line_delivery_began(l.id) THEN 'refunded'::finance.order_status
                         ELSE 'cancelled'::finance.order_status END
     WHERE l.id = v_line.id;
    PERFORM finance.fn_roll_up_order_status(v_line.order_id);
    RETURN v_line.id;
END;
$$;

-- An escrow refund of `p_amount` recorded on the line the escrow was bought on, or NULL when no line
-- paid for it. Internal: only finance.fn_refund_escrow_to_payer calls it.
CREATE OR REPLACE FUNCTION finance.fn_record_order_line_refund(p_escrow_id uuid, p_amount bigint)
RETURNS uuid
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT finance.fn_record_line_refund(finance.fn_order_line_of_escrow(p_escrow_id), p_amount);
$$;

COMMENT ON FUNCTION finance.fn_record_order_line_refund(uuid, bigint) IS
'Records an escrow refund against the order line it was bought on (Decision #337, ruling M8; Decision
#469): accumulates refunded_minor up to what the buyer paid, marks the line refunded (delivery had
begun) or cancelled (it had not) once refunded in full, and rolls the order up. Internal: called by
finance.fn_refund_escrow_to_payer, in the refund''s transaction (FBP DB19).';
-- #endregion

-- #region 10. Invoicing terms — a business's monthly-statement setting (2026-09-23)
-- `org.business_profiles.invoicing_mode` / `billing_day` decide whether a verified business settles
-- each purchase as it happens or on one monthly statement. The checkout's Details step is where a
-- buyer meets that choice, but `business_profiles` carries no client write policy — so this is the one
-- door that changes it, and it asks the same question the platform asks of every other billing
-- setting: may the caller manage this account's billing (`manage_billing`)? Monthly settlement is
-- deferred payment, so it is offered only to a KYB-verified business, which is the same gate the
-- checkout's `invoice` provider applies.
CREATE OR REPLACE FUNCTION finance.set_invoicing_terms(
    p_owner_type text,
    p_owner_id uuid,
    p_mode text,
    p_billing_day integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
DECLARE
    v_kyb text;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to change invoicing' USING ERRCODE = '42501';
    END IF;
    IF p_owner_type IS DISTINCT FROM 'business' THEN
        RAISE EXCEPTION 'Monthly invoicing is only available to business accounts'
            USING ERRCODE = '22023';
    END IF;
    IF p_mode NOT IN ('per_transaction', 'intervaled_monthly') THEN
        RAISE EXCEPTION 'Unknown invoicing mode %', p_mode USING ERRCODE = '22023';
    END IF;
    IF p_billing_day IS NOT NULL AND (p_billing_day < 1 OR p_billing_day > 28) THEN
        RAISE EXCEPTION 'A statement day must be between 1 and 28' USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_owner_capability ('business', p_owner_id, 'manage_billing'::finance.vault_capability) THEN
        RAISE EXCEPTION 'Only a member who manages this account''s billing can change its invoicing'
            USING ERRCODE = '42501';
    END IF;

    SELECT kyb_status::text INTO v_kyb FROM org.business_profiles WHERE id = p_owner_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Business not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM org.fn_assert_business_active(p_owner_id);
    -- Monthly settlement is Business Pro's (`intervaled_invoicing`, Decision #230 (e)); going back to
    -- per-transaction never is.
    IF p_mode = 'intervaled_monthly' THEN
        PERFORM finance.fn_assert_business_entitlement(p_owner_id, 'intervaled_invoicing'::finance.entitlement_key);
    END IF;
    IF p_mode = 'intervaled_monthly' AND v_kyb IS DISTINCT FROM 'verified' THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PK403',
            MESSAGE = 'kyb_required: complete business verification (KYB) to settle on a monthly statement',
            DETAIL = pg_catalog.jsonb_build_object('business_id', p_owner_id)::text;
    END IF;

    UPDATE org.business_profiles
       SET invoicing_mode = p_mode,
           billing_day = COALESCE(p_billing_day, billing_day),
           updated_at = pg_catalog.now()
     WHERE id = p_owner_id;

    RETURN pg_catalog.jsonb_build_object(
        'invoicing_mode', p_mode,
        'billing_day', (SELECT billing_day FROM org.business_profiles WHERE id = p_owner_id)
    );
END;
$$;

COMMENT ON FUNCTION finance.set_invoicing_terms(text, uuid, text, integer) IS
'Set a business''s invoicing terms (per-transaction or a monthly statement on a day 1-28). Requires
manage_billing on the business and an active business (55000 business_not_active); the monthly mode
additionally requires the intervaled_invoicing entitlement (PK402, behind business_plan_gates_enforced)
and KYB verification (PK403 kyb_required).';
-- #endregion

-- #region 11. Wallet orders — paying for a basket from the Projective wallet (2026-09-23)
-- The one checkout path that can settle without an external payment processor: the buyer's own
-- Projective wallet. Everything that moves money happens here, in ONE transaction, as the caller —
-- the lines are re-read, re-priced from the catalogue and re-totalled, the wallet is debited through
-- the ledger, each seller is credited, the order and its lines are written and the basket lines are
-- consumed. Nothing the client sends decides a price: the unit prices and the promo code the buyer
-- was shown are only ever COMPARED with what the catalogue says now, and any difference refuses.
--
-- Scope, stated rather than discovered:
--   * Digital products, and ONE-TICKET project lines (Decision #166). A ticket line (a project kind
--     carrying `ticket_id`) is not a sale: it settles by holding that ticket's escrow from this same
--     wallet (projects.fund_ticket — no seller credit, no fee until release), so the order is its
--     receipt. The paying account must be the project's client, a promo never discounts an escrow, and
--     a card checkout reaches here through the #153 webhook exactly as a product order does. A
--     `paid_revision` line (Decision #167) settles the same way, through projects.fund_paid_revision,
--     priced from its round's snapshotted price. A `course_group_session` line (a seat, Decision #171)
--     settles the same way too: priced from its listing's session price × seats, it must carry the
--     buyer's live `metadata.holdId` (projects.reserve_seat), and projects.fn_confirm_seat turns the
--     hold into a membership and holds the seat's escrow from this wallet. A `service_session` or
--     `set_session` line (a 1-1 session or a block, Decision #211) settles the same way: priced from
--     its listing's session price (× session_count for a block) at the time the line carries
--     (`scheduled_at`, still ahead), and projects.fn_book_session_slot seats the buyer on a one-seat
--     cohort and holds ONE escrow PER SITTING from this wallet. A seat, session or block line keeps
--     the buyer's answers to the listing's own intake (`metadata.answers`) on its order line, reduced
--     to the questions the listing asks (projects.fn_session_intake_answers, Decision #453). Every
--     other kind (a whole project, a service) is still refused (PS501) rather than paid into nowhere.
--   * A One-Off or Task line (Decision #457) settles by creating its funded engagement
--     (marketplace.fn_buy_scoped_service): a person's basket makes the buyer its client, a business's
--     (Decision #751) the business its paying client and the buying member its client person. The
--     business basket's spend gate counts the whole charge once, so the engagement's holds pass on its
--     cover; a team or enterprise basket is refused (PU422).
--   * A One-Off line that names an accepted quote offer (`metadata.quoteOfferId`, Decision #458; CK7)
--     is priced from the OFFER, never from its listing or the line's snapshot: the buyer's own offer,
--     accepted, not superseded, not yet paid for, in this order's currency, and not past its expiry —
--     the seller's expiry bounds payment as well as acceptance (owner ruling A). The request is locked
--     before the offer, the quote doors' order, so a withdrawal racing the payment waits or loses.
--     Its terms (marketplace.fn_quote_offer_terms) reach fn_buy_scoped_service as `p_terms`: ONE
--     milestone whose checklist is the offer's deliverables, held in one escrow at the offer's price,
--     the offer's scope as the brief and today plus its turnaround as the target date.
--   * The lines are priced in one currency, and the order is in it. The account pays from its wallet in
--     that currency, or, with `p_fx_quote_id` (Decision #435), from its wallet in the quote's currency:
--     the quote must price exactly this order's net for this basket, the spend gate counts what leaves
--     that wallet, finance.fn_execute_fx_quote converts it into the account's wallet in the order's
--     currency, every escrow the order holds is stamped with the conversion (finance.fn_stamp_escrow_fx)
--     and the order names it. An expired quote is honoured only for a card payment started on it.
--   * A digital product pays its SELLER's marketplace commission (Decisions #337 ruling M1, #764):
--     finance.fn_sale_commission_minor for the line's owning team, else its owning person — a
--     negotiated rate, else 8% at every Standing, and at least `min_platform_fee_minor`. It
--     is charged per line on what was actually paid for that line (after a seller-funded promo share;
--     a platform-funded share is the platform's cost, so the line before it, #485 (a)), truncated
--     to the minor unit, deducted from the seller's credit, and recorded on the order line with its
--     rate; the order's `platform_fee_minor` is their sum. A buyer pays no service fee on a product. The fee is retained (debited from the
--     buyer, not credited to a seller); the platform's own Fee Collection wallet is not materialised
--     yet (#54(i)).
--   * An escrow line (a ticket, a paid revision, a service, a seat, a session, a paid call) charges its
--     seller nothing here: the commission is worked out when the escrow releases, by the brackets this
--     client has reached with that seller (finance.fn_charge_escrow_fee, Decision #764). The order
--     records the headline rate (finance.fn_effective_platform_fee_bp) as its `platform_fee_bp`.
--   * The client's service fee (Decision #764) is added to every escrow line: 3.5% of each price held,
--     capped per escrow, never on a deadline bonus (finance.fn_client_fee_minor). Each door holds it
--     inside the escrow it funds, the line and the order record it (`client_fee_minor`), and it is part
--     of `p_expected_minor`, a quote and the spend gate's count. `p_units` and `subtotal_minor` stay
--     prices. What the doors held must come to exactly what the lines add up to, or the order refuses
--     (PC409 `price_changed`).
--   * A sale credits the seller through the pending window (finance.fn_wallet_credit_pending, keyed to
--     the order): it reaches their Available balance `pending_release_days` later (Decision #191).
--   * A product minted from a client's grant (catalogue.sale_requests, MARKETPLACE SC7, Decision #493
--     (A)) pays the client a royalty: the grant's `royalty_bp` of what is left after the commission,
--     floored, the dust to the seller, credited pending to the client party (`product_royalty`, the
--     person or the business) beside the seller's credit, which is that much less, and recorded on
--     the line (`royalty_minor`). On a platform-funded promo it is taken from the same as-if net the
--     seller is paid on (#493 flag (a), ruled). A person client whose account was erased is paid
--     nothing, and the seller keeps it (#493 (C)).
--   * A team-owned product credits the team's wallet; distributing it to members is the team's own
--     Distribute action. Nobody buys their own listing: a solo seller's, or one owned by a team the
--     buyer is an active member of (products, sessions and cohort seats alike).
--   * `p_expected_minor` is the total the buyer was shown, in the charge currency. The re-priced net
--     must equal it or the call refuses (PC409 `price_changed`) before any money moves; on the card
--     path the webhook passes the PaymentIntent's amount, so a mismatch leaves the top-up in the wallet
--     (`settled_unapplied`, Decision #200) instead of drawing the difference from an existing balance.
--   * Tax (Decision #490, CK4): while `tax_collection_enabled` is on, an order with a line of a kind
--     `tax_collected_kinds` names is placed only on `p_tax_calculation_ref`, the Stripe Tax calculation
--     the checkout service recorded for this basket (finance.record_tax_calculation): its tax is added
--     on top of the net (tax-exclusive), is what `p_expected_minor` and a quote must equal with the net,
--     is recorded on the order and each taxed line, and is debited with the order and credited to no
--     seller. Each taxed line must be paid exactly what it was calculated on. Off, nothing changes.
--   * A promo is redeemed atomically: the code is read FOR UPDATE and its count is raised only while
--     under `max_redemptions`; the redemption lost to a concurrent order refuses PC409
--     `promo_exhausted`. Under the same lock, an account that has used the code
--     `max_redemptions_per_account` times already (its orders, in every status:
--     finance.fn_promo_uses) refuses PC409 `promo_already_used` (FBP DB19). The code applied is
--     recorded on the order (`orders.promo_code`). It discounts only the lines it covers
--     (finance.fn_promo_covers): a seller's code that seller's own product lines, a platform code every
--     one (Decision #485). Each discounted line records who funded its share (`promo_funded_by`).
CREATE OR REPLACE FUNCTION finance.place_wallet_order(
    p_basket_id uuid,
    p_item_ids uuid[],
    p_currency text,
    p_units jsonb,
    p_promo_code text,
    p_idempotency_key text,
    p_expected_minor bigint,
    p_fx_quote_id uuid DEFAULT NULL,
    p_tax_calculation_ref text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = finance, catalogue, org, security, public
AS $$
DECLARE
    v_quote finance.fx_quotes;
    v_source finance.wallets;
    v_conv finance.fx_conversions;
    v_fee_bp integer;
    v_line_bp integer;
    v_share_bp integer;
    v_uid uuid := auth.uid();
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_wanted uuid[];
    v_basket finance.baskets;
    v_existing finance.orders;
    v_wallet finance.wallets;
    v_promo finance.promo_codes;
    v_order_id uuid := gen_random_uuid();
    v_reference text;
    v_subtotal bigint := 0;
    v_creator bigint := 0;
    v_promo_minor bigint := 0;
    v_net bigint;
    -- Tax (Decision #490): the server's calculation the order is placed on, its tax, and net + tax.
    v_calc finance.tax_calculations;
    v_tax bigint := 0;
    v_total bigint;
    v_fee_total bigint := 0;
    v_promo_platform bigint := 0;
    v_journal uuid;
    v_remaining_promo bigint;
    v_eligible_base bigint;
    v_covered uuid[] := '{}';
    v_covered_left integer := 0;
    v_funder text;
    v_line record;
    v_lines jsonb := '[]'::jsonb;
    v_count integer;
    v_i integer := 0;
    v_share bigint;
    v_paid bigint;
    v_fee bigint;
    v_seller_type text;
    v_seller_id uuid;
    v_grant catalogue.sale_requests;
    v_royalty bigint;
    v_royalty_type text;
    v_royalty_id uuid;
    v_manifest jsonb;
    v_escrow_total bigint := 0;
    -- The client's service fee: this line's, the order's, and what the account's escrows opened in this
    -- transaction came to before the lines were settled (the order's own are the difference).
    v_line_fee bigint := 0;
    v_client_fee bigint := 0;
    v_held_before bigint;
    v_rev record;
    v_seat record;
    v_seat_unit bigint;
    v_order_line uuid;
    v_sess record;
    v_call_cs record;
    v_call_fee record;
    v_call_host uuid;
    v_sess_count integer;
    v_sess_unit bigint;
    v_booking jsonb;
    v_funded jsonb;
    v_scoped record;
    v_scoped_price bigint;
    v_scoped_bonus bigint;
    v_target date;
    v_bought jsonb;
    v_offer marketplace.quote_offers;
    v_request marketplace.quote_requests;
    v_offer_terms jsonb;
    v_version_id uuid;
    v_version_manifest jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to pay' USING ERRCODE = '42501';
    END IF;
    PERFORM org.fn_assert_adult(v_uid);
    IF p_idempotency_key IS NULL OR pg_catalog.length(p_idempotency_key) < 8 OR pg_catalog.length(p_idempotency_key) > 120 THEN
        RAISE EXCEPTION 'A payment attempt needs a key between 8 and 120 characters' USING ERRCODE = '22023';
    END IF;

    -- A repeated attempt answers with the order it already placed rather than charging again.
    SELECT * INTO v_existing FROM finance.orders WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
        IF NOT finance.fn_owner_visible (v_existing.owner_type, v_existing.owner_id) THEN
            RAISE EXCEPTION 'That payment key belongs to another account' USING ERRCODE = '42501';
        END IF;
        SELECT * INTO v_conv FROM finance.fx_conversions WHERE id = v_existing.fx_conversion_id;
        RETURN pg_catalog.jsonb_build_object(
            'order_id', v_existing.id, 'reference', v_existing.reference, 'status', v_existing.status,
            'charged_minor', v_existing.charged_minor, 'currency', v_existing.currency, 'replayed', true,
            'fx_conversion_id', v_existing.fx_conversion_id,
            'charge_minor', COALESCE(v_conv.from_minor, v_existing.charged_minor),
            'charge_currency', COALESCE(v_conv.from_currency::text, v_existing.currency)
        );
    END IF;

    SELECT * INTO v_basket FROM finance.baskets WHERE id = p_basket_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That basket no longer exists' USING ERRCODE = 'PB404';
    END IF;
    -- The same key racing itself: the twin waited on the basket lock above while this order committed,
    -- so it replays now instead of refusing on lines the first attempt already consumed.
    SELECT * INTO v_existing FROM finance.orders WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
        IF NOT finance.fn_owner_visible (v_existing.owner_type, v_existing.owner_id) THEN
            RAISE EXCEPTION 'That payment key belongs to another account' USING ERRCODE = '42501';
        END IF;
        SELECT * INTO v_conv FROM finance.fx_conversions WHERE id = v_existing.fx_conversion_id;
        RETURN pg_catalog.jsonb_build_object(
            'order_id', v_existing.id, 'reference', v_existing.reference, 'status', v_existing.status,
            'charged_minor', v_existing.charged_minor, 'currency', v_existing.currency, 'replayed', true,
            'fx_conversion_id', v_existing.fx_conversion_id,
            'charge_minor', COALESCE(v_conv.from_minor, v_existing.charged_minor),
            'charge_currency', COALESCE(v_conv.from_currency::text, v_existing.currency)
        );
    END IF;
    IF NOT finance.fn_can_manage_basket (v_basket.owner_type, v_basket.owner_id) THEN
        RAISE EXCEPTION 'Only a member who can spend from this account can pay from it'
            USING ERRCODE = '42501';
    END IF;
    -- Buying as the business is its own act (BUSINESSES_AUDIT §4.2, BB2): vault `spend` says whose
    -- money may move, the workspace `purchase` capability says who may buy with it.
    IF v_basket.owner_type = 'business'
        AND NOT security.is_admin ()
        AND NOT org.fn_member_can ('business', v_basket.owner_id, 'purchase') THEN
        RAISE EXCEPTION 'missing_permission: purchase'
            USING ERRCODE = 'PK403',
                  HINT = 'Ask the business owner or an admin for the "purchase" permission.';
    END IF;
    -- Only a published business buys (BB5); the spend gate asserts it again for every line it counts.
    IF v_basket.owner_type = 'business' THEN
        PERFORM org.fn_assert_business_active (v_basket.owner_id);
    END IF;
    IF finance.fn_kyb_missing (v_basket.owner_type, v_basket.owner_id) THEN
        RAISE EXCEPTION 'Complete business verification (KYB) to pay from this account'
            USING ERRCODE = 'PK403';
    END IF;

    -- The submitted lines, exactly: live, selected, not parked, in this basket. A basket changed in
    -- another tab cannot widen or narrow the charge.
    SELECT pg_catalog.array_agg(DISTINCT x) INTO v_wanted FROM pg_catalog.unnest(p_item_ids) AS x;
    IF v_wanted IS NULL OR pg_catalog.cardinality(v_wanted) = 0 THEN
        RAISE EXCEPTION 'Nothing is selected for checkout' USING ERRCODE = 'PC409';
    END IF;
    SELECT pg_catalog.count(*) INTO v_count
      FROM finance.basket_items bi
     WHERE bi.basket_id = v_basket.id
       AND bi.id = ANY (v_wanted)
       AND bi.removed_at IS NULL
       AND bi.purchased_at IS NULL
       AND bi.is_selected_for_checkout
       AND NOT bi.saved_for_later;
    IF v_count <> pg_catalog.cardinality(v_wanted) THEN
        RAISE EXCEPTION 'Your basket changed while you were paying — review it and try again'
            USING ERRCODE = 'PC409';
    END IF;

    -- Re-price every line from the catalogue as it stands now. The stored snapshot is never charged.
    FOR v_line IN
        SELECT bi.id, bi.item_type, bi.item_id, bi.quantity, bi.discount_amount_minor,
               bi.currency AS line_currency, bi.destination_email, bi.title, bi.position, bi.created_at,
               p.id AS product_id, p.title AS product_title, p.price_cents, p.currency AS product_currency,
               p.owner_user_id, p.owner_team_id, p.licence, p.format::text AS format, p.file_manifest,
               bi.ticket_id, bi.stage_id AS line_stage_id, tk.project_id AS ticket_project_id,
               tk.title AS ticket_title, ts.id AS ticket_stage_id,
               CASE WHEN bi.ticket_id IS NOT NULL THEN projects.fn_ticket_stage_fundable(tk.id, ts.id) END
                   AS ticket_stage_refusal,
               -- What the line is priced at: the price there and its deadline bonus (FBP DB13). The client's
               -- service fee is held beside it.
               projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ts)
                 + projects.fn_ticket_stage_bonus(tk.id, ts.id,
                       projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ts)) AS ticket_price,
               projects.fn_ticket_stage_client_fee(tk.id,
                   projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ts)) AS ticket_client_fee,
               pr.currency AS project_currency, pr.client_business_id,
               COALESCE(pr.client_user_id, pr.owner_user_id) AS project_owner,
               bi.seats, bi.metadata, bi.scheduled_at, bi.timezone
          FROM finance.basket_items bi
          LEFT JOIN catalogue.products p ON p.id = bi.item_id AND bi.item_type = 'digital_product'
          LEFT JOIN projects.tickets tk ON tk.id = bi.ticket_id
          -- The stage a ticket line buys (Decision #430): its own, else where the ticket is funded (#428).
          LEFT JOIN projects.project_stages ts
            ON ts.id = CASE WHEN bi.ticket_id IS NOT NULL
                            THEN COALESCE(bi.stage_id, projects.fn_ticket_funding_stage(tk.id)) END
          LEFT JOIN projects.projects pr ON pr.id = tk.project_id
         WHERE bi.basket_id = v_basket.id AND bi.id = ANY (v_wanted)
         ORDER BY bi.position, bi.created_at, bi.id
    LOOP
        -- A paid revision line (Decision #167): priced from its round's snapshot and paid by the project's
        -- own client, held as escrow on the ticket by projects.fund_paid_revision below.
        IF v_line.item_type = 'paid_revision' THEN
            SELECT rv.status, rv.price_cents, pr.currency AS project_currency, pr.client_business_id,
                   COALESCE(pr.client_user_id, pr.owner_user_id) AS project_owner, ps.name AS stage_name
              INTO v_rev
              FROM projects.stage_revision_requests rv
              JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
              JOIN projects.projects pr ON pr.id = ps.project_id
             WHERE rv.id = v_line.item_id;
            IF NOT FOUND OR v_rev.status <> 'awaiting_payment' THEN
                RAISE EXCEPTION '% is no longer waiting for payment', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF NOT (
                (v_basket.owner_type = 'business' AND v_rev.client_business_id = v_basket.owner_id)
                OR (v_basket.owner_type IN ('user', 'freelancer') AND v_rev.client_business_id IS NULL
                    AND v_rev.project_owner = v_basket.owner_id)
            ) THEN
                RAISE EXCEPTION 'Pay for % from the account that owns its project', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(COALESCE(v_rev.project_currency, 'USD')) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(COALESCE(v_rev.project_currency, 'USD')), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_rev.price_cents THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := finance.fn_client_fee_minor(v_rev.price_cents, v_currency);
            v_subtotal := v_subtotal + v_rev.price_cents;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_rev.price_cents + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_rev.price_cents,
                'client_fee', v_line_fee,
                'creator', 0,
                'revision_id', v_line.item_id
            );
            CONTINUE;
        END IF;
        -- A One-Off or a Task (Decision #457): bought by a person for themselves, or by a business
        -- (Decision #751), priced NOW from the listing's own milestones (milestone 1, or every one under
        -- the whole-project prepay), and made a funded engagement below by
        -- marketplace.fn_buy_scoped_service as this buyer — for a business, with the business as the
        -- engagement's paying client. A business basket's line is paid like its other lines: the spend
        -- gate counts the buying member ONCE for the whole charge below (KYB, their envelope, the
        -- threshold), and while an approval bound to the basket is pending the line simply waits in the
        -- basket unpaid — nothing is created or held until the approved charge is paid. A team or an
        -- enterprise does not buy one. Checked here in checkout's own words, so the door's refusals are
        -- a backstop a buyer never reads.
        IF v_line.item_type IN ('one_off_service', 'single_service_task') THEN
            IF v_basket.owner_type NOT IN ('user', 'freelancer', 'business') THEN
                RAISE EXCEPTION '% can only be bought from a personal or business account — switch accounts to buy it', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            -- A line that buys an accepted quote offer (Decision #458; CK7): priced from the offer and
            -- made its one-milestone engagement through the offer's own terms. Any listing the seller
            -- sells may be quoted, so the listing's delivery model is not this line's to match. An offer
            -- is made to a person, so a business basket never pays one (Decision #751 (b)).
            IF v_line.metadata ? 'quoteOfferId' AND v_basket.owner_type NOT IN ('user', 'freelancer') THEN
                RAISE EXCEPTION '% is a custom offer made to you — buy it from your personal account', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF v_line.metadata ? 'quoteOfferId' THEN
                v_offer := NULL;
                v_request := NULL;
                IF v_line.item_type = 'one_off_service'
                   AND (v_line.metadata ->> 'quoteOfferId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
                    SELECT qr.* INTO v_request
                      FROM marketplace.quote_requests qr
                     WHERE qr.id = (SELECT qo.quote_request_id FROM marketplace.quote_offers qo
                                     WHERE qo.id = (v_line.metadata ->> 'quoteOfferId')::uuid)
                     FOR UPDATE;
                    SELECT qo.* INTO v_offer
                      FROM marketplace.quote_offers qo
                     WHERE qo.id = (v_line.metadata ->> 'quoteOfferId')::uuid
                     FOR UPDATE;
                END IF;
                IF v_offer.id IS NULL OR v_request.id IS NULL
                   OR v_basket.owner_type <> 'user' OR v_basket.owner_id IS DISTINCT FROM v_uid
                   OR v_request.requester_user_id IS DISTINCT FROM v_uid
                   OR v_request.blueprint_id IS DISTINCT FROM v_line.item_id
                   OR v_offer.status <> 'accepted' OR v_request.status <> 'accepted'
                   OR v_offer.superseded_by IS NOT NULL THEN
                    RAISE EXCEPTION '% is no longer on offer — remove it from your basket', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                IF EXISTS (SELECT 1 FROM finance.basket_items bi
                            WHERE bi.metadata ->> 'quoteOfferId' = v_offer.id::text
                              AND bi.purchased_at IS NOT NULL AND bi.id <> v_line.id) THEN
                    RAISE EXCEPTION '% is already paid for — remove it from your basket', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                IF v_offer.expires_at <= pg_catalog.now() THEN
                    RAISE EXCEPTION 'The offer for % has expired — ask the seller for a new quote', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                SELECT sb.is_published,
                       sb.freelancer_profile_id = v_uid OR (
                           sb.owner_team_id IS NOT NULL AND EXISTS (
                               SELECT 1 FROM org.team_members tm
                                WHERE tm.team_id = sb.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active')
                       ) AS own
                  INTO v_scoped
                  FROM marketplace.service_blueprints sb
                 WHERE sb.id = v_line.item_id;
                IF NOT FOUND OR NOT v_scoped.is_published THEN
                    RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
                END IF;
                IF v_scoped.own THEN
                    RAISE EXCEPTION 'You can''t buy your own service — remove % to pay for the rest', v_line.title
                        USING ERRCODE = 'PU422';
                END IF;
                IF pg_catalog.upper(v_offer.currency) <> v_currency THEN
                    RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_offer.currency), v_currency
                        USING ERRCODE = 'PC409';
                END IF;
                v_offer_terms := marketplace.fn_quote_offer_terms(v_offer.id, v_line.id);
                -- A deadline bonus the buyer added on accepting (Decisions #468 (B), #582 (a) ruled A): the
                -- offer's one milestone holds its floored bonus beside the price, judged against the offer's
                -- target date, so the line charges price + bonus and the hold comes to exactly that.
                v_scoped_bonus := CASE
                    WHEN COALESCE(v_line.metadata ->> 'deadlineBonus', '') = 'true'
                         AND NULLIF(v_offer_terms ->> 'target_date', '') IS NOT NULL
                    THEN projects.fn_deadline_bonus_minor(v_offer.price_cents)
                    ELSE 0 END;
                IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
                   OR (p_units ->> v_line.id::text)::bigint <> v_offer.price_cents + v_scoped_bonus THEN
                    RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                v_line_fee := finance.fn_client_fee_minor(v_offer.price_cents, v_currency);
                v_subtotal := v_subtotal + v_offer.price_cents + v_scoped_bonus;
                v_client_fee := v_client_fee + v_line_fee;
                v_escrow_total := v_escrow_total + v_offer.price_cents + v_scoped_bonus + v_line_fee;
                v_lines := v_lines || pg_catalog.jsonb_build_object(
                    'id', v_line.id,
                    'item_id', v_line.item_id,
                    'item_type', v_line.item_type,
                    'title', v_line.title,
                    'quantity', 1,
                    'gross', v_offer.price_cents + v_scoped_bonus,
                    'client_fee', v_line_fee,
                    'creator', 0,
                    'scoped', true,
                    'brief', v_offer_terms ->> 'brief',
                    'answers', CASE WHEN pg_catalog.jsonb_typeof(v_line.metadata -> 'answers') = 'object'
                                    THEN v_line.metadata -> 'answers' ELSE '{}'::jsonb END,
                    'target_date', (v_offer_terms ->> 'target_date')::date,
                    'whole', true,
                    'terms', v_offer_terms -> 'terms',
                    'quote_offer_id', v_offer.id,
                    'deadline_bonus', v_scoped_bonus > 0
                );
                CONTINUE;
            END IF;
            SELECT sb.is_published, sb.delivery_model::text AS model, pg_catalog.upper(sb.currency) AS currency,
                   sb.freelancer_profile_id = v_uid OR (
                       sb.owner_team_id IS NOT NULL AND EXISTS (
                           SELECT 1 FROM org.team_members tm
                            WHERE tm.team_id = sb.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active')
                   ) AS own
              INTO v_scoped
              FROM marketplace.service_blueprints sb
             WHERE sb.id = v_line.item_id;
            IF NOT FOUND OR NOT v_scoped.is_published
               OR v_scoped.model <> (CASE v_line.item_type WHEN 'one_off_service' THEN 'one_off' ELSE 'direct_deliverable' END) THEN
                RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF v_scoped.own THEN
                RAISE EXCEPTION 'You can''t buy your own service — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF v_scoped.currency <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', v_scoped.currency, v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF pg_catalog.btrim(COALESCE(v_line.metadata ->> 'requirements', '')) = '' THEN
                RAISE EXCEPTION 'Describe what you need for % before paying — reopen it from its listing', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_target := CASE WHEN COALESCE(v_line.metadata ->> 'targetDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
                             THEN (v_line.metadata ->> 'targetDate')::date END;
            IF v_target IS NOT NULL AND v_target < current_date THEN
                RAISE EXCEPTION 'The target date for % has passed — pick a new one from its listing', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_scoped_price := marketplace.fn_scoped_service_price(
                v_line.item_id, v_line.metadata ->> 'fundingScope' = 'whole_project');
            IF v_scoped_price IS NULL THEN
                RAISE EXCEPTION '% has no price for every stage yet — the provider confirms it before you pay', v_line.title
                    USING ERRCODE = 'PS501';
            END IF;
            -- A deadline bonus the buyer added (Decision #468 (B), FBP DB13b), only beside a target date:
            -- each funded milestone's own floored bonus, the figure its hold will take, so the line
            -- charges price + bonus and fn_buy_scoped_service's holds come to exactly that.
            v_scoped_bonus := CASE
                WHEN v_target IS NOT NULL AND COALESCE(v_line.metadata ->> 'deadlineBonus', '') = 'true'
                THEN COALESCE(marketplace.fn_scoped_service_bonus(
                         v_line.item_id, v_line.metadata ->> 'fundingScope' = 'whole_project'), 0)
                ELSE 0 END;
            v_scoped_price := v_scoped_price + v_scoped_bonus;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_scoped_price THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := COALESCE(marketplace.fn_scoped_service_client_fee(
                v_line.item_id, v_line.metadata ->> 'fundingScope' = 'whole_project'), 0);
            v_subtotal := v_subtotal + v_scoped_price;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_scoped_price + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_scoped_price,
                'client_fee', v_line_fee,
                'creator', 0,
                'scoped', true,
                'brief', v_line.metadata ->> 'requirements',
                'answers', CASE WHEN pg_catalog.jsonb_typeof(v_line.metadata -> 'answers') = 'object'
                                THEN v_line.metadata -> 'answers' ELSE '{}'::jsonb END,
                'target_date', v_target,
                'whole', COALESCE(v_line.metadata ->> 'fundingScope', '') = 'whole_project',
                'deadline_bonus', v_scoped_bonus > 0
            );
            CONTINUE;
        END IF;
        -- A ticket line (Decisions #166, #430): ONE stage of the ticket, priced there NOW and paid by the
        -- project's own client, whose wallet the hold — or, for a later stage, the reservation — debits;
        -- the stage passes projects.fn_ticket_stage_fundable here, and fund_ticket's gates below.
        IF v_line.ticket_id IS NOT NULL THEN
            IF v_line.ticket_project_id IS DISTINCT FROM v_line.item_id
               OR v_line.ticket_stage_refusal IN ('passed', 'not_listed') THEN
                RAISE EXCEPTION '% moved since you added it — review your basket and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_line.ticket_stage_refusal IN ('held', 'prepaid') THEN
                RAISE EXCEPTION '% is already paid for in that stage — remove it from your basket', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_line.ticket_stage_refusal = 'stage_finished' THEN
                RAISE EXCEPTION 'That stage of % has finished — remove it from your basket', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF NOT (
                (v_basket.owner_type = 'business' AND v_line.client_business_id = v_basket.owner_id)
                OR (v_basket.owner_type IN ('user', 'freelancer') AND v_line.client_business_id IS NULL
                    AND v_line.project_owner = v_basket.owner_id)
            ) THEN
                RAISE EXCEPTION 'Pay for % from the account that owns its project', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(COALESCE(v_line.project_currency, 'USD')) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(COALESCE(v_line.project_currency, 'USD')), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_line.ticket_price IS NULL OR p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_line.ticket_price THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := v_line.ticket_client_fee;
            v_subtotal := v_subtotal + v_line.ticket_price;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_line.ticket_price + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', COALESCE(v_line.ticket_title, v_line.title),
                'quantity', 1,
                'gross', v_line.ticket_price,
                'client_fee', v_line_fee,
                'creator', 0,
                'ticket_id', v_line.ticket_id,
                'stage_id', v_line.ticket_stage_id
            );
            CONTINUE;
        END IF;
        -- A cohort seat (Decision #171): priced from its listing NOW (session price × the held seats;
        -- per hour, SC10 #642, one seat is every sitting of the listing at its own length, each
        -- floored and summed, projects.fn_sittings_price, as the basket prices it), and only against the
        -- buyer's own reservation on that listing's cohort. Its share leaves the wallet as the seat's
        -- escrow hold (projects.fn_confirm_seat below), never as a seller credit.
        IF v_line.item_type = 'course_group_session' THEN
            SELECT h.id AS hold_id, h.seats AS hold_seats, h.user_id, h.status, c.project_stage_id,
                   sb.id AS blueprint_id, sb.currency AS listing_currency,
                   sb.freelancer_profile_id, sb.owner_team_id,
                   COALESCE(sb.session_price_cents, sb.price_cents) AS session_price,
                   sb.pricing_unit, sb.session_plan, sb.session_minutes,
                   GREATEST(COALESCE(sb.session_count, 1), 1) AS session_count
              INTO v_seat
              FROM projects.cohort_seat_holds h
              JOIN projects.cohorts c ON c.id = h.cohort_id
              JOIN projects.projects sp ON sp.id = c.project_id
              JOIN marketplace.service_blueprints sb ON sb.id = sp.source_blueprint_id
             WHERE (v_line.metadata ->> 'holdId') ~ '^[0-9a-fA-F-]{36}$'
               AND h.id = (v_line.metadata ->> 'holdId')::uuid;
            IF NOT FOUND OR v_seat.user_id IS DISTINCT FROM v_uid OR v_seat.status <> 'held'
               OR v_seat.blueprint_id IS DISTINCT FROM v_line.item_id
               OR v_seat.hold_seats IS DISTINCT FROM COALESCE(v_line.seats, 1) THEN
                RAISE EXCEPTION 'Your seat reservation for % is no longer held — reserve the seat again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF (v_seat.freelancer_profile_id = v_uid AND v_seat.owner_team_id IS NULL)
               OR EXISTS (SELECT 1 FROM org.team_members tm
                           WHERE tm.team_id = v_seat.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active') THEN
                RAISE EXCEPTION 'You can''t book a seat on your own listing — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(v_seat.listing_currency) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_seat.listing_currency), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_seat.pricing_unit = 'per_hour' AND v_seat.session_minutes IS NULL THEN
                RAISE EXCEPTION '% is priced by the hour but states no session length', v_line.title
                    USING ERRCODE = 'PS501';
            END IF;
            v_seat_unit := CASE WHEN v_seat.pricing_unit = 'per_hour'
                                THEN projects.fn_sittings_price(v_seat.session_price, 'per_hour',
                                         v_seat.session_minutes, v_seat.session_plan, v_seat.session_count)
                                ELSE v_seat.session_price END * v_seat.hold_seats;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_seat_unit THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := finance.fn_client_fee_minor(v_seat_unit, v_currency);
            v_subtotal := v_subtotal + v_seat_unit;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_seat_unit + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_seat_unit,
                'client_fee', v_line_fee,
                'creator', 0,
                'hold_id', v_seat.hold_id,
                'seats', v_seat.hold_seats,
                'seat_stage_id', v_seat.project_stage_id,
                'intake_answers', projects.fn_session_intake_answers(v_seat.blueprint_id, v_line.metadata -> 'answers')
            );
            CONTINUE;
        END IF;
        -- A paid discovery call (Decision #343, ruling C1; SCH-WP6): `item_id` is the host's schedule and
        -- `scheduled_at` the slot. Priced NOW at the rule the call starts in
        -- (scheduling.fn_resolved_slot_fee, Decision #408), in that rule's currency, for the host's paid
        -- length; the host must still offer paid calls and the slot must lie ahead. Its share leaves the
        -- wallet as ONE escrow hold on the host's Consultations engagement (projects.fn_book_consultation
        -- below, which also runs the request gate and the host's payout-ready check), never as a seller
        -- credit. It converts nothing of its own: the order is in the call's currency, and a buyer paying
        -- from another currency converts at the order (p_fx_quote_id), as for every line.
        IF v_line.item_type = 'discovery_call' THEN
            SELECT cs.paid_enabled, cs.paid_duration_minutes INTO v_call_cs
              FROM scheduling.call_settings cs
             WHERE cs.schedule_id = v_line.item_id;
            IF NOT FOUND OR NOT v_call_cs.paid_enabled THEN
                RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF v_line.scheduled_at IS NULL OR v_line.scheduled_at <= pg_catalog.now() THEN
                RAISE EXCEPTION 'Pick a new time for % — the one you chose has passed', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_call_host := scheduling.fn_schedule_host(v_line.item_id);
            IF v_call_host = v_uid THEN
                RAISE EXCEPTION 'You can''t book a call with yourself — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            SELECT f.fee_amount_minor, f.fee_currency INTO v_call_fee
              FROM scheduling.fn_resolved_slot_fee(v_line.item_id, v_line.scheduled_at) f;
            IF v_call_fee.fee_amount_minor IS NULL OR v_call_fee.fee_amount_minor <= 0 THEN
                RAISE EXCEPTION '% has no price to hold in escrow', v_line.title USING ERRCODE = 'PS501';
            END IF;
            IF pg_catalog.upper(v_call_fee.fee_currency) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_call_fee.fee_currency), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_call_fee.fee_amount_minor THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := finance.fn_client_fee_minor(v_call_fee.fee_amount_minor, v_currency);
            v_subtotal := v_subtotal + v_call_fee.fee_amount_minor;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_call_fee.fee_amount_minor + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_call_fee.fee_amount_minor,
                'client_fee', v_line_fee,
                'creator', 0,
                'call_fee', v_call_fee.fee_amount_minor,
                'scheduled_at', v_line.scheduled_at,
                'ends_at', v_line.scheduled_at + pg_catalog.make_interval(mins => v_call_cs.paid_duration_minutes),
                'timezone', v_line.timezone,
                'duration_minutes', v_call_cs.paid_duration_minutes,
                'agenda', v_line.metadata ->> 'agenda',
                'provider_slug', v_line.metadata ->> 'providerSlug',
                'service_blueprint_id', v_line.metadata ->> 'serviceBlueprintId'
            );
            CONTINUE;
        END IF;
        -- A 1-1 session or a set-session block (Decision #211): priced from its listing NOW — the session
        -- price, times the listing's session_count for a block; per hour (SC10, #642), each
        -- sitting at its own length, floored, then summed (projects.fn_sittings_price: exactly what
        -- fn_book_session_slot holds, sitting by sitting) — for the time the buyer picked, which must
        -- still lie ahead. Its share leaves the wallet as one escrow hold PER SITTING
        -- (projects.fn_book_session_slot below), never as a seller credit.
        IF v_line.item_type IN ('service_session', 'set_session') THEN
            SELECT sb.id, sb.currency AS listing_currency, sb.is_published,
                   sb.delivery_model::text AS model, sb.freelancer_profile_id, sb.owner_team_id,
                   sb.session_minutes, sb.pricing_unit, sb.session_plan,
                   COALESCE(sb.session_price_cents, sb.price_cents) AS session_price,
                   GREATEST(COALESCE(sb.session_count, 1), 1) AS session_count
              INTO v_sess
              FROM marketplace.service_blueprints sb
             WHERE sb.id = v_line.item_id;
            IF NOT FOUND OR NOT v_sess.is_published OR v_sess.model <> 'session' THEN
                RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF v_sess.session_price IS NULL OR v_sess.session_price <= 0 THEN
                RAISE EXCEPTION '% has no price to hold in escrow', v_line.title USING ERRCODE = 'PS501';
            END IF;
            IF v_line.scheduled_at IS NULL OR v_line.scheduled_at <= pg_catalog.now() THEN
                RAISE EXCEPTION 'Pick a new time for % — the one you chose has passed', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF (v_sess.freelancer_profile_id = v_uid AND v_sess.owner_team_id IS NULL)
               OR EXISTS (SELECT 1 FROM org.team_members tm
                           WHERE tm.team_id = v_sess.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active') THEN
                RAISE EXCEPTION 'You can''t book your own session — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(v_sess.listing_currency) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_sess.listing_currency), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            v_sess_count := CASE WHEN v_line.item_type = 'set_session' THEN v_sess.session_count ELSE 1 END;
            IF v_sess.pricing_unit = 'per_hour' AND v_sess.session_minutes IS NULL THEN
                RAISE EXCEPTION '% is priced by the hour but states no session length', v_line.title
                    USING ERRCODE = 'PS501';
            END IF;
            v_sess_unit := CASE WHEN v_sess.pricing_unit = 'per_hour'
                                THEN projects.fn_sittings_price(v_sess.session_price, 'per_hour',
                                         v_sess.session_minutes, v_sess.session_plan, v_sess_count)
                                ELSE v_sess.session_price * v_sess_count END;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_sess_unit THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := projects.fn_sittings_client_fee(v_sess.session_price, v_sess.pricing_unit,
                COALESCE(v_sess.session_minutes, 60), v_sess.session_plan, v_sess_count, v_currency);
            v_subtotal := v_subtotal + v_sess_unit;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_sess_unit + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_sess_unit,
                'client_fee', v_line_fee,
                'creator', 0,
                'session_unit', v_sess.session_price,
                'session_count', v_sess_count,
                'scheduled_at', v_line.scheduled_at,
                'timezone', v_line.timezone,
                'duration_minutes', projects.fn_sitting_minutes(v_sess.session_plan, 0,
                                        COALESCE(v_sess.session_minutes, 60)),
                'later_starts', CASE
                    WHEN v_line.item_type = 'set_session'
                         AND pg_catalog.jsonb_typeof(v_line.metadata -> 'laterStarts') = 'array'
                    THEN (SELECT COALESCE(pg_catalog.jsonb_agg(x ORDER BY n), '[]'::jsonb)
                            FROM pg_catalog.jsonb_array_elements(v_line.metadata -> 'laterStarts') WITH ORDINALITY AS t (x, n)
                           WHERE pg_catalog.jsonb_typeof(x) = 'string')
                    ELSE '[]'::jsonb END,
                'intake_answers', projects.fn_session_intake_answers(v_sess.id, v_line.metadata -> 'answers')
            );
            CONTINUE;
        END IF;
        IF v_line.item_type <> 'digital_product' THEN
            RAISE EXCEPTION 'Only digital products can be paid for from the wallet here'
                USING ERRCODE = 'PS501';
        END IF;
        IF v_line.product_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM catalogue.listings l
            WHERE l.product_id = v_line.product_id AND l.status = 'published'
        ) THEN
            RAISE EXCEPTION '% is no longer available', v_line.title USING ERRCODE = 'PC409';
        END IF;
        IF pg_catalog.upper(v_line.product_currency) <> v_currency THEN
            RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_line.product_currency), v_currency
                USING ERRCODE = 'PC409';
        END IF;
        IF v_line.destination_email IS NULL THEN
            RAISE EXCEPTION 'Add the address % should be delivered to', v_line.title
                USING ERRCODE = 'PD422';
        END IF;
        IF (v_line.owner_user_id = v_uid AND v_line.owner_team_id IS NULL)
           OR EXISTS (SELECT 1 FROM org.team_members tm
                       WHERE tm.team_id = v_line.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active') THEN
            RAISE EXCEPTION 'You can''t buy your own listing — remove % to pay for the rest', v_line.title
                USING ERRCODE = 'PU422';
        END IF;
        -- The price the buyer was shown, per line, in the listing's own currency. A listing repriced
        -- between the page and the payment refuses rather than charging a figure nobody saw.
        IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
           OR (p_units ->> v_line.id::text)::bigint <> v_line.price_cents THEN
            RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                USING ERRCODE = 'PC409';
        END IF;

        v_subtotal := v_subtotal + v_line.price_cents * v_line.quantity;
        -- A creator discount is only ever written by a definer (the column is guarded), and it is in
        -- the line's own currency; one in another currency is not applied.
        v_creator := v_creator + CASE
            WHEN pg_catalog.upper(v_line.line_currency) = v_currency
                THEN LEAST(GREATEST(v_line.discount_amount_minor, 0), v_line.price_cents * v_line.quantity)
            ELSE 0
        END;
        v_lines := v_lines || pg_catalog.jsonb_build_object(
            'id', v_line.id,
            'item_id', v_line.item_id,
            'title', COALESCE(v_line.product_title, v_line.title),
            'quantity', v_line.quantity,
            'gross', v_line.price_cents * v_line.quantity,
            'creator', CASE
                WHEN pg_catalog.upper(v_line.line_currency) = v_currency
                    THEN LEAST(GREATEST(v_line.discount_amount_minor, 0), v_line.price_cents * v_line.quantity)
                ELSE 0
            END,
            'owner_user_id', v_line.owner_user_id,
            'owner_team_id', v_line.owner_team_id,
            'licence', v_line.licence,
            'format', v_line.format,
            'manifest', v_line.file_manifest,
            -- The buyer ticked, before Pay, that a file counts as downloaded once delivered in full
            -- (ruling A8, Decision #488): the checkout writes it onto the line as the buyer's own act.
            'terms_accepted', COALESCE(v_line.metadata -> 'deliveryTermsAccepted' = 'true'::jsonb, false)
        );
    END LOOP;

    -- The basket-wide promo the buyer saw APPLIED, re-validated now. None was applied → none is: a code
    -- the page refused applies nothing here either, so a stale code on the basket never blocks a
    -- payment. One was → it must still be the basket's, still valid and still applicable to these
    -- lines, or the payment refuses rather than charging more than the buyer was shown.
    IF NULLIF(pg_catalog.btrim(COALESCE(p_promo_code, '')), '') IS NOT NULL THEN
        -- An escrow is the freelancer's whole price; a promo would be a saving nobody funds.
        IF v_escrow_total > 0 THEN
            RAISE EXCEPTION 'Promo codes don''t apply to project tickets — remove the code to pay for them'
                USING ERRCODE = 'PC409';
        END IF;
        IF pg_catalog.upper(pg_catalog.btrim(p_promo_code))
           IS DISTINCT FROM pg_catalog.upper(pg_catalog.btrim(COALESCE(v_basket.promo_code, ''))) THEN
            RAISE EXCEPTION 'Your promo code changed while you were paying — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        -- FOR UPDATE: a concurrent order on the same code waits here, then reads its committed count.
        SELECT * INTO v_promo FROM finance.promo_codes
         WHERE code = pg_catalog.upper(pg_catalog.btrim(p_promo_code))
         FOR UPDATE;
        IF NOT FOUND
           OR v_promo.deactivated_at IS NOT NULL
           OR (v_promo.starts_at IS NOT NULL AND v_promo.starts_at > pg_catalog.now())
           OR (v_promo.expires_at IS NOT NULL AND v_promo.expires_at <= pg_catalog.now())
        THEN
            RAISE EXCEPTION 'Your promo code is no longer valid — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        -- The lines the code discounts (finance.fn_promo_covers): a seller's code only that seller's
        -- (Decision #485), a platform code every one. Only product lines reach here: a code beside an
        -- escrow line was refused above. The code is valued on those lines alone.
        SELECT COALESCE(pg_catalog.array_agg((l ->> 'id')::uuid), '{}'),
               COALESCE(pg_catalog.sum((l ->> 'gross')::bigint - (l ->> 'creator')::bigint), 0)
          INTO v_covered, v_eligible_base
          FROM pg_catalog.jsonb_array_elements(v_lines) AS l
         WHERE finance.fn_promo_covers (v_promo, (l ->> 'item_id')::uuid);
        v_covered_left := pg_catalog.cardinality(v_covered);
        IF v_promo.kind = 'percent' THEN
            v_promo_minor := (v_eligible_base * v_promo.value_bp + 5000) / 10000;
        ELSIF v_promo.kind = 'flat' AND pg_catalog.upper(v_promo.currency) = v_currency THEN
            v_promo_minor := v_promo.value_minor;
        ELSE
            -- A flat saving is money in one currency; applied to another it would be a conversion the
            -- buyer never saw quoted.
            RAISE EXCEPTION 'That code can''t be applied to items priced in %', v_currency
                USING ERRCODE = 'PC409';
        END IF;
        v_promo_minor := LEAST(GREATEST(v_promo_minor, 0), v_eligible_base);
        IF v_promo_minor > 0 THEN
            -- One account, one redemption by default: counted under the code's row lock, so two of the
            -- account's orders racing for the code are decided one after the other.
            IF v_promo.max_redemptions_per_account IS NOT NULL
               AND finance.fn_promo_uses(v_promo.code, v_basket.owner_type, v_basket.owner_id)
                   >= v_promo.max_redemptions_per_account THEN
                RAISE EXCEPTION 'promo_already_used: You''ve already used this code — remove it to pay the full price'
                    USING ERRCODE = 'PC409';
            END IF;
            UPDATE finance.promo_codes
               SET redemption_count = redemption_count + 1
             WHERE id = v_promo.id
               AND (max_redemptions IS NULL OR redemption_count < max_redemptions);
            IF NOT FOUND THEN
                RAISE EXCEPTION 'promo_exhausted: Your promo code has been used up — remove it to pay the full price'
                    USING ERRCODE = 'PC409';
            END IF;
        END IF;
    END IF;

    v_net := v_subtotal - v_creator - v_promo_minor + v_client_fee;
    -- Tax (Decision #490, CK4): while `tax_collection_enabled` is on, the calculation sent must be the one
    -- the checkout service recorded for THIS basket and account (finance.record_tax_calculation), unused
    -- and unexpired, and the tax comes from that record, never from the caller. Once the lines are
    -- written below, every paid line of a kind the platform collects on must be in it at what the buyer
    -- paid for it (none sent: none may be paid). Switched off, any calculation sent is ignored and no tax
    -- is charged: the order is placed exactly as before.
    IF finance.fn_tax_collection_on() AND p_tax_calculation_ref IS NOT NULL THEN
        SELECT c.* INTO v_calc FROM finance.tax_calculations c
         WHERE c.calculation_ref = p_tax_calculation_ref FOR UPDATE;
        IF NOT FOUND OR v_calc.basket_id IS DISTINCT FROM v_basket.id OR v_calc.owner_id IS DISTINCT FROM v_basket.owner_id
           OR v_calc.owner_type IS DISTINCT FROM v_basket.owner_type OR v_calc.currency IS DISTINCT FROM v_currency
           OR v_calc.order_id IS NOT NULL OR v_calc.expires_at <= pg_catalog.now() THEN
            RAISE EXCEPTION 'price_changed: The tax on this order needs recalculating — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        v_tax := v_calc.tax_minor;
    END IF;
    v_total := v_net + v_tax;
    IF p_expected_minor IS DISTINCT FROM v_total THEN
        RAISE EXCEPTION 'price_changed: The total changed while you were paying — review it and try again'
            USING ERRCODE = 'PC409';
    END IF;

    IF p_fx_quote_id IS NOT NULL THEN
        SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = p_fx_quote_id FOR UPDATE;
        IF NOT FOUND OR v_quote.owner_id IS DISTINCT FROM v_basket.owner_id
           OR NOT (v_quote.owner_type = v_basket.owner_type
                   OR (v_basket.owner_type IN ('user', 'freelancer') AND v_quote.owner_type IN ('user', 'freelancer')))
           OR v_quote.purpose <> 'checkout' OR v_quote.ref_id IS DISTINCT FROM v_basket.id THEN
            RAISE EXCEPTION 'quote_invalid: That exchange-rate quote is not for this order — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        IF v_quote.to_currency <> v_currency OR v_quote.to_minor <> v_total THEN
            RAISE EXCEPTION 'price_changed: The total changed while you were paying — review it and try again'
                USING ERRCODE = 'PC409';
        END IF;
        SELECT w.* INTO v_source
          FROM finance.wallets w
         WHERE w.owner_id = v_basket.owner_id
           AND w.currency = v_quote.from_currency
           AND (w.owner_type = v_basket.owner_type
                OR (v_basket.owner_type IN ('user', 'freelancer') AND w.owner_type IN ('user', 'freelancer')))
         ORDER BY (w.owner_type = v_basket.owner_type) DESC
         LIMIT 1
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Your wallet holds no %', v_quote.from_currency USING ERRCODE = 'PF402';
        END IF;
        IF v_source.balance_cents < v_quote.from_minor THEN
            RAISE EXCEPTION 'Your wallet balance doesn''t cover this order' USING ERRCODE = 'PF402';
        END IF;
        IF v_basket.owner_type = 'business' THEN
            PERFORM finance.fn_assert_business_spend (v_source.id, v_uid, v_quote.from_minor, 'baskets', v_basket.id);
        ELSIF v_basket.owner_type IN ('team', 'enterprise') THEN
            IF COALESCE(v_source.approval_threshold_cents, 0) > 0 AND v_quote.from_minor >= v_source.approval_threshold_cents THEN
                RAISE EXCEPTION 'This purchase needs approval before it can be paid for'
                    USING ERRCODE = 'PA403';
            END IF;
            IF NOT finance.fn_check_spending_limit (v_source.id, v_uid, v_quote.from_minor) THEN
                RAISE EXCEPTION 'This purchase is over your spending limit for this account'
                    USING ERRCODE = 'PA403';
            END IF;
        END IF;
        v_conv := finance.fn_execute_fx_quote(v_quote.id, v_source.id, 'orders', v_order_id,
            EXISTS (SELECT 1 FROM finance.inbound_payments p
                     WHERE p.fx_quote_id = v_quote.id AND p.status IN ('succeeded', 'settled_unapplied')));
        IF v_basket.owner_type = 'business' THEN
            PERFORM finance.fn_carry_spend_cover (v_source.id, v_conv.to_wallet_id, v_conv.to_minor);
        END IF;
        SELECT w.* INTO v_wallet FROM finance.wallets w WHERE w.id = v_conv.to_wallet_id FOR UPDATE;
    ELSE
        -- The paying wallet: the account's wallet in the charge currency. A personal account's wallet may
        -- carry either personal type.
        SELECT w.* INTO v_wallet
          FROM finance.wallets w
         WHERE w.owner_id = v_basket.owner_id
           AND w.currency = v_currency
           AND (w.owner_type = v_basket.owner_type
                OR (v_basket.owner_type IN ('user', 'freelancer') AND w.owner_type IN ('user', 'freelancer')))
         ORDER BY (w.owner_type = v_basket.owner_type) DESC
         LIMIT 1
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Your wallet holds no %', v_currency USING ERRCODE = 'PF402';
        END IF;
        IF v_wallet.balance_cents < v_total THEN
            RAISE EXCEPTION 'Your wallet balance doesn''t cover this order' USING ERRCODE = 'PF402';
        END IF;
        -- A business basket passes the spend gate once for the whole charge (BB3): KYB, the buyer's envelope,
        -- the threshold with the platform fallback, an approval bound to this basket. Its cover lets the
        -- ticket and revision lines below hold without counting the buyer — or anyone — again.
        IF v_basket.owner_type = 'business' THEN
            PERFORM finance.fn_assert_business_spend (v_wallet.id, v_uid, v_total, 'baskets', v_basket.id);
        ELSIF v_basket.owner_type IN ('team', 'enterprise') THEN
            IF COALESCE(v_wallet.approval_threshold_cents, 0) > 0 AND v_total >= v_wallet.approval_threshold_cents THEN
                RAISE EXCEPTION 'This purchase needs approval before it can be paid for'
                    USING ERRCODE = 'PA403';
            END IF;
            IF NOT finance.fn_check_spending_limit (v_wallet.id, v_uid, v_total) THEN
                RAISE EXCEPTION 'This purchase is over your spending limit for this account'
                    USING ERRCODE = 'PA403';
            END IF;
        END IF;
    END IF;

    v_reference := 'PJ-' || pg_catalog.to_char(pg_catalog.now(), 'YYYY') || '-' ||
        pg_catalog.upper(pg_catalog.substr(pg_catalog.md5(v_order_id::text), 1, 6));
    v_fee_bp := COALESCE(finance.fn_effective_platform_fee_bp (v_basket.owner_type, v_basket.owner_id), 0);

    INSERT INTO finance.orders (
        id, reference, status, placed_at, owner_type, owner_id, basket_id, currency, subtotal_minor,
        creator_discount_minor, promo_discount_minor, client_fee_minor, platform_fee_minor, platform_fee_bp,
        platform_fee_mode, tax_minor, processing_contribution_minor, total_minor, charged_minor,
        payment_provider, payment_method_label, idempotency_key, promo_code, fx_conversion_id,
        tax_jurisdiction, tax_calculation_ref, buyer_tax_id
    ) VALUES (
        v_order_id, v_reference, 'confirmed', pg_catalog.now(), v_basket.owner_type, v_basket.owner_id,
        v_basket.id, v_currency, v_subtotal, v_creator, v_promo_minor, v_client_fee, 0, v_fee_bp,
        'seller_deducted', v_tax,
        0, v_total, v_total, 'wallet', 'Projective wallet', p_idempotency_key,
        CASE WHEN v_promo_minor > 0 THEN v_promo.code END, v_conv.id,
        v_calc.jurisdiction, v_calc.calculation_ref, v_calc.buyer_tax_id
    );

    -- The products and the tax are paid here; each escrow line's share, the client's service fee in it,
    -- leaves the wallet as its escrow hold below. The tax is the platform's to remit, never a seller's: it stays out of every credit and
    -- is held as the `tax_payable` term of finance.v_conservation_identity (Decision #490 (B)).
    IF v_total - v_escrow_total > 0 THEN
        PERFORM finance.fn_wallet_debit (v_wallet.owner_id, v_wallet.owner_type, v_currency,
            v_total - v_escrow_total, 'order_payment', 'orders', v_order_id);
    END IF;

    SELECT COALESCE(pg_catalog.sum(e.hold_total_cents), 0) INTO v_held_before
      FROM finance.escrows e
     WHERE (e.payer_business_id = v_basket.owner_id OR e.payer_user_id = v_basket.owner_id)
       AND COALESCE(e.payer_business_id, e.payer_user_id) = v_basket.owner_id
       AND e.created_at = pg_catalog.now() AND e.currency = v_currency;

    -- Each line: its share of the promo (the covered lines only, pro rata by what each costs after
    -- creator discounts, the remainder on the last covered line so the shares sum exactly), its
    -- seller's commission on the sale, and the seller's credit for the rest.
    v_remaining_promo := v_promo_minor;
    FOR v_line IN SELECT value AS l, ordinality AS n FROM pg_catalog.jsonb_array_elements(v_lines) WITH ORDINALITY
    LOOP
        v_i := v_line.n;
        IF v_line.l ? 'revision_id' THEN
            PERFORM projects.fund_paid_revision((v_line.l ->> 'revision_id')::uuid);
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, 'paid_revision', (v_line.l ->> 'item_id')::uuid,
                v_line.l ->> 'title', 'Escrow held', 1, (v_line.l ->> 'gross')::bigint, v_currency,
                'engagement', v_i - 1
            );
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        IF v_line.l ? 'ticket_id' THEN
            v_funded := projects.fund_ticket(
                (v_line.l ->> 'item_id')::uuid, (v_line.l ->> 'ticket_id')::uuid,
                ARRAY[(v_line.l ->> 'stage_id')::uuid]
            );
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, stage_id, ticket_id, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, (v_line.l ->> 'item_type')::finance.purchasable_item_kind,
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'title',
                CASE WHEN COALESCE((v_funded ->> 'held')::boolean, true) THEN 'Escrow held' ELSE 'Stage prepaid' END, 1,
                (v_line.l ->> 'gross')::bigint, v_currency, 'engagement',
                (v_line.l ->> 'stage_id')::uuid, (v_line.l ->> 'ticket_id')::uuid, v_i - 1
            );
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A One-Off or a Task: the engagement is created and funded now, in this transaction, so a refused
        -- hold refuses the order and an order never exists without its engagement (Decision #457). A quote
        -- offer's line carries the offer's own terms (CK7); every other line builds from its listing's. A
        -- business basket's engagement has the business as its paying client (Decision #751), so its
        -- hold draws on the business wallet under the cover the basket's count left.
        IF v_line.l ? 'scoped' THEN
            v_bought := marketplace.fn_buy_scoped_service(
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'brief', v_line.l -> 'answers',
                (v_line.l ->> 'target_date')::date, (v_line.l ->> 'whole')::boolean,
                'order:' || (v_line.l ->> 'id'),
                v_line.l -> 'terms',
                COALESCE((v_line.l ->> 'deadline_bonus')::boolean, false),
                CASE WHEN v_basket.owner_type = 'business' THEN v_basket.owner_id END
            );
            IF (v_bought ->> 'amount_cents')::bigint
               IS DISTINCT FROM (v_line.l ->> 'gross')::bigint + (v_line.l ->> 'client_fee')::bigint THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.l ->> 'title'
                    USING ERRCODE = 'PC409';
            END IF;
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, stage_id, ticket_id, project_id, escrow_id, intake_answers, quote_offer_id, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, (v_line.l ->> 'item_type')::finance.purchasable_item_kind,
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'title',
                CASE WHEN v_line.l ? 'quote_offer_id' THEN 'Custom offer · escrow held'
                     WHEN (v_line.l ->> 'whole')::boolean AND pg_catalog.jsonb_array_length(v_bought -> 'stage_ids') > 1
                     THEN 'Every milestone funded' ELSE 'Escrow held' END, 1,
                (v_line.l ->> 'gross')::bigint, v_currency, 'engagement',
                (v_bought -> 'stage_ids' ->> 0)::uuid, (v_bought ->> 'ticket_id')::uuid,
                (v_bought ->> 'project_id')::uuid, (v_bought ->> 'escrow_id')::uuid,
                COALESCE(v_bought -> 'intake_answers', '{}'::jsonb), (v_line.l ->> 'quote_offer_id')::uuid, v_i - 1
            )
            RETURNING id INTO v_order_line;
            -- A custom quote's payment joins its record (Decision #522): the paid event names this line and
            -- the engagement it funded, and posts its card in the pair's conversation.
            IF v_line.l ? 'quote_offer_id' THEN
                PERFORM marketplace.fn_quote_paid(
                    (v_line.l ->> 'quote_offer_id')::uuid, v_order_line,
                    (v_bought ->> 'project_id')::uuid, (v_bought ->> 'escrow_id')::uuid
                );
            END IF;
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A paid discovery call: the order line is its receipt, written first so the seat can name it;
        -- the consultation then names the stage the line fulfils, and the call row points at its sitting.
        IF v_line.l ? 'call_fee' THEN
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, scheduled_at, timezone, duration_minutes, seats, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, 'discovery_call', (v_line.l ->> 'item_id')::uuid,
                v_line.l ->> 'title', 'Paid consultation · escrow held', 1, (v_line.l ->> 'gross')::bigint,
                v_currency, 'session', (v_line.l ->> 'scheduled_at')::timestamptz, v_line.l ->> 'timezone',
                (v_line.l ->> 'duration_minutes')::integer, 1, v_i - 1
            )
            RETURNING id INTO v_order_line;
            v_booking := projects.fn_book_consultation(
                (v_line.l ->> 'item_id')::uuid, v_uid, v_wallet.owner_type, v_wallet.owner_id,
                (v_line.l ->> 'call_fee')::bigint, v_currency,
                (v_line.l ->> 'scheduled_at')::timestamptz, (v_line.l ->> 'ends_at')::timestamptz, v_order_line,
                v_line.l ->> 'agenda', v_line.l ->> 'timezone', v_line.l ->> 'provider_slug',
                NULLIF(v_line.l ->> 'service_blueprint_id', '')::uuid
            );
            UPDATE finance.order_lines SET stage_id = (v_booking ->> 'stage_id')::uuid WHERE id = v_order_line;
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A 1-1 session or block: the order line is its receipt, written first so the seat can name it;
        -- the booking then names the stage the line fulfils.
        IF v_line.l ? 'session_count' THEN
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, scheduled_at, timezone, duration_minutes, seats, intake_answers, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, (v_line.l ->> 'item_type')::finance.purchasable_item_kind,
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'title',
                CASE WHEN (v_line.l ->> 'session_count')::integer > 1
                     THEN 'Block booked · escrow held per session' ELSE 'Session booked · escrow held' END,
                1, (v_line.l ->> 'gross')::bigint, v_currency, 'session',
                (v_line.l ->> 'scheduled_at')::timestamptz, v_line.l ->> 'timezone',
                (v_line.l ->> 'duration_minutes')::integer, 1, v_line.l -> 'intake_answers', v_i - 1
            )
            RETURNING id INTO v_order_line;
            v_booking := projects.fn_book_session_slot((v_line.l ->> 'item_id')::uuid, v_uid,
                v_wallet.owner_type, v_wallet.owner_id, (v_line.l ->> 'session_unit')::bigint,
                (v_line.l ->> 'session_count')::integer, v_currency,
                (v_line.l ->> 'scheduled_at')::timestamptz, v_order_line,
                ARRAY(SELECT (s #>> '{}')::timestamptz
                        FROM pg_catalog.jsonb_array_elements(COALESCE(v_line.l -> 'later_starts', '[]'::jsonb))
                             WITH ORDINALITY AS t (s, n)
                       ORDER BY n));
            UPDATE finance.order_lines SET stage_id = (v_booking ->> 'stage_id')::uuid WHERE id = v_order_line;
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A seat: the order line is its receipt, written first so the membership can name it.
        IF v_line.l ? 'hold_id' THEN
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, stage_id, seats, intake_answers, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, 'course_group_session', (v_line.l ->> 'item_id')::uuid,
                v_line.l ->> 'title', 'Seat confirmed · escrow held', 1, (v_line.l ->> 'gross')::bigint,
                v_currency, 'session', (v_line.l ->> 'seat_stage_id')::uuid, (v_line.l ->> 'seats')::integer,
                v_line.l -> 'intake_answers', v_i - 1
            )
            RETURNING id INTO v_order_line;
            PERFORM projects.fn_confirm_seat((v_line.l ->> 'hold_id')::uuid, v_uid, v_wallet.owner_type,
                v_wallet.owner_id, (v_line.l ->> 'gross')::bigint, v_currency, v_order_line);
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        IF (v_line.l ->> 'id')::uuid = ANY (v_covered) THEN
            v_covered_left := v_covered_left - 1;
            IF v_covered_left = 0 OR v_eligible_base = 0 THEN
                v_share := v_remaining_promo;
            ELSE
                v_share := (v_promo_minor * ((v_line.l ->> 'gross')::bigint - (v_line.l ->> 'creator')::bigint)) / v_eligible_base;
            END IF;
        ELSE
            v_share := 0;
        END IF;
        v_remaining_promo := v_remaining_promo - v_share;
        v_funder := CASE WHEN v_share = 0 THEN NULL WHEN v_promo.issuer_type IS NULL THEN 'platform' ELSE 'seller' END;
        IF v_funder = 'platform' THEN
            v_promo_platform := v_promo_platform + v_share;
        END IF;
        -- The sale the seller is paid on: what the buyer paid, unless the platform funded the share
        -- (#485 (a)), when it is the line before the share and the share is the platform's cost.
        v_paid := (v_line.l ->> 'gross')::bigint - (v_line.l ->> 'creator')::bigint
                  - CASE WHEN v_funder = 'platform' THEN 0 ELSE v_share END;

        IF v_line.l ->> 'owner_team_id' IS NOT NULL THEN
            v_seller_type := 'team';
            v_seller_id := (v_line.l ->> 'owner_team_id')::uuid;
        ELSE
            v_seller_id := (v_line.l ->> 'owner_user_id')::uuid;
            SELECT w.owner_type INTO v_seller_type FROM finance.wallets w
             WHERE w.owner_id = v_seller_id AND w.currency = v_currency AND w.owner_type IN ('freelancer', 'user')
             ORDER BY (w.owner_type = 'freelancer') DESC LIMIT 1;
            v_seller_type := COALESCE(v_seller_type, 'freelancer');
        END IF;
        -- The seller's own rate, so two sellers in one basket each pay theirs, and the sale's minimum.
        v_line_bp := finance.fn_effective_commission_bp (v_seller_type, v_seller_id);
        v_fee := finance.fn_sale_commission_minor (v_seller_type, v_seller_id, v_paid, v_currency);
        -- A seller who chose to pay when it sells (Decision #770) pays promo_sale_share_bp instead on a
        -- sale their own promoted click led to, never less than the ordinary commission.
        v_share_bp := marketplace.fn_sale_share_bp(
            marketplace.fn_attributed_click(v_uid, 'product', (v_line.l ->> 'item_id')::uuid));
        IF v_share_bp > v_line_bp THEN
            v_line_bp := v_share_bp;
            v_fee := GREATEST(v_fee, pg_catalog.div(v_paid::numeric * v_share_bp, 10000)::bigint);
        END IF;
        v_fee_total := v_fee_total + v_fee;
        -- A seller with no wallet in this currency gets one first: the pending credit refuses a missing
        -- wallet (PW404), which would refuse the buyer's whole order.
        INSERT INTO finance.wallets (owner_type, owner_id, currency)
        VALUES (v_seller_type, v_seller_id, v_currency)
        ON CONFLICT (owner_type, owner_id, currency) DO NOTHING;
        -- The client's royalty on a product sold under their grant (SC7, #493 (A), (C)).
        v_royalty := 0;
        SELECT sr.* INTO v_grant
          FROM catalogue.products p
          JOIN catalogue.sale_requests sr ON sr.id = p.sale_request_id
         WHERE p.id = (v_line.l ->> 'item_id')::uuid AND sr.status = 'approved' AND sr.royalty_bp > 0;
        IF FOUND AND (v_grant.client_business_id IS NOT NULL OR (v_grant.client_user_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d
                                WHERE d.user_id = v_grant.client_user_id AND d.scope = 'account'
                                  AND d.status = 'completed'))) THEN
            v_royalty := (GREATEST(v_paid - v_fee, 0) * v_grant.royalty_bp) / 10000;
        END IF;
        IF v_royalty > 0 THEN
            IF v_grant.client_business_id IS NOT NULL THEN
                v_royalty_type := 'business';
                v_royalty_id := v_grant.client_business_id;
            ELSE
                v_royalty_type := finance.fn_person_wallet_type(v_grant.client_user_id);
                v_royalty_id := v_grant.client_user_id;
            END IF;
            INSERT INTO finance.wallets (owner_type, owner_id, currency)
            VALUES (v_royalty_type, v_royalty_id, v_currency)
            ON CONFLICT (owner_type, owner_id, currency) DO NOTHING;
            PERFORM finance.fn_wallet_credit_pending (v_royalty_id, v_royalty_type, v_currency, v_royalty,
                'product_royalty', 'orders', v_order_id);
        END IF;
        PERFORM finance.fn_wallet_credit_pending (v_seller_id, v_seller_type, v_currency, v_paid - v_fee - v_royalty,
            'product_sale', 'orders', v_order_id);

        -- What this purchase delivers is the newest version publishing froze (Decision #488, ruling A6),
        -- never the seller's draft; a product that attached no library file has none. The receipt names
        -- the file when the bundle is one file, and always carries the bundle's total size.
        v_version_id := NULL;
        v_version_manifest := NULL;
        SELECT pv.id, pv.manifest INTO v_version_id, v_version_manifest
          FROM catalogue.product_versions pv
         WHERE pv.product_id = (v_line.l ->> 'item_id')::uuid
         ORDER BY pv.version DESC
         LIMIT 1;
        v_manifest := COALESCE(v_version_manifest,
            CASE WHEN pg_catalog.jsonb_typeof(v_line.l -> 'manifest') = 'array' THEN v_line.l -> 'manifest' ELSE '[]'::jsonb END);
        INSERT INTO finance.order_lines (
            order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
            currency, promo_discount_minor, promo_funded_by, platform_fee_bp, platform_fee_minor, royalty_minor,
            fulfilment, download_name, download_bytes, download_format, licence, position
        ) VALUES (
            v_order_id, (v_line.l ->> 'id')::uuid, 'digital_product', (v_line.l ->> 'item_id')::uuid,
            v_line.l ->> 'title', 'Instant download', (v_line.l ->> 'quantity')::integer,
            (v_line.l ->> 'gross')::bigint - (v_line.l ->> 'creator')::bigint, v_currency,
            v_share, v_funder, v_line_bp, v_fee, v_royalty, 'download',
            CASE WHEN pg_catalog.jsonb_array_length(v_manifest) = 1 THEN v_manifest -> 0 ->> 'name' END,
            (SELECT pg_catalog.sum((x ->> 'bytes')::bigint)
               FROM pg_catalog.jsonb_array_elements(v_manifest) AS x
              WHERE pg_catalog.jsonb_typeof(x -> 'bytes') = 'number'),
            v_line.l ->> 'format', v_line.l ->> 'licence', v_i - 1
        )
        RETURNING id INTO v_order_line;

        -- The line's entitlement, in this transaction (Decision #488): held by whoever owns the order —
        -- a person (a freelancer's wallet is still their own), or the team, business or enterprise.
        INSERT INTO catalogue.entitlements (
            order_line_id, product_id, version_id, holder_type, holder_id, licence, seats,
            delivery_terms_accepted_at
        ) VALUES (
            v_order_line, (v_line.l ->> 'item_id')::uuid, v_version_id,
            (CASE WHEN v_basket.owner_type = 'freelancer' THEN 'user' ELSE v_basket.owner_type END)::files.owner_kind,
            v_basket.owner_id,
            (v_line.l ->> 'licence')::catalogue.product_licence,
            LEAST(GREATEST((v_line.l ->> 'quantity')::integer, 1), 999),
            CASE WHEN v_version_id IS NOT NULL AND (v_line.l ->> 'terms_accepted')::boolean THEN pg_catalog.now() END
        );

        UPDATE finance.basket_items
           SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
         WHERE id = (v_line.l ->> 'id')::uuid;
    END LOOP;

    -- The promoted click each line came from, which is how a seller sees what a promotion sold.
    UPDATE finance.order_lines ol
       SET promotion_click_id = marketplace.fn_attributed_click(v_uid,
               CASE WHEN ol.item_type = 'digital_product' THEN 'product' ELSE 'service' END, ol.item_id)
     WHERE ol.order_id = v_order_id;

    -- The client's service fee each line paid, and the order's own proof of it: the escrows the lines
    -- opened hold exactly what the buyer was shown for them. A price, a bonus or a fee that moved between
    -- the pricing above and a hold rolls the whole order back.
    UPDATE finance.order_lines ol
       SET client_fee_minor = (x.l ->> 'client_fee')::bigint
      FROM pg_catalog.jsonb_array_elements(v_lines) AS x(l)
     WHERE ol.order_id = v_order_id AND ol.basket_item_id = (x.l ->> 'id')::uuid
       AND COALESCE((x.l ->> 'client_fee')::bigint, 0) > 0;
    IF (SELECT COALESCE(pg_catalog.sum(e.hold_total_cents), 0) FROM finance.escrows e
         WHERE (e.payer_business_id = v_basket.owner_id OR e.payer_user_id = v_basket.owner_id)
           AND COALESCE(e.payer_business_id, e.payer_user_id) = v_basket.owner_id
           AND e.created_at = pg_catalog.now() AND e.currency = v_currency) - v_held_before
       IS DISTINCT FROM v_escrow_total THEN
        RAISE EXCEPTION 'price_changed: The total changed while you were paying — review it and try again'
            USING ERRCODE = 'PC409';
    END IF;

    -- Each paid line the platform collects on is what the calculation was made on: the same lines, each
    -- at what the buyer paid for it. Anything else is a basket that moved since the preview (or a page
    -- that sent no calculation), and the whole order rolls back.
    IF finance.fn_tax_collection_on() AND EXISTS (
        SELECT 1
          FROM (SELECT e.key AS ref, (e.value ->> 'amount')::bigint AS amount
                  FROM pg_catalog.jsonb_each(COALESCE(v_calc.lines, '{}'::jsonb)) e) c
          FULL JOIN (SELECT l.basket_item_id::text AS ref, l.line_total_minor - l.promo_discount_minor AS paid
                       FROM finance.order_lines l
                      WHERE l.order_id = v_order_id AND finance.fn_tax_collected(l.item_type::text)
                        AND l.line_total_minor - l.promo_discount_minor > 0) o
            ON o.ref = c.ref
         WHERE c.ref IS NULL OR o.ref IS NULL OR c.amount IS DISTINCT FROM o.paid
    ) THEN
        RAISE EXCEPTION 'price_changed: The tax on this order needs recalculating — review the total and try again'
            USING ERRCODE = 'PC409';
    END IF;
    IF v_calc.id IS NOT NULL THEN
        UPDATE finance.order_lines l
           SET tax_minor = (v_calc.lines -> l.basket_item_id::text ->> 'tax')::bigint
         WHERE l.order_id = v_order_id AND v_calc.lines ? l.basket_item_id::text;
        UPDATE finance.tax_calculations SET order_id = v_order_id WHERE id = v_calc.id;
    END IF;

    IF v_conv.id IS NOT NULL THEN
        PERFORM finance.fn_stamp_escrow_fx(v_conv.id, ARRAY(
            SELECT e.id FROM finance.escrows e
             WHERE e.created_at = pg_catalog.now()
               AND e.currency = v_currency
               AND e.status IN ('held', 'reserved')
               AND e.fx_conversion_id IS NULL
               AND COALESCE(e.payer_business_id, e.payer_user_id) = v_basket.owner_id));
    END IF;
    IF v_basket.owner_type = 'business' THEN
        PERFORM finance.fn_close_spend_cover (v_wallet.id);
        PERFORM finance.fn_close_spend_cover (v_source.id);
    END IF;
    UPDATE finance.orders SET platform_fee_minor = v_fee_total WHERE id = v_order_id;
    UPDATE finance.baskets SET updated_at = pg_catalog.now(), promo_code = NULL WHERE id = v_basket.id;
    -- The order's journal entry (FBP MR8b): beside the buyer's `order_payment` and the sellers' pending
    -- credits, the commission earned, the tax held to remit, and the promo share the platform funded.
    v_journal := finance.fn_journal_entry('orders', v_order_id);
    PERFORM finance.fn_journal_post(v_journal, 'fee_revenue', v_currency, NULL, 0, v_fee_total);
    PERFORM finance.fn_journal_post(v_journal, 'tax_payable', v_currency, NULL, 0, v_tax);
    PERFORM finance.fn_journal_post(v_journal, 'platform_loss', v_currency, NULL, v_promo_platform, 0);
    -- The tax inside each product line's commission (LEGAL LG8, Decision #649), requested for the line's
    -- seller: a no-op while platform_fee_tax_enabled is off.
    PERFORM finance.fn_request_fee_tax('order_line', fee_line.id, fee_line.platform_fee_minor, fee_line.currency,
                CASE WHEN fee_product.owner_team_id IS NOT NULL THEN 'team' ELSE 'person' END,
                COALESCE(fee_product.owner_team_id, fee_product.owner_user_id))
       FROM finance.order_lines fee_line
       JOIN catalogue.products fee_product ON fee_product.id = fee_line.item_id
      WHERE fee_line.order_id = v_order_id AND fee_line.item_type = 'digital_product'
        AND fee_line.platform_fee_minor > 0;

    RETURN pg_catalog.jsonb_build_object(
        'order_id', v_order_id, 'reference', v_reference, 'status', 'confirmed',
        'charged_minor', v_total, 'currency', v_currency, 'replayed', false,
        'fx_conversion_id', v_conv.id,
        'charge_minor', COALESCE(v_conv.from_minor, v_total),
        'charge_currency', COALESCE(v_conv.from_currency::text, v_currency)
    );
END;
$$;

COMMENT ON FUNCTION finance.place_wallet_order(uuid, uuid[], text, jsonb, text, text, bigint, uuid, text) IS
'Pay for the submitted basket lines from the caller''s Projective wallet, atomically: re-price every
line from the catalogue against the unit price the buyer was shown, re-validate the promo code they saw
applied (none sent → none applied), debit the wallet, credit each seller net of their own marketplace
commission (fn_sale_commission_minor: 8%, at least min_platform_fee_minor, truncated, recorded on the line
with its rate; Decisions #337 ruling M1, #764), write the order (platform_fee_minor the lines'' sum,
platform_fee_bp the stage commission''s headline rate; client_fee_minor the service fee held with its
escrow lines and part of the total, Decision #764) and its lines, each digital product''s line with its
catalogue.entitlements row (the newest frozen version, held by the order''s owner; Decision #488),
consume the basket lines. Digital products, and one-ticket project lines
(Decision #166), which settle by holding that ticket''s escrow (projects.fund_ticket) instead of a
seller credit, and cohort seats (Decision #171), which settle through the buyer''s seat hold into a
membership and a seat escrow (projects.fn_confirm_seat), and 1-1 sessions and set-session blocks
(Decision #211), which settle into a one-seat cohort with one escrow per sitting
(projects.fn_book_session_slot); a seat, session or block order line keeps the buyer''s intake answers
(projects.fn_session_intake_answers, Decision #453); and One-Offs and Tasks bought by a person for
themselves (Decision #457) or by a business (Decision #751: the business the engagement''s paying client,
under the spend gate''s one count of the basket), priced from the listing''s milestones
(marketplace.fn_scoped_service_price) and settled by creating the funded engagement in this transaction
(marketplace.fn_buy_scoped_service), the line linking its project and held escrow; a team or enterprise
basket is refused PU422; a One-Off line naming an accepted quote offer (Decision
#458; CK7) is priced from the offer — the buyer''s own, accepted, not superseded, unpaid, in this
currency and not past its expiry — and becomes one milestone held at that price through the offer''s
terms (marketplace.fn_quote_offer_terms as p_terms); every other kind is refused. The net must equal p_expected_minor (the
total the buyer saw, in the order''s currency). With p_fx_quote_id (Decision #435) the account pays from
its wallet in the quote''s currency, converted first at the locked quote, which must price exactly this
net; the escrows are stamped with the conversion and the order names it. A promo is redeemed atomically
against its cap and recorded on the order. While tax_collection_enabled is on (Decision #490), an order
with a line of a tax_collected_kinds kind needs p_tax_calculation_ref, the server''s recorded Stripe Tax
calculation for this basket: its tax is added to the net (tax-exclusive), recorded on the order and its
lines, debited with the order and credited to no seller. Off, any calculation is ignored.
Idempotent on the key, re-checked after the basket lock. Refusal SQLSTATEs: 42501 not allowed · PK403
verification · PB404 basket gone · PC409 basket/price/promo/seat hold changed, price_changed (the net is
not p_expected_minor), promo_exhausted (the cap was reached), a session time that passed, or a quote
offer no longer on offer, already paid for or past its expiry · PD422 a
line needs a delivery address · PU422 your own listing (yours, or your team''s), or a ticket not purchasable / not this account''s, or a One-Off or Task in a team or enterprise basket (a custom offer in any but a personal one) · PS409 the cohort filled or closed, or the
session time was taken · PS501 not payable here · PF402 wallet · PA403 spend limit/approval · 22023 bad
attempt key, or a line''s intake answers malformed or over 32 KB.';

-- The marketplace commission as the SELLER sees it (Decision #337, ruling M1): the rate their next
-- product sale is charged — finance.fn_effective_commission_bp, the resolver place_wallet_order charges
-- with, so a previewed commission is the charged one — and what their product sales of the last twelve
-- months paid, read from the fee recorded on each order line, never recomputed. Per currency, because
-- adding currencies together is a conversion this read does not make. `at_next_minor` prices the same
-- lines at the next rung's tier rate, truncated per line as a sale is charged; NULL at the top rung and
-- while the next rung is no cheaper, which is every rung since the commission went flat (#764). A
-- line counts while its order stands (not refunded or cancelled) and belongs to its product's owner,
-- the rule the fee itself follows. A person answers about themselves (`user` or `freelancer`, one
-- Standing), a team to its active members. plpgsql, not sql: the resolvers live in a later file
-- (00001220).
CREATE OR REPLACE FUNCTION finance.get_seller_commission(p_subject_type text, p_subject_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_level smallint;
    v_next integer;
    v_since timestamptz := pg_catalog.now() - interval '1 year';
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to see your commission' USING ERRCODE = '42501';
    END IF;
    IF p_subject_type IS NULL OR p_subject_type NOT IN ('user', 'freelancer', 'team') OR p_subject_id IS NULL THEN
        RAISE EXCEPTION 'A marketplace commission is paid by a person or a team that sells'
            USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_owner_visible (p_subject_type, p_subject_id) THEN
        RAISE EXCEPTION 'Only the seller can see what their sales paid' USING ERRCODE = '42501';
    END IF;

    v_level := finance.fn_subject_standing_level (p_subject_type, p_subject_id);
    SELECT t.marketplace_commission_bp INTO v_next
      FROM finance.standing_commission_tiers t
     WHERE t.level = v_level + 1
       AND t.marketplace_commission_bp < finance.fn_effective_commission_bp (p_subject_type, p_subject_id);

    RETURN pg_catalog.jsonb_build_object(
        'commission_bp', finance.fn_effective_commission_bp (p_subject_type, p_subject_id),
        'level', v_level,
        'next_commission_bp', v_next,
        'since', v_since,
        'currencies', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'currency', s.currency,
                       'lines', s.lines,
                       'paid_minor', s.paid_minor,
                       'fee_minor', s.fee_minor,
                       'at_next_minor', s.at_next_minor
                   ) ORDER BY s.currency)
              FROM (
                SELECT ol.currency,
                       pg_catalog.count(*) AS lines,
                       pg_catalog.sum(GREATEST(ol.line_total_minor - CASE WHEN ol.promo_funded_by = 'platform' THEN 0 ELSE ol.promo_discount_minor END, 0)) AS paid_minor,
                       pg_catalog.sum(ol.platform_fee_minor) AS fee_minor,
                       CASE WHEN v_next IS NOT NULL THEN pg_catalog.sum(
                           (GREATEST(ol.line_total_minor - CASE WHEN ol.promo_funded_by = 'platform' THEN 0 ELSE ol.promo_discount_minor END, 0) * v_next) / 10000)
                       END AS at_next_minor
                  FROM finance.order_lines ol
                  JOIN finance.orders o ON o.id = ol.order_id
                  JOIN catalogue.products p ON p.id = ol.item_id
                 WHERE ol.item_type = 'digital_product'
                   AND ol.platform_fee_bp IS NOT NULL
                   AND ol.created_at >= v_since
                   AND o.status NOT IN ('refunded', 'cancelled')
                   AND CASE WHEN p_subject_type = 'team'
                            THEN p.owner_team_id = p_subject_id
                            ELSE p.owner_team_id IS NULL AND p.owner_user_id = p_subject_id
                       END
                 GROUP BY ol.currency
              ) s
        ), '[]'::jsonb)
    );
END;
$$;

COMMENT ON FUNCTION finance.get_seller_commission(text, uuid) IS
'The seller''s marketplace commission (Decision #337, ruling M1), for the seller themselves or a member
of the selling team: `commission_bp` (fn_effective_commission_bp, the rate place_wallet_order charges
their next sale), `level`, `next_commission_bp` (the next rung''s tier rate, NULL at the top or when it
is no cheaper), `since`,
and `currencies`: per currency over the last twelve months, `lines`, `paid_minor` (what buyers paid for
those lines), `fee_minor` (the commission recorded on them) and `at_next_minor` (the same lines at
`next_commission_bp`, truncated per line; NULL at the top). Only lines with a recorded rate count.
Refusals: 42501 signed out or not the seller · 22023 not a selling subject.';
-- #endregion

-- #region 12. Wallet movements — transfers, team distributions, spend decisions (2026-09-23)
-- The wallet surface's money moves that need no external processor. Each is a definer because the
-- ledger primitives it calls (`fn_wallet_debit` / `fn_wallet_credit`) check nothing about who is
-- asking; each therefore checks the caller itself — the capability on the wallet money leaves, and
-- membership of the wallet it lands in. Top-ups, withdrawals, recurring deposits and the Income
-- Smoother all need a payment processor and are deliberately NOT here: the application says so
-- rather than recording money that did not move.
--
-- Every movement is idempotent on a caller-minted attempt key (`finance.idempotency_keys`), scoped to
-- the caller and to the request it was first used for, so a retried request answers with what it
-- already did and a key cannot be replayed against a different movement.

-- Move money between two of the caller's OWN wallets: their personal wallet and the vaults they
-- belong to. Money leaves a personal wallet only for its owner and a vault only for a member who may
-- withdraw from it; it lands only in a wallet the caller already belongs to, so a transfer can never
-- be a payment to somebody else. Same currency only — a transfer is not a conversion.
CREATE OR REPLACE FUNCTION finance.transfer_funds(
    p_from_wallet uuid,
    p_to_wallet uuid,
    p_amount bigint,
    p_note text,
    p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_scope text;
    v_hash text;
    v_prior finance.idempotency_keys;
    v_journal_before text;
    v_from finance.wallets;
    v_to finance.wallets;
    v_note text := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
    v_result jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to move money' USING ERRCODE = '42501';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Enter an amount to transfer' USING ERRCODE = '22023';
    END IF;
    IF p_from_wallet IS NULL OR p_to_wallet IS NULL OR p_from_wallet = p_to_wallet THEN
        RAISE EXCEPTION 'Choose a different wallet to transfer to' USING ERRCODE = '22023';
    END IF;
    IF p_idempotency_key IS NULL OR pg_catalog.length(p_idempotency_key) < 8
       OR pg_catalog.length(p_idempotency_key) > 120 THEN
        RAISE EXCEPTION 'A transfer needs an attempt key between 8 and 120 characters' USING ERRCODE = '22023';
    END IF;

    v_scope := 'transfer:' || v_uid::text;
    v_hash := pg_catalog.md5(pg_catalog.concat_ws('|', p_from_wallet, p_to_wallet, p_amount));
    SELECT * INTO v_prior FROM finance.idempotency_keys WHERE key = p_idempotency_key;
    IF FOUND THEN
        IF v_prior.scope <> v_scope OR v_prior.request_hash <> v_hash THEN
            RAISE EXCEPTION 'That attempt key was used for a different request' USING ERRCODE = '22023';
        END IF;
        RETURN v_prior.response || pg_catalog.jsonb_build_object('replayed', true);
    END IF;

    -- Both rows locked in id order, so two transfers crossing each other cannot deadlock.
    PERFORM 1 FROM finance.wallets WHERE id IN (p_from_wallet, p_to_wallet) ORDER BY id FOR UPDATE;
    SELECT * INTO v_from FROM finance.wallets WHERE id = p_from_wallet;
    SELECT * INTO v_to FROM finance.wallets WHERE id = p_to_wallet;
    IF v_from.id IS NULL OR v_to.id IS NULL THEN
        RAISE EXCEPTION 'That wallet no longer exists' USING ERRCODE = 'PB404';
    END IF;

    IF NOT (
        (v_from.owner_type IN ('user', 'freelancer') AND v_from.owner_id = v_uid)
        OR (v_from.owner_type IN ('team', 'business', 'enterprise')
            AND finance.fn_has_vault_capability (v_from.id, v_uid, 'withdraw'::finance.vault_capability))
    ) THEN
        RAISE EXCEPTION 'You can''t move money out of that wallet' USING ERRCODE = '42501';
    END IF;
    IF NOT (
        (v_to.owner_type IN ('user', 'freelancer') AND v_to.owner_id = v_uid)
        OR (v_to.owner_type IN ('team', 'business', 'enterprise')
            AND finance.fn_owner_visible (v_to.owner_type, v_to.owner_id))
    ) THEN
        RAISE EXCEPTION 'You can only transfer between your own wallets' USING ERRCODE = '42501';
    END IF;
    -- Money landing in a business or team wallet is a contribution: a draft takes it, an archived one
    -- takes nothing in (Decision #248 (k), IW-M5). Asked before add_funds, which an archive narrows to
    -- `view`, so the refusal says why.
    IF v_to.owner_type = 'business' THEN
        PERFORM org.fn_assert_business_not_archived (v_to.owner_id);
    ELSIF v_to.owner_type = 'team' THEN
        PERFORM org.fn_assert_team_not_archived (v_to.owner_id);
    END IF;
    -- Paying into a shared wallet is the vault's `add_funds`, which a member holds only through the
    -- workspace's contribute_funds (FINANCE_AUDIT V4); belonging to it is not enough.
    IF v_to.owner_type IN ('team', 'business', 'enterprise')
       AND NOT finance.fn_has_vault_capability (v_to.id, v_uid, 'add_funds'::finance.vault_capability) THEN
        RAISE EXCEPTION 'missing_permission: add_funds'
            USING ERRCODE = 'PK403',
                  HINT = 'Ask the owner or an admin for permission to add funds to this account.';
    END IF;
    IF v_from.currency <> v_to.currency THEN
        RAISE EXCEPTION 'Both wallets must hold % — a transfer is not a currency conversion', v_from.currency
            USING ERRCODE = 'PX409';
    END IF;
    -- Money leaving a pooled business wallet passes the spend gate (BB3): KYB (finance-model.md §KYC/KYB
    -- Gating), the mover's envelope and the threshold, an approval bound to the destination wallet. An
    -- enterprise vault passes the gate's KYB (FINANCE_AUDIT K4) and, like a team vault, its envelope.
    IF v_from.owner_type IN ('business', 'enterprise') THEN
        PERFORM finance.fn_assert_business_spend (v_from.id, v_uid, p_amount, 'transfers', v_to.id);
    END IF;
    IF v_from.owner_type IN ('team', 'enterprise')
       AND NOT finance.fn_check_spending_limit (v_from.id, v_uid, p_amount) THEN
        RAISE EXCEPTION 'That is over your spending limit on this account' USING ERRCODE = 'PA403';
    END IF;
    IF v_from.balance_cents < p_amount THEN
        RAISE EXCEPTION 'That wallet doesn''t hold enough for this transfer' USING ERRCODE = 'PF402';
    END IF;

    -- Each side's ledger line points at the OTHER wallet, so either reader can say where it went; the
    -- journal posts both legs as one entry (FBP MR8b).
    v_journal_before := finance.fn_journal_begin('wallet_transfers', pg_catalog.gen_random_uuid());
    PERFORM finance.fn_wallet_debit (v_from.owner_id, v_from.owner_type, v_from.currency, p_amount,
        'transfer_out', 'wallets', v_to.id);
    PERFORM finance.fn_wallet_credit (v_to.owner_id, v_to.owner_type, v_to.currency, p_amount,
        'transfer_in', 'wallets', v_from.id);
    PERFORM finance.fn_journal_end(v_journal_before);

    IF v_from.owner_type IN ('team', 'business', 'enterprise') THEN
        INSERT INTO finance.ledger_audit (wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata)
        VALUES (v_from.id, v_uid, 'withdraw', p_amount, v_from.currency, 'wallets', v_to.id,
                pg_catalog.jsonb_build_object('kind', 'transfer_out', 'note', v_note));
    END IF;
    IF v_to.owner_type IN ('team', 'business', 'enterprise') THEN
        INSERT INTO finance.ledger_audit (wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata)
        VALUES (v_to.id, v_uid, 'add_funds', p_amount, v_to.currency, 'wallets', v_from.id,
                pg_catalog.jsonb_build_object('kind', 'transfer_in', 'note', v_note));
    END IF;

    v_result := pg_catalog.jsonb_build_object(
        'amount_minor', p_amount, 'currency', v_from.currency,
        'from_wallet', v_from.id, 'to_wallet', v_to.id, 'replayed', false
    );
    INSERT INTO finance.idempotency_keys (key, scope, request_hash, status, response, expires_at)
    VALUES (p_idempotency_key, v_scope, v_hash, 'succeeded', v_result, pg_catalog.now() + interval '7 days');
    RETURN v_result;
END;
$$;

COMMENT ON FUNCTION finance.transfer_funds(uuid, uuid, bigint, text, text) IS
'Move money between two of the caller''s own wallets (their personal wallet and the vaults they belong
to), same currency only. Leaving a vault needs the withdraw capability and the member''s spending limit;
leaving a business wallet passes finance.fn_assert_business_spend (KYB, the envelope, the approval
threshold), and leaving an enterprise vault its KYB. Landing in a vault needs its add_funds capability,
and never lands in an archived business''s or team''s wallet. Idempotent on the attempt key. Refusals:
42501 not allowed · 22023 bad input or key · PB404 wallet gone · PX409 different currencies · 55000
business_not_active (an archived destination, or a source the spend gate refuses) or team_not_active
(an archived destination) · PK403 KYB, or
missing_permission: add_funds · PA403 spending limit or approval · PF402 not enough.';

-- Distribute part of a TEAM vault to its members by their agreed stakes
-- (`finance.contribution_agreements.percent_bp`, active members only). Each share is floored to the
-- minor unit; whatever does not divide — and any stake the agreement leaves unallocated — stays in the
-- vault, so the vault is debited by exactly what was paid out. Needs the distribute capability. A
-- held stake is paid like any other: `held` only protects it from the split rebalancer.
CREATE OR REPLACE FUNCTION finance.distribute_vault(
    p_wallet uuid,
    p_amount bigint,
    p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_scope text;
    v_hash text;
    v_prior finance.idempotency_keys;
    v_vault finance.wallets;
    v_dist uuid := gen_random_uuid();
    m record;
    v_share bigint;
    v_paid bigint := 0;
    v_shares jsonb := '[]'::jsonb;
    v_member_type text;
    v_result jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to move money' USING ERRCODE = '42501';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Enter an amount to distribute' USING ERRCODE = '22023';
    END IF;
    IF p_idempotency_key IS NULL OR pg_catalog.length(p_idempotency_key) < 8
       OR pg_catalog.length(p_idempotency_key) > 120 THEN
        RAISE EXCEPTION 'A distribution needs an attempt key between 8 and 120 characters' USING ERRCODE = '22023';
    END IF;

    v_scope := 'distribute:' || v_uid::text;
    v_hash := pg_catalog.md5(pg_catalog.concat_ws('|', p_wallet, p_amount));
    SELECT * INTO v_prior FROM finance.idempotency_keys WHERE key = p_idempotency_key;
    IF FOUND THEN
        IF v_prior.scope <> v_scope OR v_prior.request_hash <> v_hash THEN
            RAISE EXCEPTION 'That attempt key was used for a different request' USING ERRCODE = '22023';
        END IF;
        RETURN v_prior.response || pg_catalog.jsonb_build_object('replayed', true);
    END IF;

    SELECT * INTO v_vault FROM finance.wallets WHERE id = p_wallet FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That wallet no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF v_vault.owner_type <> 'team' THEN
        RAISE EXCEPTION 'Only a team vault distributes to its members' USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_has_vault_capability (v_vault.id, v_uid, 'distribute'::finance.vault_capability) THEN
        RAISE EXCEPTION 'Only a member who may distribute can pay out this vault' USING ERRCODE = '42501';
    END IF;
    IF v_vault.balance_cents < p_amount THEN
        RAISE EXCEPTION 'The vault doesn''t hold enough for this distribution' USING ERRCODE = 'PF402';
    END IF;

    FOR m IN
        SELECT ca.member_user_id, ca.percent_bp, up.username
          FROM finance.contribution_agreements ca
          JOIN org.team_members tm
            ON tm.team_id = ca.team_id AND tm.user_id = ca.member_user_id AND tm.status = 'active'
          LEFT JOIN org.users_public up ON up.user_id = ca.member_user_id
         WHERE ca.team_id = v_vault.owner_id AND ca.percent_bp > 0
         ORDER BY ca.percent_bp DESC, ca.member_user_id
    LOOP
        v_share := (p_amount * m.percent_bp) / 10000;
        CONTINUE WHEN v_share <= 0;
        -- A member's personal wallet in the vault's currency; one is created if they have none, because
        -- `fn_wallet_credit` refuses a missing wallet (PW404), which would refuse the whole distribution.
        SELECT w.owner_type INTO v_member_type
          FROM finance.wallets w
         WHERE w.owner_id = m.member_user_id AND w.currency = v_vault.currency
           AND w.owner_type IN ('freelancer', 'user')
         ORDER BY (w.owner_type = 'freelancer') DESC
         LIMIT 1;
        v_member_type := COALESCE(v_member_type, 'freelancer');
        INSERT INTO finance.wallets (owner_type, owner_id, currency)
        VALUES (v_member_type, m.member_user_id, v_vault.currency)
        ON CONFLICT (owner_type, owner_id, currency) DO NOTHING;
        PERFORM finance.fn_wallet_credit (m.member_user_id, v_member_type, v_vault.currency, v_share,
            'team_distribution', 'team_distribution', v_dist);
        v_paid := v_paid + v_share;
        v_shares := v_shares || pg_catalog.jsonb_build_object(
            'member_user_id', m.member_user_id, 'handle', m.username,
            'amount_minor', v_share, 'percent_bp', m.percent_bp
        );
    END LOOP;

    IF pg_catalog.jsonb_array_length(v_shares) = 0 THEN
        RAISE EXCEPTION 'Agree how this team splits its income before distributing' USING ERRCODE = 'PD422';
    END IF;

    PERFORM finance.fn_wallet_debit (v_vault.owner_id, 'team', v_vault.currency, v_paid,
        'team_distribution', 'team_distribution', v_dist);
    INSERT INTO finance.ledger_audit (wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata)
    VALUES (v_vault.id, v_uid, 'distribute', v_paid, v_vault.currency, 'team_distribution', v_dist,
            pg_catalog.jsonb_build_object('requested_minor', p_amount, 'shares', v_shares));

    v_result := pg_catalog.jsonb_build_object(
        'distribution_id', v_dist, 'distributed_minor', v_paid, 'requested_minor', p_amount,
        'currency', v_vault.currency, 'shares', v_shares, 'replayed', false
    );
    INSERT INTO finance.idempotency_keys (key, scope, request_hash, status, response, expires_at)
    VALUES (p_idempotency_key, v_scope, v_hash, 'succeeded', v_result, pg_catalog.now() + interval '7 days');
    RETURN v_result;
END;
$$;

COMMENT ON FUNCTION finance.distribute_vault(uuid, bigint, text) IS
'Pay part of a team vault out to its active members by their agreed stakes (contribution_agreements),
flooring each share; what does not divide stays in the vault, which is debited by exactly what was paid.
Needs the distribute capability. Idempotent on the attempt key. Refusals: 42501 · 22023 · PB404 ·
PF402 not enough · PD422 no split agreed.';

-- Decide a queued over-cap spend request. The decider must hold `approve_spend` on the account (the
-- workspace capability of the same name, projected onto the vault — manage_members implies it) and
-- not be the person who asked: approving one's own over-cap spend would make the cap decorative. A
-- request past its expiry is marked expired rather than decided; a decided request — approved (spent
-- or not), rejected, expired or withdrawn by its requester — is never decided again. Approving does not move money: the spend is
-- made by the door it was filed for, which redeems it (finance.fn_redeem_spend_approval). An approved
-- ticket request is the one exception that is acted on at once — the auto-fund queue is retried.
CREATE OR REPLACE FUNCTION finance.decide_spend_approval(p_approval uuid, p_decision text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_row finance.spend_approvals;
    v_status finance.approval_status;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to decide spend requests' USING ERRCODE = '42501';
    END IF;
    IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'A decision is approve or reject' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row FROM finance.spend_approvals WHERE id = p_approval FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That request no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF v_row.requested_by = v_uid THEN
        RAISE EXCEPTION 'You can''t decide your own spend request' USING ERRCODE = '42501';
    END IF;
    IF NOT finance.fn_has_vault_capability (v_row.wallet_id, v_uid, 'approve_spend'::finance.vault_capability) THEN
        RAISE EXCEPTION 'Only a member who approves spend on this account can decide spend requests' USING ERRCODE = '42501';
    END IF;
    IF v_row.consumed_at IS NOT NULL THEN
        RAISE EXCEPTION 'That request has already been spent' USING ERRCODE = 'PC409';
    END IF;
    IF v_row.status = 'expired'::finance.approval_status THEN
        RAISE EXCEPTION 'That request has expired' USING ERRCODE = 'PC409';
    END IF;
    IF v_row.status = 'withdrawn'::finance.approval_status THEN
        RAISE EXCEPTION 'That request was withdrawn' USING ERRCODE = 'PC409';
    END IF;
    IF v_row.status <> 'pending'::finance.approval_status THEN
        RAISE EXCEPTION 'That request has already been decided' USING ERRCODE = 'PC409';
    END IF;

    IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= pg_catalog.now() THEN
        v_status := 'expired';
        UPDATE finance.spend_approvals SET status = v_status WHERE id = v_row.id;
    ELSE
        v_status := CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END::finance.approval_status;
        UPDATE finance.spend_approvals
           SET status = v_status, approver_user_id = v_uid, decided_at = pg_catalog.now()
         WHERE id = v_row.id;
        PERFORM comms.fn_notify (
            v_row.requested_by,
            CASE v_status WHEN 'approved' THEN 'spend.approved' ELSE 'spend.rejected' END,
            CASE v_status WHEN 'approved' THEN 'Spend request approved' ELSE 'Spend request declined' END,
            pg_catalog.left(v_row.reason, 200),
            'spend_approvals',
            v_row.id
        );
        -- A queued ticket is funded now, not on the next credit; the drain redeems this approval.
        IF v_status = 'approved' AND v_row.ref_table = 'tickets' THEN
            PERFORM finance.fn_auto_fund_drain(v_row.wallet_id);
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object('id', v_row.id, 'status', v_status);
END;
$$;

COMMENT ON FUNCTION finance.decide_spend_approval(uuid, text) IS
'Approve or reject a pending over-cap spend request. The decider needs approve_spend on the account and
may not be the requester; an expired request is marked expired. Notifies the requester; an approved
ticket request retries the auto-fund queue. Refusals: 42501 · 22023 · PB404 · PC409 already decided,
spent, expired or withdrawn by its requester.';

-- Spend an approval: the one way an approved request lets money move (BUSINESSES_AUDIT BF20 / §4.3).
-- Called by the spend gate (finance.fn_assert_business_spend) on its over-cap and threshold paths,
-- inside the transaction that moves the money. It takes an approved, unexpired, unspent request for
-- this wallet and this exact ref whose amount covers the charge, filed by the actor — or by anyone for
-- a ticket, which automatic holds fund as the project owner — locks it, and stamps it spent. Smallest
-- covering approval first, so a larger one is kept for a larger charge. `p_consume = false` only
-- checks (a card payment's pre-check before the charge; the settle re-runs the gate and spends it).
-- Anything else is refused PA403 `needs_approval`, the ref in DETAIL (jsonb) so the app can offer
-- "Request approval" bound to exactly this.
CREATE OR REPLACE FUNCTION finance.fn_redeem_spend_approval(
    p_wallet uuid, p_actor uuid, p_amount bigint, p_ref_table text, p_ref_id uuid, p_consume boolean DEFAULT true
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
BEGIN
    IF p_wallet IS NOT NULL AND p_actor IS NOT NULL AND p_amount > 0
       AND p_ref_table IS NOT NULL AND p_ref_id IS NOT NULL THEN
        SELECT sa.id INTO v_id
          FROM finance.spend_approvals sa
          JOIN finance.wallets w ON w.id = sa.wallet_id
         WHERE sa.wallet_id = p_wallet
           AND sa.ref_table = p_ref_table
           AND sa.ref_id = p_ref_id
           AND sa.status = 'approved'::finance.approval_status
           AND sa.consumed_at IS NULL
           AND (sa.expires_at IS NULL OR sa.expires_at > pg_catalog.now())
           AND sa.amount_cents >= p_amount
           AND sa.currency = w.currency
           AND (sa.requested_by = p_actor OR sa.ref_table = 'tickets')
         ORDER BY sa.amount_cents, sa.decided_at, sa.id
         LIMIT 1
           FOR UPDATE OF sa;
    END IF;

    IF v_id IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PA403',
            MESSAGE = 'needs_approval: this spend needs an approval before it can be made',
            DETAIL = pg_catalog.jsonb_build_object(
                'wallet_id', p_wallet,
                'ref_table', p_ref_table,
                'ref_id', p_ref_id,
                'amount_minor', p_amount,
                'threshold_minor', finance.fn_business_threshold(p_wallet)
            )::text;
    END IF;

    IF p_consume THEN
        UPDATE finance.spend_approvals
           SET consumed_at = pg_catalog.now(), consumed_ref_table = p_ref_table, consumed_ref_id = p_ref_id
         WHERE id = v_id;
    END IF;
    RETURN true;
END;
$$;

COMMENT ON FUNCTION finance.fn_redeem_spend_approval(uuid, uuid, bigint, text, uuid, boolean) IS
'Spend one approved, unexpired, unspent request for (wallet, ref) covering the amount, filed by the actor
(any requester for tickets): locks it and stamps consumed_at + consumed_ref_* unless p_consume is false.
Returns true, else raises PA403 needs_approval with DETAIL {wallet_id, ref_table, ref_id, amount_minor,
threshold_minor}. Internal — called by the spend gate and the auto-fund drain; not executable by clients.';
-- #endregion

-- #region 13. Workspace money governance — the team split, the business spend policy, spend requests
-- The write side of the /teams and /businesses Money modules (Decision #122). Authority is the
-- WORKSPACE capability `manage_finances` (org.fn_member_can), the same answer the console renders
-- from; the vault projection that the money functions enforce is re-synced after every change.

-- A team's split, replaced whole. `p_stakes` is `[{member_id, share_bp, held}]` over ACTIVE members
-- and must total exactly 100%; an active member left out is written at 0, a departed member is
-- zeroed. Nothing is deleted.
CREATE OR REPLACE FUNCTION finance.save_team_split(p_team_id uuid, p_stakes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_total bigint := 0;
    s jsonb;
    v_member uuid;
    v_user uuid;
    v_bp integer;
    v_seen uuid[] := '{}';
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.teams t WHERE t.id = p_team_id) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'workspace: not found';
    END IF;
    IF NOT org.fn_member_can('team', p_team_id, 'manage_finances') THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'stakes: you cannot change how this team splits its income';
    END IF;
    IF p_stakes IS NULL OR jsonb_typeof(p_stakes) <> 'array' OR jsonb_array_length(p_stakes) = 0 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'stakes: give every member a share';
    END IF;

    -- Validate the whole set before writing any of it.
    FOR s IN SELECT * FROM jsonb_array_elements(p_stakes) LOOP
        v_member := NULLIF(s->>'member_id', '')::uuid;
        v_bp := (s->>'share_bp')::integer;
        IF v_member IS NULL OR v_bp IS NULL OR v_bp < 0 OR v_bp > 10000 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'stakes: every share is a whole number of basis points from 0 to 10000';
        END IF;
        IF v_member = ANY (v_seen) THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'stakes: a member appears twice';
        END IF;
        v_seen := v_seen || v_member;
        IF NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.id = v_member AND m.team_id = p_team_id AND m.status = 'active') THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'stakes: every share must belong to an active member';
        END IF;
        v_total := v_total + v_bp;
    END LOOP;
    IF v_total <> 10000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = 'stakes: the split must total 100% (it is ' || CASE WHEN v_total > 10000 THEN 'over' ELSE 'under' END
                   || ' by ' || trim_scale(round(abs(v_total - 10000) / 100.0, 2))::text || '%)';
    END IF;

    -- Every agreement row of the team is rewritten: listed members to their share, everybody else to 0.
    UPDATE finance.contribution_agreements SET percent_bp = 0, held = false WHERE team_id = p_team_id;
    FOR s IN SELECT * FROM jsonb_array_elements(p_stakes) LOOP
        SELECT m.user_id INTO v_user FROM org.team_members m WHERE m.id = (s->>'member_id')::uuid;
        INSERT INTO finance.contribution_agreements (team_id, member_user_id, percent_bp, held)
        VALUES (p_team_id, v_user, (s->>'share_bp')::integer, COALESCE((s->>'held')::boolean, false))
        ON CONFLICT (team_id, member_user_id) DO UPDATE
            SET percent_bp = EXCLUDED.percent_bp, held = EXCLUDED.held;
    END LOOP;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'team.split_changed', 'org.teams', p_team_id, jsonb_build_object('stakes', p_stakes));
    RETURN jsonb_build_object('team_id', p_team_id, 'total_bp', v_total);
END;
$$;

-- A team's split TEMPLATE (finance-model.md §5, Decision #228 (F)) — the rule fn_team_split_plan reads
-- beside the stakes. The new template replaces the active one: under a per-team advisory lock the
-- current active row is retired (`active = false`, kept as history — never deleted) and the new row
-- inserted active, so uq_split_rules_team_active always holds exactly one. Cuts are basis points:
--   co_op                vault_bp 0–10000; no finder.
--   finders_fee          vault_bp 0–10000, plus an ACTIVE member as finder with finder_bp ≥ 1, and
--                        finder_bp + vault_bp ≤ 10000.
--   benevolent_dictator  everything to the vault — p_vault_bp is ignored and 10000 stored, the figure
--                        the plan reports for this template; no finder.
-- Needs `manage_finances`; an archived team must be restored first; the team's plan must carry the
-- template's `split_template_<type>` flag (PK402 `entitlement:` otherwise). Audits
-- `team.split_rule_changed`.
CREATE OR REPLACE FUNCTION finance.save_split_rule(
    p_team_id uuid,
    p_rule_type finance.split_rule_type,
    p_vault_bp integer,
    p_finder_user_id uuid DEFAULT NULL,
    p_finder_bp integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_status text;
    v_vault_bp integer := p_vault_bp;
    v_previous uuid;
    v_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    SELECT t.status INTO v_status FROM org.teams t WHERE t.id = p_team_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'workspace: not found';
    END IF;
    IF NOT org.fn_member_can('team', p_team_id, 'manage_finances') THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'rule: you cannot change how this team splits its income';
    END IF;
    IF v_status = 'archived' THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'workspace: restore this team before changing its split';
    END IF;
    IF p_rule_type IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'rule_type: choose how the team splits its income';
    END IF;
    -- Which templates a team's plan unlocks is data: one `split_template_<type>` flag per template in
    -- finance.plan_entitlements (Decision #226 (d): co_op free, finders_fee and benevolent_dictator Pro).
    IF NOT finance.fn_has_entitlement('team', p_team_id,
        ('split_template_' || p_rule_type::text)::finance.entitlement_key) THEN
        RAISE EXCEPTION USING ERRCODE = 'PK402', HINT = 'split_template_' || p_rule_type::text,
            MESSAGE = 'entitlement: this split template is part of Pro Team — upgrade the team to use it';
    END IF;

    IF p_rule_type = 'benevolent_dictator' THEN
        v_vault_bp := 10000;
    ELSIF v_vault_bp IS NULL OR v_vault_bp < 0 OR v_vault_bp > 10000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = 'vault_bp: the vault''s cut is a whole number of basis points from 0 to 10000';
    END IF;

    IF p_rule_type = 'finders_fee' THEN
        IF p_finder_user_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM org.team_members m
             WHERE m.team_id = p_team_id AND m.user_id = p_finder_user_id AND m.status = 'active'
        ) THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'finder_user_id: the finder must be an active member of this team';
        END IF;
        IF p_finder_bp IS NULL OR p_finder_bp < 1 OR p_finder_bp > 10000 THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = 'finder_bp: the finder''s cut is a whole number of basis points from 1 to 10000';
        END IF;
        IF p_finder_bp + v_vault_bp > 10000 THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = 'finder_bp: the finder''s and the vault''s cuts together cannot exceed 100%';
        END IF;
    ELSE
        IF p_finder_user_id IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'finder_user_id: only a finder''s fee names a finder';
        END IF;
        IF p_finder_bp IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'finder_bp: only a finder''s fee takes a finder''s cut';
        END IF;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('split:' || p_team_id::text));
    UPDATE finance.split_rules SET active = false, updated_at = now()
     WHERE team_id = p_team_id AND active
    RETURNING id INTO v_previous;
    INSERT INTO finance.split_rules (team_id, rule_type, vault_bp, finder_user_id, finder_bp, active)
    VALUES (p_team_id, p_rule_type, v_vault_bp, p_finder_user_id, p_finder_bp, true)
    RETURNING id INTO v_id;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'team.split_rule_changed', 'org.teams', p_team_id, jsonb_build_object(
        'rule_id', v_id, 'previous_rule_id', v_previous, 'rule_type', p_rule_type,
        'vault_bp', v_vault_bp, 'finder_user_id', p_finder_user_id, 'finder_bp', p_finder_bp));
    RETURN v_id;
END;
$$;

-- What the team's NEXT release will pay, by the same plan the release runs (fn_team_split_plan). The
-- honest gross is the team's oldest escrow still held; a team with none has no projection (`gross`
-- NULL) rather than an invented one. The fee is the one its release would charge now: that client's
-- terms, from what they have released to the team so far (finance.fn_fee_terms, fn_fee_position,
-- Decision #764), truncated as the release truncates (Decision #187).
--
-- With `p_gross_minor` (1 … 10^12 minor units of `p_currency`, the team's default currency when NULL) it
-- prices a release of THAT size instead — the Payouts module's Preview: the published brackets from the
-- start, as a new client's first release pays, then the team's stored rule and stakes through the same
-- plan. `fee_bp` is the one rate charged, NULL when the amount spans two brackets or pays the minimum.
-- Either answer carries the active rule's `finder_bp` beside the plan, so every cut can be labelled.
--
-- Either answer exposes the split rule (the vault and finder cuts, the finder) and every stake, which
-- Decision #233 (b) answers only to a `manage_finances` holder — the detail's payout block, which calls
-- this, is built for nobody else — so a member without it is refused (`42501 payout:`).
CREATE OR REPLACE FUNCTION finance.preview_team_split(
    p_team_id uuid, p_gross_minor bigint DEFAULT NULL, p_currency text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_escrow record;
    v_terms jsonb;
    v_position bigint := 0;
    v_currency text;
    v_fee bigint;
    v_payout bigint;
    v_finder_bp integer;
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1 FROM org.fn_member_seat('team', p_team_id, auth.uid())
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workspace: you are not a member of this team';
    END IF;
    IF NOT org.fn_member_can('team', p_team_id, 'manage_finances') THEN
        RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'payout: only members who manage the team''s finances can preview its split';
    END IF;
    SELECT r.finder_bp INTO v_finder_bp
      FROM finance.split_rules r
     WHERE r.team_id = p_team_id AND r.active AND r.rule_type = 'finders_fee';
    IF p_gross_minor IS NOT NULL THEN
        IF p_gross_minor < 1 OR p_gross_minor > 1000000000000 THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = 'gross_minor: preview an amount from 1 to 1000000000000 minor units';
        END IF;
        v_currency := pg_catalog.upper(COALESCE(NULLIF(pg_catalog.btrim(p_currency), ''),
            (SELECT w.currency FROM finance.wallets w
              WHERE w.owner_type = 'team' AND w.owner_id = p_team_id
              ORDER BY w.balance_cents DESC, w.created_at, w.id LIMIT 1), 'GBP'));
        IF v_currency !~ '^[A-Z]{3}$' THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'currency: a currency is three letters';
        END IF;
        v_terms := finance.fn_fee_terms(NULL, NULL, v_currency);
        v_fee := finance.fn_stage_fee_minor(p_gross_minor, 0, v_terms);
        v_payout := GREATEST(p_gross_minor - v_fee, 0);
        RETURN jsonb_build_object(
            'escrow_id', NULL,
            'gross_minor', p_gross_minor,
            'currency', v_currency,
            'fee_minor', v_fee,
            'fee_bp', finance.fn_stage_fee_bp(p_gross_minor, 0, v_terms),
            'finder_bp', v_finder_bp,
            'plan', finance.fn_team_split_plan(p_team_id, v_payout)
        );
    END IF;
    SELECT e.id, e.amount_cents, COALESCE(e.deadline_bonus_cents, 0) AS bonus, e.currency,
           e.payer_business_id, e.payer_user_id
      INTO v_escrow
      FROM finance.escrows e
     WHERE e.payee_type = 'team' AND e.payee_id = p_team_id AND e.status = 'held'
     ORDER BY e.created_at, e.id
     LIMIT 1;
    IF v_escrow.id IS NULL THEN
        RETURN jsonb_build_object('gross_minor', NULL, 'currency', NULL, 'fee_minor', NULL, 'fee_bp', NULL,
            'finder_bp', v_finder_bp, 'plan', finance.fn_team_split_plan(p_team_id, 0));
    END IF;
    v_terms := finance.fn_fee_terms(v_escrow.payer_business_id, v_escrow.payer_user_id, v_escrow.currency);
    v_position := finance.fn_fee_position(COALESCE(v_escrow.payer_business_id, v_escrow.payer_user_id),
        p_team_id, v_escrow.currency);
    v_fee := finance.fn_stage_fee_minor(v_escrow.amount_cents, v_position, v_terms);
    v_payout := GREATEST(v_escrow.amount_cents + v_escrow.bonus - v_fee, 0);
    RETURN jsonb_build_object(
        'escrow_id', v_escrow.id,
        'gross_minor', v_escrow.amount_cents + v_escrow.bonus,
        'currency', v_escrow.currency,
        'fee_minor', v_fee,
        'fee_bp', finance.fn_stage_fee_bp(v_escrow.amount_cents, v_position, v_terms),
        'finder_bp', v_finder_bp,
        'plan', finance.fn_team_split_plan(p_team_id, v_payout)
    );
END;
$$;

-- A business's spend policy, as a patch — a key present is a change, so "absent" and "null" stay
-- distinguishable. Keys:
--   currency                   which of the business's wallets the threshold and limits apply to
--                              (default: its default currency);
--   approval_threshold_minor   NULL disables the threshold (0 is refused: "every spend needs a second
--                              approver" is expressed with a per-transaction ceiling of 0 instead);
--   approver_ids / contributor_ids   the members (by member id) who hold `approve_spend` /
--                              `contribute_funds` — everyone else does not;
--   limits  [{member_id, can_spend?, limit_minor?, per_transaction_minor?, period?}] — each entry is
--                              itself a patch: a key present is a change, so an editor sends only
--                              what moved (restating a stored ceiling is a ceiling being SET, which
--                              Business Free refuses). `period` is weekly · monthly · total; changing
--                              it carries the spend counted in the current window over (none, once
--                              that window has lapsed) and restarts the window at the new period's
--                              next boundary — never a reset of what has been spent (BU2, #246).
-- Every change to a member is subject to the same rules as the member drawer: never your own row,
-- never the owner's, only somebody you outrank, and never a capability you do not hold yourself.
CREATE OR REPLACE FUNCTION finance.save_spend_policy(p_business_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_owner uuid;
    v_currency text;
    v_wallet uuid;
    v_actor org.workspace_capability[];
    v_actor_rank integer;
    v_threshold bigint;
    r record;
    l jsonb;
    v_want boolean;
    v_has boolean;
    v_ids uuid[];
    v_cap org.workspace_capability;
    v_key text;
    v_limit bigint;
    v_per_tx bigint;
    v_period text;
    v_stored_cap bigint;
    v_stored_period text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'patch: expected an object';
    END IF;
    SELECT b.owner_user_id, upper(COALESCE(NULLIF(p_patch->>'currency', ''), b.default_currency, 'USD'))
      INTO v_owner, v_currency
      FROM org.business_profiles b WHERE b.id = p_business_id;
    IF v_owner IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'workspace: not found';
    END IF;
    IF NOT org.fn_member_can('business', p_business_id, 'manage_finances') THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'policy: you cannot change this business''s spend policy';
    END IF;
    v_actor := org.fn_member_capabilities('business', p_business_id, v_uid);
    SELECT s.rank INTO v_actor_rank FROM org.fn_member_seat('business', p_business_id, v_uid) s;
    v_wallet := finance.fn_ensure_wallet('business', p_business_id, v_currency);

    IF p_patch ? 'approval_threshold_minor' THEN
        v_threshold := NULLIF(p_patch->>'approval_threshold_minor', '')::bigint;
        IF v_threshold IS NOT NULL AND v_threshold < 1 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'approvalThresholdMinor: a threshold is at least one minor unit — clear it to turn approvals off';
        END IF;
        -- A threshold and per-member ceilings are the full pooled wallet, Business Pro's
        -- (`pooled_wallet_full`, Decision #230 (e); finance-model §16.1 — basic mode is the shared
        -- wallet without caps). Clearing either is never refused, so a downgraded business can lift them.
        IF v_threshold IS NOT NULL THEN
            PERFORM finance.fn_assert_business_entitlement(p_business_id, 'pooled_wallet_full'::finance.entitlement_key);
        END IF;
        UPDATE finance.wallets SET approval_threshold_cents = v_threshold WHERE id = v_wallet;
    END IF;

    -- Set-valued capability keys: approver_ids → approve_spend, contributor_ids → contribute_funds.
    FOREACH v_key IN ARRAY ARRAY['approver_ids', 'contributor_ids'] LOOP
        CONTINUE WHEN NOT (p_patch ? v_key);
        v_cap := CASE v_key WHEN 'approver_ids' THEN 'approve_spend' ELSE 'contribute_funds' END::org.workspace_capability;
        SELECT COALESCE(array_agg(x::uuid), '{}') INTO v_ids FROM jsonb_array_elements_text(p_patch->v_key) x;
        FOR r IN
            SELECT m.id, m.user_id, org.fn_preset_rank(m.role) AS rank
              FROM org.business_members m WHERE m.business_id = p_business_id AND m.status = 'active'
        LOOP
            -- The owner (who holds everything) and the caller (who cannot edit themselves) are fixed
            -- points of the set, not members of it: the list names everybody ELSE.
            CONTINUE WHEN r.user_id = v_owner OR r.user_id = v_uid;
            v_want := r.id = ANY (v_ids);
            v_has := v_cap = ANY (org.fn_member_capabilities('business', p_business_id, r.user_id));
            CONTINUE WHEN v_want = v_has;
            IF r.rank >= v_actor_rank THEN
                RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = replace(v_key, '_ids', 'Ids') || ': you cannot change that for this member';
            END IF;
            IF v_want AND NOT (v_cap = ANY (v_actor)) THEN
                RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = replace(v_key, '_ids', 'Ids') || ': you cannot grant a permission you do not hold';
            END IF;
            PERFORM org.fn_set_member_capability('business', r.id, v_cap, v_want);
        END LOOP;
    END LOOP;

    IF p_patch ? 'limits' THEN
        IF jsonb_typeof(p_patch->'limits') <> 'array' THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: expected a list';
        END IF;
        FOR l IN SELECT * FROM jsonb_array_elements(p_patch->'limits') LOOP
            SELECT m.id, m.user_id, org.fn_preset_rank(m.role) AS rank INTO r
              FROM org.business_members m
             WHERE m.id = NULLIF(l->>'member_id', '')::uuid AND m.business_id = p_business_id AND m.status = 'active';
            IF r.id IS NULL THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: every limit must belong to an active member';
            END IF;
            IF r.user_id = v_owner OR r.user_id = v_uid OR r.rank >= v_actor_rank THEN
                RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'limits: you cannot change this member''s limit';
            END IF;
            v_period := CASE WHEN l ? 'period' THEN COALESCE(l->>'period', '') END;
            IF v_period IS NOT NULL AND v_period NOT IN ('weekly', 'monthly', 'total') THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: a period is weekly, monthly or total';
            END IF;
            IF l ? 'can_spend' THEN
                v_want := (l->>'can_spend')::boolean;
                IF v_want AND NOT ('spend_funds' = ANY (v_actor)) THEN
                    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'limits: you cannot grant a permission you do not hold';
                END IF;
                PERFORM org.fn_set_member_capability('business', r.id, 'spend_funds', v_want);
            END IF;
            IF l ? 'limit_minor' OR l ? 'per_transaction_minor' OR v_period IS NOT NULL THEN
                v_limit := NULLIF(l->>'limit_minor', '')::bigint;
                v_per_tx := NULLIF(l->>'per_transaction_minor', '')::bigint;
                IF (v_limit IS NOT NULL AND v_limit < 0) OR (v_per_tx IS NOT NULL AND v_per_tx < 0) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: a limit cannot be negative';
                END IF;
                v_stored_cap := NULL;
                v_stored_period := NULL;
                SELECT sl.cap_cents, sl.period_interval INTO v_stored_cap, v_stored_period
                  FROM finance.spending_limits sl WHERE sl.wallet_id = v_wallet AND sl.member_user_id = r.user_id;
                -- Setting a ceiling is Business Pro's; so is moving the window of a ceiling the row keeps.
                -- Clearing one, or a period on a member with no ceiling, never is.
                IF (l ? 'limit_minor' AND v_limit IS NOT NULL)
                   OR (l ? 'per_transaction_minor' AND v_per_tx IS NOT NULL)
                   OR (v_period IS NOT NULL AND v_period IS DISTINCT FROM COALESCE(v_stored_period, 'monthly')
                       AND CASE WHEN l ? 'limit_minor' THEN v_limit ELSE v_stored_cap END IS NOT NULL) THEN
                    PERFORM finance.fn_assert_business_entitlement(p_business_id, 'pooled_wallet_full'::finance.entitlement_key);
                END IF;
                -- A changed period restarts the window at its next boundary (fn_check_spending_limit's);
                -- what the current window counted carries over, unless that window has already lapsed.
                INSERT INTO finance.spending_limits (wallet_id, member_user_id, cap_cents, per_transaction_cents, period_interval, resets_at)
                VALUES (v_wallet, r.user_id, v_limit, v_per_tx, COALESCE(v_period, 'monthly'),
                        CASE v_period
                            WHEN 'weekly' THEN date_trunc('week', now()) + interval '1 week'
                            WHEN 'monthly' THEN date_trunc('month', now()) + interval '1 month'
                        END)
                ON CONFLICT (wallet_id, member_user_id) DO UPDATE
                    SET cap_cents = CASE WHEN l ? 'limit_minor' THEN EXCLUDED.cap_cents ELSE finance.spending_limits.cap_cents END,
                        per_transaction_cents = CASE WHEN l ? 'per_transaction_minor' THEN EXCLUDED.per_transaction_cents ELSE finance.spending_limits.per_transaction_cents END,
                        period_interval = CASE WHEN v_period IS NOT NULL THEN EXCLUDED.period_interval ELSE finance.spending_limits.period_interval END,
                        spent_cents = CASE
                            WHEN v_period IS NULL OR v_period = finance.spending_limits.period_interval THEN finance.spending_limits.spent_cents
                            WHEN finance.spending_limits.period_interval <> 'total' AND finance.spending_limits.resets_at IS NOT NULL
                                 AND finance.spending_limits.resets_at <= now() THEN 0
                            ELSE finance.spending_limits.spent_cents END,
                        resets_at = CASE
                            WHEN v_period IS NULL OR v_period = finance.spending_limits.period_interval THEN finance.spending_limits.resets_at
                            ELSE EXCLUDED.resets_at END;
            END IF;
        END LOOP;
    END IF;

    PERFORM org.fn_sync_vault_permissions('business', p_business_id, NULL);
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'business.spend_policy_changed', 'org.business_profiles', p_business_id,
            jsonb_build_object('currency', v_currency, 'fields', to_jsonb(ARRAY(SELECT jsonb_object_keys(p_patch)))));
    RETURN jsonb_build_object('business_id', p_business_id, 'currency', v_currency);
END;
$$;

-- The spend envelopes of a business's members on ONE of its wallets, as the Spend module shows them and
-- as finance.fn_check_spending_limit would count them right now: `spent_minor` is 0 once a weekly or
-- monthly period has rolled (resets_at passed), `remaining_minor` is what is left of the cap (never
-- below 0; NULL with no cap), `used_fraction` the share of the cap consumed (0..1; 0 with no cap).
-- A member with no spending_limits row has no ceilings. `can_spend` is their effective `spend_funds`.
--
-- Narrowed to what the CALLER may read, exactly as the spending_limits SELECT policy narrows it (BB6):
-- their own envelope, and everybody's only when they read the wallet's envelopes
-- (finance.fn_reads_wallet_envelopes). With no wallet in that currency yet there are no stored rows,
-- and the same people — `manage_finances` or `approve_spend` holders — see every member's defaults.
--
-- `p_patch` is a finance.save_spend_policy patch (or NULL): its `limits` entries replace what they name
-- — `can_spend`, `limit_minor`, `per_transaction_minor`, `period`, each only when present — so a draft
-- is priced against the period's real spend (a draft period carries that spend over, as the save
-- does). Read by org.get_workspace_detail and finance.preview_spend_envelope,
-- so the console and the draft preview cannot disagree. Internal.
CREATE OR REPLACE FUNCTION finance.fn_business_envelopes(p_business uuid, p_wallet uuid, p_patch jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_reads_all boolean;
BEGIN
    v_reads_all := CASE WHEN p_wallet IS NOT NULL THEN finance.fn_reads_wallet_envelopes(p_wallet)
        ELSE org.fn_member_can('business', p_business, 'manage_finances')
          OR org.fn_member_can('business', p_business, 'approve_spend') END;
    RETURN (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'member_id', e.member_id,
            'user_id', e.user_id,
            'can_spend', e.can_spend,
            'limit_minor', e.cap,
            'per_transaction_minor', e.per_tx,
            'period', e.period,
            'spent_minor', e.spent,
            'remaining_minor', CASE WHEN e.cap IS NULL THEN NULL ELSE GREATEST(e.cap - e.spent, 0) END,
            'used_fraction', CASE WHEN e.cap IS NULL OR e.cap <= 0 THEN 0
                ELSE LEAST(1, round(e.spent::numeric / e.cap, 4)) END
        ) ORDER BY e.rank DESC, e.joined_at), '[]'::jsonb)
        FROM (
            SELECT m.id AS member_id, m.user_id, org.fn_preset_rank(m.role) AS rank, m.joined_at,
                   CASE WHEN p.l ? 'can_spend' THEN (p.l->>'can_spend')::boolean
                        ELSE 'spend_funds' = ANY (org.fn_member_capabilities('business', p_business, m.user_id)) END
                       AS can_spend,
                   CASE WHEN p.l ? 'limit_minor' THEN NULLIF(p.l->>'limit_minor', '')::bigint ELSE sl.cap_cents END AS cap,
                   CASE WHEN p.l ? 'per_transaction_minor' THEN NULLIF(p.l->>'per_transaction_minor', '')::bigint
                        ELSE sl.per_transaction_cents END AS per_tx,
                   CASE WHEN p.l->>'period' IN ('weekly', 'monthly', 'total') THEN p.l->>'period'
                        ELSE COALESCE(sl.period_interval, 'monthly') END AS period,
                   -- A draft period carries the window's spend over, as the save does.
                   CASE WHEN sl.id IS NULL THEN 0
                        WHEN sl.period_interval <> 'total' AND sl.resets_at IS NOT NULL AND sl.resets_at <= now() THEN 0
                        ELSE sl.spent_cents END AS spent
              FROM org.business_members m
              LEFT JOIN finance.spending_limits sl ON sl.wallet_id = p_wallet AND sl.member_user_id = m.user_id
              LEFT JOIN LATERAL (
                  SELECT x.l FROM jsonb_array_elements(
                      CASE WHEN jsonb_typeof(p_patch->'limits') = 'array' THEN p_patch->'limits' ELSE '[]'::jsonb END
                  ) x(l)
                   WHERE x.l->>'member_id' = m.id::text
                   LIMIT 1
              ) p ON true
             WHERE m.business_id = p_business AND m.status = 'active'
               AND (m.user_id = v_uid OR v_reads_all)
        ) e
    );
END;
$$;

COMMENT ON FUNCTION finance.fn_business_envelopes(uuid, uuid, jsonb) IS
'Every member''s spend envelope on one business wallet — can_spend, limit_minor, per_transaction_minor,
period, spent_minor (0 once the period rolled), remaining_minor, used_fraction — narrowed to the caller''s
own unless they read the wallet''s envelopes; a save_spend_policy patch''s limits applied on top. Read
by org.get_workspace_detail and finance.preview_spend_envelope. Internal.';

-- The envelopes a DRAFT spend policy would produce, so the editor never renders a draft ceiling
-- against the stored figures it is about to replace (BUSINESSES_AUDIT BD2). Same patch, same authority
-- (`manage_finances`) and the same validation of its limits as finance.save_spend_policy; writes
-- nothing — the wallet is looked up, never created (a currency with no wallet yet has spent nothing).
-- The rank rules (never your own row, the owner's, or someone you do not outrank) are the save's to
-- refuse: a preview only prices the draft.
CREATE OR REPLACE FUNCTION finance.preview_spend_envelope(p_business_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_currency text;
    v_exists boolean;
    v_wallet uuid;
    l jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'patch: expected an object';
    END IF;
    SELECT true, upper(COALESCE(NULLIF(p_patch->>'currency', ''), b.default_currency, 'USD'))
      INTO v_exists, v_currency
      FROM org.business_profiles b WHERE b.id = p_business_id;
    IF v_exists IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'workspace: not found';
    END IF;
    IF NOT org.fn_member_can('business', p_business_id, 'manage_finances') THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'policy: you cannot change this business''s spend policy';
    END IF;
    IF p_patch ? 'limits' THEN
        IF jsonb_typeof(p_patch->'limits') <> 'array' THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: expected a list';
        END IF;
        FOR l IN SELECT * FROM jsonb_array_elements(p_patch->'limits') LOOP
            IF NOT EXISTS (SELECT 1 FROM org.business_members m
                            WHERE m.id::text = l->>'member_id' AND m.business_id = p_business_id AND m.status = 'active') THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: every limit must belong to an active member';
            END IF;
            IF COALESCE(NULLIF(l->>'limit_minor', '')::bigint, 0) < 0
               OR COALESCE(NULLIF(l->>'per_transaction_minor', '')::bigint, 0) < 0 THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: a limit cannot be negative';
            END IF;
            IF l ? 'period' AND COALESCE(l->>'period', '') NOT IN ('weekly', 'monthly', 'total') THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'limits: a period is weekly, monthly or total';
            END IF;
        END LOOP;
    END IF;
    SELECT w.id INTO v_wallet FROM finance.wallets w
     WHERE w.owner_type = 'business' AND w.owner_id = p_business_id AND upper(w.currency) = v_currency;
    RETURN jsonb_build_object(
        'currency', v_currency,
        'limits', finance.fn_business_envelopes(p_business_id, v_wallet, p_patch)
    );
END;
$$;

COMMENT ON FUNCTION finance.preview_spend_envelope(uuid, jsonb) IS
'Read-only: the {currency, limits} a finance.save_spend_policy patch would produce (manage_finances; the
same limit validation), priced against the period''s real spend by finance.fn_business_envelopes. Backs
POST /api/workspace/spend/preview.';

-- Ask for approval of a spend the caller's envelope does not cover. Replaces the client INSERT policy
-- that let any member who could SEE a wallet file a request in any currency with any expiry: the
-- requester must hold `spend` on the wallet, the request must genuinely need approval (the SQL twin of
-- @projective/types/workspace `evaluateSpend` — over the per-transaction ceiling, over the remaining
-- cap, or at/above the threshold), and the currency and expiry are the server's. A request binds to
-- the one thing it approves (BUSINESSES_AUDIT §4.3): the ref is required, must name a row of the
-- wallet's business, and holds at most one open request — a pending one past its expiry is closed
-- first. Business wallets only: a team never holds `approve_spend` for anyone to decide with (BF44).
-- An active business's only (55000 business_not_active), since a draft or archived one spends nothing.
-- The expiry (7 days from filing) bounds the whole request — deciding and spending.
CREATE OR REPLACE FUNCTION finance.request_spend_approval(
    p_wallet uuid, p_amount bigint, p_reason text, p_ref_table text, p_ref_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_w finance.wallets;
    v_lim finance.spending_limits;
    v_reason text := btrim(COALESCE(p_reason, ''));
    v_needs boolean := false;
    v_threshold bigint;
    v_ref_ok boolean;
    v_id uuid;
    v_approver uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    SELECT * INTO v_w FROM finance.wallets WHERE id = p_wallet;
    IF NOT FOUND OR v_w.owner_type <> 'business' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'wallet: not found';
    END IF;
    IF NOT finance.fn_has_vault_capability(p_wallet, v_uid, 'spend'::finance.vault_capability) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'spend: you do not have permission to spend from this account';
    END IF;
    PERFORM org.fn_assert_business_active(v_w.owner_id);
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'amountMinor: enter an amount';
    END IF;
    IF length(v_reason) < 1 OR length(v_reason) > 400 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'reason: say what it is for, in up to 400 characters';
    END IF;
    IF p_ref_table IS NULL OR p_ref_id IS NULL
       OR p_ref_table NOT IN ('baskets', 'tickets', 'project_stages', 'revisions', 'invoices', 'transfers') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'refTable: say what the spend is for';
    END IF;

    -- The ref must be something this business could pay for from this wallet.
    v_ref_ok := CASE p_ref_table
        WHEN 'baskets' THEN EXISTS (
            SELECT 1 FROM finance.baskets b
             WHERE b.id = p_ref_id AND b.owner_type = 'business' AND b.owner_id = v_w.owner_id)
        WHEN 'tickets' THEN EXISTS (
            SELECT 1 FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
             WHERE t.id = p_ref_id AND p.client_business_id = v_w.owner_id)
        WHEN 'project_stages' THEN EXISTS (
            SELECT 1 FROM projects.project_stages ps JOIN projects.projects p ON p.id = ps.project_id
             WHERE ps.id = p_ref_id AND p.client_business_id = v_w.owner_id)
        WHEN 'revisions' THEN EXISTS (
            SELECT 1 FROM projects.stage_revision_requests rv
              JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
              JOIN projects.projects p ON p.id = ps.project_id
             WHERE rv.id = p_ref_id AND p.client_business_id = v_w.owner_id)
        WHEN 'invoices' THEN EXISTS (
            SELECT 1 FROM finance.invoices i WHERE i.id = p_ref_id AND i.issue_to_business_id = v_w.owner_id)
        WHEN 'transfers' THEN EXISTS (
            SELECT 1 FROM finance.wallets d WHERE d.id = p_ref_id AND d.id <> p_wallet)
        ELSE false
    END;
    IF NOT v_ref_ok THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'refId: that is not something this account pays for';
    END IF;

    SELECT * INTO v_lim FROM finance.spending_limits WHERE wallet_id = p_wallet AND member_user_id = v_uid;
    IF FOUND THEN
        v_needs := (v_lim.per_transaction_cents IS NOT NULL AND p_amount > v_lim.per_transaction_cents)
                OR (v_lim.cap_cents IS NOT NULL AND p_amount > v_lim.cap_cents - CASE
                        WHEN v_lim.period_interval <> 'total' AND v_lim.resets_at IS NOT NULL AND v_lim.resets_at <= now() THEN 0
                        ELSE v_lim.spent_cents END);
    END IF;
    v_threshold := finance.fn_business_threshold(p_wallet);
    v_needs := v_needs OR (v_threshold > 0 AND p_amount >= v_threshold);
    IF NOT v_needs THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'amountMinor: this spend is within your limits and needs no approval';
    END IF;

    UPDATE finance.spend_approvals
       SET status = 'expired'::finance.approval_status
     WHERE wallet_id = p_wallet AND ref_table = p_ref_table AND ref_id = p_ref_id
       AND status = 'pending'::finance.approval_status AND expires_at <= now();
    IF EXISTS (
        SELECT 1 FROM finance.spend_approvals
         WHERE wallet_id = p_wallet AND ref_table = p_ref_table AND ref_id = p_ref_id
           AND status = 'pending'::finance.approval_status
    ) THEN
        RAISE EXCEPTION USING ERRCODE = 'PC409', MESSAGE = 'refId: a request for this is already waiting for approval';
    END IF;

    BEGIN
        INSERT INTO finance.spend_approvals (wallet_id, requested_by, amount_cents, currency, reason, ref_table, ref_id, status, expires_at)
        VALUES (p_wallet, v_uid, p_amount, v_w.currency, v_reason, p_ref_table, p_ref_id, 'pending', now() + interval '7 days')
        RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION USING ERRCODE = 'PC409', MESSAGE = 'refId: a request for this is already waiting for approval';
    END;

    FOR v_approver IN
        SELECT vp.member_user_id FROM finance.vault_permissions vp
         WHERE vp.wallet_id = p_wallet AND vp.member_user_id <> v_uid
           AND ('approve_spend'::finance.vault_capability = ANY (vp.capabilities)
                OR 'manage_members'::finance.vault_capability = ANY (vp.capabilities))
    LOOP
        PERFORM comms.fn_notify(
            v_approver, 'spend_approval.requested', 'A spend needs your approval', left(v_reason, 200),
            'spend_approvals', v_id, '{}'::jsonb, v_uid, v_w.owner_type, v_w.owner_id
        );
    END LOOP;
    RETURN jsonb_build_object('id', v_id, 'status', 'pending');
END;
$$;

-- Take back one's own spend request while it waits (BU2, Decision #246). Only the member who filed it,
-- only while it is pending: it becomes `withdrawn` — terminal, `decided_at` stamped as the moment it
-- left pending, no approver — so it is never decided or redeemed, and its ref holds no open request any
-- more (the checkout offers Request approval again). A request already past its expiry is marked
-- `expired` instead, exactly as a decision would mark it. No money moves, and the approvers' earlier
-- "a spend needs your approval" notifications are left as they are.
CREATE OR REPLACE FUNCTION finance.withdraw_spend_approval(p_approval uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_row finance.spend_approvals;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    SELECT * INTO v_row FROM finance.spend_approvals WHERE id = p_approval FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'PB404', MESSAGE = 'request: not found';
    END IF;
    IF v_row.requested_by <> v_uid THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'request: only the member who asked can withdraw it';
    END IF;
    IF v_row.status = 'withdrawn'::finance.approval_status THEN
        RAISE EXCEPTION USING ERRCODE = 'PC409', MESSAGE = 'request: it has already been withdrawn';
    END IF;
    IF v_row.status <> 'pending'::finance.approval_status THEN
        RAISE EXCEPTION USING ERRCODE = 'PC409', MESSAGE = 'request: it has already been decided';
    END IF;
    IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= now() THEN
        UPDATE finance.spend_approvals SET status = 'expired'::finance.approval_status WHERE id = v_row.id;
        RETURN jsonb_build_object('id', v_row.id, 'status', 'expired');
    END IF;
    UPDATE finance.spend_approvals
       SET status = 'withdrawn'::finance.approval_status, decided_at = now()
     WHERE id = v_row.id;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'business.spend_request_withdrawn', 'finance.spend_approvals', v_row.id,
            jsonb_build_object('wallet_id', v_row.wallet_id, 'ref_table', v_row.ref_table,
                               'ref_id', v_row.ref_id, 'amount_minor', v_row.amount_cents));
    RETURN jsonb_build_object('id', v_row.id, 'status', 'withdrawn');
END;
$$;

COMMENT ON FUNCTION finance.withdraw_spend_approval(uuid) IS
'The requester takes back their own pending spend request: status withdrawn, decided_at stamped, no
approver (a lapsed one is marked expired instead). Audited; moves no money. Refusals: 42501 sign in /
not the requester · PB404 not found · PC409 already withdrawn or decided.';

-- The expiry sweep (FINANCE_AUDIT A16; the scheduler's `finance-expire-spend-approvals`, hourly, which
-- 00005060 registers by this name): every `pending` request past its `expires_at` becomes `expired`, so
-- a stale request stops waiting on an approver and stops blocking a new one for the same ref. A lapse
-- names no approver and stamps nothing (00000017), exactly as the doors that met an expired request one
-- at a time already wrote it. Batches of `p_limit`; a row a decision holds is skipped and left for the
-- next run. Moves no money. Returns how many expired. Service role and scheduler only.
CREATE OR REPLACE FUNCTION finance.fn_expire_spend_approvals(p_limit integer DEFAULT 5000)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_count integer;
BEGIN
    WITH due AS (
        SELECT a.id
          FROM finance.spend_approvals a
         WHERE a.status = 'pending'::finance.approval_status
           AND a.expires_at IS NOT NULL AND a.expires_at <= pg_catalog.now()
         ORDER BY a.expires_at
         LIMIT GREATEST(COALESCE(p_limit, 5000), 1)
           FOR UPDATE SKIP LOCKED
    )
    UPDATE finance.spend_approvals a
       SET status = 'expired'::finance.approval_status
      FROM due
     WHERE a.id = due.id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- What a spend request is for, as the Spend module names it (BU2, Decision #246): the row its ref points
-- at, read here so the console's one read answers it. `opens` is whether the CALLER may open that thing —
-- a project by the same predicates as the projects SELECT policies, a basket by its owner's visibility, an
-- invoice by the billing right — so a screen links only what lands. Keys by ref table:
--   baskets         title (the basket's name), item (its first live line), items (live lines)
--   tickets         title, project_title, project_slug, ticket_slug
--   project_stages  title (the stage), project_title, project_slug, stage_slug
--   revisions       title (the round's ticket), stage_title, project_title, project_slug, stage_slug,
--                   ticket_slug
--   invoices        invoice_type, period_start, due_at, stage_title
--   transfers       owner_type (the destination wallet's)
-- `{}` when the row is gone. Internal: called by org.get_workspace_detail for requests the caller may read.
CREATE OR REPLACE FUNCTION finance.fn_spend_ref(p_ref_table text, p_ref_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v jsonb;
BEGIN
    IF p_ref_table = 'baskets' THEN
        SELECT jsonb_build_object(
                   'title', b.name,
                   'item', (SELECT bi.title FROM finance.basket_items bi
                             WHERE bi.basket_id = b.id AND bi.removed_at IS NULL AND bi.purchased_at IS NULL
                             ORDER BY bi.position, bi.created_at LIMIT 1),
                   'items', (SELECT count(*) FROM finance.basket_items bi
                              WHERE bi.basket_id = b.id AND bi.removed_at IS NULL AND bi.purchased_at IS NULL),
                   'opens', finance.fn_owner_visible(b.owner_type, b.owner_id))
          INTO v FROM finance.baskets b WHERE b.id = p_ref_id;
    ELSIF p_ref_table = 'tickets' THEN
        SELECT jsonb_build_object(
                   'title', t.title, 'project_title', p.title, 'project_slug', p.slug, 'ticket_slug', t.slug,
                   'opens', projects.can_review_project(p.id) OR projects.has_project_access(p.id))
          INTO v FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id WHERE t.id = p_ref_id;
    ELSIF p_ref_table = 'project_stages' THEN
        SELECT jsonb_build_object(
                   'title', ps.name, 'project_title', p.title, 'project_slug', p.slug, 'stage_slug', ps.slug,
                   'opens', projects.can_review_project(p.id) OR projects.has_project_access(p.id))
          INTO v FROM projects.project_stages ps JOIN projects.projects p ON p.id = ps.project_id WHERE ps.id = p_ref_id;
    ELSIF p_ref_table = 'revisions' THEN
        SELECT jsonb_build_object(
                   'title', t.title, 'stage_title', ps.name, 'project_title', p.title, 'project_slug', p.slug,
                   'stage_slug', ps.slug, 'ticket_slug', t.slug,
                   'opens', projects.can_review_project(p.id) OR projects.has_project_access(p.id))
          INTO v
          FROM projects.stage_revision_requests rv
          JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
          JOIN projects.projects p ON p.id = ps.project_id
          JOIN projects.tickets t ON t.id = rv.ticket_id
         WHERE rv.id = p_ref_id;
    ELSIF p_ref_table = 'invoices' THEN
        SELECT jsonb_build_object(
                   'invoice_type', i.invoice_type, 'period_start', i.billing_period_start, 'due_at', i.due_date,
                   'stage_title', ps.name,
                   'opens', org.fn_member_can('business', i.issue_to_business_id, 'manage_billing'))
          INTO v FROM finance.invoices i LEFT JOIN projects.project_stages ps ON ps.id = i.project_stage_id
         WHERE i.id = p_ref_id;
    ELSIF p_ref_table = 'transfers' THEN
        SELECT jsonb_build_object('owner_type', w.owner_type, 'opens', true)
          INTO v FROM finance.wallets w WHERE w.id = p_ref_id;
    END IF;
    RETURN COALESCE(v, '{}'::jsonb);
END;
$$;

COMMENT ON FUNCTION finance.fn_spend_ref(text, uuid) IS
'What a spend request''s ref names (a basket, ticket, stage, revision round, invoice or transfer) and
whether the caller may open it. {} when the row is gone. Read by org.get_workspace_detail. Internal.';
-- #endregion

-- #region 14. The wallet ledger read — keyset pages and calendar buckets (Decision #150, 2026-10-06)
-- The `/wallet/transactions` ledger, the `/wallet/analytics` cash flow and every figure the wallet folds
-- from its ledger (lifetime earned or spent, a month's spend and statement facts, the first earning,
-- what each project moved) read through these functions instead of pulling the most recent thousand
-- lines into the web server and paging or summing them there (audit D-03, O·WP11). Every one but
-- finance.ledger_income_sources (a definer, which says why) is SECURITY INVOKER: `finance.transactions`
-- answers only for wallets the caller may view (`fn_can_view_wallet`), so a wallet id the caller cannot
-- see contributes nothing rather than an error, and every joined read below answers under the joined
-- table's own policy — a search can only ever match a name the caller could already read.

-- One page of a set of wallets' ledger, newest first, strictly older than the keyset position
-- `(p_after_at, p_after_id)` — the last line of the previous page. Keyset rather than offset: a line
-- written while the reader scrolls cannot move a page boundary, so nothing repeats or goes missing.
--
-- Filters (all optional, all ANDed, and all applied BEFORE the keyset LIMIT, so a filtered page is full
-- while more matching lines exist — audit D-20, O·WP11): direction; a set of `reason` codes (the
-- line-family selector, mapped from families to codes by the application — `LEDGER_KIND_REASONS`); a
-- line category, as the reason codes it covers in each direction (`p_credit_reasons` for credits,
-- `p_debit_reasons` for debits: when either is given, a line passes only if its own direction's list
-- names its reason, and a NULL list admits none of its direction — a category is the application's
-- reading of a reason, and some codes read differently by direction); a fund state; a project, by its
-- slug, which an escrow line names through its escrow's stage (read under the escrow's, stage's and
-- project's own policies, as the page's project facts are); a half-open date range `[p_from, p_to)`;
-- and a text search. The search matches, case-insensitively and as a literal
-- substring (`%`, `_` and `\` in it are escaped), the project title or stage name an escrow line paid
-- for, either party of that escrow (a person's name or handle other than the caller, a team, or a
-- business's public face through `finance.get_purchase_owner`), an order's reference or line title —
-- plus two sets the application resolves from words the database cannot see: the reason codes whose
-- LABELS match (`p_search_reasons`, "escrow release") and the caller's own wallets whose owner name
-- matches (`p_search_wallets`, a transfer to "Atlas Labs"). Returns up to p_limit rows (1–201; the
-- application asks for one more than it shows, to learn whether another page exists).
CREATE OR REPLACE FUNCTION finance.list_ledger(
    p_wallet_ids uuid[],
    p_limit integer DEFAULT 41,
    p_after_at timestamptz DEFAULT NULL,
    p_after_id uuid DEFAULT NULL,
    p_direction text DEFAULT NULL,
    p_reasons text[] DEFAULT NULL,
    p_from timestamptz DEFAULT NULL,
    p_to timestamptz DEFAULT NULL,
    p_search text DEFAULT NULL,
    p_search_reasons text[] DEFAULT NULL,
    p_search_wallets uuid[] DEFAULT NULL,
    p_fund_state text DEFAULT NULL,
    p_credit_reasons text[] DEFAULT NULL,
    p_debit_reasons text[] DEFAULT NULL,
    p_project text DEFAULT NULL
)
RETURNS SETOF finance.transactions
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT t.*
    FROM finance.transactions t
    CROSS JOIN LATERAL (
        SELECT CASE
            WHEN pg_catalog.btrim(COALESCE(p_search, '')) = '' THEN NULL
            ELSE '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
                pg_catalog.btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        END AS pattern
    ) q
    WHERE t.wallet_id = ANY (p_wallet_ids)
      AND (p_direction IS NULL OR t.direction = p_direction)
      AND (p_reasons IS NULL OR t.reason = ANY (p_reasons))
      AND (p_from IS NULL OR t.created_at >= p_from)
      AND (p_to IS NULL OR t.created_at < p_to)
      AND (p_fund_state IS NULL OR t.fund_state::text = p_fund_state)
      AND (
          (p_credit_reasons IS NULL AND p_debit_reasons IS NULL)
          OR (t.direction = 'credit' AND t.reason = ANY (COALESCE(p_credit_reasons, '{}'::text[])))
          OR (t.direction = 'debit' AND t.reason = ANY (COALESCE(p_debit_reasons, '{}'::text[])))
      )
      AND (p_project IS NULL OR (t.ref_table = 'escrows' AND EXISTS (
          SELECT 1
          FROM finance.escrows e
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          JOIN projects.projects p ON p.id = s.project_id
          WHERE e.id = t.ref_id AND p.slug = p_project
      )))
      AND (
          p_after_at IS NULL
          OR t.created_at < p_after_at
          OR (t.created_at = p_after_at AND p_after_id IS NOT NULL AND t.id < p_after_id)
      )
      AND (
          q.pattern IS NULL
          OR t.reason = ANY (COALESCE(p_search_reasons, '{}'::text[]))
          OR (t.ref_table = 'wallets' AND t.ref_id = ANY (COALESCE(p_search_wallets, '{}'::uuid[])))
          OR (t.ref_table = 'escrows' AND EXISTS (
              SELECT 1
              FROM finance.escrows e
              LEFT JOIN projects.project_stages s ON s.id = e.project_stage_id
              LEFT JOIN projects.projects p ON p.id = s.project_id
              WHERE e.id = t.ref_id
                AND (
                    p.title ILIKE q.pattern
                    OR s.name ILIKE q.pattern
                    OR EXISTS (
                        SELECT 1 FROM org.users_public u
                        WHERE u.user_id IN (e.payer_user_id, CASE WHEN e.payee_type = 'freelancer' THEN e.payee_id END)
                          AND u.user_id IS DISTINCT FROM auth.uid()
                          AND (u.username ILIKE q.pattern
                               OR pg_catalog.concat_ws(' ', u.first_name, u.last_name) ILIKE q.pattern)
                    )
                    OR (e.payee_type = 'team' AND EXISTS (
                        SELECT 1 FROM org.teams tm WHERE tm.id = e.payee_id AND tm.name ILIKE q.pattern
                    ))
                    OR (e.payer_business_id IS NOT NULL
                        AND (finance.get_purchase_owner('business', e.payer_business_id) ->> 'name') ILIKE q.pattern)
                )
          ))
          OR (t.ref_table = 'orders' AND EXISTS (
              SELECT 1 FROM finance.orders o WHERE o.id = t.ref_id AND o.reference ILIKE q.pattern
          ))
          OR (t.ref_table = 'order_lines' AND EXISTS (
              SELECT 1
              FROM finance.order_lines ol
              JOIN finance.orders o ON o.id = ol.order_id
              WHERE ol.id = t.ref_id AND (ol.title ILIKE q.pattern OR o.reference ILIKE q.pattern)
          ))
      )
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 41), 1), 201);
$$;

COMMENT ON FUNCTION finance.list_ledger(uuid[], integer, timestamptz, uuid, text, text[], timestamptz, timestamptz, text, text[], uuid[], text, text[], text[], text) IS
'One keyset page of a set of wallets'' ledger as the CALLER may read it: newest first, strictly older
than (p_after_at, p_after_id), filtered before the LIMIT by direction, reason codes, a category''s
reason codes per direction, fund state, project slug, a half-open date range and a literal-substring
search over what the caller may read about each line. SECURITY INVOKER.';

-- Money in and out of a set of wallets, summed per CALENDAR bucket in the viewer's time zone:
-- `date_trunc(grain, created_at AT TIME ZONE tz)`, so a "5 Oct" bar holds exactly the movements of the
-- reader's own 5 October rather than a UTC day or an arbitrary 24-hour slice ending now. Grouped by
-- currency (the application converts each origin currency once), direction and reason (the application
-- folds reasons into line families), with the line count. `p_grain` is `day` · `week` (ISO, Monday) ·
-- `month`; anything else is `day`. `p_tz` must be an IANA zone name — the application validates it and
-- falls back to UTC, and an unknown name is an error here rather than a silent UTC.
CREATE OR REPLACE FUNCTION finance.ledger_flow(
    p_wallet_ids uuid[],
    p_from timestamptz DEFAULT NULL,
    p_to timestamptz DEFAULT NULL,
    p_tz text DEFAULT 'UTC',
    p_grain text DEFAULT 'day'
)
RETURNS TABLE (
    bucket date,
    currency text,
    direction text,
    reason text,
    total_cents bigint,
    line_count integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT
        pg_catalog.date_trunc(g.grain, t.created_at AT TIME ZONE g.tz)::date AS bucket,
        t.currency::text,
        t.direction,
        t.reason,
        pg_catalog.sum(t.amount_cents)::bigint AS total_cents,
        pg_catalog.count(*)::integer AS line_count
    FROM finance.transactions t
    CROSS JOIN LATERAL (
        SELECT
            CASE WHEN p_grain IN ('day', 'week', 'month') THEN p_grain ELSE 'day' END AS grain,
            COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'UTC') AS tz
    ) g
    WHERE t.wallet_id = ANY (p_wallet_ids)
      AND (p_from IS NULL OR t.created_at >= p_from)
      AND (p_to IS NULL OR t.created_at < p_to)
    GROUP BY 1, 2, 3, 4
    ORDER BY 1, 2, 3, 4;
$$;

COMMENT ON FUNCTION finance.ledger_flow(uuid[], timestamptz, timestamptz, text, text) IS
'A set of wallets'' ledger summed per calendar bucket (day · ISO week · month) in the viewer''s time
zone, per currency, direction and reason, as the CALLER may read it. SECURITY INVOKER.';

-- The oldest movement of a set of wallets the caller may read — where an "all time" window starts.
CREATE OR REPLACE FUNCTION finance.ledger_first_at(p_wallet_ids uuid[])
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT pg_catalog.min(t.created_at) FROM finance.transactions t WHERE t.wallet_id = ANY (p_wallet_ids);
$$;

COMMENT ON FUNCTION finance.ledger_first_at(uuid[]) IS
'The earliest created_at among the given wallets'' ledger lines the caller may read; NULL when none.
SECURITY INVOKER.';

-- A set of wallets' ledger summed over a half-open window `[p_from, p_to)` (either end open when NULL),
-- per currency, direction and reason, with the line count and the earliest line's instant. Every figure
-- the wallet once folded from its newest thousand lines reads here instead (audit D-03, Decision #341
-- ruling E1 Q13): the lifetime a seller earned or a buyer spent, a month's spend, the accruing
-- statement's money in, out and fees, and the first earning that gates the Income Smoother. The
-- application reads each reason's category (`reasonMeta`) and converts each origin currency once.
CREATE OR REPLACE FUNCTION finance.ledger_totals(
    p_wallet_ids uuid[],
    p_from timestamptz DEFAULT NULL,
    p_to timestamptz DEFAULT NULL
)
RETURNS TABLE (
    currency text,
    direction text,
    reason text,
    total_cents bigint,
    line_count integer,
    first_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT
        t.currency::text,
        t.direction,
        t.reason,
        pg_catalog.sum(t.amount_cents)::bigint,
        pg_catalog.count(*)::integer,
        pg_catalog.min(t.created_at)
    FROM finance.transactions t
    WHERE t.wallet_id = ANY (p_wallet_ids)
      AND (p_from IS NULL OR t.created_at >= p_from)
      AND (p_to IS NULL OR t.created_at < p_to)
    GROUP BY 1, 2, 3
    ORDER BY 1, 2, 3;
$$;

COMMENT ON FUNCTION finance.ledger_totals(uuid[], timestamptz, timestamptz) IS
'A set of wallets'' ledger summed over [p_from, p_to) per currency, direction and reason, with the line
count and the earliest instant, as the CALLER may read it. SECURITY INVOKER. O·WP11.';

-- What each project moved through a set of wallets from local midnight of `p_first_day` in `p_tz` (from
-- the first line when NULL): every escrow-backed line, attributed through its escrow's stage to its
-- project, summed per project, origin currency and reason, credits and debits alike (Analytics'
-- "Moved", audit D-03). An escrow, stage or project the caller may not read attributes nothing, as the
-- ledger page's project facts read them. `p_tz` is an IANA zone, as finance.ledger_flow takes it.
CREATE OR REPLACE FUNCTION finance.ledger_project_flow(
    p_wallet_ids uuid[],
    p_first_day date,
    p_tz text DEFAULT 'UTC'
)
RETURNS TABLE (
    project_slug text,
    project_title text,
    currency text,
    reason text,
    total_cents bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH g AS (
        SELECT p_first_day::timestamp AT TIME ZONE COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'UTC') AS since
    )
    SELECT
        p.slug,
        p.title,
        t.currency::text,
        t.reason,
        pg_catalog.sum(t.amount_cents)::bigint
    FROM finance.transactions t
    CROSS JOIN g
    JOIN finance.escrows e ON e.id = t.ref_id
    JOIN projects.project_stages s ON s.id = e.project_stage_id
    JOIN projects.projects p ON p.id = s.project_id
    WHERE t.wallet_id = ANY (p_wallet_ids)
      AND t.ref_table = 'escrows'
      AND (g.since IS NULL OR t.created_at >= g.since)
    GROUP BY p.id, p.slug, p.title, t.currency, t.reason
    ORDER BY p.slug, 3, 4;
$$;

COMMENT ON FUNCTION finance.ledger_project_flow(uuid[], date, text) IS
'What each project moved through a set of wallets since local midnight of p_first_day in p_tz: escrow
lines summed per project, origin currency and reason, as the CALLER may read the lines, escrows, stages
and projects. SECURITY INVOKER. O·WP11.';

-- Where a set of wallets' EARNED money came from, per origin currency, from a calendar day in the
-- viewer's zone to now (Decision #680: the Analytics tab's revenue mix). Earned is a credit under a
-- reason finance.fn_is_income_reason names — the fn_seller_tax_report family, so money that has cleared
-- its pending window, net of the fee or commission withheld before it was credited. Each line is
-- classed by what it was paid for, as the record says it and never apportioned: a product sale or
-- royalty is `digital_products`; an escrow's release is `services` when its project was bought from a
-- listing (`projects.source_blueprint_id`, the engagement's `service` kind) and `staged_projects` when it
-- was not, except a host's paid-call rail (`session_kind = 'consultation'`), which is `other`; a line
-- whose escrow, stage or project cannot be found is `other`. Definer because a wallet's viewer may not
-- read every project its income came from (a team member's split): a wallet the caller may not view
-- (finance.fn_can_view_wallet, the ledger's own SELECT policy) contributes nothing, and only the class
-- and the sum leave. `p_tz` is an IANA zone, as finance.ledger_flow takes it.
CREATE OR REPLACE FUNCTION finance.ledger_income_sources(
    p_wallet_ids uuid[],
    p_first_day date,
    p_tz text DEFAULT 'UTC'
)
RETURNS TABLE (source text, currency text, total_cents bigint, line_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH g AS (
        SELECT p_first_day::timestamp AT TIME ZONE COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'UTC') AS since
    ),
    w AS (
        SELECT DISTINCT x.id
          FROM pg_catalog.unnest(p_wallet_ids) AS x (id)
         WHERE finance.fn_can_view_wallet (x.id)
    )
    SELECT
        CASE
            WHEN t.reason IN ('product_sale', 'product_royalty') THEN 'digital_products'
            WHEN p.id IS NULL THEN 'other'
            WHEN p.session_kind = 'consultation' THEN 'other'
            WHEN p.source_blueprint_id IS NOT NULL THEN 'services'
            ELSE 'staged_projects'
        END,
        t.currency::text,
        pg_catalog.sum(t.amount_cents)::bigint,
        pg_catalog.count(*)::integer
    FROM finance.transactions t
    JOIN w ON w.id = t.wallet_id
    CROSS JOIN g
    LEFT JOIN finance.escrows e ON t.ref_table = 'escrows' AND e.id = t.ref_id
    LEFT JOIN projects.project_stages s ON s.id = e.project_stage_id
    LEFT JOIN projects.projects p ON p.id = s.project_id
    WHERE t.direction = 'credit'
      AND finance.fn_is_income_reason (t.reason)
      AND t.created_at >= g.since
    GROUP BY 1, 2
    ORDER BY 1, 2;
$$;

COMMENT ON FUNCTION finance.ledger_income_sources(uuid[], date, text) IS
'A set of wallets'' earned credits (finance.fn_is_income_reason) since local midnight of p_first_day in
p_tz, per source (staged_projects · services · digital_products · other, as each line''s escrow project
or order records it) and origin currency, for the wallets finance.fn_can_view_wallet admits. SECURITY
DEFINER. Decision #680.';
-- #endregion
