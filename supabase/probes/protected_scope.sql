-- =============================================================================================
-- Probe: the protected phase beyond an engagement (T&S P2b; Decision #340 ruling T1, #622 (B), (C)).
--   1. The two dials read 30; the window and decision columns exist and pair; no client writes the
--      window; the helpers are no client's.
--   2. The marketplace window: a cold service inquiry is masked on day 0 and not on day 31.
--   3. The early close: masked by the window until the pair's first funding, then by the engagement
--      until the Unlock, then not at all; an Unlock without a funding leaves the window open.
--   4. Connected people (Decision #622 (C)): long-standing mutual followers, a shared team or
--      business, a completed project. A follow made a minute before the thread does not count.
--   5. A group of strangers is held like a cold DM, a group of connected people is not, and adding a
--      stranger arms it.
--   6. Re-arming: a Contact on a live listing that reuses an old DM re-arms it, a plain Message does
--      not; a hiring request and a quote re-arm; a connected pair never.
--   7. The cooling-off: a rejected or withdrawn application and a declined, withdrawn or expired
--      invitation keep the pair masked inside protected_cooling_off_days and not after.
--   8. A cancelled project's DM lifts after the cooling-off; its stage room stays in phase.
-- Every case asks the send door (comms.fn_send_is_protected, Tier 1) and the mask (Tier 2) together,
-- so each row proves Tier 1 refuses exactly where Tier 2 masks, each way. Times are backdated inside
-- the transaction.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/protected_scope.sql
-- A clean run prints only PASS notices; any gap raises `FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

-- #region 0. Helpers (as postgres)
CREATE FUNCTION pg_temp.ok(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %', p_what;
    END IF;
    RAISE NOTICE 'PASS %', p_what;
END;
$$;

-- The SQLSTATE a statement raises, or NULL when it succeeds.
CREATE FUNCTION pg_temp.refused(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE;
END;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.refused(text) TO authenticated;

-- Act as a signed-in person for the rest of the transaction (auth.uid()).
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- A fresh adult with no ties to anyone; a freelancer profile too, so a seat can name them.
CREATE FUNCTION pg_temp.person(p_tag text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v uuid := gen_random_uuid();
BEGIN
    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, email_confirmed_at)
    VALUES (v, 'p2b-probe-' || v || '@projective.invalid', 'authenticated', 'authenticated', '{}'::jsonb, now());
    INSERT INTO org.users_public (user_id, username, dob, first_name, last_name, visibility)
    VALUES (v, 'p2bprobe_' || p_tag || '_' || left(replace(v::text, '-', ''), 10), DATE '1990-01-01',
            'Probe', upper(p_tag), 'public');
    INSERT INTO org.freelancer_profiles (user_id) VALUES (v);
    RETURN v;
END;
$$;

-- p_a's one-to-one conversation with p_b, through the opener (a profile's Message, or a Contact on
-- p_listing).
CREATE FUNCTION pg_temp.dm(p_a uuid, p_b uuid, p_listing uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.act(p_a);
    RETURN (comms.get_or_create_dm_thread(p_b, p_listing) ->> 'thread_id')::uuid;
END;
$$;

-- Close a conversation's window as if it was armed p_days ago (30-day window).
CREATE FUNCTION pg_temp.armed_ago(p_thread uuid, p_days integer) RETURNS void LANGUAGE sql AS $$
    UPDATE comms.dm_threads
       SET marketplace_window_armed_at = now() - make_interval(days => p_days),
           marketplace_window_until = now() - make_interval(days => p_days) + interval '30 days'
     WHERE id = p_thread;
$$;

-- One probe row: the send door's answer and the stored message, both against p_expect.
CREATE FUNCTION pg_temp.expect(p_thread uuid, p_sender uuid, p_expect boolean, p_what text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_door boolean;
    v_masked boolean;
    v_body text;
BEGIN
    PERFORM pg_temp.act(p_sender);
    v_door := comms.fn_send_is_protected('thread', p_thread);
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
    VALUES (p_thread, p_sender, 'Call me on +44 7700 900123')
    RETURNING pii_masked, body INTO v_masked, v_body;
    PERFORM pg_temp.ok(v_door = p_expect AND v_masked = p_expect
                       AND (v_body = 'Call me on +44 7700 900123') = NOT p_expect,
        format('%s: %s (door %s, stored %L)', p_what, CASE WHEN p_expect THEN 'protected' ELSE 'open' END,
               v_door, v_body));
END;
$$;

-- An active brief of p_owner with one stage, on which each of p_seats holds an accepted seat.
CREATE FUNCTION pg_temp.brief(p_owner uuid, p_seats uuid[], p_title text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v uuid := gen_random_uuid();
    v_stage uuid;
    f uuid;
BEGIN
    INSERT INTO projects.projects (id, owner_user_id, title, status, visibility, currency, budget_type)
    VALUES (v, p_owner, p_title, 'active', 'public', 'USD', 'fixed_price');
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v, 'Build', 1) RETURNING id INTO v_stage;
    FOREACH f IN ARRAY p_seats LOOP
        INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
        VALUES (v_stage, 'freelancer', f, p_owner, 'accepted');
    END LOOP;
    RETURN v;
END;
$$;
-- #endregion

-- #region 1. Schema, dials, writers
SELECT pg_temp.ok(comms.fn_marketplace_window_days() = 30 AND projects.fn_cooling_off_days() = 30,
    '1a the marketplace window and the cooling-off are both 30 days (#622 (B))');
SELECT pg_temp.ok((SELECT count(*) FROM security.platform_params
                    WHERE key IN ('protected_marketplace_window_days', 'protected_cooling_off_days')
                      AND value = '30'::jsonb) = 2,
    '1b both dials are seeded at 30 (00005001)');
SELECT pg_temp.ok((SELECT count(*) FROM information_schema.columns
                    WHERE (table_schema, table_name, column_name) IN (
                        ('comms', 'dm_threads', 'marketplace_window_armed_at'),
                        ('comms', 'dm_threads', 'marketplace_window_until'),
                        ('projects', 'project_applications', 'decided_at'),
                        ('projects', 'project_invitations', 'revoked_at'))
                      AND data_type = 'timestamp with time zone') = 4,
    '1c the window and the decision instants are timestamptz columns');
SELECT pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM comms.dm_threads t
         WHERE (t.marketplace_window_until IS NULL) <> (t.marketplace_window_armed_at IS NULL)
            OR (t.kind = 'entity_channel' AND t.marketplace_window_until IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM projects.project_applications a WHERE (a.status = 'pending') <> (a.decided_at IS NULL))
    AND NOT EXISTS (SELECT 1 FROM projects.project_invitations i WHERE (i.status = 'revoked') <> (i.revoked_at IS NOT NULL)),
    '1d every seeded row pairs its window and its decision instant (no entity channel has a window)');

DO $$
DECLARE
    v_fn text;
BEGIN
    FOREACH v_fn IN ARRAY ARRAY[
        'comms.fn_dm_is_protected(uuid,uuid,uuid)', 'comms.fn_dm_window_open(uuid,uuid)',
        'comms.fn_dm_cooling_off(uuid,uuid)', 'comms.fn_dm_pair_connected(uuid,uuid,timestamptz)',
        'comms.fn_dm_has_unconnected(uuid,uuid,timestamptz)', 'comms.fn_arm_dm_window(uuid,timestamptz)',
        'comms.fn_rearm_dm_window(uuid,uuid)', 'comms.fn_marketplace_window_days()',
        'comms.tg_arm_dm_window()', 'projects.fn_cooling_off_days()', 'projects.fn_cooling_off_projects(uuid)',
        'projects.fn_dm_engagement_protected(uuid)', 'projects.tg_stamp_request_decision()'
    ] LOOP
        PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
                           AND NOT has_function_privilege('anon', v_fn, 'EXECUTE'),
            format('1e %s is no client''s', v_fn));
    END LOOP;
END $$;
-- #endregion

-- #region Fixtures
DO $$
DECLARE
    v_listing uuid;
    v_seller uuid;
    v_team uuid;
    v_ta uuid;
    v_tb uuid;
    v_biz uuid;
    v_ba uuid;
    v_bb uuid;
BEGIN
    SELECT l.id, l.owner_user_id INTO v_listing, v_seller
      FROM catalogue.listings l
     WHERE l.status = 'published'::catalogue.listing_status
     ORDER BY l.id LIMIT 1;
    IF v_listing IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: a published listing (deno task db:reset)'; END IF;
    PERFORM set_config('probe.listing', v_listing::text, true);
    PERFORM set_config('probe.seller', v_seller::text, true);

    SELECT a.team_id, a.user_id, b.user_id INTO v_team, v_ta, v_tb
      FROM org.team_members a JOIN org.team_members b ON b.team_id = a.team_id AND b.user_id > a.user_id
     WHERE a.status = 'active' AND b.status = 'active'
     ORDER BY a.team_id, a.user_id, b.user_id LIMIT 1;
    SELECT a.business_id, a.user_id, b.user_id INTO v_biz, v_ba, v_bb
      FROM org.business_members a JOIN org.business_members b ON b.business_id = a.business_id AND b.user_id > a.user_id
     WHERE a.status = 'active' AND b.status = 'active'
     ORDER BY a.business_id, a.user_id, b.user_id LIMIT 1;
    IF v_ta IS NULL OR v_ba IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: two members of one team and of one business'; END IF;
    PERFORM set_config('probe.team_a', v_ta::text, true);
    PERFORM set_config('probe.team_b', v_tb::text, true);
    PERFORM set_config('probe.biz_a', v_ba::text, true);
    PERFORM set_config('probe.biz_b', v_bb::text, true);
END $$;
-- #endregion

-- #region 2. The marketplace window
DO $$
DECLARE
    v_buyer uuid := pg_temp.person('buyer');
    v_seller uuid := current_setting('probe.seller')::uuid;
    v_t uuid;
    v_kind comms.conversation_kind;
    v_armed timestamptz;
    v_until timestamptz;
BEGIN
    v_t := pg_temp.dm(v_buyer, v_seller, current_setting('probe.listing')::uuid);
    SELECT kind, marketplace_window_armed_at, marketplace_window_until INTO v_kind, v_armed, v_until
      FROM comms.dm_threads WHERE id = v_t;
    PERFORM pg_temp.ok(v_kind = 'service_inquiry' AND v_armed = now() AND v_until = now() + interval '30 days',
        format('2a a Contact on a listing opens a service inquiry armed now for 30 days (%s, %s → %s)', v_kind, v_armed, v_until));
    PERFORM pg_temp.expect(v_t, v_buyer, true, '2b a cold service inquiry on day 0, the buyer');
    PERFORM pg_temp.expect(v_t, v_seller, true, '2c a cold service inquiry on day 0, the seller');
    PERFORM pg_temp.armed_ago(v_t, 31);
    PERFORM pg_temp.expect(v_t, v_buyer, false, '2d the same inquiry on day 31');
END $$;
-- #endregion

-- #region 3. The early close: the window, then the engagement, then the Unlock
DO $$
DECLARE
    v_client uuid := pg_temp.person('client');
    v_hired uuid := pg_temp.person('hired');
    v_client2 uuid := pg_temp.person('client2');
    v_hired2 uuid := pg_temp.person('hired2');
    v_t uuid;
    v_t2 uuid;
    v_p uuid;
    v_p2 uuid;
BEGIN
    v_t := pg_temp.dm(v_client, v_hired);
    PERFORM pg_temp.ok((SELECT marketplace_window_until FROM comms.dm_threads WHERE id = v_t) = now() + interval '30 days',
        '3a a profile Message between strangers opens a DM armed for 30 days (a cold DM, #622 (C))');
    PERFORM pg_temp.armed_ago(v_t, 1);
    v_p := pg_temp.brief(v_client, ARRAY[v_hired], 'P2b probe: funded');
    PERFORM pg_temp.ok(comms.fn_dm_window_open(v_t, v_client), '3b before any funding the window is open');
    PERFORM pg_temp.expect(v_t, v_client, true, '3c hired but unfunded');

    INSERT INTO finance.escrows (project_stage_id, payer_user_id, payee_type, payee_id, amount_cents, currency, status)
    SELECT ps.id, v_client, 'freelancer', v_hired, 10000, 'USD', 'held'
      FROM projects.project_stages ps WHERE ps.project_id = v_p;
    PERFORM pg_temp.ok(NOT comms.fn_dm_window_open(v_t, v_client) AND NOT comms.fn_dm_window_open(v_t, v_hired),
        '3d the first funding after the window was armed closes it, for both of them');
    PERFORM pg_temp.expect(v_t, v_hired, true, '3e funded: the engagement holds the phase');

    UPDATE projects.projects SET handover_unlocked_at = now() WHERE id = v_p;
    PERFORM pg_temp.expect(v_t, v_client, false, '3f after the Unlock, not at all');

    -- An Unlock with no funding after the window was armed leaves the window to run.
    v_t2 := pg_temp.dm(v_client2, v_hired2);
    v_p2 := pg_temp.brief(v_client2, ARRAY[v_hired2], 'P2b probe: unfunded');
    UPDATE projects.projects SET handover_unlocked_at = now() WHERE id = v_p2;
    PERFORM pg_temp.expect(v_t2, v_client2, true, '3g unlocked but never funded since the window armed: still the window');
END $$;
-- #endregion

-- #region 4. Connected people
DO $$
DECLARE
    v_old_a uuid := pg_temp.person('oldfollow_a');
    v_old_b uuid := pg_temp.person('oldfollow_b');
    v_new_a uuid := pg_temp.person('newfollow_a');
    v_new_b uuid := pg_temp.person('newfollow_b');
    v_done_a uuid := pg_temp.person('done_a');
    v_done_b uuid := pg_temp.person('done_b');
    v_t uuid;
    v_p uuid;
BEGIN
    INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id, created_at)
    VALUES (v_old_a, 'user', v_old_b, now() - interval '60 days'),
           (v_old_b, 'user', v_old_a, now() - interval '45 days'),
           (v_new_a, 'user', v_new_b, now() - interval '60 days'),
           (v_new_b, 'user', v_new_a, now() - interval '1 minute');

    v_t := pg_temp.dm(v_old_a, v_old_b);
    PERFORM pg_temp.ok((SELECT marketplace_window_until IS NULL FROM comms.dm_threads WHERE id = v_t),
        '4a a DM between people who have followed each other for 45+ days carries no window');
    PERFORM pg_temp.expect(v_t, v_old_a, false, '4b long-standing mutual followers');

    v_t := pg_temp.dm(v_new_a, v_new_b);
    PERFORM pg_temp.expect(v_t, v_new_a, true, '4c a follow made a minute before the thread does not skip the window');

    PERFORM pg_temp.ok(comms.fn_dm_pair_connected(current_setting('probe.team_a')::uuid, current_setting('probe.team_b')::uuid),
        '4d two active members of one team are connected');
    PERFORM pg_temp.ok(comms.fn_dm_pair_connected(current_setting('probe.biz_a')::uuid, current_setting('probe.biz_b')::uuid),
        '4e two active members of one business are connected');
    PERFORM pg_temp.ok(NOT comms.fn_dm_pair_connected(v_done_a, v_done_b), '4f two strangers are not connected');
    v_p := pg_temp.brief(v_done_a, ARRAY[v_done_b], 'P2b probe: completed');
    PERFORM pg_temp.ok(NOT comms.fn_dm_pair_connected(v_done_a, v_done_b), '4g an engagement still running is not a connection');
    UPDATE projects.projects SET status = 'completed', handover_unlocked_at = now() WHERE id = v_p;
    PERFORM pg_temp.ok(comms.fn_dm_pair_connected(v_done_a, v_done_b), '4h a project completed together is a connection');
    v_t := pg_temp.dm(v_done_a, v_done_b);
    PERFORM pg_temp.expect(v_t, v_done_b, false, '4i a DM after a completed project together');

    PERFORM set_config('probe.old_a', v_old_a::text, true);
    PERFORM set_config('probe.old_b', v_old_b::text, true);
END $$;
-- #endregion

-- #region 5. Groups
DO $$
DECLARE
    v_a uuid := current_setting('probe.old_a')::uuid;
    v_b uuid := current_setting('probe.old_b')::uuid;
    v_stranger uuid := pg_temp.person('stranger');
    v_g uuid;
BEGIN
    PERFORM pg_temp.act(v_a);
    v_g := comms.create_group_thread('Probe friends', ARRAY[v_b]);
    PERFORM pg_temp.ok((SELECT marketplace_window_until IS NULL FROM comms.dm_threads WHERE id = v_g),
        '5a a group of connected people carries no window');
    PERFORM pg_temp.expect(v_g, v_b, false, '5b a group of connected people');
    PERFORM pg_temp.act(v_a);
    PERFORM comms.add_dm_thread_members(v_g, ARRAY[v_stranger]);
    PERFORM pg_temp.expect(v_g, v_b, true, '5c adding a stranger arms the group');

    PERFORM pg_temp.act(v_a);
    v_g := comms.create_group_thread('Probe strangers', ARRAY[v_b, v_stranger]);
    PERFORM pg_temp.expect(v_g, v_stranger, true, '5d a group with a stranger in it is held like a cold DM');
END $$;
-- #endregion

-- #region 6. Re-arming a reused conversation
DO $$
DECLARE
    v_buyer uuid := pg_temp.person('returning');
    v_seller uuid := current_setting('probe.seller')::uuid;
    v_owner uuid := pg_temp.person('req_owner');
    v_applicant uuid := pg_temp.person('req_applicant');
    v_t uuid;
    v_again uuid;
    v_p uuid;
BEGIN
    v_t := pg_temp.dm(v_buyer, v_seller);
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.expect(v_t, v_buyer, false, '6a an old DM whose window ran out');
    v_again := pg_temp.dm(v_buyer, v_seller, current_setting('probe.listing')::uuid);
    PERFORM pg_temp.ok(v_again = v_t AND (SELECT marketplace_window_armed_at = now() FROM comms.dm_threads WHERE id = v_t),
        '6b a Contact on a live listing reuses the pair''s DM and re-arms it now');
    PERFORM pg_temp.expect(v_t, v_buyer, true, '6c the reused DM after the Contact');
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.dm(v_buyer, v_seller);
    PERFORM pg_temp.expect(v_t, v_buyer, false, '6d a plain Message on the same DM does not re-arm it');

    -- A connected pair is never re-armed.
    v_t := pg_temp.dm(current_setting('probe.old_a')::uuid, current_setting('probe.old_b')::uuid);
    PERFORM comms.fn_rearm_dm_window(v_t, current_setting('probe.old_a')::uuid);
    PERFORM pg_temp.ok((SELECT marketplace_window_until IS NULL FROM comms.dm_threads WHERE id = v_t),
        '6e a marketplace act between connected people arms nothing');

    -- A hiring request on an existing DM re-arms it (its pending application masks it anyway).
    v_p := pg_temp.brief(v_owner, ARRAY[]::uuid[], 'P2b probe: requests');
    v_t := pg_temp.dm(v_applicant, v_owner);
    PERFORM pg_temp.armed_ago(v_t, 60);
    INSERT INTO projects.project_applications (project_id, applicant_user_id, applicant_type, applicant_profile_id, status)
    VALUES (v_p, v_applicant, 'freelancer', v_applicant, 'pending');
    PERFORM pg_temp.act(v_applicant);
    PERFORM comms.send_request_message(v_owner, 'I would like to help with this brief.', v_p);
    PERFORM pg_temp.ok((SELECT marketplace_window_armed_at = now() FROM comms.dm_threads WHERE id = v_t),
        '6f a hiring request on an existing DM re-arms it now');
END $$;
-- #endregion

-- #region 7. The cooling-off
DO $$
DECLARE
    v_owner uuid := pg_temp.person('cool_owner');
    v_applicant uuid := pg_temp.person('cool_applicant');
    v_withdrawer uuid := pg_temp.person('cool_withdrawer');
    v_decliner uuid := pg_temp.person('cool_decliner');
    v_revoked uuid := pg_temp.person('cool_revoked');
    v_expired uuid := pg_temp.person('cool_expired');
    v_p uuid;
    v_t uuid;
    v_app uuid;
    v_inv uuid;
BEGIN
    v_p := pg_temp.brief(v_owner, ARRAY[]::uuid[], 'P2b probe: cooling-off');

    -- A rejected application.
    INSERT INTO projects.project_applications (project_id, applicant_user_id, applicant_type, applicant_profile_id, status)
    VALUES (v_p, v_applicant, 'freelancer', v_applicant, 'pending') RETURNING id INTO v_app;
    PERFORM pg_temp.ok((SELECT decided_at IS NULL FROM projects.project_applications WHERE id = v_app),
        '7a a pending application has no decision instant');
    v_t := pg_temp.dm(v_applicant, v_owner);
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.expect(v_t, v_applicant, true, '7b a pending applicant (the open engagement)');
    UPDATE projects.project_applications SET status = 'rejected', updated_at = now() WHERE id = v_app;
    PERFORM pg_temp.ok((SELECT decided_at = now() FROM projects.project_applications WHERE id = v_app),
        '7c rejecting it stamps decided_at now');
    PERFORM pg_temp.expect(v_t, v_applicant, true, '7d a declined applicant inside the cooling-off (L4 (b))');
    PERFORM pg_temp.expect(v_t, v_owner, true, '7e the owner to the declined applicant inside the cooling-off');
    UPDATE projects.project_applications SET decided_at = now() - interval '31 days' WHERE id = v_app;
    PERFORM pg_temp.expect(v_t, v_applicant, false, '7f a declined applicant after the cooling-off');

    -- A withdrawn application.
    INSERT INTO projects.project_applications (project_id, applicant_user_id, applicant_type, applicant_profile_id, status)
    VALUES (v_p, v_withdrawer, 'freelancer', v_withdrawer, 'pending') RETURNING id INTO v_app;
    UPDATE projects.project_applications SET status = 'withdrawn', updated_at = now() WHERE id = v_app;
    v_t := pg_temp.dm(v_withdrawer, v_owner);
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.expect(v_t, v_withdrawer, true, '7g a withdrawn application inside the cooling-off');
    UPDATE projects.project_applications SET decided_at = now() - interval '31 days' WHERE id = v_app;
    PERFORM pg_temp.expect(v_t, v_withdrawer, false, '7h a withdrawn application after it');

    -- A declined invitation.
    INSERT INTO projects.project_invitations (project_id, target_user_id, role, inviter_user_id, token, status)
    VALUES (v_p, v_decliner, 'freelancer', v_owner, 'p2b-probe-' || gen_random_uuid(), 'pending') RETURNING id INTO v_inv;
    UPDATE projects.project_invitations SET status = 'declined', declined_at = now() WHERE id = v_inv;
    v_t := pg_temp.dm(v_owner, v_decliner);
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.expect(v_t, v_owner, true, '7i a declined invitation inside the cooling-off');
    UPDATE projects.project_invitations SET declined_at = now() - interval '31 days' WHERE id = v_inv;
    PERFORM pg_temp.expect(v_t, v_decliner, false, '7j a declined invitation after it');

    -- An invitation its inviter withdrew.
    INSERT INTO projects.project_invitations (project_id, target_user_id, role, inviter_user_id, token, status)
    VALUES (v_p, v_revoked, 'freelancer', v_owner, 'p2b-probe-' || gen_random_uuid(), 'pending') RETURNING id INTO v_inv;
    UPDATE projects.project_invitations SET status = 'revoked' WHERE id = v_inv;
    PERFORM pg_temp.ok((SELECT revoked_at = now() FROM projects.project_invitations WHERE id = v_inv),
        '7k withdrawing an invitation stamps revoked_at now');
    v_t := pg_temp.dm(v_owner, v_revoked);
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.expect(v_t, v_revoked, true, '7l a withdrawn invitation inside the cooling-off');
    UPDATE projects.project_invitations SET revoked_at = now() - interval '31 days' WHERE id = v_inv;
    PERFORM pg_temp.expect(v_t, v_owner, false, '7m a withdrawn invitation after it');

    -- An invitation that expired.
    INSERT INTO projects.project_invitations (project_id, target_user_id, role, inviter_user_id, token, status, expires_at)
    VALUES (v_p, v_expired, 'freelancer', v_owner, 'p2b-probe-' || gen_random_uuid(), 'expired', now() - interval '2 days')
    RETURNING id INTO v_inv;
    v_t := pg_temp.dm(v_owner, v_expired);
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.expect(v_t, v_expired, true, '7n an expired invitation inside the cooling-off');
    UPDATE projects.project_invitations SET expires_at = now() - interval '31 days' WHERE id = v_inv;
    PERFORM pg_temp.expect(v_t, v_expired, false, '7o an expired invitation after it');
END $$;
-- #endregion

-- #region 8. A cancelled project
DO $$
DECLARE
    v_client uuid := pg_temp.person('cancel_client');
    v_hired uuid := pg_temp.person('cancel_hired');
    v_p uuid;
    v_t uuid;
BEGIN
    v_p := pg_temp.brief(v_client, ARRAY[v_hired], 'P2b probe: cancelled');
    v_t := pg_temp.dm(v_client, v_hired);
    PERFORM pg_temp.armed_ago(v_t, 60);
    PERFORM pg_temp.expect(v_t, v_client, true, '8a a live engagement');
    PERFORM pg_temp.act(v_client);
    PERFORM projects.set_project_status(v_p, 'cancelled'::public.project_status, 'P2b probe');
    PERFORM pg_temp.expect(v_t, v_hired, true, '8b cancelled today: inside the cooling-off');
    UPDATE projects.project_status_history SET created_at = now() - interval '31 days'
     WHERE project_id = v_p AND to_status = 'cancelled';
    PERFORM pg_temp.expect(v_t, v_client, false, '8c cancelled 31 days ago: lifted (replaces the indefinite hold, L4 (c))');
    PERFORM pg_temp.ok(projects.is_protected_phase(v_p), '8d its stage room''s phase is unchanged (still protected)');
END $$;
-- #endregion

-- #region 9. No client writes the window or the decision instants
DO $$
DECLARE
    v_t uuid;
    v_u uuid;
BEGIN
    SELECT t.id, p.user_id INTO v_t, v_u
      FROM comms.dm_threads t JOIN comms.dm_participants p ON p.thread_id = t.id
     WHERE t.kind = 'dm' ORDER BY t.id LIMIT 1;
    PERFORM set_config('probe.any_thread', v_t::text, true);
    PERFORM pg_temp.act(v_u);
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.refused(format(
        'UPDATE comms.dm_threads SET marketplace_window_until = now() + interval ''1 year'' WHERE id = %L',
        current_setting('probe.any_thread'))) = '42501',
    '9a a client cannot write a conversation''s window');
RESET ROLE;
-- #endregion

ROLLBACK;
