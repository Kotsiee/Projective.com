-- =============================================================================================
-- 00001060_functions_org_account_lifecycle.sql — the person's own account lifecycle (Category 1:
-- functions). Zod SSOT: packages/types/org/account-lifecycle.ts.
--
--   org.get_handle_policy / org.change_username   the @handle change policy: two changes inside a
--                                                  three-day window, then a 90-day lock; a released
--                                                  handle is held for 90 days so nobody else can take it
--   org.get_account_lifecycle                     what is scheduled, what blocks scheduling, both
--                                                  windows, and the seats scheduling would leave
--   org.schedule_freelancer_removal               freelancer → client; the profile is erased after the
--                                                  erasure_freelancer_profile_days dial (90), or, as an
--                                                  explicit erasure, after erasure_account_days (30)
--   org.schedule_account_deletion                 the whole account is erased after erasure_account_days
--   org.cancel_deletion_request                   undo either, restoring exactly what scheduling paused
--   org.fn_purge_due_deletions                    (service role) the sweep that runs the erasure
--   security.claim_erased_objects                 (service role) the stored files an erasure let go
--   security.scrub_erased_paths                   (service role) an erased file's path becomes its id
--                                                  once its bytes are confirmed gone (PRD-C39)
--   security.claim_erased_grants / settle_…       (service role) the sealed tokens an erasure left
--                                                  for the sweep to revoke at the provider (PRD-C38)
--   security.fn_retention_period                  a retention class's period for a jurisdiction (dials)
--   search.fn_prune_query_logs                    (scheduler) deletes query logs past their retention
--   security.fn_prune_security_logs               (scheduler) security and audit logs past their
--                                                  retention: six tables, each blanked or deleted
--   security.fn_capture_legal_hold                the legal-hold identity set, kept in Vault (ERA4)
--   security.fn_purge_legal_holds                 (scheduler) holds whose retention classes all ran out
--   security.replay_erasures                      (service role) re-applies logged erasures after a restore
--   security.claim_unexported_tombstones          (service role) the erasure log's copy for the bucket
--
-- Refusals are the exception MESSAGE with SQLSTATE `P0001` and are one of the `AccountRefusal`
-- codes; a blocked schedule carries the blocker codes, comma-separated, in DETAIL. What an erasure
-- reaches follows the classification in database/org/Functions.md § Account lifecycle (ERASE, HOLD,
-- KEEP-ANONYMISED; finance-model.md §17, ⚖️), and supabase/probes/account_erasure_scope.sql is its
-- contract. Listings are archived, the profile becomes an anonymous tombstone, and the request row is
-- the record that the erasure ran. Rows that only the person needs are deleted, each one named in
-- Functions.md with its retention class: their profile content, preferences and saved lists, their
-- notification and device state, their search history, and GoTrue's credentials (Decision #156 (a)).
-- The retention sweeps (§7) are a separate rule: a record past its retention period is deleted.
-- =============================================================================================

-- #region 1. Handle policy
-- Mirrors HANDLE_POLICY in packages/types/org/account-lifecycle.ts.
CREATE OR REPLACE FUNCTION org.fn_handle_change_policy(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_last timestamptz;
    v_prev timestamptz;
    v_total integer;
    v_remaining integer := 2;
    v_window_ends timestamptz := NULL;
    v_locked_until timestamptz := NULL;
BEGIN
    SELECT h.changed_at INTO v_last
      FROM org.handle_changes h WHERE h.user_id = p_user
     ORDER BY h.changed_at DESC LIMIT 1;
    SELECT h.changed_at INTO v_prev
      FROM org.handle_changes h WHERE h.user_id = p_user
     ORDER BY h.changed_at DESC OFFSET 1 LIMIT 1;
    SELECT count(*) INTO v_total FROM org.handle_changes h WHERE h.user_id = p_user;

    IF v_last IS NOT NULL AND v_prev IS NOT NULL
       AND v_last - v_prev <= interval '3 days'
       AND now() < v_last + interval '90 days' THEN
        v_remaining := 0;
        v_locked_until := v_last + interval '90 days';
    ELSIF v_last IS NOT NULL AND now() < v_last + interval '3 days' THEN
        v_remaining := 1;
        v_window_ends := v_last + interval '3 days';
    END IF;

    RETURN jsonb_build_object(
        'remaining', v_remaining,
        'window_ends_at', v_window_ends,
        'locked_until', v_locked_until,
        'last_changed_at', v_last,
        'total_changes', v_total
    );
END;
$$;

-- A released handle is held for its previous owner: only they may take it back inside 90 days.
CREATE OR REPLACE FUNCTION org.fn_handle_is_own_hold(p_handle text, p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT NOT (
            EXISTS (SELECT 1 FROM org.users_public u WHERE lower(u.username) = lower(p_handle))
            OR EXISTS (SELECT 1 FROM org.teams t WHERE lower(t.slug) = lower(p_handle))
            OR EXISTS (SELECT 1 FROM org.business_profiles b WHERE lower(b.slug) = lower(p_handle))
            OR EXISTS (SELECT 1 FROM org.enterprises o WHERE lower(o.handle) = lower(p_handle))
        )
        AND EXISTS (
            SELECT 1 FROM org.handle_changes h
             WHERE lower(h.old_handle) = lower(p_handle) AND h.user_id = p_user
               AND h.changed_at > now() - interval '90 days'
        )
        AND NOT EXISTS (
            SELECT 1 FROM org.handle_changes h
             WHERE lower(h.old_handle) = lower(p_handle) AND h.user_id <> p_user
               AND h.changed_at > now() - interval '90 days'
        );
$$;

CREATE OR REPLACE FUNCTION org.get_handle_policy()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_handle text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    SELECT u.username INTO v_handle FROM org.users_public u WHERE u.user_id = v_uid;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'profile_required' USING ERRCODE = '42501';
    END IF;
    RETURN org.fn_handle_change_policy(v_uid) || jsonb_build_object('handle', v_handle);
END;
$$;

CREATE OR REPLACE FUNCTION org.change_username(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_new text := lower(btrim(COALESCE(p_handle, '')));
    v_old text;
    v_reason text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('handle-change:' || v_uid::text));
    PERFORM pg_advisory_xact_lock(hashtext('handle:' || v_new));

    SELECT u.username INTO v_old FROM org.users_public u WHERE u.user_id = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'profile_required' USING ERRCODE = '42501';
    END IF;
    IF lower(v_old) = v_new THEN
        RAISE EXCEPTION 'handle_unchanged' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1 FROM org.deletion_requests d
         WHERE d.user_id = v_uid AND d.scope = 'account' AND d.status = 'scheduled'
    ) THEN
        RAISE EXCEPTION 'account_closing' USING ERRCODE = 'P0001';
    END IF;
    IF (org.fn_handle_change_policy(v_uid) ->> 'remaining')::integer = 0 THEN
        RAISE EXCEPTION 'handle_locked' USING ERRCODE = 'P0001';
    END IF;

    v_reason := org.fn_handle_refusal(v_new);
    IF v_reason = 'That handle is taken.' AND org.fn_handle_is_own_hold(v_new, v_uid) THEN
        v_reason := NULL;
    END IF;
    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION 'handle_refused' USING ERRCODE = 'P0001', DETAIL = v_reason;
    END IF;

    BEGIN
        UPDATE org.users_public SET username = v_new, updated_at = now() WHERE user_id = v_uid;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'handle_refused' USING ERRCODE = 'P0001', DETAIL = 'That handle is taken.';
    END;

    INSERT INTO org.handle_changes (user_id, old_handle, new_handle) VALUES (v_uid, v_old, v_new);
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'user.handle_changed', 'org.users_public', v_uid,
            jsonb_build_object('from', v_old, 'to', v_new));

    RETURN org.fn_handle_change_policy(v_uid)
        || jsonb_build_object('handle', v_new, 'previous', v_old);
END;
$$;

COMMENT ON FUNCTION org.change_username(text) IS
'Changes the caller''s @handle. Refuses handle_unchanged / handle_locked / account_closing / handle_refused (DETAIL = the namespace rule''s sentence). Two changes within three days lock changes for 90 days.';
-- #endregion

-- #region 2. What blocks a removal
-- Blocker codes (BLOCKER_CODES in packages/types/org/account-lifecycle.ts): money held in escrow,
-- live work, a wallet that still holds money, live projects the person owns, workspaces they own.
-- A balance too small to withdraw on its own does not stop a closure being scheduled: once it is, that
-- wallet may withdraw everything it holds, below the minimum (finance.fn_wallet_closing, Decision #764).
-- The erasure itself (`p_final`) still waits for an empty wallet.
CREATE OR REPLACE FUNCTION org.fn_account_blockers(p_user uuid, p_scope text, p_final boolean DEFAULT false)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_out text[] := '{}'::text[];
BEGIN
    IF EXISTS (
        SELECT 1 FROM finance.escrows e
         WHERE e.status IN ('held', 'reserved')
           AND ((e.payee_type = 'freelancer' AND e.payee_id = p_user)
             OR (p_scope = 'account' AND e.payer_user_id = p_user))
    ) THEN
        v_out := array_append(v_out, 'escrow_held');
    END IF;

    IF EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
          JOIN projects.projects pr ON pr.id = ps.project_id
         WHERE sa.freelancer_profile_id = p_user
           AND sa.status NOT IN ('declined', 'cancelled', 'released', 'completed')
           AND pr.status IN ('active', 'on_hold')
    ) THEN
        v_out := array_append(v_out, 'live_work');
    END IF;

    IF EXISTS (
        SELECT 1 FROM finance.wallets w
         WHERE w.owner_id = p_user AND w.balance_cents > 0
           AND (p_final OR w.balance_cents >= finance.fn_min_withdrawal_minor(w.currency))
           AND (w.owner_type = 'freelancer' OR (p_scope = 'account' AND w.owner_type = 'user'))
    ) THEN
        v_out := array_append(v_out, 'wallet_balance');
    END IF;

    -- A team needs the freelancer persona (Decision #228 (A)) and switching to client drops it at once,
    -- so a team owner hands the team over or archives it first (Decision #610 (A), ERA3). Owning a
    -- business does not block it: a business is the client side.
    IF p_scope = 'freelancer_profile' AND EXISTS (
        SELECT 1 FROM org.team_members tm JOIN org.teams t ON t.id = tm.team_id
         WHERE tm.user_id = p_user AND tm.role = 'owner' AND tm.status = 'active'
           AND t.status <> 'archived'
    ) THEN
        v_out := array_append(v_out, 'owns_teams');
    END IF;

    IF p_scope = 'account' THEN
        IF EXISTS (
            SELECT 1 FROM projects.projects pr
             WHERE (pr.owner_user_id = p_user OR pr.client_user_id = p_user) AND pr.status IN ('active', 'on_hold')
        ) THEN
            v_out := array_append(v_out, 'active_projects');
        END IF;
        IF EXISTS (
            SELECT 1 FROM org.team_members tm JOIN org.teams t ON t.id = tm.team_id
             WHERE tm.user_id = p_user AND tm.role = 'owner' AND tm.status = 'active'
               AND t.status <> 'archived'
        ) OR EXISTS (
            SELECT 1 FROM org.business_members bm JOIN org.business_profiles b ON b.id = bm.business_id
             WHERE bm.user_id = p_user AND bm.role = 'owner' AND bm.status = 'active'
               AND b.status <> 'archived'
        ) OR EXISTS (
            SELECT 1 FROM org.enterprise_members om
             WHERE om.user_id = p_user AND om.role = 'owner' AND om.status = 'active'
        ) THEN
            v_out := array_append(v_out, 'owns_workspaces');
        END IF;
    END IF;

    RETURN v_out;
END;
$$;
-- #endregion

-- #region 3. Reading the lifecycle
CREATE OR REPLACE FUNCTION org.fn_deletion_request_json(p_user uuid, p_scope text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'id', d.id,
        'scope', d.scope,
        'status', d.status,
        'requested_at', d.requested_at,
        'scheduled_for', d.scheduled_for,
        'explicit', COALESCE((d.metadata ->> 'explicit')::boolean, false)
    )
      FROM org.deletion_requests d
     WHERE d.user_id = p_user AND d.scope = p_scope AND d.status = 'scheduled'
     LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION org.get_account_lifecycle()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_is_freelancer boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    SELECT u.is_freelancer INTO v_is_freelancer FROM org.users_public u WHERE u.user_id = v_uid;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'profile_required' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
        'is_freelancer', v_is_freelancer,
        'has_freelancer_profile', EXISTS (SELECT 1 FROM org.freelancer_profiles f WHERE f.user_id = v_uid),
        'freelancer_removal', org.fn_deletion_request_json(v_uid, 'freelancer_profile'),
        'account_deletion', org.fn_deletion_request_json(v_uid, 'account'),
        'freelancer_blockers', to_jsonb(org.fn_account_blockers(v_uid, 'freelancer_profile')),
        'account_blockers', to_jsonb(org.fn_account_blockers(v_uid, 'account')),
        -- How an erasure asks the person to confirm it is them (Decision #743): a code from their
        -- authenticator, else their current password, else (an account that only signs in with
        -- Google) a Google sign-in. security.fn_assert_erasure_reauth is the gate; this only says
        -- which question Settings shows.
        'erasure_check', CASE
            WHEN EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = v_uid AND f.status = 'verified')
                THEN 'code'
            WHEN EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_uid AND COALESCE(u.encrypted_password, '') <> '')
                THEN 'password'
            WHEN EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = v_uid AND i.provider = 'google')
                THEN 'google'
            ELSE 'password'
        END,
        'windows', jsonb_build_object(
            'freelancer_profile_days', org.fn_erasure_window(v_uid, 'erasure_freelancer_profile') -> 'days',
            'erasure_days', org.fn_erasure_window(v_uid, 'erasure_account') -> 'days'
        ),
        -- The seats scheduling would leave at once (ERA3, Decision #610 (A)): team seats only for the
        -- freelancer scope, every seat for the account.
        'seats', jsonb_build_object(
            'freelancer_profile', (
                SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', s.kind, 'handle', s.handle, 'name', s.name)), '[]'::jsonb)
                  FROM org.fn_erasure_seats(v_uid, ARRAY['team']) s
            ),
            'account', (
                SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', s.kind, 'handle', s.handle, 'name', s.name)), '[]'::jsonb)
                  FROM org.fn_erasure_seats(v_uid, ARRAY['team', 'business', 'enterprise']) s
            )
        )
    );
