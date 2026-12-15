-- =============================================================================================
-- Probe: HK1. The two dead security tables are gone, and no delete of a parent row silently erases
-- split or seat history (IDENTITY_AND_WORKSPACES_AUDIT IW-M6, K11, IW-L7, IW-M10).
--
--   * Decision #336, ruling Q0.2 (b): `security.refresh_tokens` and `security.turnstile_verifications`
--     no longer exist.
--   * Ruling Q0.2 (c): `finance.contribution_agreements` (team_id, member_user_id),
--     `finance.payout_splits` (escrow_id, member_user_id), `finance.vault_permissions` (wallet_id,
--     member_user_id) and `finance.split_rules` (team_id) are ON DELETE RESTRICT, not CASCADE.
--     `split_rules.finder_user_id` keeps SET NULL: the rule outlives its finder.
--   * Decision #410 (c), ruled yes (#614): `org.enterprise_members.user_id` is ON DELETE RESTRICT from
--     `auth.users`, so deleting a GoTrue identity that holds an enterprise seat is refused.
--
-- Each of the eight FKs is proved twice: its catalog action is `r`, and deleting a parent that holds
-- one child row is refused 23503 by THAT constraint, by name. A parent here is a throwaway row
-- inserted with triggers off (`session_replication_role = replica`), so it has no child but the one
-- the case adds; a control first deletes each bare parent and must succeed, which proves the named
-- constraint, not some other FK, is what refuses. Every case runs in its own subtransaction and is
-- undone whatever happens.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/identity_restrict.sql
--
-- Fixture: one seeded person, one seeded team and one seeded released escrow to copy (deno task
-- db:reset). A clean run prints only PASS notices.
-- =============================================================================================

BEGIN;

CREATE TEMP TABLE hk1_ids (k text PRIMARY KEY, id uuid NOT NULL) ON COMMIT DROP;
CREATE TEMP TABLE hk1_results (label text NOT NULL, ok boolean NOT NULL, detail text NOT NULL) ON COMMIT DROP;

