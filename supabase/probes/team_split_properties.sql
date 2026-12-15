-- =============================================================================================
-- Probe: the team payout plan is deterministic and conserves every minor unit (TEAMS_AUDIT B9, B10).
-- finance.fn_team_split_plan is the ONE plan the release (fn_split_team_payout) and the console's
-- preview (preview_team_split) both run. Over 600 generated cases — 2..15 active members, random stakes
-- totalling 10000 bp (some zero), a gross payout in 1..10^9 US cents (half uniform, half log-uniform,
-- plus the edges that leave the team 0, 1 and 19 cents, and 10^9), every template (no rule · co_op ·
-- finders_fee · benevolent_dictator) with vault_bp / finder_bp inside the save_split_rule bounds, and a
-- client anywhere along the commission brackets with the team (Decision #764) — it asserts:
--   - Σ member cuts + finder + vault_total_minor = payout − commission, EXACTLY;
--   - each member cut = floor(pool × bp / 10000), in the plan's fixed order (bp desc, member id);
--   - dust = pool − Σ member cuts ∈ [0, members with a stake), and lands in vault_total_minor;
--   - benevolent_dictator → no member is cut anything and the vault takes the whole payout;
--   - a share the minimum commission takes whole leaves nothing to plan: every cut is 0;
--   - the same inputs twice, and the same stakes written in the reverse order, give the same plan;
--   - every 10th case, against a held team escrow: preview_team_split shows that plan at the commission
--     worked out here, the release charges that commission, and it credits each wallet exactly what the
--     plan says (Σ credits = payout − commission).
-- The generated cases run with the team on Pro Team, so every stored template applies. Then the
-- release-time rules of Decision #337, ruling M10 (a) (FBP DB20):
--   - Team Free with a stored finders_fee / benevolent_dictator rule plans as co_op with the rule's
--     vault cut, pays no finder, and leaves the stored rule untouched;
--   - on Pro Team, a finder who is no longer an active member is paid 0, the finder's cut joins the
--     members' pool, and the plan still sums to the payout; the release credits the finder nothing;
--   - an upgraded team (a Pro Team subscription again) pays its finder again.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/team_split_properties.sql
--
-- Fixture (seeded data, rewritten per case inside the transaction with triggers off): the seeded team
-- `studiofern`, whose roster, stakes and split rule are replaced by each generated case — owner L plus
-- members drawn from the seeded users — and a stage S that carries the cross-check escrow. The run is
-- seeded (setseed) so a failure reproduces; a clean run prints the case count and no FAIL notice.
-- =============================================================================================

BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
CREATE TEMP TABLE probe_fails (label text);

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

CREATE FUNCTION pg_temp.fail(p_label text, p_why text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO probe_fails VALUES (p_label);
    RAISE NOTICE 'FAIL % — %', p_label, p_why;
END $$;

-- The seller's commission in US cents, worked out here: 12% of the first $1,300 this client releases to
-- the team, 10% to $5,200, 8% above, truncated once, at least $1.30 and never above the share.
CREATE FUNCTION pg_temp.commission(p_share bigint, p_position bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
    SELECT LEAST(p_share, GREATEST(130, (
        GREATEST(LEAST(p_position + p_share, 130000) - p_position, 0) * 1200
        + GREATEST(LEAST(p_position + p_share, 520000) - GREATEST(p_position, 130000), 0) * 1000
        + GREATEST(p_position + p_share - GREATEST(p_position, 520000), 0) * 800) / 10000));
$$;

-- Replace the team's roster, stakes and rule with one case's, triggers off. Stakes are written in
-- index order, or in the reverse order when p_reverse.
CREATE FUNCTION pg_temp.write_case(
    p_users uuid[], p_bp integer[], p_rule text, p_vault_bp integer, p_finder uuid, p_finder_bp integer,
    p_reverse boolean
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_team uuid := pg_temp.id('team');
BEGIN
    SET LOCAL session_replication_role = replica;
    DELETE FROM finance.contribution_agreements WHERE team_id = v_team;
    DELETE FROM finance.split_rules WHERE team_id = v_team;
    DELETE FROM org.team_members WHERE team_id = v_team;
    INSERT INTO org.team_members (team_id, user_id, role_id, role, status)
    SELECT v_team, u,
           CASE WHEN u = pg_temp.id('lead') THEN pg_temp.id('owner_role') ELSE pg_temp.id('member_role') END,
           CASE WHEN u = pg_temp.id('lead') THEN 'owner' ELSE 'member' END,
           'active'
      FROM unnest(p_users) u;
    INSERT INTO finance.contribution_agreements (team_id, member_user_id, percent_bp)
    SELECT v_team, p_users[j], p_bp[j]
      FROM generate_series(1, cardinality(p_users)) j
     ORDER BY CASE WHEN p_reverse THEN -j ELSE j END;
    IF p_rule IS NOT NULL THEN
        INSERT INTO finance.split_rules (team_id, rule_type, vault_bp, finder_user_id, finder_bp, active)
        VALUES (v_team, p_rule::finance.split_rule_type, p_vault_bp, p_finder, p_finder_bp, true);
    END IF;
    SET LOCAL session_replication_role = origin;
END $$;

-- Put the team on a plan: its team subscriptions are replaced by one active subscription to the plan
-- with this code, or by none (the default plan, Team Free) when p_code is NULL. Triggers off.
CREATE FUNCTION pg_temp.set_plan(p_code text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_team uuid := pg_temp.id('team');
BEGIN
    SET LOCAL session_replication_role = replica;
    DELETE FROM finance.subscriptions WHERE subject_type = 'team' AND subject_id = v_team;
    IF p_code IS NOT NULL THEN
        INSERT INTO finance.subscriptions (profile_id, plan, subject_type, subject_id, plan_id, state,
                                           current_period_start, current_period_end)
        SELECT pg_temp.id('lead'), p.code, 'team', v_team, p.id, 'active', now() - interval '1 day',
               now() + interval '30 days'
          FROM finance.plans p WHERE p.code = p_code;
    END IF;
    SET LOCAL session_replication_role = origin;
    IF finance.fn_active_plan('team', v_team) IS DISTINCT FROM
        COALESCE((SELECT p.id FROM finance.plans p WHERE p.code = p_code),
                 (SELECT p.id FROM finance.plans p WHERE p.audience = 'team' AND p.is_default)) THEN
        RAISE EXCEPTION 'FAIL fixture: the team is not on plan %', COALESCE(p_code, 'default');
    END IF;
END $$;

-- What a release of a held team escrow of p_gross credited, by owner, with its total: the escrow is
-- written with triggers off, paid out by fn_split_team_payout, read, and rolled back.
CREATE FUNCTION pg_temp.release_credits(p_gross bigint, p_net bigint) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_escrow uuid;
    v_out jsonb;
BEGIN
    BEGIN
        SET LOCAL session_replication_role = replica;
        INSERT INTO finance.escrows (project_stage_id, payer_user_id, payee_type, payee_id, amount_cents, currency, status)
        VALUES (pg_temp.id('stage'), pg_temp.id('payer'), 'team', pg_temp.id('team'), p_gross, 'USD', 'held')
        RETURNING id INTO v_escrow;
        SET LOCAL session_replication_role = origin;
        PERFORM finance.fn_split_team_payout(v_escrow, pg_temp.id('team'), p_net, 'USD');
        SELECT jsonb_build_object('by_owner', COALESCE(jsonb_object_agg(s.owner_id, s.amount), '{}'::jsonb),
                                  'total', COALESCE(sum(s.amount), 0))
          INTO v_out
          FROM (SELECT w.owner_id::text AS owner_id, sum(pr.amount_cents)::bigint AS amount
                  FROM finance.pending_releases pr
                  JOIN finance.wallets w ON w.id = pr.wallet_id
                 WHERE pr.escrow_id = v_escrow
                 GROUP BY w.owner_id) s;
        RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
    EXCEPTION
        WHEN SQLSTATE 'PX000' THEN NULL;
    END;
    RETURN v_out;
END $$;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    v_team uuid;
    v_lead uuid;
    v_owner_role uuid;
    v_member_role uuid;
    v_stage uuid;
    v_payer uuid;
    v_others integer;
BEGIN
    SELECT t.id, t.owner_user_id INTO v_team, v_lead FROM org.teams t WHERE t.slug = 'studiofern';
    SELECT m.role_id INTO v_owner_role FROM org.team_members m WHERE m.team_id = v_team AND m.user_id = v_lead;
    SELECT r.id INTO v_member_role FROM org.team_roles r WHERE r.team_id = v_team AND r.preset = 'member';
    SELECT s.id INTO v_stage FROM projects.project_stages s ORDER BY s.id LIMIT 1;

    INSERT INTO probe_ids
    SELECT 'user_' || row_number() OVER (ORDER BY u.user_id), u.user_id
      FROM org.users_public u
      JOIN auth.users a ON a.id = u.user_id
     WHERE u.user_id <> v_lead;
    GET DIAGNOSTICS v_others = ROW_COUNT;
    -- The payer stands outside every roster when the seed allows it; the commission starts from what they
    -- have released to the team.
    SELECT id INTO v_payer FROM probe_ids WHERE k = 'user_' || v_others;

    IF v_team IS NULL OR v_owner_role IS NULL OR v_member_role IS NULL OR v_stage IS NULL OR v_others < 15 THEN
        RAISE EXCEPTION 'FAIL no fixture (team %, owner role %, member role %, stage %, % other users) — deno task db:reset',
            v_team, v_owner_role, v_member_role, v_stage, v_others;
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows e WHERE e.status = 'held' AND e.payee_type = 'team' AND e.payee_id = v_team) THEN
        RAISE EXCEPTION 'FAIL fixture: studiofern already holds a team escrow, so the preview would read that one';
    END IF;

    INSERT INTO probe_ids VALUES
        ('team', v_team), ('lead', v_lead), ('owner_role', v_owner_role), ('member_role', v_member_role),
        ('stage', v_stage), ('payer', v_payer);

    -- Release credits pass the pending window: keep it open so each credit is one pending_releases row.
    UPDATE security.platform_params SET value = to_jsonb(7) WHERE key = 'pending_release_days';

    -- The generated cases exercise every template as stored, so the team holds Pro Team (M10 (a)).
    PERFORM pg_temp.set_plan('team_pro');
END $$;
-- #endregion

-- #region Cases
DO $$
DECLARE
    c_cases constant integer := 600;
    c_seed constant double precision := 0.2026;
    v_team uuid := pg_temp.id('team');
    v_lead uuid := pg_temp.id('lead');
    v_position bigint;
    v_charged bigint;
    v_others uuid[] := ARRAY(SELECT id FROM probe_ids WHERE k LIKE 'user_%' AND id <> pg_temp.id('payer') ORDER BY k);
    v_counts jsonb := '{}'::jsonb;
    v_checks integer := 0;
    v_errs text[];
    v_err text;
    i integer;
    j integer;
    v_n integer;
    v_users uuid[];
    v_w integer[];
    v_bp integer[];
    v_wsum integer;
    v_rem integer;
    v_tmpl text;
    v_rule text;
    v_vault_bp integer;
    v_finder uuid;
    v_finder_bp integer;
    v_gross bigint;
    v_fee bigint;
    v_net bigint;
    v_ef bigint;
    v_rest bigint;
    v_ev bigint;
    v_pool bigint;
    v_k integer;
    v_expected jsonb;
    v_paid bigint;
    v_dust bigint;
    v_plan jsonb;
    v_again jsonb;
    v_reversed jsonb;
    v_sum bigint;
    v_escrow uuid;
    v_preview jsonb;
    v_credits jsonb;
    v_owed jsonb;
    v_credit_sum bigint;
BEGIN
    PERFORM setseed(c_seed);

    FOR i IN 1..c_cases LOOP
        v_errs := '{}';

        -- #region Generate
        v_n := 2 + floor(random() * 14)::integer;
        v_users := ARRAY[v_lead] || ARRAY(SELECT u FROM unnest(v_others) u ORDER BY random() LIMIT v_n - 1);
        v_w := '{}';
        FOR j IN 1..v_n LOOP
            v_w := v_w || CASE WHEN j > 1 AND random() < 0.1 THEN 0 ELSE 1 + floor(random() * 1000)::integer END;
        END LOOP;
        v_wsum := (SELECT sum(w) FROM unnest(v_w) w);
        v_bp := ARRAY(SELECT (10000 * v_w[g]) / v_wsum FROM generate_series(1, v_n) g ORDER BY g);
        v_rem := 10000 - (SELECT sum(b) FROM unnest(v_bp) b);
        LOOP
            j := 1 + floor(random() * v_n)::integer;
            EXIT WHEN v_w[j] > 0;
        END LOOP;
        v_bp[j] := v_bp[j] + v_rem;

        v_tmpl := (ARRAY['none', 'co_op', 'finders_fee', 'benevolent_dictator'])[1 + (i % 4)];
        v_rule := NULLIF(v_tmpl, 'none');
        v_finder := NULL;
        v_finder_bp := NULL;
        v_vault_bp := CASE WHEN random() < 0.1 THEN 0 WHEN random() < 0.1 THEN 10000
                           ELSE floor(random() * 10001)::integer END;
        IF v_tmpl = 'finders_fee' THEN
            v_vault_bp := LEAST(v_vault_bp, 9999);
            v_finder := v_users[1 + floor(random() * v_n)::integer];
            v_finder_bp := CASE WHEN random() < 0.1 THEN 10000 - v_vault_bp
                                ELSE 1 + floor(random() * (10000 - v_vault_bp))::integer END;
        ELSIF v_tmpl = 'benevolent_dictator' THEN
            v_vault_bp := 10000;
        ELSIF v_tmpl = 'none' THEN
            v_vault_bp := 0;
        END IF;

        -- 1 cent goes whole to the minimum; 131 and 149 cents leave the team 1 and 19.
        v_gross := CASE i WHEN 1 THEN 1 WHEN 2 THEN 1000000000 WHEN 3 THEN 131 WHEN 4 THEN 149 ELSE
            CASE WHEN random() < 0.5 THEN 1 + floor(random() * 1000000000)::bigint
                 ELSE LEAST(1000000000, GREATEST(1, floor(exp(random() * ln(1000000000)))::bigint)) END
        END;
        -- A new client, one past every bracket, or one anywhere in between.
        v_position := CASE WHEN i <= 4 OR i % 3 = 0 THEN 0 WHEN i % 3 = 1 THEN 520000 + floor(random() * 1000000)::bigint
                           ELSE 1 + floor(random() * 519999)::bigint END;
        v_fee := pg_temp.commission(v_gross, v_position);
        v_net := v_gross - v_fee;
        IF i IN (1, 3, 4) AND v_net <> (ARRAY[0, NULL, 1, 19])[i] THEN
            v_errs := v_errs || format('generator: case %s leaves the team %s', i, v_net);
        END IF;
        v_counts := jsonb_set(v_counts, ARRAY[v_tmpl], to_jsonb(COALESCE((v_counts->>v_tmpl)::integer, 0) + 1));
        -- #endregion

        -- #region Expected
        IF (SELECT sum(b) FROM unnest(v_bp) b) <> 10000 THEN
            v_errs := v_errs || format('generator: stakes total %s', (SELECT sum(b) FROM unnest(v_bp) b));
        END IF;
        v_ef := CASE WHEN v_tmpl = 'finders_fee' THEN (v_net * v_finder_bp) / 10000 ELSE 0 END;
        v_rest := v_net - v_ef;
        v_ev := (v_rest * v_vault_bp) / 10000;
        v_pool := v_rest - v_ev;
        v_k := (SELECT count(*) FROM unnest(v_bp) b WHERE b > 0);
        v_expected := COALESCE((
            SELECT jsonb_agg(jsonb_build_object('member_user_id', x.u, 'percent_bp', x.b,
                                                'amount_minor', (v_pool * x.b) / 10000)
                             ORDER BY x.b DESC, x.u)
              FROM unnest(v_users, v_bp) AS x(u, b)
             WHERE x.b > 0
        ), '[]'::jsonb);
        v_paid := (SELECT COALESCE(sum((m->>'amount_minor')::bigint), 0) FROM jsonb_array_elements(v_expected) m);
        v_dust := v_pool - v_paid;
        -- #endregion

        -- #region Plan
        PERFORM pg_temp.write_case(v_users, v_bp, v_rule, v_vault_bp, v_finder, v_finder_bp, false);
        v_plan := finance.fn_team_split_plan(v_team, v_net);
        v_again := finance.fn_team_split_plan(v_team, v_net);
        PERFORM pg_temp.write_case(v_users, v_bp, v_rule, v_vault_bp, v_finder, v_finder_bp, true);
        v_reversed := finance.fn_team_split_plan(v_team, v_net);

        IF v_again IS DISTINCT FROM v_plan THEN
            v_errs := v_errs || 'the same inputs twice gave two plans'::text;
        END IF;
        IF v_reversed IS DISTINCT FROM v_plan THEN
            v_errs := v_errs || 'the same stakes written in reverse gave another plan'::text;
        END IF;

        v_sum := (SELECT COALESCE(sum((m->>'amount_minor')::bigint), 0) FROM jsonb_array_elements(v_plan->'members') m)
            + (v_plan->>'finder_minor')::bigint + (v_plan->>'vault_total_minor')::bigint;
        IF v_sum <> v_gross - v_fee OR (v_plan->>'payout_minor')::bigint <> v_net THEN
            v_errs := v_errs || format('conservation: members + finder + vault_total = %s, payout − commission = %s', v_sum, v_gross - v_fee);
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_plan->'members') m WHERE (m->>'amount_minor')::bigint < 0) THEN
            v_errs := v_errs || 'a member cut is negative'::text;
        END IF;
        IF v_net > 0 AND (v_plan->>'rule_type') IS DISTINCT FROM COALESCE(v_rule, 'co_op') THEN
            v_errs := v_errs || format('rule_type %s (expected %s)', v_plan->>'rule_type', COALESCE(v_rule, 'co_op'));
        END IF;

        IF v_net = 0 THEN
            IF v_plan IS DISTINCT FROM '{"payout_minor": 0, "rule_type": null, "vault_bp": 0, "finder_user_id": null,
                "finder_minor": 0, "vault_minor": 0, "members": [], "dust_minor": 0, "vault_total_minor": 0}'::jsonb THEN
                v_errs := v_errs || format('a payout of nothing plans something: %s', v_plan);
            END IF;
        ELSIF v_tmpl = 'benevolent_dictator' THEN
            IF v_plan->'members' <> '[]'::jsonb
                OR (v_plan->>'finder_minor')::bigint <> 0
                OR (v_plan->>'dust_minor')::bigint <> 0
                OR (v_plan->>'vault_minor')::bigint <> v_net
                OR (v_plan->>'vault_total_minor')::bigint <> v_net
                OR (v_plan->>'vault_bp')::integer <> 10000 THEN
                v_errs := v_errs || format('benevolent_dictator cut a member or kept something from the vault: %s', v_plan);
            END IF;
        ELSE
            IF v_plan->'members' IS DISTINCT FROM v_expected THEN
                v_errs := v_errs || format('member cuts %s (expected floor(pool %s × bp / 10000): %s)',
                    v_plan->'members', v_pool, v_expected);
            END IF;
            IF (v_plan->>'finder_minor')::bigint <> v_ef
                OR (v_plan->>'finder_user_id')::uuid IS DISTINCT FROM (CASE WHEN v_ef > 0 THEN v_finder END) THEN
                v_errs := v_errs || format('finder %s %s (expected %s %s)',
                    v_plan->>'finder_user_id', v_plan->>'finder_minor', v_finder, v_ef);
            END IF;
            IF (v_plan->>'vault_minor')::bigint <> v_ev OR (v_plan->>'vault_bp')::integer <> v_vault_bp THEN
                v_errs := v_errs || format('vault cut %s at %s bp (expected %s at %s bp)',
                    v_plan->>'vault_minor', v_plan->>'vault_bp', v_ev, v_vault_bp);
            END IF;
            IF v_dust < 0 OR v_dust >= v_k OR (v_plan->>'dust_minor')::bigint <> v_dust THEN
                v_errs := v_errs || format('dust %s (expected %s, in [0, %s))', v_plan->>'dust_minor', v_dust, v_k);
            END IF;
            IF (v_plan->>'vault_total_minor')::bigint <> v_ev + v_dust THEN
                v_errs := v_errs || format('vault_total %s ≠ vault cut %s + dust %s', v_plan->>'vault_total_minor', v_ev, v_dust);
            END IF;
        END IF;
        -- #endregion

        -- #region Preview and release, every 10th case
        IF i % 10 = 0 THEN
            v_checks := v_checks + 1;
            BEGIN
                SET LOCAL session_replication_role = replica;
                INSERT INTO finance.escrows (project_stage_id, payer_user_id, payee_type, payee_id,
                                             amount_cents, currency, status)
                VALUES (pg_temp.id('stage'), pg_temp.id('payer'), 'team', v_team, v_gross, 'USD', 'held')
                RETURNING id INTO v_escrow;
                INSERT INTO finance.client_seller_totals (client_id, seller_id, currency, released_total_minor)
                VALUES (pg_temp.id('payer'), v_team, 'USD', v_position);
                SET LOCAL session_replication_role = origin;

                PERFORM pg_temp.act(v_lead);
                v_preview := finance.preview_team_split(v_team);
                IF v_preview->'plan' IS DISTINCT FROM v_plan
                    OR (v_preview->>'gross_minor')::bigint <> v_gross
                    OR (v_preview->>'fee_minor')::bigint <> v_fee THEN
                    v_errs := v_errs || format('preview shows gross %s fee %s plan %s (expected %s, %s, the release plan)',
                        v_preview->>'gross_minor', v_preview->>'fee_minor', v_preview->'plan', v_gross, v_fee);
                END IF;

                v_charged := finance.fn_charge_escrow_fee(v_escrow, v_gross);
                IF v_charged <> v_fee THEN
                    v_errs := v_errs || format('the release charged %s after %s (expected %s)', v_charged, v_position, v_fee);
                END IF;
                PERFORM finance.fn_split_team_payout(v_escrow, v_team, v_net, 'USD');
                SELECT COALESCE(jsonb_object_agg(s.owner_id, s.amount), '{}'::jsonb), COALESCE(sum(s.amount), 0)
                  INTO v_credits, v_credit_sum
                  FROM (SELECT w.owner_id::text AS owner_id, sum(pr.amount_cents)::bigint AS amount
                          FROM finance.pending_releases pr
                          JOIN finance.wallets w ON w.id = pr.wallet_id
                         WHERE pr.escrow_id = v_escrow
                         GROUP BY w.owner_id) s;
                SELECT COALESCE(jsonb_object_agg(o.owner_id, o.amount), '{}'::jsonb) INTO v_owed
                  FROM (SELECT x.owner_id, sum(x.amount)::bigint AS amount
                          FROM (SELECT m->>'member_user_id' AS owner_id, (m->>'amount_minor')::bigint AS amount
                                  FROM jsonb_array_elements(v_plan->'members') m
                                UNION ALL
                                SELECT v_plan->>'finder_user_id', (v_plan->>'finder_minor')::bigint
                                UNION ALL
                                SELECT v_team::text, (v_plan->>'vault_total_minor')::bigint) x
                         WHERE x.amount > 0
                         GROUP BY x.owner_id) o;
                IF v_credits IS DISTINCT FROM v_owed OR v_credit_sum <> v_net THEN
                    v_errs := v_errs || format('release credited %s (Σ %s), the plan owes %s (Σ %s)',
                        v_credits, v_credit_sum, v_owed, v_net);
                END IF;
                RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
            EXCEPTION
                WHEN SQLSTATE 'PX000' THEN NULL;
                WHEN OTHERS THEN v_errs := v_errs || format('preview/release raised %s %s', SQLSTATE, SQLERRM);
            END;
        END IF;
        -- #endregion

        FOREACH v_err IN ARRAY v_errs LOOP
            PERFORM pg_temp.fail(format('case %s (%s, %s members, gross %s after %s, vault %s bp, finder %s bp)',
                i, v_tmpl, v_n, v_gross, v_position, v_vault_bp, COALESCE(v_finder_bp::text, '-')), v_err);
        END LOOP;
    END LOOP;

    RAISE NOTICE 'team_split_properties: % cases (seed %) — %; % preview + release cross-checks',
        c_cases, c_seed, v_counts, v_checks;
END $$;
-- #endregion

-- #region M10 (a): the plan the team's entitlement allows, and only active finders (FBP DB20)
DO $$
DECLARE
    c_gross constant bigint := 1000003;
    v_team uuid := pg_temp.id('team');
    v_lead uuid := pg_temp.id('lead');
    v_finder uuid := pg_temp.id('user_4');
    v_users uuid[] := ARRAY[pg_temp.id('lead'), pg_temp.id('user_1'), pg_temp.id('user_2'), pg_temp.id('user_3'),
                            pg_temp.id('user_4')];
    v_bp integer[] := ARRAY[4000, 3000, 2000, 1000, 0];
    -- 15,600 (12% of 130,000) + 39,000 (10% of 390,000) + 38,400 (8% of 480,003 is 38,400.24)
    v_fee constant bigint := 93000;
    v_net bigint := c_gross - v_fee;
    v_step text;
    v_plan jsonb;
    v_preview jsonb;
    v_credits jsonb;
    v_rule record;
    v_want_finder bigint;
    v_want_vault bigint;
    v_pool bigint;
    v_expected jsonb;
    v_paid bigint;
    v_sum bigint;
BEGIN
    IF v_finder IS NULL OR v_finder = ANY (v_users[1:4]) OR pg_temp.id('payer') = ANY (v_users) THEN
        RAISE EXCEPTION 'FAIL fixture: the M10 roster needs five distinct users apart from the payer';
    END IF;

    FOREACH v_step IN ARRAY ARRAY['free_finder', 'pro_finder', 'pro_finder_left', 'free_dictator'] LOOP
        -- #region Arrange
        PERFORM pg_temp.write_case(v_users, v_bp,
            CASE WHEN v_step = 'free_dictator' THEN 'benevolent_dictator' ELSE 'finders_fee' END,
            CASE WHEN v_step = 'free_dictator' THEN 10000 ELSE 1000 END,
            CASE WHEN v_step = 'free_dictator' THEN NULL ELSE v_finder END,
            CASE WHEN v_step = 'free_dictator' THEN NULL ELSE 1500 END,
            false);
        PERFORM pg_temp.set_plan(CASE WHEN v_step LIKE 'pro_%' THEN 'team_pro' END);
        IF v_step = 'pro_finder_left' THEN
            SET LOCAL session_replication_role = replica;
            UPDATE org.team_members SET status = 'left', left_at = now() WHERE team_id = v_team AND user_id = v_finder;
            SET LOCAL session_replication_role = origin;
        END IF;
        -- #endregion

        -- #region Expected
        v_want_finder := CASE WHEN v_step = 'pro_finder' THEN (v_net * 1500) / 10000 ELSE 0 END;
        v_want_vault := CASE
            WHEN v_step = 'free_dictator' THEN v_net
            WHEN v_step LIKE 'free_%' THEN (v_net * 1000) / 10000
            -- a departed finder's cut joins the members' pool; the vault cut is the rule's, as if paid
            ELSE ((v_net - (v_net * 1500) / 10000) * 1000) / 10000
        END;
        v_pool := v_net - v_want_finder - v_want_vault;
        v_expected := (
            SELECT jsonb_agg(jsonb_build_object('member_user_id', x.u, 'percent_bp', x.b,
                                                'amount_minor', (v_pool * x.b) / 10000)
                             ORDER BY x.b DESC, x.u)
              FROM unnest(v_users, v_bp) AS x(u, b)
             WHERE x.b > 0
        );
        v_paid := (SELECT sum((m->>'amount_minor')::bigint) FROM jsonb_array_elements(v_expected) m);
        -- #endregion

        -- #region Plan
        v_plan := finance.fn_team_split_plan(v_team, v_net);
        IF (v_plan->>'rule_type') IS DISTINCT FROM (CASE WHEN v_step LIKE 'pro_%' THEN 'finders_fee' ELSE 'co_op' END) THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('rule_type %s', v_plan->>'rule_type'));
        END IF;
        IF (v_plan->>'vault_bp')::integer <> (CASE WHEN v_step = 'free_dictator' THEN 10000 ELSE 1000 END) THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('vault_bp %s (expected the stored rule''s)', v_plan->>'vault_bp'));
        END IF;
        IF (v_plan->>'finder_minor')::bigint <> v_want_finder
            OR (v_plan->>'finder_user_id')::uuid IS DISTINCT FROM (CASE WHEN v_want_finder > 0 THEN v_finder END) THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('finder %s paid %s (expected %s)',
                v_plan->>'finder_user_id', v_plan->>'finder_minor', v_want_finder));
        END IF;
        IF (v_plan->>'vault_minor')::bigint <> v_want_vault THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('vault cut %s (expected %s)', v_plan->>'vault_minor', v_want_vault));
        END IF;
        IF v_plan->'members' IS DISTINCT FROM v_expected THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('members %s (expected %s)', v_plan->'members', v_expected));
        END IF;
        IF (v_plan->>'vault_total_minor')::bigint <> v_want_vault + (v_pool - v_paid) THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('vault total %s (expected %s + dust %s)',
                v_plan->>'vault_total_minor', v_want_vault, v_pool - v_paid));
        END IF;
        v_sum := (SELECT sum((m->>'amount_minor')::bigint) FROM jsonb_array_elements(v_plan->'members') m)
            + (v_plan->>'finder_minor')::bigint + (v_plan->>'vault_total_minor')::bigint;
        IF v_sum <> v_net THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('the plan sums to %s, the release less its fee is %s', v_sum, v_net));
        END IF;
        -- #endregion

        -- #region The stored rule stays as history
        SELECT r.rule_type::text AS rule_type, r.vault_bp, r.finder_user_id, r.finder_bp,
               (SELECT count(*) FROM finance.split_rules x WHERE x.team_id = v_team) AS n
          INTO v_rule
          FROM finance.split_rules r WHERE r.team_id = v_team AND r.active;
        IF v_rule.n <> 1
            OR v_rule.rule_type <> (CASE WHEN v_step = 'free_dictator' THEN 'benevolent_dictator' ELSE 'finders_fee' END)
            OR v_rule.finder_user_id IS DISTINCT FROM (CASE WHEN v_step = 'free_dictator' THEN NULL ELSE v_finder END) THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('the stored rule changed: %s %s %s (%s rows)',
                v_rule.rule_type, v_rule.finder_user_id, v_rule.finder_bp, v_rule.n));
        END IF;
        -- #endregion

        -- #region Preview and release agree
        PERFORM pg_temp.act(v_lead);
        v_preview := finance.preview_team_split(v_team, c_gross, 'USD');
        IF v_preview->'plan' IS DISTINCT FROM v_plan OR (v_preview->>'fee_minor')::bigint <> v_fee THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('the preview shows another plan, or a commission other than %s: %s', v_fee, v_preview));
        END IF;
        v_credits := pg_temp.release_credits(c_gross, v_net);
        IF (v_credits->>'total')::bigint <> v_net
            OR COALESCE((v_credits->'by_owner'->>v_finder::text)::bigint, 0) <> v_want_finder THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('the release credited %s (the finder is owed %s, Σ %s)',
                v_credits, v_want_finder, v_net));
        END IF;
        -- #endregion

        -- #region The payout-ready gate asks the people the release pays
        IF ARRAY(SELECT s FROM finance.fn_team_shareholders(v_team) AS s ORDER BY s) IS DISTINCT FROM
           ARRAY(SELECT x.u FROM unnest(v_users, v_bp) AS x(u, b)
                  WHERE x.b > 0 OR (x.u = v_finder AND v_want_finder > 0) ORDER BY x.u) THEN
            PERFORM pg_temp.fail('M10 ' || v_step, format('shareholders %s',
                ARRAY(SELECT s FROM finance.fn_team_shareholders(v_team) AS s ORDER BY s)));
        END IF;
        -- #endregion
    END LOOP;

    RAISE NOTICE 'team_split_properties: M10 (a) — Team Free plans as co_op, a departed finder is paid 0, an upgrade pays the finder again (net %)', v_net;
END $$;
-- #endregion

DO $$
DECLARE
    v_fails integer := (SELECT count(*) FROM probe_fails);
BEGIN
    IF v_fails > 0 THEN
        RAISE EXCEPTION 'FAIL % violation(s) in % case(s)', v_fails, (SELECT count(DISTINCT label) FROM probe_fails);
    END IF;
    RAISE NOTICE 'team_split_properties: zero violations — all cases PASS';
END $$;

ROLLBACK;