END;
$$;
-- #endregion

-- #region 4. Scheduling and cancelling
-- Pause what the person sells on their own (team listings belong to the team) and remember exactly
-- which rows were paused, so a cancel republishes those and nothing else.
CREATE OR REPLACE FUNCTION org.fn_pause_personal_listings(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_listings jsonb;
    v_services jsonb;
BEGIN
    WITH paused AS (
        UPDATE catalogue.listings l SET status = 'paused', updated_at = now()
         WHERE l.owner_user_id = p_user AND l.owner_team_id IS NULL AND l.status = 'published'
        RETURNING l.id
    )
    SELECT COALESCE(jsonb_agg(id), '[]'::jsonb) INTO v_listings FROM paused;

    WITH hidden AS (
        UPDATE marketplace.service_blueprints s SET is_published = false
         WHERE s.freelancer_profile_id = p_user AND s.owner_type = 'freelancer' AND s.is_published
        RETURNING s.id
    )
    SELECT COALESCE(jsonb_agg(id), '[]'::jsonb) INTO v_services FROM hidden;

    RETURN jsonb_build_object('paused_listings', v_listings, 'unpublished_services', v_services);
END;
$$;

CREATE OR REPLACE FUNCTION org.fn_restore_personal_listings(p_user uuid, p_metadata jsonb)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE catalogue.listings l SET status = 'published', updated_at = now()
     WHERE l.owner_user_id = p_user AND l.status = 'paused'
       AND l.id IN (
           SELECT (x.value)::uuid FROM jsonb_array_elements_text(COALESCE(p_metadata -> 'paused_listings', '[]'::jsonb)) x
       );
    UPDATE marketplace.service_blueprints s SET is_published = true
     WHERE s.freelancer_profile_id = p_user AND NOT s.is_published
       AND s.id IN (
           SELECT (x.value)::uuid FROM jsonb_array_elements_text(COALESCE(p_metadata -> 'unpublished_services', '[]'::jsonb)) x
       );
END;
$$;

-- Cancel a person's open request of one scope; false when there is none. Shared by the cancel door
-- and by org.enable_freelancer_profile (becoming a freelancer again inside the window is a cancel).
CREATE OR REPLACE FUNCTION org.fn_cancel_deletion(p_user uuid, p_scope text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_req org.deletion_requests;
BEGIN
    SELECT * INTO v_req FROM org.deletion_requests d
     WHERE d.user_id = p_user AND d.scope = p_scope AND d.status = 'scheduled'
     FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    PERFORM org.fn_restore_personal_listings(p_user, v_req.metadata);
    IF p_scope = 'freelancer_profile' THEN
        UPDATE org.users_public SET is_freelancer = true, updated_at = now() WHERE user_id = p_user;
    ELSE
        UPDATE org.users_public
           SET visibility = COALESCE(v_req.metadata ->> 'prior_visibility', visibility), updated_at = now()
         WHERE user_id = p_user;
    END IF;

    UPDATE org.deletion_requests SET status = 'cancelled', cancelled_at = now() WHERE id = v_req.id;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (p_user, 'account.deletion_cancelled', 'org.deletion_requests', v_req.id,
            jsonb_build_object('scope', p_scope));
    RETURN true;
END;
$$;

-- p_explicit false is "switch to client": restorable, so it waits the erasure_freelancer_profile_days
-- dial. True is an explicit erasure of the seller data, which has to be done within a month (GDPR
-- Art. 12(3)): it waits erasure_account_days, like an account deletion, and the request records
-- metadata.explicit (Decision #336, ruling I1 (b); org.fn_erasure_window).
CREATE OR REPLACE FUNCTION org.schedule_freelancer_removal(
    p_confirmation text,
    p_explicit boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_explicit boolean := COALESCE(p_explicit, false);
    v_is_freelancer boolean;
    v_blockers text[];
    v_window jsonb;
    v_seats jsonb;
    v_paused jsonb;
    v_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF COALESCE(p_confirmation, '') <> 'CONFIRM' THEN
        RAISE EXCEPTION 'confirmation_mismatch' USING ERRCODE = 'P0001';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('account-lifecycle:' || v_uid::text));

    SELECT u.is_freelancer INTO v_is_freelancer FROM org.users_public u WHERE u.user_id = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'profile_required' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
        SELECT 1 FROM org.deletion_requests d
         WHERE d.user_id = v_uid AND d.scope = 'freelancer_profile' AND d.status = 'scheduled'
    ) THEN
        RAISE EXCEPTION 'already_scheduled' USING ERRCODE = 'P0001';
    END IF;
    IF NOT v_is_freelancer THEN
        RAISE EXCEPTION 'not_freelancer' USING ERRCODE = 'P0001';
    END IF;

    v_blockers := org.fn_account_blockers(v_uid, 'freelancer_profile');
    IF cardinality(v_blockers) > 0 THEN
        RAISE EXCEPTION 'blocked' USING ERRCODE = 'P0001', DETAIL = array_to_string(v_blockers, ',');
    END IF;

    -- An explicit erasure is one of the six sensitive actions (Decision #729): a live session and, for
    -- a person with an authenticator, a code from the last step_up_window_minutes; for one without, a
    -- password or Google sign-in from that window, which their route makes when they confirm
    -- (Decision #743). Switching to client is restorable and asks neither.
    IF v_explicit THEN
        PERFORM security.fn_assert_erasure_reauth();
    END IF;

    v_window := org.fn_erasure_window(
        v_uid, CASE WHEN v_explicit THEN 'erasure_account' ELSE 'erasure_freelancer_profile' END);
    -- Team seats are left now, a team seat needing the persona this drops (Decision #610 (A)); business
    -- and enterprise seats stay. A cancel does not restore them.
    v_seats := org.fn_leave_all_seats(v_uid, ARRAY['team']);
    v_paused := org.fn_pause_personal_listings(v_uid) || jsonb_build_object(
        'explicit', v_explicit,
        'window_days', v_window -> 'days',
        'window_fallback', v_window -> 'fallback',
        'seats_left', v_seats
    );
    UPDATE org.users_public SET is_freelancer = false, updated_at = now() WHERE user_id = v_uid;
    PERFORM security.fn_set_session_context(NULL, NULL, NULL, NULL, v_uid);

    INSERT INTO org.deletion_requests (user_id, scope, scheduled_for, metadata)
    VALUES (v_uid, 'freelancer_profile', now() + make_interval(days => (v_window ->> 'days')::integer), v_paused)
    RETURNING id INTO v_id;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'freelancer.removal_scheduled', 'org.deletion_requests', v_id, v_paused);

    RETURN org.fn_deletion_request_json(v_uid, 'freelancer_profile');
END;
$$;

COMMENT ON FUNCTION org.schedule_freelancer_removal(text, boolean) IS
'Freelancer → client: requires the typed confirmation CONFIRM; refuses not_freelancer / already_scheduled / blocked (DETAIL = blocker codes; owns_teams for a team owner). Leaves every team seat (org.fn_leave_all_seats; not restored by a cancel), pauses personal listings, drops the persona at once, and schedules the erasure after the erasure_freelancer_profile_days dial (90), or, with p_explicit, after erasure_account_days (30, never longer), recording metadata.explicit; an explicit erasure asks security.fn_assert_erasure_reauth first (P0001 reauth_required). Cancelled by org.cancel_deletion_request or by becoming a freelancer again.';

CREATE OR REPLACE FUNCTION org.schedule_account_deletion(p_confirmation text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_visibility text;
    v_blockers text[];
    v_window jsonb;
    v_seats jsonb;
    v_meta jsonb;
    v_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF COALESCE(p_confirmation, '') <> 'CONFIRM' THEN
        RAISE EXCEPTION 'confirmation_mismatch' USING ERRCODE = 'P0001';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('account-lifecycle:' || v_uid::text));

    SELECT u.visibility INTO v_visibility FROM org.users_public u WHERE u.user_id = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'profile_required' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
        SELECT 1 FROM org.deletion_requests d
         WHERE d.user_id = v_uid AND d.scope = 'account' AND d.status = 'scheduled'
    ) THEN
        RAISE EXCEPTION 'already_scheduled' USING ERRCODE = 'P0001';
    END IF;

    v_blockers := org.fn_account_blockers(v_uid, 'account');
    IF cardinality(v_blockers) > 0 THEN
        RAISE EXCEPTION 'blocked' USING ERRCODE = 'P0001', DETAIL = array_to_string(v_blockers, ',');
    END IF;

    -- One of the six sensitive actions (Decision #729): a live session and, for a person with an
    -- authenticator, a code from the last step_up_window_minutes. One without passes on a password
    -- or Google sign-in from that window, which their route makes when they confirm (Decision #743;
    -- erasure is a legal right, never behind turning two-step on).
    PERFORM security.fn_assert_erasure_reauth();

    v_window := org.fn_erasure_window(v_uid, 'erasure_account');
    -- Every team, business and enterprise seat is left now (Decision #336, ruling I1 (c)); the owner
    -- seats never reach here (owns_workspaces). A cancel does not restore them.
    v_seats := org.fn_leave_all_seats(v_uid, ARRAY['team', 'business', 'enterprise']);
    v_meta := org.fn_pause_personal_listings(v_uid) || jsonb_build_object(
        'prior_visibility', v_visibility,
        'window_days', v_window -> 'days',
        'window_fallback', v_window -> 'fallback',
        'seats_left', v_seats
    );
    UPDATE org.users_public SET visibility = 'private', updated_at = now() WHERE user_id = v_uid;

    INSERT INTO org.deletion_requests (user_id, scope, scheduled_for, metadata)
    VALUES (v_uid, 'account', now() + make_interval(days => (v_window ->> 'days')::integer), v_meta)
    RETURNING id INTO v_id;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'account.deletion_scheduled', 'org.deletion_requests', v_id, v_meta);

    RETURN org.fn_deletion_request_json(v_uid, 'account');
END;
$$;

COMMENT ON FUNCTION org.schedule_account_deletion(text) IS
'Schedules the caller''s account for erasure after the erasure_account_days dial (30, never longer): requires CONFIRM; refuses already_scheduled / blocked (DETAIL = blocker codes), then asks security.fn_assert_erasure_reauth (a fresh code, or for a person without an authenticator a password or Google sign-in from the step-up window; P0001 reauth_required). Leaves every team, business and enterprise seat (org.fn_leave_all_seats), hides the profile and pauses personal listings at once; org.cancel_deletion_request restores the profile and the listings, not the seats.';

CREATE OR REPLACE FUNCTION org.cancel_deletion_request(p_scope text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF p_scope IS NULL OR p_scope NOT IN ('freelancer_profile', 'account') THEN
        RAISE EXCEPTION 'scope_invalid' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('account-lifecycle:' || v_uid::text));
    IF NOT org.fn_cancel_deletion(v_uid, p_scope) THEN
        RAISE EXCEPTION 'not_scheduled' USING ERRCODE = 'P0001';
    END IF;
    RETURN org.get_account_lifecycle();
END;
$$;
-- #endregion

-- #region 5. The erasure (service role)
-- What an erasure reaches is database/org/Functions.md § Account lifecycle's classification (Decision
-- #336, ruling I1; finance-model.md §17, ⚖️ pending counsel), and supabase/probes/
-- account_erasure_scope.sql is its contract: it fails on any foreign key onto a person that its lists
-- do not name. Three classes:
--   ERASE            the person's own rows: deleted when nothing else hangs off them, otherwise blanked
--                    in place, so other people's threads, boards and ledgers keep their shape;
--   HOLD             kept whole for their retention class and linked only to the tombstone: money
--                    (ledger, escrow, payouts, invoices, orders, fees), the AML signals (#529), disputes
--                    with their evidence and the messages they freeze, consent and acceptances (#446,
--                    #534), security logs (12 months, ERA2's prune) and moderation records;
--   KEEP-ANONYMISED  other people's evidence: reviews and Standing (#156 (a)), and the work, rooms and
--                    workspaces the person took part in, which then name them only by the tombstone.
-- Every step re-checks what it changes, so a second run changes nothing (a replay after a restore).

-- A message stays whole while a dispute holds it: a stage room's message once that stage has a dispute,
-- because its Evidence Vault freezes those rooms (finance.fn_dispute_vault_manifest). A DM is not frozen.
CREATE OR REPLACE FUNCTION org.fn_erasure_message_held(p_table text, p_message_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_table = 'comms.project_messages' AND EXISTS (
        SELECT 1
          FROM comms.project_messages m
          JOIN comms.project_channels c ON c.id = m.channel_id
          JOIN finance.disputes d ON d.stage_id = c.stage_id
         WHERE m.id = p_message_id
    );
$$;

-- A file whose bytes something must keep: whatever files.fn_item_bytes_held names (a submission, a
-- dispute's evidence or vault, an order version or line, an invoice, a statement, a sent /contact
-- request), and at an erasure also a project's files (an attachment, a ticket's file (Decision #679),
-- its NDA, its custom contract (projects.project_terms, Decision #671), a file shared into one of its
-- rooms) and the attachments of
-- a message a dispute holds. plpgsql, because files.fn_item_bytes_held
-- is created later in the chain (00001160).
CREATE OR REPLACE FUNCTION org.fn_erasure_file_held(p_item_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN files.fn_item_bytes_held(p_item_id)
        OR EXISTS (SELECT 1 FROM projects.project_attachments pa WHERE pa.attachment_id = p_item_id)
        OR EXISTS (SELECT 1 FROM projects.ticket_attachments ta WHERE ta.file_id = p_item_id)
        OR EXISTS (SELECT 1 FROM projects.projects p WHERE p.nda_document_id = p_item_id)
        OR EXISTS (SELECT 1 FROM projects.project_terms t WHERE t.contract_document_id = p_item_id)
        OR EXISTS (SELECT 1 FROM comms.channel_files cf WHERE cf.attachment_id = p_item_id)
        OR EXISTS (
            SELECT 1 FROM comms.message_attachments ma
             WHERE ma.attachment_id = p_item_id
               AND org.fn_erasure_message_held(ma.message_table, ma.message_id)
        );
END;
$$;

-- Search forgets the person (ruling I1 (d), SEC G16), for the profile rows named: the row leaves
-- discovery, its vectors and its text go, and the derived talent signals are deleted.
CREATE OR REPLACE FUNCTION org.fn_erase_search_profile(p_user uuid, p_types text[])
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE search.profiles_index pi
       SET is_active = false,
           display_name = CASE WHEN pi.entity_type::text = 'freelancer' THEN 'Freelancer Profile' ELSE '' END,
           headline = NULL, fts = NULL, metadata = '{}'::jsonb,
           embedding = NULL, embedding_model = NULL, embedding_hash = NULL, embedded_at = NULL,
           updated_at = now()
     WHERE pi.entity_id = p_user AND pi.entity_type::text = ANY (p_types)
       AND (pi.is_active
            OR pi.display_name IS DISTINCT FROM CASE WHEN pi.entity_type::text = 'freelancer'
                                                     THEN 'Freelancer Profile' ELSE '' END
            OR pi.headline IS NOT NULL OR pi.fts IS NOT NULL OR pi.metadata IS DISTINCT FROM '{}'::jsonb
            OR pi.embedding IS NOT NULL OR pi.embedding_model IS NOT NULL OR pi.embedding_hash IS NOT NULL
            OR pi.embedded_at IS NOT NULL);
    DELETE FROM search.talent_signals ts
     WHERE ts.entity_id = p_user AND ts.entity_type::text = ANY (p_types);
END;
$$;

-- Erase what only a seller has: listings archive (terminal, never deleted), services unpublish, the
-- seller profile's content is cleared and its portfolio deleted, and search forgets the seller row.
-- Standing, reviews and money records stay: they are other people's evidence and the regulator's.
CREATE OR REPLACE FUNCTION org.fn_erase_freelancer_profile(p_user uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE catalogue.listings l SET status = 'archived', updated_at = now()
     WHERE l.owner_user_id = p_user AND l.owner_team_id IS NULL AND l.status <> 'archived';
    UPDATE marketplace.service_blueprints s SET is_published = false
     WHERE s.freelancer_profile_id = p_user AND s.owner_type = 'freelancer' AND s.is_published;
    UPDATE org.freelancer_profiles f
       SET skills = '{}'::text[], hire_intake = '[]'::jsonb, identity_provider_ref = NULL,
           availability_status = 'unavailable', updated_at = now()
     WHERE f.user_id = p_user
       AND (f.skills <> '{}'::text[] OR f.hire_intake <> '[]'::jsonb OR f.identity_provider_ref IS NOT NULL
            OR f.availability_status IS DISTINCT FROM 'unavailable');
    DELETE FROM org.portfolios p WHERE p.user_id = p_user;
    UPDATE org.users_public SET is_freelancer = false, updated_at = now()
     WHERE user_id = p_user AND is_freelancer;
    PERFORM org.fn_erase_search_profile(p_user, ARRAY['freelancer']);
END;
$$;

-- The person's words, outside a dispute hold. Each message they sent reads as deleted, as a delete
-- for everyone leaves it ("Message deleted", in its place and with its time): no words, formatting,
-- files, audio or contact flags, and no pin. Its attachment links go, and so do the words of its
-- earlier versions, the one change comms.tg_message_revisions_append_only allows (Decision #616,
-- owner ruling), keyed by the `org.erasure_subject` setting this sets for its own transaction. The
-- person's reactions, pins, favourites, read marks and auto-replies go too, with their devices,
-- notifications and notification settings, and the suppressions on their addresses.
CREATE OR REPLACE FUNCTION org.fn_erase_messages(p_user uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM pg_catalog.set_config('org.erasure_subject', p_user::text, true);

    UPDATE comms.message_revisions r
       SET body = '', body_delta = NULL, pii_masked = false
     WHERE (r.body <> '' OR r.body_delta IS NOT NULL OR r.pii_masked)
       AND ((r.message_table = 'comms.project_messages' AND EXISTS (
                SELECT 1 FROM comms.project_messages m WHERE m.id = r.message_id AND m.sender_user_id = p_user))
         OR (r.message_table = 'comms.dm_messages' AND EXISTS (
                SELECT 1 FROM comms.dm_messages m WHERE m.id = r.message_id AND m.sender_user_id = p_user)))
       AND NOT org.fn_erasure_message_held(r.message_table, r.message_id);

    PERFORM pg_catalog.set_config('org.erasure_subject', '', true);

    DELETE FROM comms.message_attachments ma
     WHERE ((ma.message_table = 'comms.project_messages' AND EXISTS (
                SELECT 1 FROM comms.project_messages m WHERE m.id = ma.message_id AND m.sender_user_id = p_user))
         OR (ma.message_table = 'comms.dm_messages' AND EXISTS (
                SELECT 1 FROM comms.dm_messages m WHERE m.id = ma.message_id AND m.sender_user_id = p_user)))
       AND NOT org.fn_erasure_message_held(ma.message_table, ma.message_id);

    DELETE FROM comms.message_pins p
     WHERE (p.message_table = 'comms.project_messages' AND EXISTS (
                SELECT 1 FROM comms.project_messages m WHERE m.id = p.message_id AND m.sender_user_id = p_user)
            AND NOT org.fn_erasure_message_held(p.message_table, p.message_id))
        OR (p.message_table = 'comms.dm_messages' AND EXISTS (
                SELECT 1 FROM comms.dm_messages m WHERE m.id = p.message_id AND m.sender_user_id = p_user));

    UPDATE comms.project_messages m
       SET body = '', body_delta = NULL, has_attachments = false, is_audio = false, pii_masked = false,
           pii_categories = '{}'::text[], deleted_at = COALESCE(m.deleted_at, now())
     WHERE m.sender_user_id = p_user
       AND (m.body <> '' OR m.body_delta IS NOT NULL OR m.has_attachments OR m.is_audio OR m.pii_masked
            OR COALESCE(cardinality(m.pii_categories), 0) > 0 OR m.deleted_at IS NULL)
       AND NOT org.fn_erasure_message_held('comms.project_messages', m.id);
    UPDATE comms.dm_messages m
       SET body = '', body_delta = NULL, has_attachments = false, is_audio = false, pii_masked = false,
           pii_categories = '{}'::text[], deleted_at = COALESCE(m.deleted_at, now())
     WHERE m.sender_user_id = p_user
       AND (m.body <> '' OR m.body_delta IS NOT NULL OR m.has_attachments OR m.is_audio OR m.pii_masked
            OR COALESCE(cardinality(m.pii_categories), 0) > 0 OR m.deleted_at IS NULL);

    DELETE FROM comms.message_reactions x WHERE x.user_id = p_user;
    DELETE FROM comms.message_pins x WHERE x.pinned_by_user_id = p_user;
    DELETE FROM comms.message_favorites x WHERE x.user_id = p_user;
    DELETE FROM comms.project_channel_reads x WHERE x.user_id = p_user;
    DELETE FROM comms.auto_responses x WHERE x.user_id = p_user;
    DELETE FROM comms.channel_suppressions x WHERE x.user_id = p_user;
    DELETE FROM comms.notification_queue x WHERE x.user_id = p_user;
    DELETE FROM comms.notification_deliveries x WHERE x.user_id = p_user;
    DELETE FROM comms.notifications x WHERE x.user_id = p_user;
    DELETE FROM comms.notification_digests x WHERE x.user_id = p_user;
    DELETE FROM comms.notification_type_mutes x WHERE x.user_id = p_user;
    DELETE FROM comms.notification_category_prefs x WHERE x.user_id = p_user;
    DELETE FROM comms.notification_prefs x WHERE x.user_id = p_user;
    DELETE FROM comms.device_tokens x WHERE x.user_id = p_user;
END;
$$;

-- The person's own library, outside a hold (org.fn_erasure_file_held): each file is soft-deleted with
-- its name, details and link facet cleared, and security.claim_erased_objects later hands its stored
-- bytes to the sweep, which deletes them through the Storage API (SQL cannot). A held file stays as it
-- is, for the record that holds it. Their folders go the same way, and every share link they made is
-- revoked. A file's storage path stays on its row: the sweep needs it, and FL1 keeps it on a purged row.
CREATE OR REPLACE FUNCTION org.fn_erase_files(p_user uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE files.items i
       SET deleted_at = COALESCE(i.deleted_at, now()), display_name = 'erased', original_name = 'erased',
           metadata = '{}'::jsonb, starred = false,
           link_url = CASE WHEN i.source = 'link'::files.file_source THEN 'https://erased.invalid/' END,
           link_domain = NULL, link_title = NULL, link_description = NULL, link_favicon_url = NULL,
           link_image_url = NULL
     WHERE i.owner_type = 'user'::files.owner_kind AND i.owner_user_id = p_user
       AND NOT (i.deleted_at IS NOT NULL AND i.display_name = 'erased' AND i.original_name = 'erased'
                AND i.metadata = '{}'::jsonb AND NOT i.starred
                AND i.link_url IS NOT DISTINCT FROM CASE WHEN i.source = 'link'::files.file_source
                                                         THEN 'https://erased.invalid/' END
                AND num_nonnulls(i.link_domain, i.link_title, i.link_description, i.link_favicon_url,
                                 i.link_image_url) = 0)
       AND NOT org.fn_erasure_file_held(i.id);
    UPDATE files.folders f
       SET deleted_at = COALESCE(f.deleted_at, now()), name = 'erased'
     WHERE f.owner_type = 'user'::files.owner_kind AND f.owner_user_id = p_user
       AND (f.deleted_at IS NULL OR f.name <> 'erased');
    UPDATE files.share_links s SET revoked_at = now()
     WHERE s.created_by = p_user AND s.revoked_at IS NULL;
END;
$$;

-- Erase the person: the seller half, then their profile content, words, files, connections and search
-- history, and the sign-in credentials. The profile row stays as an anonymous tombstone so the money,
-- reviews and work that reference it stay explicable. Each deletion here is named with its retention
-- class in database/org/Functions.md § Account lifecycle.
CREATE OR REPLACE FUNCTION org.fn_erase_account(p_user uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tag text := substr(replace(p_user::text, '-', ''), 1, 12);
    v_addresses text[];
BEGIN
    -- The legal hold first, while the identity set still exists (ERA4, Decision #631; ruling I1 (a)).
    PERFORM security.fn_capture_legal_hold(p_user);
    PERFORM org.fn_erase_freelancer_profile(p_user);

    -- The newsletter, while the person's addresses are still known. A row the mail provider never
    -- received is deleted; one it holds a contact for is blanked and made ineligible, so the
    -- newsletter-provider-sync pass deletes the provider's copy by its contact id.
    SELECT array_agg(DISTINCT lower(a.email)) INTO v_addresses
      FROM (SELECT e.email FROM org.user_emails e WHERE e.user_id = p_user
            UNION ALL
            SELECT u.email FROM auth.users u WHERE u.id = p_user AND u.email IS NOT NULL) a;
    DELETE FROM community.newsletter_subscriptions s
     WHERE (s.user_id = p_user OR s.email = ANY (COALESCE(v_addresses, '{}'::text[])))
       AND s.provider_contact_ref IS NULL;
    UPDATE community.newsletter_subscriptions s
       SET email = 'erased-' || s.id::text || '@invalid.invalid', user_id = NULL, confirmed_at = NULL,
           locale = NULL, resubscribe_topics = NULL, resubscribe_requested_at = NULL,
           token = pg_catalog.gen_random_uuid(), updated_at = now()
     WHERE (s.user_id = p_user OR s.email = ANY (COALESCE(v_addresses, '{}'::text[])))
       AND s.provider_contact_ref IS NOT NULL;

    -- Profile content, preferences and saved lists: the person's alone.
    DELETE FROM org.education_entries x WHERE x.user_id = p_user;
    DELETE FROM org.experience_entries x WHERE x.user_id = p_user;
    DELETE FROM org.certifications x WHERE x.user_id = p_user;
    DELETE FROM org.user_languages x WHERE x.user_id = p_user;
    DELETE FROM org.user_skills x WHERE x.user_id = p_user;
    DELETE FROM org.profile_links x WHERE x.profile_type IN ('user', 'freelancer') AND x.profile_id = p_user;
    DELETE FROM org.profile_showcase_items x WHERE x.owner_type = 'user' AND x.owner_id = p_user;
    DELETE FROM org.profile_settings x WHERE x.owner_type = 'user' AND x.owner_id = p_user;
    DELETE FROM org.user_bookmarks x WHERE x.user_id = p_user;
    DELETE FROM org.user_bookmark_collections x WHERE x.user_id = p_user;
    DELETE FROM org.recent_views x WHERE x.user_id = p_user;
    DELETE FROM org.profile_follows x
     WHERE x.follower_user_id = p_user
        OR (x.target_entity_type IN ('user', 'freelancer') AND x.target_entity_id = p_user);
    -- Blocks the person made or was named in (Decision #749): who someone blocked is theirs alone.
    DELETE FROM org.person_blocks x WHERE x.blocker_user_id = p_user OR x.blocked_user_id = p_user;
    DELETE FROM org.user_preferences x WHERE x.user_id = p_user;
    -- The hand-set status and its note ("Back after lunch"), Decision #741.
    DELETE FROM org.user_presence x WHERE x.user_id = p_user;
    DELETE FROM org.handle_changes x WHERE x.user_id = p_user;
    DELETE FROM org.email_verification_tokens x WHERE x.user_id = p_user;
    DELETE FROM projects.user_preferences x WHERE x.user_id = p_user;
    DELETE FROM projects.view_reads x WHERE x.user_id = p_user;
    DELETE FROM reviews.review_reminders x WHERE x.user_id = p_user;
    DELETE FROM scheduling.event_reminders x WHERE x.user_id = p_user;
    UPDATE org.team_members m SET title = NULL WHERE m.user_id = p_user AND m.title IS NOT NULL;
    UPDATE org.business_members m SET title = NULL WHERE m.user_id = p_user AND m.title IS NOT NULL;

    PERFORM org.fn_erase_messages(p_user);
    PERFORM org.fn_erase_files(p_user);

    -- Community posts read like an erased message: the idea keeps its votes and its place, not its words.
    UPDATE community.feedback_ideas f
       SET title = 'An erased idea', impact = 'Its author''s account was erased.', body = NULL,
           updated_at = now()
     WHERE f.author_id = p_user
       AND (f.title <> 'An erased idea' OR f.impact <> 'Its author''s account was erased.' OR f.body IS NOT NULL);
    UPDATE community.help_feedback h SET comment = NULL, comment_pii_categories = '{}'::text[]
     WHERE h.user_id = p_user AND h.comment IS NOT NULL;

    -- Connections: deleting one deletes its stored secrets with it (CASCADE), which ends Projective's
    -- own access. The grant at the provider outlives that, so each connection's sealed OAuth tokens go
    -- first to integrations.erased_grants, exactly as the vault holds them and naming no person, for
    -- the erasure sweep to open and revoke at the provider once this erasure has run (PRD-C38,
    -- Decision #741). An API secret is not copied: no provider revokes one on request.
    INSERT INTO integrations.erased_grants (
        connection_id, provider_slug, access_token_cipher, nonce, refresh_token_cipher,
        refresh_token_nonce, key_id, encryption_alg, wrapped_dek, wrapped_dek_nonce
    )
    SELECT c.id, c.provider_slug, s.access_token_cipher, s.nonce, s.refresh_token_cipher,
           s.refresh_token_nonce, s.key_id, s.encryption_alg, s.wrapped_dek, s.wrapped_dek_nonce
      FROM integrations.user_connections c
      JOIN integrations.connection_secrets s ON s.connection_id = c.id
     WHERE c.user_id = p_user
       AND (s.access_token_cipher IS NOT NULL OR s.refresh_token_cipher IS NOT NULL)
    ON CONFLICT (connection_id) DO NOTHING;
    DELETE FROM integrations.user_connections x WHERE x.user_id = p_user;
    DELETE FROM integrations.consent_states x WHERE x.user_id = p_user;
    UPDATE integrations.plugin_installations x
       SET status = 'revoked', revoked_at = COALESCE(x.revoked_at, now()), config = '{}'::jsonb,
           updated_at = now()
     WHERE x.install_scope = 'user' AND COALESCE(x.owner_id, x.installer_user_id) = p_user
       AND (x.status <> 'revoked' OR x.config <> '{}'::jsonb);

    -- Search history (ruling I1 (d)): the person's query logs and affinity go; their engagement events
    -- lose the person and their words but stay counted in everyone else's aggregates.
    PERFORM org.fn_erase_search_profile(p_user, ARRAY['user', 'freelancer']);
    DELETE FROM search.query_logs q WHERE q.user_id = p_user;
    DELETE FROM search.user_affinity a WHERE a.user_id = p_user;
    UPDATE search.interest_events e SET user_id = NULL, session_id = NULL, query = NULL
     WHERE e.user_id = p_user;
    -- What they were shown and clicked as promoted (Decision #770): the same, so a seller's count and charge
    -- stand. What they asked not to see goes.
    UPDATE marketplace.promotion_events e SET viewer_user_id = NULL, session_id = NULL
     WHERE e.viewer_user_id = p_user;
    DELETE FROM marketplace.promotion_mutes x WHERE x.viewer_user_id = p_user;
    DELETE FROM security.session_context c WHERE c.user_id = p_user;

    UPDATE org.users_public u
       SET username = 'deleted-' || v_tag, first_name = '', last_name = '', headline = '',
           bio = '{}'::jsonb, city = NULL, country = NULL, timezone = NULL, languages = '{}'::text[],
           interests = '{}'::text[], avatar_file_id = NULL, banner_file_id = NULL,
           visibility = 'private', dob = DATE '1900-01-01', updated_at = now()
     WHERE u.user_id = p_user
       AND (u.username, u.first_name, u.last_name, u.headline, u.bio, u.city, u.country, u.timezone,
            u.languages, u.interests, u.avatar_file_id, u.banner_file_id, u.visibility, u.dob)
           IS DISTINCT FROM
           ('deleted-' || v_tag, '', '', '', '{}'::jsonb, NULL::text, NULL::text, NULL::text,
            '{}'::text[], '{}'::text[], NULL::uuid, NULL::uuid, 'private', DATE '1900-01-01');
    -- The trigger that keeps the directory row ran with the tombstone; leave it blank, not ' '.
    PERFORM org.fn_erase_search_profile(p_user, ARRAY['user']);
    UPDATE org.user_emails e
       SET email = 'erased-' || e.id::text || '@invalid.invalid', verified_at = NULL
     WHERE e.user_id = p_user
       AND (e.email IS DISTINCT FROM 'erased-' || e.id::text || '@invalid.invalid' OR e.verified_at IS NOT NULL);

    -- GoTrue: the sign-in address, phone, metadata, password hash and every pending token are scrubbed
    -- and the account banned for good; the person's identities, sessions, refresh tokens, factors, one-time
    -- tokens and OAuth flow state are deleted (Decision #156 (a)). Token columns become '' rather than
    -- NULL, which is how GoTrue writes an unused token.
    UPDATE auth.users u
       SET email = 'erased+' || v_tag || '@invalid.invalid', phone = NULL, raw_user_meta_data = '{}'::jsonb,
           banned_until = 'infinity', encrypted_password = '', email_change = '', phone_change = '',
           confirmation_token = '', recovery_token = '', email_change_token_new = '',
           email_change_token_current = '', phone_change_token = '', reauthentication_token = ''
     WHERE u.id = p_user
       AND (u.email, u.phone, u.raw_user_meta_data, u.banned_until, u.encrypted_password, u.email_change,
            u.phone_change, u.confirmation_token, u.recovery_token, u.email_change_token_new,
            u.email_change_token_current, u.phone_change_token, u.reauthentication_token)
           IS DISTINCT FROM
           ('erased+' || v_tag || '@invalid.invalid', NULL::text, '{}'::jsonb, 'infinity'::timestamptz,
            '', '', '', '', '', '', '', '', '');
    DELETE FROM auth.identities WHERE user_id = p_user;
    DELETE FROM auth.sessions WHERE user_id = p_user;
    DELETE FROM auth.refresh_tokens WHERE user_id = p_user::text;
    DELETE FROM auth.mfa_factors WHERE user_id = p_user;
    DELETE FROM auth.one_time_tokens WHERE user_id = p_user;
    DELETE FROM auth.flow_state WHERE user_id = p_user;
    -- Newer GoTrue tables, where this project's GoTrue has them.
    IF pg_catalog.to_regclass('auth.webauthn_credentials') IS NOT NULL THEN
        EXECUTE 'DELETE FROM auth.webauthn_credentials WHERE user_id = $1' USING p_user;
    END IF;
    IF pg_catalog.to_regclass('auth.webauthn_challenges') IS NOT NULL THEN
        EXECUTE 'DELETE FROM auth.webauthn_challenges WHERE user_id = $1' USING p_user;
    END IF;
    IF pg_catalog.to_regclass('auth.oauth_authorizations') IS NOT NULL THEN
        EXECUTE 'DELETE FROM auth.oauth_authorizations WHERE user_id = $1' USING p_user;
    END IF;
    IF pg_catalog.to_regclass('auth.oauth_consents') IS NOT NULL THEN
        EXECUTE 'DELETE FROM auth.oauth_consents WHERE user_id = $1' USING p_user;
    END IF;

    -- Data exports (Decision #450): an open request fails, and a ready archive's expiry comes forward
    -- to now, so the export job removes the ZIP on its next run. The rows stay as the record.
    UPDATE org.data_export_requests
       SET status = 'failed', failed_at = now(), failure_reason = 'account_erased'
     WHERE user_id = p_user AND status IN ('pending', 'building');
    UPDATE org.data_export_requests SET expires_at = now()
     WHERE user_id = p_user AND status = 'ready' AND expires_at > now();

    -- Audit packs (LEGAL LG5, Decision #646): the same for each pack the person requested.
    UPDATE projects.audit_packs
       SET status = 'failed', failed_at = now(), failure_reason = 'account_erased'
     WHERE requested_by = p_user AND status IN ('pending', 'building');
    UPDATE projects.audit_packs SET expires_at = now()
     WHERE requested_by = p_user AND status = 'ready' AND expires_at > now();

    -- ops: the person's per-day counts of their own Tier 1 refusals (T&S P1d, #628) are ERASE: no
    -- text, no counterpart, no purpose once the account is a tombstone.
    DELETE FROM ops.refusal_counts rc WHERE rc.user_id = p_user;
END;
$$;

-- Run every due erasure. A request whose blockers came back since it was scheduled (a client who
-- funded a new escrow during the grace period), or whose wallet still holds its last small balance, is
-- deferred, not forced: the reason is recorded and
-- the next sweep tries again.
CREATE OR REPLACE FUNCTION org.fn_purge_due_deletions(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_req org.deletion_requests;
    v_blockers text[];
    v_done integer := 0;
BEGIN
    FOR v_req IN
        SELECT * FROM org.deletion_requests d
         WHERE d.status = 'scheduled' AND d.scheduled_for <= now()
         ORDER BY d.scheduled_for
         LIMIT GREATEST(COALESCE(p_limit, 100), 1)
         FOR UPDATE SKIP LOCKED
    LOOP
        v_blockers := org.fn_account_blockers(v_req.user_id, v_req.scope, true);
        IF cardinality(v_blockers) > 0 THEN
            UPDATE org.deletion_requests
               SET metadata = metadata || jsonb_build_object(
                       'deferred_at', now(), 'deferred_by', to_jsonb(v_blockers))
             WHERE id = v_req.id;
            CONTINUE;
        END IF;

        IF v_req.scope = 'freelancer_profile' THEN
            PERFORM org.fn_erase_freelancer_profile(v_req.user_id);
        ELSE
            PERFORM org.fn_erase_account(v_req.user_id);
        END IF;

        UPDATE org.deletion_requests SET status = 'completed', completed_at = now() WHERE id = v_req.id;
        -- The tombstone a restore replays (ERA4): who, which scope, when, and nothing else.
        INSERT INTO security.erasure_log (subject_id, scope, erased_at)
        VALUES (v_req.user_id, v_req.scope, now())
        ON CONFLICT DO NOTHING;
        INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
        VALUES (v_req.user_id, 'account.erasure_completed', 'org.deletion_requests', v_req.id,
                jsonb_build_object('scope', v_req.scope));
        v_done := v_done + 1;
    END LOOP;
    RETURN v_done;
END;
$$;
-- #endregion

-- #region 6. The service role's doors
-- The service role holds USAGE on `security` and not on `org`, so the scheduler reaches the sweep
-- and the claim of erased files through here (the security.issue_email_verification precedent).
CREATE OR REPLACE FUNCTION security.purge_due_account_deletions(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT org.fn_purge_due_deletions(p_limit);
$$;

-- The stored files an erasure let go (ERA1, Decision #616). The rows: a person's own files
-- (`owner_type = 'user'`) once their account erasure has completed, soft-deleted, not yet purged,
-- stored by Projective (`supabase`) and held by nothing (org.fn_erasure_file_held). Up to p_limit
-- (1–1000) of them are stamped `purged_at` under row locks (SKIP LOCKED), oldest deletion first, and
-- every stored object of each, the original and its WebP tiers, is answered for
-- AccountLifecycleBackendService.sweepDue to delete through the Storage API, because SQL cannot. It
-- shares FL1's stamp, so the 30-day purge (files.claim_purge) never takes them a second time, and
-- files.release_purge hands back a file whose objects Storage did not confirm gone, for the next run.
-- A file already stamped whose path still is not its id is taken again (PRD-C39): one FL1 purged
-- before the erasure, or one whose path scrub failed, so the erasure confirms its bytes gone itself
-- before security.scrub_erased_paths drops the name. Deleting an object that is gone only confirms
-- it, and an earlier stamp is kept. Service role only.
CREATE OR REPLACE FUNCTION security.claim_erased_objects(p_limit integer DEFAULT 100)
RETURNS TABLE (item_id uuid, bucket_id text, storage_path text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH due AS (
        SELECT i.id
          FROM files.items i
         WHERE i.owner_type = 'user'::files.owner_kind
           AND i.deleted_at IS NOT NULL
           AND (i.purged_at IS NULL OR i.storage_path <> i.id::text)
           AND i.source = 'supabase'::files.file_source
           AND EXISTS (
               SELECT 1 FROM org.deletion_requests d
                WHERE d.user_id = i.owner_user_id AND d.scope = 'account' AND d.status = 'completed'
           )
           AND NOT org.fn_erasure_file_held(i.id)
         ORDER BY i.deleted_at, i.id
         LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000)
           FOR UPDATE OF i SKIP LOCKED
    ),
    claimed AS (
        UPDATE files.items t
           SET purged_at = COALESCE(t.purged_at, pg_catalog.now())
          FROM due
         WHERE t.id = due.id
        RETURNING t.id, t.bucket_id, t.storage_path
    )
    SELECT c.id, c.bucket_id, c.storage_path FROM claimed c
    UNION ALL
    SELECT v.item_id, v.bucket_id, v.storage_path
      FROM files.item_variants v
      JOIN claimed c ON c.id = v.item_id;
$$;

-- An erased file keeps no name in its storage path (PRD-C39, Decision #741). A path can carry
-- the uploaded name (`…/library/<id>/My CV.pdf`), and the row outlives the bytes (FL1 keeps every
-- purged row). Once AccountLifecycleBackendService.sweepDue has confirmed every object of a claimed
-- file gone, it passes the ids here: the row's path becomes its id and each WebP tier's becomes
-- `<id>/<tier>`, both unique per bucket, so a path names no object and no name. Only the rows of a
-- completed account erasure, stamped, unheld and stored by Projective are touched; any other id is
-- ignored. The ids must be the confirmed ones: a scrubbed path can no longer find leftover bytes,
-- which is why the claim answers the real path and this runs only after the confirmation. Answers
-- how many file rows changed. Idempotent. Service role only.
CREATE OR REPLACE FUNCTION security.scrub_erased_paths(p_item_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n integer;
BEGIN
    WITH due AS (
        SELECT i.id
          FROM files.items i
         WHERE i.id = ANY (COALESCE(p_item_ids, '{}'::uuid[]))
           AND i.owner_type = 'user'::files.owner_kind
           AND i.source = 'supabase'::files.file_source
           AND i.deleted_at IS NOT NULL
           AND i.purged_at IS NOT NULL
           AND EXISTS (
               SELECT 1 FROM org.deletion_requests d
                WHERE d.user_id = i.owner_user_id AND d.scope = 'account' AND d.status = 'completed'
           )
           AND NOT org.fn_erasure_file_held(i.id)
           FOR UPDATE OF i
    ),
    tiers AS (
        UPDATE files.item_variants v
           SET storage_path = v.item_id::text || '/' || v.tier::text
          FROM due
         WHERE v.item_id = due.id
           AND v.storage_path <> v.item_id::text || '/' || v.tier::text
        RETURNING v.item_id
    )
    UPDATE files.items t
       SET storage_path = t.id::text
      FROM due
     WHERE t.id = due.id
       AND t.storage_path <> t.id::text;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END;
$$;

-- The provider grants an erasure left behind (PRD-C38, Decision #741): org.fn_erase_account
-- copies each connection's sealed tokens to integrations.erased_grants, and the erasure sweep revokes
-- them at the provider (runErasureSweep, after the erasures ran). The claim takes up to p_limit
-- (1–500) rows nobody holds, oldest first, under row locks (SKIP LOCKED), counts an attempt on each
-- and leases it for 15 minutes; it answers the sealed columns as the vault keeps them plus the
-- provider's non-secret auth_config, which names its revoke endpoint. First it deletes every row that
-- has failed five times and is not leased, and says so (a WARNING and one
-- `scheduler:account-erasures:grant_abandoned` warn row in ops.log_entries, scope `security.erasure`,
-- naming providers and a count, never a connection): a grant nobody could revoke in five runs lapses
-- at the provider when its tokens do, and its sealed copy must not outlive that. Service role only.
CREATE OR REPLACE FUNCTION security.claim_erased_grants(p_limit integer DEFAULT 50)
RETURNS TABLE (
    connection_id uuid,
    provider_slug text,
    auth_config jsonb,
    key_id text,
    encryption_alg text,
    wrapped_dek bytea,
    wrapped_dek_nonce bytea,
    access_token_cipher bytea,
    nonce bytea,
    refresh_token_cipher bytea,
    refresh_token_nonce bytea,
    attempts integer
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    c_max_attempts constant integer := 5;
    c_lease constant interval := interval '15 minutes';
    v_dropped integer;
    v_providers text[];
BEGIN
    WITH spent AS (
        DELETE FROM integrations.erased_grants g
         WHERE g.attempts >= c_max_attempts
           AND (g.claimed_at IS NULL OR g.claimed_at < pg_catalog.now() - c_lease)
        RETURNING g.provider_slug
    )
    SELECT pg_catalog.count(*)::integer, pg_catalog.array_agg(DISTINCT s.provider_slug ORDER BY s.provider_slug)
      INTO v_dropped, v_providers
      FROM spent s;
    IF v_dropped > 0 THEN
        RAISE WARNING '[security.erasure] % erased grant(s) at % were not revoked in % attempts; their sealed copies are deleted',
            v_dropped, pg_catalog.array_to_string(v_providers, ', '), c_max_attempts;
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        VALUES (
            'scheduler:account-erasures:grant_abandoned',
            'warn',
            pg_catalog.format('%s erased grant(s) at %s were not revoked in %s attempts; their sealed copies were deleted',
                v_dropped, pg_catalog.array_to_string(v_providers, ', '), c_max_attempts),
            pg_catalog.now(),
            'server',
            'security.erasure',
            pg_catalog.jsonb_build_object('job', 'account-erasures', 'reason', 'grant_abandoned',
                'grants', v_dropped, 'providers', pg_catalog.to_jsonb(v_providers), 'attempts', c_max_attempts)
        );
    END IF;

    RETURN QUERY
    WITH due AS (
        SELECT g.connection_id
          FROM integrations.erased_grants g
         WHERE g.attempts < c_max_attempts
           AND (g.claimed_at IS NULL OR g.claimed_at < pg_catalog.now() - c_lease)
         ORDER BY g.erased_at, g.connection_id
         LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 500)
           FOR UPDATE OF g SKIP LOCKED
    ),
    claimed AS (
        UPDATE integrations.erased_grants t
           SET attempts = t.attempts + 1, claimed_at = pg_catalog.now()
          FROM due
         WHERE t.connection_id = due.connection_id
        RETURNING t.connection_id, t.provider_slug, t.key_id, t.encryption_alg, t.wrapped_dek,
                  t.wrapped_dek_nonce, t.access_token_cipher, t.nonce, t.refresh_token_cipher,
                  t.refresh_token_nonce, t.attempts, t.erased_at
    )
    SELECT c.connection_id, c.provider_slug, p.auth_config, c.key_id, c.encryption_alg, c.wrapped_dek,
           c.wrapped_dek_nonce, c.access_token_cipher, c.nonce, c.refresh_token_cipher,
           c.refresh_token_nonce, c.attempts
      FROM claimed c
      LEFT JOIN integrations.providers p ON p.slug = c.provider_slug
     ORDER BY c.erased_at, c.connection_id;
END;
$$;

-- What the sweep did with a claim: p_settled rows are deleted (the provider accepted or refused the
-- token, the provider has no revoke endpoint, or the seal will not open), p_retry rows lose their
-- lease and wait for the next run with the attempt counted. An id in both is settled. Answers how
-- many rows it deleted. Service role only.
CREATE OR REPLACE FUNCTION security.settle_erased_grants(p_settled uuid[], p_retry uuid[] DEFAULT '{}'::uuid[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n integer;
BEGIN
    DELETE FROM integrations.erased_grants g
     WHERE g.connection_id = ANY (COALESCE(p_settled, '{}'::uuid[]));
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE integrations.erased_grants g
       SET claimed_at = NULL
     WHERE g.connection_id = ANY (COALESCE(p_retry, '{}'::uuid[]))
       AND g.claimed_at IS NOT NULL;
    RETURN v_n;
END;
$$;
-- #endregion

-- #region 7. Retention periods and the retention sweeps (finance-model.md §17 ⚖️; ERA2, Decision #620)
-- Both erasure windows and every retention period are security.platform_params dials in one shape,
-- {"default": n, "by_country": {"XX": n}} (00005001 [erasure_retention]): n is a whole number >= 1 in
-- the unit the key ends in, and an ISO 3166-1 alpha-2 key overrides the default for that jurisdiction
-- (Decision #336, ruling I1; the values are the owner's §17 table, ⚖️ pending counsel). The sweeps live
-- here with the erasure work, not in 00001400, which the search track edits.

-- The period of one retention class, for one jurisdiction: the country's override when the dial names
-- that country, else its default. NULL when the value that applies is missing, not a number, not whole
-- or below 1, so each caller applies its own fallback and says so; a class this function does not know
-- raises 22023 `retention_class_unknown`. p_country is normalised (trimmed, upper case); NULL or a
-- value that is not two letters reads the default. Definer-internal.
CREATE OR REPLACE FUNCTION security.fn_retention_period(p_class text, p_country text DEFAULT NULL)
RETURNS interval
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_key text;
    v_value jsonb;
    v_country text := pg_catalog.upper(pg_catalog.btrim(p_country));
    v_pick jsonb;
    v_num numeric;
BEGIN
    v_key := CASE p_class
        WHEN 'erasure_freelancer_profile' THEN 'erasure_freelancer_profile_days'
        WHEN 'erasure_account' THEN 'erasure_account_days'
        WHEN 'ledger' THEN 'retention_ledger_years'
        WHEN 'legal_hold' THEN 'retention_legal_hold_years'
        WHEN 'tax_reporting' THEN 'retention_tax_reporting_years'
        WHEN 'dispute' THEN 'retention_dispute_years'
        WHEN 'consent' THEN 'retention_consent_years'
        WHEN 'security_log' THEN 'retention_security_log_months'
        WHEN 'search_query_log' THEN 'retention_search_query_log_days'
    END;
    IF v_key IS NULL THEN
        RAISE EXCEPTION 'retention_class_unknown' USING ERRCODE = '22023', DETAIL = COALESCE(p_class, 'null');
    END IF;

    SELECT p.value INTO v_value FROM security.platform_params p WHERE p.key = v_key;
    IF v_country ~ '^[A-Z]{2}$' AND pg_catalog.jsonb_typeof(v_value -> 'by_country') = 'object' THEN
        v_pick := v_value -> 'by_country' -> v_country;
    END IF;
    IF v_pick IS NULL THEN
        v_pick := v_value -> 'default';
    END IF;
    IF pg_catalog.jsonb_typeof(v_pick) IS DISTINCT FROM 'number' THEN
        RETURN NULL;
    END IF;
    v_num := v_pick::numeric;
    IF v_num < 1 OR v_num <> pg_catalog.trunc(v_num) THEN
        RETURN NULL;
    END IF;

    RETURN CASE
        WHEN v_key LIKE '%\_days' THEN pg_catalog.make_interval(days => LEAST(v_num, 2147483647)::integer)
        WHEN v_key LIKE '%\_months' THEN pg_catalog.make_interval(months => LEAST(v_num, 2147483647)::integer)
        ELSE pg_catalog.make_interval(years => LEAST(v_num, 178956970)::integer)
    END;
END;
$$;

COMMENT ON FUNCTION security.fn_retention_period(text, text) IS
'The period of a retention class (erasure_freelancer_profile, erasure_account, ledger, legal_hold, tax_reporting, dispute, consent, security_log, search_query_log) for a jurisdiction: the dial''s by_country override, else its default. NULL when that value is not a whole number >= 1; an unknown class raises 22023 retention_class_unknown. finance-model.md §17, ⚖️ pending counsel.';

-- How long an erasure of the person waits once scheduled (Decision #336, ruling I1 (b)), as
-- {"days": n, "fallback": bool}, read by the two schedule doors and by org.get_account_lifecycle. The
-- class is erasure_freelancer_profile for a switch to client, which can be undone, and erasure_account
-- for an account deletion or an explicit erasure of the freelancer data. The person's confirmed country
-- (org.user_preferences.country) picks a by_country override. 30 days is the legal ceiling for an
-- explicit request (GDPR Art. 12(3)): a dial that is missing or invalid gives 30 days, so does an
-- erasure_account dial above 30, and either way "fallback" is true so the request row records it.
CREATE OR REPLACE FUNCTION org.fn_erasure_window(p_user uuid, p_class text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    c_ceiling constant integer := 30;
    v_period interval;
    v_days integer;
BEGIN
    IF p_class NOT IN ('erasure_freelancer_profile', 'erasure_account') THEN
        RAISE EXCEPTION 'retention_class_unknown' USING ERRCODE = '22023', DETAIL = COALESCE(p_class, 'null');
    END IF;
    v_period := security.fn_retention_period(
        p_class, (SELECT p.country FROM org.user_preferences p WHERE p.user_id = p_user));
    v_days := pg_catalog.date_part('day', v_period)::integer;
    IF v_days IS NULL OR (p_class = 'erasure_account' AND v_days > c_ceiling) THEN
        RETURN pg_catalog.jsonb_build_object('days', c_ceiling, 'fallback', true);
    END IF;
    RETURN pg_catalog.jsonb_build_object('days', v_days, 'fallback', false);
END;
$$;

-- An unusable retention dial never widens a sweep: the run falls back to §17's period, raises a
-- WARNING and writes one ops.log_entries row, `scheduler:<job>:invalid_dial` at warn, in p_scope.
CREATE OR REPLACE FUNCTION security.fn_log_retention_fallback(
    p_job text,
    p_scope text,
    p_key text,
    p_fallback text,
    p_data jsonb
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_value jsonb;
BEGIN
    SELECT p.value INTO v_value FROM security.platform_params p WHERE p.key = p_key;
    RAISE WARNING '[%] % is %; the value that applies is not a whole number >= 1, so % is kept',
        p_scope, p_key, COALESCE(v_value::text, 'missing'), p_fallback;
    INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
    VALUES (
        pg_catalog.format('scheduler:%s:invalid_dial', p_job),
        'warn',
        pg_catalog.format('%s is %s; the value that applies is not a whole number >= 1, so %s was kept',
            p_key, COALESCE(v_value::text, 'missing'), p_fallback),
        pg_catalog.now(),
        'server',
        p_scope,
        pg_catalog.jsonb_build_object('job', p_job, 'reason', 'invalid_dial', 'key', p_key, 'value', v_value)
            || COALESCE(p_data, '{}'::jsonb)
    );
END;
$$;

-- Search query logs (OPS4, Decision #515). The scheduler's `search-query-log-retention` job (daily at
-- 04:36; 00005060 registers it by this name) calls this with no arguments. The period is
-- security.fn_retention_period('search_query_log'); a query log has no country, so the default
-- applies. An unusable dial keeps §17's 90 days and says so (security.fn_log_retention_fallback, scope
-- `search.retention`). Rows go oldest first in batches of p_batch, each locked SKIP LOCKED and
-- re-checked under the lock, until a batch comes back short, and at most 20 batches a run so it cannot
-- hold the table. A run that stops at the cap with rows still due says so the same way, and the next
-- run carries on. A period longer than the calendar reaches back keeps every row. A row with no
-- created_at has no age and is never deleted. p_now moves the clock for probes. Returns how many rows
-- were deleted. Service role and scheduler only.
CREATE OR REPLACE FUNCTION search.fn_prune_query_logs(
    p_batch integer DEFAULT 5000,
    p_now timestamptz DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    c_job constant text := 'search-query-log-retention';
    c_fallback_days constant integer := 90;
    c_max_batches constant integer := 20;
    v_batch integer := GREATEST(COALESCE(p_batch, 5000), 1);
    v_period interval;
    v_cutoff timestamptz;
    v_deleted integer := 0;
    v_total integer := 0;
    v_runs integer := 0;
BEGIN
    v_period := security.fn_retention_period('search_query_log', NULL);
    IF v_period IS NULL THEN
        v_period := pg_catalog.make_interval(days => c_fallback_days);
        PERFORM security.fn_log_retention_fallback(c_job, 'search.retention', 'retention_search_query_log_days',
            c_fallback_days || ' days', pg_catalog.jsonb_build_object('fallback_days', c_fallback_days));
    END IF;

    BEGIN
        v_cutoff := COALESCE(p_now, pg_catalog.now()) - v_period;
    EXCEPTION WHEN datetime_field_overflow THEN
        RETURN 0;
    END;

    WHILE v_runs < c_max_batches LOOP
        WITH due AS (
            SELECT q.id
              FROM search.query_logs q
             WHERE q.created_at < v_cutoff
             ORDER BY q.created_at
             LIMIT v_batch
               FOR UPDATE SKIP LOCKED
        )
        DELETE FROM search.query_logs q
         USING due
         WHERE q.id = due.id
           AND q.created_at < v_cutoff;
        GET DIAGNOSTICS v_deleted = ROW_COUNT;
        v_total := v_total + v_deleted;
        v_runs := v_runs + 1;
        EXIT WHEN v_deleted < v_batch;
    END LOOP;

    IF v_deleted = v_batch AND EXISTS (SELECT 1 FROM search.query_logs q WHERE q.created_at < v_cutoff) THEN
        RAISE WARNING '[search.retention] % stopped at % batches of %: query logs past % remain',
            c_job, c_max_batches, v_batch, v_period;
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        VALUES (
            pg_catalog.format('scheduler:%s:backlog', c_job),
            'warn',
            pg_catalog.format('the prune stopped at %s batches of %s with query logs past %s remaining; the next run carries on',
                c_max_batches, v_batch, v_period),
            pg_catalog.now(),
            'server',
            'search.retention',
            pg_catalog.jsonb_build_object('job', c_job, 'reason', 'backlog', 'deleted', v_total,
                'batches', c_max_batches, 'batch', v_batch, 'days', pg_catalog.date_part('day', v_period)::integer)
        );
    END IF;

    RETURN v_total;
END;
$$;

-- Security and auth logs (§17: 12 months, `retention_security_log_months`). The scheduler's
-- `security-log-retention` job (daily at 04:58; 00005060) calls this with no arguments. Past the period:
--   - security.audit_logs rows lose their network detail, ip and user_agent. The rows stay, because
--     some are the consent and lifecycle records the consent class keeps (Decision #616 keeps them
--     through an erasure too).
--   - GoTrue's auth.audit_log_entries rows are deleted: a sign-in trail past its retention, the
--     security-log class (finance-model.md §17), named in database/security/Functions.md.
-- and the four other logs ERA1 classed in the same 12-month class (PRD-C41, Decision #741),
-- each by its own rule, named in its schema's Functions.md:
--   - ops.log_entries rows are deleted: a diagnostic log whose person detail is spread through
--     free-text and jsonb columns (user_id, user_agent, url, path, message, request, response, data),
--     so no blank could be trusted to reach it all; the table's own contract names retention pruning
--     as its one hard delete. No reader needs an older row: the money checks look back 30 days and
--     the alert sweep and its dead-man read the newest rows.
--   - integrations.connection_audit and integrations.plugin_audit rows are deleted: the person's own
--     consent trail, keyed on user_id, which is NOT NULL, so a row cannot outlive its person column.
--     A live connection keeps its own connected_at.
--   - scheduling.call_audit rows lose actor_user_id and detail (a cancellation reason in the person's
--     words) and stay: the call's history, its statuses and times, is the other party's record too.
-- An unusable dial keeps 12 months and says so (scope `security.retention`). Each table goes oldest
-- first in batches of p_batch under SKIP LOCKED, re-checked under the lock, at most 20 batches a run
-- each; a run that stops at the cap with rows still due in any table writes one
-- `scheduler:security-log-retention:backlog` row naming them, and the next run carries on. A row with
-- no created_at is never touched. p_now moves the clock for probes. Returns {"audit_logs_blanked",
-- "auth_audit_deleted", "log_entries_deleted", "connection_audit_deleted", "plugin_audit_deleted",
-- "call_audit_blanked"}, each a count. Service role and scheduler only.
CREATE OR REPLACE FUNCTION security.fn_prune_security_logs(
    p_batch integer DEFAULT 5000,
    p_now timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    c_job constant text := 'security-log-retention';
    c_fallback_months constant integer := 12;
    c_max_batches constant integer := 20;
    v_batch integer := GREATEST(COALESCE(p_batch, 5000), 1);
    v_period interval;
    v_cutoff timestamptz;
    v_log_cutoff timestamptz;
    v_n integer := 0;
    v_runs integer;
    v_blanked integer := 0;
    v_deleted integer := 0;
    v_log_deleted integer := 0;
    v_connection_deleted integer := 0;
    v_plugin_deleted integer := 0;
    v_call_blanked integer := 0;
    v_backlog text[] := '{}'::text[];
BEGIN
    v_period := security.fn_retention_period('security_log', NULL);
    IF v_period IS NULL THEN
        v_period := pg_catalog.make_interval(months => c_fallback_months);
        PERFORM security.fn_log_retention_fallback(c_job, 'security.retention', 'retention_security_log_months',
            c_fallback_months || ' months', pg_catalog.jsonb_build_object('fallback_months', c_fallback_months));
    END IF;

    BEGIN
        v_cutoff := COALESCE(p_now, pg_catalog.now()) - v_period;
    EXCEPTION WHEN datetime_field_overflow THEN
        RETURN pg_catalog.jsonb_build_object('audit_logs_blanked', 0, 'auth_audit_deleted', 0,
            'log_entries_deleted', 0, 'connection_audit_deleted', 0, 'plugin_audit_deleted', 0,
            'call_audit_blanked', 0);
    END;

    v_runs := 0;
    WHILE v_runs < c_max_batches LOOP
        WITH due AS (
            SELECT a.id
              FROM security.audit_logs a
             WHERE a.created_at < v_cutoff
               AND (a.ip IS NOT NULL OR a.user_agent IS NOT NULL)
             ORDER BY a.created_at
             LIMIT v_batch
               FOR UPDATE SKIP LOCKED
        )
        UPDATE security.audit_logs a
           SET ip = NULL, user_agent = NULL
          FROM due
         WHERE a.id = due.id
           AND a.created_at < v_cutoff;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_blanked := v_blanked + v_n;
        v_runs := v_runs + 1;
        EXIT WHEN v_n < v_batch;
    END LOOP;
    IF v_n = v_batch AND EXISTS (
        SELECT 1 FROM security.audit_logs a
         WHERE a.created_at < v_cutoff AND (a.ip IS NOT NULL OR a.user_agent IS NOT NULL)
    ) THEN
        v_backlog := pg_catalog.array_append(v_backlog, 'security.audit_logs');
    END IF;

    v_n := 0;
    v_runs := 0;
    WHILE v_runs < c_max_batches LOOP
        WITH due AS (
            SELECT e.id
              FROM auth.audit_log_entries e
             WHERE e.created_at < v_cutoff
             ORDER BY e.created_at
             LIMIT v_batch
               FOR UPDATE SKIP LOCKED
        )
        DELETE FROM auth.audit_log_entries e
         USING due
         WHERE e.id = due.id
           AND e.created_at < v_cutoff;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_deleted := v_deleted + v_n;
        v_runs := v_runs + 1;
        EXIT WHEN v_n < v_batch;
    END LOOP;
    IF v_n = v_batch AND EXISTS (SELECT 1 FROM auth.audit_log_entries e WHERE e.created_at < v_cutoff) THEN
        v_backlog := pg_catalog.array_append(v_backlog, 'auth.audit_log_entries');
    END IF;

    -- ops.log_entries: deleted. Its cutoff never passes now, so a p_now in the future cannot reach
    -- this run's own warning rows, which are dated now.
    v_log_cutoff := LEAST(v_cutoff, pg_catalog.now());
    v_n := 0;
    v_runs := 0;
    WHILE v_runs < c_max_batches LOOP
        WITH due AS (
            SELECT l.id
              FROM ops.log_entries l
             WHERE l.created_at < v_log_cutoff
             ORDER BY l.created_at
             LIMIT v_batch
               FOR UPDATE SKIP LOCKED
        )
        DELETE FROM ops.log_entries l
         USING due
         WHERE l.id = due.id
           AND l.created_at < v_log_cutoff;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_log_deleted := v_log_deleted + v_n;
        v_runs := v_runs + 1;
        EXIT WHEN v_n < v_batch;
    END LOOP;
    IF v_n = v_batch AND EXISTS (SELECT 1 FROM ops.log_entries l WHERE l.created_at < v_log_cutoff) THEN
        v_backlog := pg_catalog.array_append(v_backlog, 'ops.log_entries');
    END IF;

    -- integrations.connection_audit: deleted.
    v_n := 0;
    v_runs := 0;
    WHILE v_runs < c_max_batches LOOP
        WITH due AS (
            SELECT a.id
              FROM integrations.connection_audit a
             WHERE a.created_at < v_cutoff
             ORDER BY a.created_at
             LIMIT v_batch
               FOR UPDATE SKIP LOCKED
        )
        DELETE FROM integrations.connection_audit a
         USING due
         WHERE a.id = due.id
           AND a.created_at < v_cutoff;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_connection_deleted := v_connection_deleted + v_n;
        v_runs := v_runs + 1;
        EXIT WHEN v_n < v_batch;
    END LOOP;
    IF v_n = v_batch AND EXISTS (SELECT 1 FROM integrations.connection_audit a WHERE a.created_at < v_cutoff) THEN
        v_backlog := pg_catalog.array_append(v_backlog, 'integrations.connection_audit');
    END IF;

    -- integrations.plugin_audit: deleted.
    v_n := 0;
    v_runs := 0;
    WHILE v_runs < c_max_batches LOOP
        WITH due AS (
            SELECT a.id
              FROM integrations.plugin_audit a
             WHERE a.created_at < v_cutoff
             ORDER BY a.created_at
             LIMIT v_batch
               FOR UPDATE SKIP LOCKED
        )
        DELETE FROM integrations.plugin_audit a
         USING due
         WHERE a.id = due.id
           AND a.created_at < v_cutoff;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_plugin_deleted := v_plugin_deleted + v_n;
        v_runs := v_runs + 1;
        EXIT WHEN v_n < v_batch;
    END LOOP;
    IF v_n = v_batch AND EXISTS (SELECT 1 FROM integrations.plugin_audit a WHERE a.created_at < v_cutoff) THEN
        v_backlog := pg_catalog.array_append(v_backlog, 'integrations.plugin_audit');
    END IF;

    -- scheduling.call_audit: the person and their words blanked, the row kept.
    v_n := 0;
    v_runs := 0;
    WHILE v_runs < c_max_batches LOOP
        WITH due AS (
            SELECT a.id
              FROM scheduling.call_audit a
             WHERE a.created_at < v_cutoff
               AND (a.actor_user_id IS NOT NULL OR a.detail IS NOT NULL)
             ORDER BY a.created_at
             LIMIT v_batch
               FOR UPDATE SKIP LOCKED
        )
        UPDATE scheduling.call_audit a
           SET actor_user_id = NULL, detail = NULL
          FROM due
         WHERE a.id = due.id
           AND a.created_at < v_cutoff;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_call_blanked := v_call_blanked + v_n;
        v_runs := v_runs + 1;
        EXIT WHEN v_n < v_batch;
    END LOOP;
    IF v_n = v_batch AND EXISTS (
        SELECT 1 FROM scheduling.call_audit a
         WHERE a.created_at < v_cutoff AND (a.actor_user_id IS NOT NULL OR a.detail IS NOT NULL)
    ) THEN
        v_backlog := pg_catalog.array_append(v_backlog, 'scheduling.call_audit');
    END IF;

    IF pg_catalog.cardinality(v_backlog) > 0 THEN
        RAISE WARNING '[security.retention] % stopped at % batches of % with rows past % left in %',
            c_job, c_max_batches, v_batch, v_period, pg_catalog.array_to_string(v_backlog, ', ');
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        VALUES (
            pg_catalog.format('scheduler:%s:backlog', c_job),
            'warn',
            pg_catalog.format('the prune stopped at %s batches of %s with rows past %s left in %s; the next run carries on',
                c_max_batches, v_batch, v_period, pg_catalog.array_to_string(v_backlog, ', ')),
            pg_catalog.now(),
            'server',
            'security.retention',
            pg_catalog.jsonb_build_object('job', c_job, 'reason', 'backlog', 'tables', pg_catalog.to_jsonb(v_backlog),
                'audit_logs_blanked', v_blanked, 'auth_audit_deleted', v_deleted,
                'log_entries_deleted', v_log_deleted, 'connection_audit_deleted', v_connection_deleted,
                'plugin_audit_deleted', v_plugin_deleted, 'call_audit_blanked', v_call_blanked,
                'batches', c_max_batches, 'batch', v_batch)
        );
    END IF;

    RETURN pg_catalog.jsonb_build_object('audit_logs_blanked', v_blanked, 'auth_audit_deleted', v_deleted,
        'log_entries_deleted', v_log_deleted, 'connection_audit_deleted', v_connection_deleted,
        'plugin_audit_deleted', v_plugin_deleted, 'call_audit_blanked', v_call_blanked);
END;
$$;
-- #endregion

-- #region 8. The legal hold, the erasure tombstone and the restore replay (ERA4, Decision #631)
-- Decision #336, ruling I1 (a) and the backup statement (⚖️ pending counsel); the off-database copy is
-- Decision #610 (B). Every function here is the service role's or internal.

-- Whether the person has money or KYC records a retention class keeps: an escrow they paid or were paid
-- from, ledger rows or payouts on their own wallets, a payout account, an order they own, or a
-- verification case. A person with none leaves no hold.
CREATE OR REPLACE FUNCTION security.fn_has_retained_records(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM finance.escrows e
                    WHERE e.payer_user_id = p_user OR (e.payee_type = 'freelancer' AND e.payee_id = p_user))
        OR EXISTS (SELECT 1 FROM finance.wallets w JOIN finance.transactions t ON t.wallet_id = w.id
                    WHERE w.owner_type IN ('user', 'freelancer') AND w.owner_id = p_user)
        OR EXISTS (SELECT 1 FROM finance.wallets w JOIN finance.payouts p ON p.wallet_id = w.id
                    WHERE w.owner_type IN ('user', 'freelancer') AND w.owner_id = p_user)
        OR EXISTS (SELECT 1 FROM finance.payout_accounts a
                    WHERE a.owner_type IN ('user', 'freelancer') AND a.owner_id = p_user)
        OR EXISTS (SELECT 1 FROM finance.orders o WHERE o.owner_type = 'user' AND o.owner_id = p_user)
        OR EXISTS (SELECT 1 FROM finance.verification_cases v
                    WHERE v.subject_type IN ('user', 'freelancer') AND v.subject_id = p_user);
$$;

-- Capture the hold BEFORE the erasure blanks the profile (org.fn_erase_account calls this first): the
-- identity set as one Vault secret (legal name, date of birth, country, the Stripe payout-account
-- references and the verification-case references), and the dates its classes run from. Writes nothing
-- for a person with no retained records; a second call for the same person changes nothing. Answers the
-- hold's id, or NULL. Internal.
CREATE OR REPLACE FUNCTION security.fn_capture_legal_hold(p_user uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
    v_set jsonb;
    v_country text;
    v_last_ledger timestamptz;
    v_dispute timestamptz;
    v_secret uuid;
BEGIN
    SELECT h.id INTO v_id FROM security.legal_hold_identities h WHERE h.subject_id = p_user;
    IF FOUND OR NOT security.fn_has_retained_records(p_user) THEN
        RETURN v_id;
    END IF;

    SELECT p.country INTO v_country FROM org.user_preferences p WHERE p.user_id = p_user;

    SELECT jsonb_build_object(
        'subject_id', p_user,
        'legal_name', NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
        'date_of_birth', u.dob,
        'country', COALESCE(v_country, u.country),
        'stripe', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('provider', a.provider, 'account_id', a.account_id,
                                                'owner_type', a.owner_type) ORDER BY a.account_id)
              FROM finance.payout_accounts a
             WHERE a.owner_type IN ('user', 'freelancer') AND a.owner_id = p_user), '[]'::jsonb),
        'kyc', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('provider', v.provider, 'reference', v.provider_ref,
                                                'status', v.status, 'subject_type', v.subject_type)
                             ORDER BY v.provider, v.provider_ref)
              FROM finance.verification_cases v
             WHERE v.subject_type IN ('user', 'freelancer') AND v.subject_id = p_user), '[]'::jsonb)
    ) INTO v_set
      FROM org.users_public u
     WHERE u.user_id = p_user;
    IF v_set IS NULL THEN
        v_set := jsonb_build_object('subject_id', p_user, 'legal_name', NULL, 'date_of_birth', NULL,
                                    'country', v_country, 'stripe', '[]'::jsonb, 'kyc', '[]'::jsonb);
    END IF;

    SELECT max(t.created_at) INTO v_last_ledger
      FROM finance.wallets w JOIN finance.transactions t ON t.wallet_id = w.id
     WHERE w.owner_type IN ('user', 'freelancer') AND w.owner_id = p_user;
    SELECT max(d.resolved_at) INTO v_dispute
      FROM finance.disputes d JOIN finance.escrows e ON e.id = d.escrow_id
     WHERE e.payer_user_id = p_user OR (e.payee_type = 'freelancer' AND e.payee_id = p_user);

    v_secret := vault.create_secret(v_set::text, 'legal-hold:' || p_user::text,
                                    'IDENTITY ERA4 legal-hold identity set (Decision #631; ruling I1 (a))');

    INSERT INTO security.legal_hold_identities (subject_id, vault_secret_id, jurisdiction, relationship_ended_at,
                                                ledger_year_ended_at, dispute_closed_at, is_seller)
    VALUES (
        p_user,
        v_secret,
        CASE WHEN v_country ~ '^[A-Z]{2}$' THEN v_country END,
        now(),
        CASE WHEN v_last_ledger IS NOT NULL
             THEN date_trunc('year', v_last_ledger AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 year' END,
        v_dispute,
        EXISTS (SELECT 1 FROM org.freelancer_profiles f WHERE f.user_id = p_user)
            OR EXISTS (SELECT 1 FROM finance.escrows e WHERE e.payee_type = 'freelancer' AND e.payee_id = p_user)
    )
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

-- When a hold has served every class it applies to, from the CURRENT dials read with its jurisdiction:
-- the legal-hold class from the relationship's end; the ledger class from the end of its last financial
-- year; for a seller, the tax-reporting class from the relationship's end; and the dispute class from
-- the last close. The latest of them; NULL (never due) when an applicable dial is unusable, so a broken
-- dial keeps the hold rather than purging it early. STABLE; internal.
CREATE OR REPLACE FUNCTION security.fn_legal_hold_due_at(p_hold uuid)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    h security.legal_hold_identities;
    v_hold interval;
    v_ledger interval;
    v_tax interval;
    v_dispute interval;
BEGIN
    SELECT * INTO h FROM security.legal_hold_identities x WHERE x.id = p_hold;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_hold := security.fn_retention_period('legal_hold', h.jurisdiction);
    v_ledger := CASE WHEN h.ledger_year_ended_at IS NOT NULL THEN security.fn_retention_period('ledger', h.jurisdiction) END;
    v_tax := CASE WHEN h.is_seller THEN security.fn_retention_period('tax_reporting', h.jurisdiction) END;
    v_dispute := CASE WHEN h.dispute_closed_at IS NOT NULL THEN security.fn_retention_period('dispute', h.jurisdiction) END;
    IF v_hold IS NULL
       OR (h.ledger_year_ended_at IS NOT NULL AND v_ledger IS NULL)
       OR (h.is_seller AND v_tax IS NULL)
       OR (h.dispute_closed_at IS NOT NULL AND v_dispute IS NULL) THEN
        RETURN NULL;
    END IF;
    BEGIN
        RETURN GREATEST(
            h.relationship_ended_at + v_hold,
            h.ledger_year_ended_at + v_ledger,
            h.relationship_ended_at + v_tax,
            h.dispute_closed_at + v_dispute
        );
    EXCEPTION WHEN datetime_field_overflow THEN
        RETURN NULL;
    END;
END;
$$;

-- The daily security-legal-hold-purge job: every hold due by p_now (default now()) loses its Vault secret
-- and its row: the purpose of the hold is spent, so the identity set is destroyed (a lawful hard delete
-- under the legal-hold class, named in database/security/Functions.md). One audit row per purge,
-- `security.legal_hold_purged`, naming no personal data. Holds are locked SKIP LOCKED. Answers how many
-- were purged. Service role and scheduler only.
CREATE OR REPLACE FUNCTION security.fn_purge_legal_holds(p_now timestamptz DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now timestamptz := COALESCE(p_now, now());
    h record;
    v_due timestamptz;
    v_done integer := 0;
BEGIN
    FOR h IN
        SELECT x.id, x.subject_id, x.vault_secret_id
          FROM security.legal_hold_identities x
         ORDER BY x.created_at
           FOR UPDATE SKIP LOCKED
    LOOP
        v_due := security.fn_legal_hold_due_at(h.id);
        CONTINUE WHEN v_due IS NULL OR v_due > v_now;
        DELETE FROM vault.secrets s WHERE s.id = h.vault_secret_id;
        DELETE FROM security.legal_hold_identities x WHERE x.id = h.id;
        INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
        VALUES (h.subject_id, 'security.legal_hold_purged', 'security.legal_hold_identities', h.id,
                jsonb_build_object('due_at', v_due));
        v_done := v_done + 1;
    END LOOP;
    RETURN v_done;
END;
$$;

-- After a PITR restore (the SYSTEM_ARCHITECTURE runbook): re-apply every erasure the log holds after
-- p_since, oldest first, through the same idempotent erasure functions (ERA1), and mark a request the
-- restore brought back as `scheduled` completed at its logged time. The runbook first imports the
-- exported or bucket-held tombstones into security.erasure_log. Answers how many tombstones were
-- replayed. Service role only.
CREATE OR REPLACE FUNCTION security.replay_erasures(p_since timestamptz)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r security.erasure_log;
    v_done integer := 0;
BEGIN
    IF p_since IS NULL THEN
        RAISE EXCEPTION 'replay_since_required' USING ERRCODE = '22023';
    END IF;
    FOR r IN
        SELECT * FROM security.erasure_log l WHERE l.erased_at > p_since ORDER BY l.erased_at, l.subject_id
    LOOP
        IF r.scope = 'account' THEN
            PERFORM org.fn_erase_account(r.subject_id);
        ELSE
            PERFORM org.fn_erase_freelancer_profile(r.subject_id);
        END IF;
        UPDATE org.deletion_requests d
           SET status = 'completed', completed_at = r.erased_at
         WHERE d.user_id = r.subject_id AND d.scope = r.scope AND d.status = 'scheduled';
        v_done := v_done + 1;
    END LOOP;
    RETURN v_done;
END;
$$;

-- The erasure sweep's copy of the tombstone (Decision #610 (B)): the logged erasures no export has
-- confirmed, oldest first, at most p_limit (1–1000), and the confirmation of the ones the external
-- bucket accepted. A tombstone is re-sent until confirmed; the PUT is idempotent (one object per
-- tombstone). Service role only.
CREATE OR REPLACE FUNCTION security.claim_unexported_tombstones(p_limit integer DEFAULT 100)
RETURNS TABLE (subject_id uuid, scope text, erased_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT l.subject_id, l.scope, l.erased_at
      FROM security.erasure_log l
     WHERE NOT EXISTS (SELECT 1 FROM security.erasure_log_exports x
                        WHERE x.subject_id = l.subject_id AND x.scope = l.scope AND x.erased_at = l.erased_at)
     ORDER BY l.erased_at, l.subject_id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000);
$$;

CREATE OR REPLACE FUNCTION security.confirm_tombstones_exported(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n integer;
BEGIN
    INSERT INTO security.erasure_log_exports (subject_id, scope, erased_at)
    SELECT l.subject_id, l.scope, l.erased_at
      FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb)) AS x (subject_id uuid, scope text, erased_at timestamptz)
      JOIN security.erasure_log l ON l.subject_id = x.subject_id AND l.scope = x.scope AND l.erased_at = x.erased_at
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END;
$$;
-- #endregion