CREATE FUNCTION pg_temp.id(p_k text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM hk1_ids WHERE k = p_k;
$$;

-- Runs each p_setup statement, then p_delete, in a subtransaction that is always undone, and records
-- whether the delete was refused 23503 by p_constraint (or, with p_constraint NULL, whether it
-- deleted its one row).
CREATE FUNCTION pg_temp.attempt(p_label text, p_setup text[], p_delete text, p_constraint text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_rows bigint;
    v_state text;
    v_con text;
    v_msg text;
    v_stmt text;
BEGIN
    BEGIN
        FOREACH v_stmt IN ARRAY coalesce(p_setup, '{}') LOOP
            EXECUTE v_stmt;
        END LOOP;
        EXECUTE p_delete;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        RAISE EXCEPTION USING ERRCODE = 'PH001', MESSAGE = format('deleted %s row(s)', v_rows);
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_con = CONSTRAINT_NAME, v_msg = MESSAGE_TEXT;
    END;
    IF p_constraint IS NULL THEN
        INSERT INTO hk1_results VALUES (p_label, v_state = 'PH001' AND v_msg = 'deleted 1 row(s)',
            format('%s %s', v_state, v_msg));
    ELSE
        INSERT INTO hk1_results VALUES (p_label, v_state = '23503' AND v_con = p_constraint,
            CASE WHEN v_state = 'PH001' THEN v_msg || ' (CASCADE)'
                 ELSE format('%s %s', v_state, coalesce(nullif(v_con, ''), v_msg)) END);
    END IF;
END $$;

-- #region Fixture (as postgres): throwaway parents with no children
DO $$
DECLARE
    v_tag text := substr(md5(random()::text), 1, 8);
    v_person uuid := gen_random_uuid();
    v_ghost uuid := gen_random_uuid();
    v_team uuid := gen_random_uuid();
    v_wallet uuid := gen_random_uuid();
    v_escrow uuid := gen_random_uuid();
    v_enterprise uuid := gen_random_uuid();
    v_adult uuid;
    v_seed_team uuid;
    v_seed_escrow uuid;
BEGIN
    SELECT u.user_id INTO v_adult FROM org.users_public u
     WHERE u.dob IS NOT NULL AND NOT org.fn_is_minor(u.user_id) ORDER BY u.created_at LIMIT 1;
    SELECT t.id INTO v_seed_team FROM org.teams t ORDER BY t.created_at LIMIT 1;
    SELECT e.id INTO v_seed_escrow FROM finance.escrows e
     WHERE e.status = 'released' AND e.revision_id IS NULL AND e.session_event_id IS NULL
     ORDER BY e.created_at LIMIT 1;
    IF v_adult IS NULL OR v_seed_team IS NULL OR v_seed_escrow IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture — need a seeded adult, a team and a released escrow (run deno task db:reset)';
    END IF;

    -- Two identities: one that will hold a bare profile, and one profile-less (an OAuth sign-up
    -- before /join), the only kind public.discard_underage_signup ever deletes.
    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, email_confirmed_at)
    SELECT u, 'hk1-probe-' || u || '@projective.invalid', 'authenticated', 'authenticated', '{}'::jsonb, now()
      FROM unnest(ARRAY[v_person, v_ghost]) AS u;

    SET LOCAL session_replication_role = replica;
    INSERT INTO org.users_public
    SELECT (jsonb_populate_record(NULL::org.users_public,
        to_jsonb(u) || jsonb_build_object('user_id', v_person, 'username', 'hk1probe_' || v_tag))).*
      FROM org.users_public u WHERE u.user_id = v_adult;
    INSERT INTO org.teams
    SELECT (jsonb_populate_record(NULL::org.teams,
        to_jsonb(t) || jsonb_build_object('id', v_team, 'slug', 'hk1-probe-' || v_tag))).*
      FROM org.teams t WHERE t.id = v_seed_team;
    INSERT INTO finance.wallets (id, owner_type, owner_id, currency) VALUES (v_wallet, 'team', v_team, 'USD');
    -- Columns by name: hold_total_cents is generated, so a whole row cannot be written back.
    INSERT INTO finance.escrows (id, project_stage_id, ticket_id, cohort_membership_id, payer_business_id, payer_user_id,
                                 payee_type, payee_id, amount_cents, platform_fee_cents, client_fee_cents,
                                 client_fee_earned_cents, released_cents, deadline_bonus_cents, currency, status,
                                 created_at, released_at)
    SELECT v_escrow, e.project_stage_id, e.ticket_id, e.cohort_membership_id, e.payer_business_id, e.payer_user_id,
           e.payee_type, e.payee_id, e.amount_cents, e.platform_fee_cents, e.client_fee_cents,
           e.client_fee_earned_cents, e.released_cents, e.deadline_bonus_cents, e.currency, e.status,
           e.created_at, e.released_at
      FROM finance.escrows e WHERE e.id = v_seed_escrow;
    INSERT INTO org.enterprises (id, owner_user_id, legal_name, handle, corporate_email, default_currency)
    VALUES (v_enterprise, v_adult, 'HK1 Probe Ltd', 'hk1probe' || v_tag, 'hk1-probe-' || v_tag || '@projective.invalid', 'USD');
    SET LOCAL session_replication_role = origin;

    IF EXISTS (SELECT 1 FROM org.users_public WHERE user_id = v_ghost) THEN
        RAISE EXCEPTION 'FAIL fixture — the profile-less identity was given a profile';
    END IF;

    INSERT INTO hk1_ids VALUES
        ('adult', v_adult), ('person', v_person), ('ghost', v_ghost), ('team', v_team),
        ('wallet', v_wallet), ('escrow', v_escrow), ('enterprise', v_enterprise);
END $$;
-- #endregion

-- #region 1. IW-M6: the dead tables are gone (Q0.2 (b))
INSERT INTO hk1_results
SELECT 'security.' || t || ' is dropped', to_regclass('security.' || t) IS NULL,
       coalesce(to_regclass('security.' || t)::text, 'absent')
  FROM unnest(ARRAY['refresh_tokens', 'turnstile_verifications']) AS t;
-- #endregion

-- #region 2. The eight FKs restrict, and the finder keeps SET NULL (catalog)
INSERT INTO hk1_results
SELECT format('%s ON DELETE %s', x.con, CASE x.want WHEN 'r' THEN 'RESTRICT' ELSE 'SET NULL' END),
       c.confdeltype IS NOT DISTINCT FROM x.want,
       coalesce(c.confdeltype::text, 'constraint missing')
  FROM (VALUES
        ('finance.contribution_agreements', 'contribution_agreements_team_id_fkey', 'r'),
        ('finance.contribution_agreements', 'contribution_agreements_member_user_id_fkey', 'r'),
        ('finance.payout_splits', 'payout_splits_escrow_id_fkey', 'r'),
        ('finance.payout_splits', 'payout_splits_member_user_id_fkey', 'r'),
        ('finance.vault_permissions', 'vault_permissions_wallet_id_fkey', 'r'),
        ('finance.vault_permissions', 'vault_permissions_member_user_id_fkey', 'r'),
        ('finance.split_rules', 'split_rules_team_id_fkey', 'r'),
        ('org.enterprise_members', 'enterprise_members_user_fkey', 'r'),
        ('finance.split_rules', 'split_rules_finder_user_id_fkey', 'n')
       ) AS x (tbl, con, want)
  LEFT JOIN pg_constraint c ON c.conrelid = x.tbl::regclass AND c.conname = x.con AND c.contype = 'f';
-- #endregion

-- #region 3. Controls: each bare parent deletes, so only the case's own child can refuse it
DO $$
BEGIN
    PERFORM pg_temp.attempt('control: a bare profile deletes', NULL,
        format('DELETE FROM org.users_public WHERE user_id = %L', pg_temp.id('person')), NULL);
    PERFORM pg_temp.attempt('control: a bare team deletes', NULL,
        format('DELETE FROM org.teams WHERE id = %L', pg_temp.id('team')), NULL);
    PERFORM pg_temp.attempt('control: a bare escrow deletes', NULL,
        format('DELETE FROM finance.escrows WHERE id = %L', pg_temp.id('escrow')), NULL);
    PERFORM pg_temp.attempt('control: a bare wallet deletes', NULL,
        format('DELETE FROM finance.wallets WHERE id = %L', pg_temp.id('wallet')), NULL);
    PERFORM pg_temp.attempt('control: a seatless profile-less identity deletes', NULL,
        format('DELETE FROM auth.users WHERE id = %L', pg_temp.id('ghost')), NULL);
    -- The finder keeps SET NULL: a rule naming the person as finder does not stop the delete.
    PERFORM pg_temp.attempt('control: a finder''s profile deletes (split_rules.finder_user_id SET NULL)',
        ARRAY[format($q$INSERT INTO finance.split_rules (team_id, rule_type, finder_user_id, finder_bp)
                        VALUES (%L::uuid, 'finders_fee', %L::uuid, 1000)$q$, pg_temp.id('team'), pg_temp.id('person'))],
        format('DELETE FROM org.users_public WHERE user_id = %L', pg_temp.id('person')), NULL);
END $$;
-- #endregion

-- #region 4. A parent with history is refused, by the history's own FK (Q0.2 (c), #410 (c))
DO $$
BEGIN
    PERFORM pg_temp.attempt('a team with a stake is refused (contribution_agreements.team_id)',
        ARRAY[format('INSERT INTO finance.contribution_agreements (team_id, member_user_id, percent_bp) VALUES (%L::uuid, %L::uuid, 0)',
            pg_temp.id('team'), pg_temp.id('adult'))],
        format('DELETE FROM org.teams WHERE id = %L', pg_temp.id('team')),
        'contribution_agreements_team_id_fkey');
    PERFORM pg_temp.attempt('a team with a split rule is refused (split_rules.team_id)',
        ARRAY[format('INSERT INTO finance.split_rules (team_id) VALUES (%L::uuid)', pg_temp.id('team'))],
        format('DELETE FROM org.teams WHERE id = %L', pg_temp.id('team')),
        'split_rules_team_id_fkey');
    PERFORM pg_temp.attempt('a released escrow with payout splits is refused (payout_splits.escrow_id)',
        ARRAY[format($q$INSERT INTO finance.payout_splits (escrow_id, member_user_id, amount_cents, currency)
                        SELECT e.id, %L::uuid, 100, e.currency FROM finance.escrows e WHERE e.id = %L::uuid$q$,
            pg_temp.id('adult'), pg_temp.id('escrow'))],
        format('DELETE FROM finance.escrows WHERE id = %L', pg_temp.id('escrow')),
        'payout_splits_escrow_id_fkey');
    PERFORM pg_temp.attempt('a vault with a grant is refused (vault_permissions.wallet_id)',
        ARRAY[format('INSERT INTO finance.vault_permissions (wallet_id, member_user_id) VALUES (%L::uuid, %L::uuid)',
            pg_temp.id('wallet'), pg_temp.id('adult'))],
        format('DELETE FROM finance.wallets WHERE id = %L', pg_temp.id('wallet')),
        'vault_permissions_wallet_id_fkey');
    PERFORM pg_temp.attempt('a person with a stake is refused (contribution_agreements.member_user_id)',
        ARRAY[format('INSERT INTO finance.contribution_agreements (team_id, member_user_id, percent_bp) VALUES (%L::uuid, %L::uuid, 0)',
            pg_temp.id('team'), pg_temp.id('person'))],
        format('DELETE FROM org.users_public WHERE user_id = %L', pg_temp.id('person')),
        'contribution_agreements_member_user_id_fkey');
    PERFORM pg_temp.attempt('a person with a payout split is refused (payout_splits.member_user_id)',
        ARRAY[format($q$INSERT INTO finance.payout_splits (escrow_id, member_user_id, amount_cents, currency)
                        SELECT e.id, %L::uuid, 100, e.currency FROM finance.escrows e WHERE e.id = %L::uuid$q$,
            pg_temp.id('person'), pg_temp.id('escrow'))],
        format('DELETE FROM org.users_public WHERE user_id = %L', pg_temp.id('person')),
        'payout_splits_member_user_id_fkey');
    PERFORM pg_temp.attempt('a person with a vault grant is refused (vault_permissions.member_user_id)',
        ARRAY[format('INSERT INTO finance.vault_permissions (wallet_id, member_user_id) VALUES (%L::uuid, %L::uuid)',
            pg_temp.id('wallet'), pg_temp.id('person'))],
        format('DELETE FROM org.users_public WHERE user_id = %L', pg_temp.id('person')),
        'vault_permissions_member_user_id_fkey');
    -- The seat is written with triggers off: trg_workspace_member_adult refuses a profile-less identity,
    -- which fails closed (org.fn_is_minor). The delete itself runs with them on.
    PERFORM pg_temp.attempt('an identity with an enterprise seat is refused (enterprise_members.user_id)',
        ARRAY[
            'SET LOCAL session_replication_role = replica',
            format($q$INSERT INTO org.enterprise_members (enterprise_id, user_id, role) VALUES (%L::uuid, %L::uuid, 'member')$q$,
                pg_temp.id('enterprise'), pg_temp.id('ghost')),
            'SET LOCAL session_replication_role = origin'],
        format('DELETE FROM auth.users WHERE id = %L', pg_temp.id('ghost')),
        'enterprise_members_user_fkey');
END $$;
-- #endregion

-- #region Verdict
DO $$
DECLARE
    v_row record;
    v_fail text[] := '{}';
BEGIN
    FOR v_row IN SELECT * FROM hk1_results LOOP
        IF v_row.ok THEN
            RAISE NOTICE 'PASS %', v_row.label;
        ELSE
            v_fail := v_fail || format('%s — got %s', v_row.label, v_row.detail);
        END IF;
    END LOOP;
    IF (SELECT count(*) FROM hk1_results) <> 25 THEN
        v_fail := v_fail || format('expected 25 checks, ran %s', (SELECT count(*) FROM hk1_results));
    END IF;
    IF cardinality(v_fail) > 0 THEN
        RAISE EXCEPTION 'FAIL HK1 — %', E'\n  ' || array_to_string(v_fail, E'\n  ');
    END IF;
END $$;
-- #endregion

ROLLBACK;
