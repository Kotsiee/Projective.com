-- =============================================================================================
-- Probe: a buyer sends their seat link to an address (USER_FLOWS MK-61's email half, Decision #752;
-- projects.mail_cohort_seat_link, claim_seat_link_mail, finish_seat_link_mail and act_on_seat_link_mail,
-- 00001155 region 9), on PROJECTS NO1's pattern and behind the ⚖️ switch every invitation email shares,
-- `project_invite_mail_enabled`, with #753's stop and wrong-recipient links (PJ-17).
--
-- What is asserted, as the buyer unless named:
--   1. Grants: the door is `authenticated` only; the queue's claim and finish and the links' door are
--      the service role's; the switch's read and the opt-out writer are internal; no client reads or
--      writes projects.cohort_seat_mail.
--   2. The switch is invitation mail's, seeded on (#753), and seat links have none of their own. Turned
--      off, the door refuses `mail_off`, get_my_cohort_seats says `can_email: false`, and the claim
--      answers nothing.
--   3. With it on, the door refuses a guest, a stranger's call on the buyer's seat, a one-seat booking,
--      a malformed address and the buyer's own address; a link whose first sitting has started.
--   4. A new address is queued one mail, held lower-cased beside its hash, and the link is opened; the
--      buyer is told the code and the seats left. The audit row names the link, never the address.
--   5. The same address again (any case) within 14 days queues nothing; a suppressed address neither,
--      nor one that stopped invitation mail (PJ-17's stop, Decision #753).
--   6. A verified account holder who could claim is told in-app (`session.seat_offered`, linked to
--      `/invite/<code>`), never mailed; the session's own host is told nothing; both are counted.
--   7. Ten addresses a link: the eleventh is refused `mail_cap`.
--   8. The service role's claim answers each queued mail once inside its lease, with the code, the
--      buyer's name, the cohort, the listing and the first sitting; finish records it sent and clears
--      the address. A failed send stays queued until its fifth attempt, then fails and is cleared.
--      A queued mail whose address stops invitation mail before it goes is dropped by the claim.
--   9. A mail whose link was revoked before it went is dropped by the claim, unsent, its address
--      cleared; with the switch off again, the claim answers nothing and what waits stays queued.
--  10. The links (#753): an unknown row, a mail not yet sent and an in-app notice answer `gone`; any
--      other action is refused 22023. `stop` puts the address's hash on comms.invite_mail_opt_outs
--      (seat_share), drops the seat-link mail still waiting for it, leaves the link open, and invitation
--      mail may no longer reach the address; `wrong_recipient` also turns the buyer's open link off and
--      tells the buyer once (`session.seat_link_wrong_recipient`); a report on a link already off tells
--      nobody. Pressing either again changes nothing; the buyer may share again on a new link.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/seat_link_mail.sql
-- Fixtures are discovered from the seed; the engagement, its cohorts and the buyer's seats are written
-- inside the transaction. A clean run prints only `ok`.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.u(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT NULLIF(pg_catalog.current_setting('probe.' || p_key, true), '')::uuid;
$$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key, true);
$$;

CREATE FUNCTION pg_temp.put(p_key text, p_value text) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('probe.' || p_key, COALESCE(p_value, ''), true);
$$;

CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               CASE WHEN p_uid IS NULL THEN ''
                    ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

-- The door as p_uid through the signed-in role: its answer as text, or the refusal's message.
CREATE FUNCTION pg_temp.mail(p_uid uuid, p_membership uuid, p_email text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
    PERFORM pg_temp.act(p_uid);
    SET LOCAL ROLE authenticated;
    BEGIN
        EXECUTE 'SELECT projects.mail_cohort_seat_link($1, $2)::text' INTO v USING p_membership, p_email;
    EXCEPTION WHEN OTHERS THEN
        v := SQLERRM;
    END;
    RESET ROLE;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.my_seats(p_uid uuid, p_cohort uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM pg_temp.act(p_uid);
    SET LOCAL ROLE authenticated;
    v := projects.get_my_cohort_seats(p_cohort);
    RESET ROLE;
    RETURN v;
END $$;

-- Turn the ⚖️ switch, as postgres, inside this transaction only.
CREATE FUNCTION pg_temp.switch(p_on boolean) RETURNS void LANGUAGE sql AS $$
    INSERT INTO security.platform_params (key, value, description)
    VALUES ('project_invite_mail_enabled', pg_catalog.to_jsonb(p_on), 'probe')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
$$;

CREATE FUNCTION pg_temp.hash(p_email text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.encode(extensions.digest(pg_catalog.lower(pg_catalog.btrim(p_email)), 'sha256'), 'hex');
$$;

CREATE FUNCTION pg_temp.rows_for(p_email text) RETURNS integer LANGUAGE sql AS $$
    SELECT pg_catalog.count(*)::integer FROM projects.cohort_seat_mail m WHERE m.email_hash = pg_temp.hash(p_email);
$$;

-- One claim as the service role, kept for the assertions that read it.
CREATE TEMP TABLE probe_claimed (round integer, mail_id uuid, email text, code text, sponsor_name text,
    cohort_name text, listing_title text, first_start timestamptz) ON COMMIT DROP;
GRANT SELECT, INSERT ON probe_claimed TO service_role;

CREATE FUNCTION pg_temp.claim(p_round integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v integer;
BEGIN
    SET LOCAL ROLE service_role;
    INSERT INTO probe_claimed SELECT p_round, c.* FROM projects.claim_seat_link_mail(500) c;
    RESET ROLE;
    SELECT pg_catalog.count(*)::integer INTO v FROM probe_claimed WHERE round = p_round;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.finish(p_mail uuid, p_sent boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    SET LOCAL ROLE service_role;
    PERFORM projects.finish_seat_link_mail(p_mail, p_sent);
    RESET ROLE;
END $$;

-- One press of a mailed link, as the service role: the door's answer, or the refusal's SQLSTATE.
CREATE FUNCTION pg_temp.press(p_mail uuid, p_action text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
    SET LOCAL ROLE service_role;
    BEGIN
        v := projects.act_on_seat_link_mail(p_mail, p_action);
    EXCEPTION WHEN OTHERS THEN
        v := SQLSTATE;
    END;
    RESET ROLE;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.told(p_uid uuid) RETURNS integer LANGUAGE sql AS $$
    SELECT pg_catalog.count(*)::integer FROM comms.notifications n
     WHERE n.user_id = p_uid AND n.type = 'session.seat_link_wrong_recipient';
$$;

GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.u(text), pg_temp.s(text), pg_temp.put(text, text),
    pg_temp.act(uuid) TO authenticated, service_role;
-- #endregion

-- #region 0. Fixtures (as postgres)
-- A group engagement on a seeded group-session listing, its owner holding a verified address; an
-- enrolling cohort whose first sitting is 45 days off; the buyer's paid booking of three seats and a
-- one-seat booking of another buyer's; a verified adult account holder who is neither (the holder); a
-- stranger.
DO $$
DECLARE
    v_group uuid; v_owner uuid; v_project uuid; v_stage uuid; v_cohort uuid; v_started uuid;
    v_buyer uuid; v_single uuid; v_holder uuid; v_stranger uuid; v_m uuid;
    v_tag text := pg_catalog.substr(pg_catalog.md5(pg_catalog.clock_timestamp()::text), 1, 10);
BEGIN
    SELECT sb.id, sb.freelancer_profile_id INTO v_group, v_owner
      FROM marketplace.service_blueprints sb
     WHERE sb.delivery_model = 'group_session' AND sb.is_published
       AND EXISTS (SELECT 1 FROM org.user_emails e WHERE e.user_id = sb.freelancer_profile_id AND e.verified_at IS NOT NULL)
     ORDER BY sb.id LIMIT 1;
    PERFORM pg_temp.ok(v_group IS NOT NULL, 'the seed holds a published group-session listing whose seller has a verified address');
    INSERT INTO projects.projects (owner_user_id, owner_team_id, title, format, session_kind, status, visibility,
                                   publish_visibility, currency, source_blueprint_id)
    VALUES (v_owner, NULL, 'Probe seat mail engagement', 'session', 'group', 'active', 'unlisted', 'unlisted', 'USD', v_group)
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0)
    RETURNING id INTO v_stage;
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe mail cohort', 10, 'enrolling') RETURNING id INTO v_cohort;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_cohort, 'Probe sitting', now() + interval '45 days', now() + interval '45 days 90 minutes');
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe started cohort', 10, 'active') RETURNING id INTO v_started;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_started, 'Probe sitting', now() - interval '1 hour', now() + interval '30 minutes');

    SELECT u.user_id INTO v_buyer FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id) AND u.user_id <> v_owner
       AND EXISTS (SELECT 1 FROM org.user_emails e WHERE e.user_id = u.user_id AND e.verified_at IS NOT NULL)
     ORDER BY u.user_id LIMIT 1;
    SELECT u.user_id INTO v_single FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id) AND u.user_id NOT IN (v_owner, v_buyer)
     ORDER BY u.user_id LIMIT 1;
    SELECT e.user_id INTO v_holder FROM org.user_emails e
     WHERE e.verified_at IS NOT NULL AND NOT org.fn_is_minor(e.user_id)
       AND e.user_id NOT IN (v_owner, v_buyer, v_single)
     ORDER BY e.user_id LIMIT 1;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id) AND u.user_id NOT IN (v_owner, v_buyer, v_single, v_holder)
     ORDER BY u.user_id LIMIT 1;
    PERFORM pg_temp.ok(v_buyer IS NOT NULL AND v_single IS NOT NULL AND v_holder IS NOT NULL AND v_stranger IS NOT NULL,
        'the seed holds a buyer, a second buyer, a verified holder and a stranger');

    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status)
    VALUES (v_cohort, v_buyer, 3, 'active') RETURNING id INTO v_m;
    PERFORM pg_temp.put('seat', v_m::text);
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status)
    VALUES (v_cohort, v_single, 1, 'active') RETURNING id INTO v_m;
    PERFORM pg_temp.put('single_seat', v_m::text);
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status)
    VALUES (v_started, v_buyer, 3, 'active') RETURNING id INTO v_m;
    PERFORM pg_temp.put('started_seat', v_m::text);

    PERFORM pg_temp.put('cohort', v_cohort::text);
    PERFORM pg_temp.put('buyer', v_buyer::text);
    PERFORM pg_temp.put('stranger', v_stranger::text);
    PERFORM pg_temp.put('holder', v_holder::text);
    PERFORM pg_temp.put('holder_email',
        (SELECT e.email FROM org.user_emails e WHERE e.user_id = v_holder AND e.verified_at IS NOT NULL
          ORDER BY e.is_primary DESC, e.verified_at LIMIT 1));
    PERFORM pg_temp.put('owner_email',
        (SELECT e.email FROM org.user_emails e WHERE e.user_id = v_owner AND e.verified_at IS NOT NULL
          ORDER BY e.is_primary DESC, e.verified_at LIMIT 1));
    PERFORM pg_temp.put('buyer_email', (SELECT e.email FROM org.user_emails e WHERE e.user_id = v_buyer LIMIT 1));
    PERFORM pg_temp.put('tag', v_tag);
    PERFORM pg_temp.put('new', 'seat.' || v_tag || '@example.com');
    PERFORM pg_temp.put('blocked', 'blocked.' || v_tag || '@example.com');
    PERFORM pg_temp.put('stopped', 'stopped.' || v_tag || '@example.com');
    PERFORM comms.fn_record_invite_mail_opt_out('stopped.' || v_tag || '@example.com', 'stop',
                                                'project_invitation', gen_random_uuid());
    INSERT INTO comms.channel_suppressions (channel, destination, reason)
    VALUES ('email', 'blocked.' || v_tag || '@example.com', 'hard_bounce');
END $$;
-- #endregion

-- #region 1. Grants
DO $$
DECLARE r text;
BEGIN
    PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'projects.mail_cohort_seat_link(uuid, text)', 'EXECUTE')
        AND has_function_privilege('authenticated', 'projects.mail_cohort_seat_link(uuid, text)', 'EXECUTE'),
        '1 the door is the signed-in role''s, never a guest''s');
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        PERFORM pg_temp.ok(NOT has_function_privilege(r, 'projects.claim_seat_link_mail(integer)', 'EXECUTE')
            AND NOT has_function_privilege(r, 'projects.finish_seat_link_mail(uuid, boolean)', 'EXECUTE')
            AND NOT has_table_privilege(r, 'projects.cohort_seat_mail', 'SELECT')
            AND NOT has_table_privilege(r, 'projects.cohort_seat_mail', 'INSERT'),
            '1 ' || r || ' neither claims, finishes nor touches the queue');
    END LOOP;
    PERFORM pg_temp.ok(has_function_privilege('service_role', 'projects.claim_seat_link_mail(integer)', 'EXECUTE')
        AND has_function_privilege('service_role', 'projects.finish_seat_link_mail(uuid, boolean)', 'EXECUTE')
        AND has_function_privilege('service_role', 'projects.act_on_seat_link_mail(uuid, text)', 'EXECUTE'),
        '1 the service role claims, finishes and acts on a pressed link');
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        PERFORM pg_temp.ok(NOT has_function_privilege(r, 'projects.act_on_seat_link_mail(uuid, text)', 'EXECUTE'),
            '1 ' || r || ' does not press a link''s door');
    END LOOP;
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        PERFORM pg_temp.ok(NOT has_function_privilege(r, 'comms.fn_record_invite_mail_opt_out_hash(text, text, text, uuid)', 'EXECUTE'),
            '1 ' || r || ' does not write the opt-out list');
    END LOOP;
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        PERFORM pg_temp.ok(NOT has_function_privilege(r, 'projects.fn_seat_mail_enabled()', 'EXECUTE'),
            '1 ' || r || ' does not run the switch''s read');
    END LOOP;
END $$;
-- #endregion

-- #region 2. The switch: invitation mail's, seeded on; turned off here
DO $$
BEGIN
    PERFORM pg_temp.ok(COALESCE((SELECT (pp.value #>> '{}')::boolean FROM security.platform_params pp
                                  WHERE pp.key = 'project_invite_mail_enabled'), false)
        AND NOT EXISTS (SELECT 1 FROM security.platform_params pp WHERE pp.key = 'session_seat_mail_enabled'),
        '2 seat links follow project_invite_mail_enabled, seeded on (#753), with no switch of their own');
    PERFORM pg_temp.switch(false);
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), pg_temp.s('new')) = 'Seat refused: mail_off',
        '2 with it off the door refuses mail_off');
    PERFORM pg_temp.ok((pg_temp.my_seats(pg_temp.u('buyer'), pg_temp.u('cohort')) ->> 'can_email')::boolean = false
        AND (pg_temp.my_seats(pg_temp.u('buyer'), pg_temp.u('cohort')) ->> 'can_share')::boolean,
        '2 get_my_cohort_seats offers the link but not the email');
    PERFORM pg_temp.ok(pg_temp.rows_for(pg_temp.s('new')) = 0, '2 nothing was queued');
END $$;
-- #endregion

DO $$ BEGIN PERFORM pg_temp.switch(true); END $$;

-- #region 3. Refusals, with it on
DO $$
BEGIN
    PERFORM pg_temp.ok((pg_temp.my_seats(pg_temp.u('buyer'), pg_temp.u('cohort')) ->> 'can_email')::boolean,
        '3 with it on get_my_cohort_seats offers the email');
    PERFORM pg_temp.ok(pg_temp.mail(NULL, pg_temp.u('seat'), pg_temp.s('new')) = 'Seat refused: not_signed_in',
        '3 a call with no one signed in is refused not_signed_in');
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('stranger'), pg_temp.u('seat'), pg_temp.s('new')) = 'Seat refused: not_found',
        '3 a stranger''s call on the buyer''s booking is refused not_found');
    PERFORM pg_temp.ok(pg_temp.mail(NULL, pg_temp.u('single_seat'), pg_temp.s('new')) = 'Seat refused: not_signed_in'
        AND pg_temp.mail((SELECT m.user_id FROM projects.cohort_memberships m WHERE m.id = pg_temp.u('single_seat')),
                         pg_temp.u('single_seat'), pg_temp.s('new')) = 'Seat refused: nothing_to_share',
        '3 a one-seat booking has nothing to share');
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('started_seat'), pg_temp.s('new')) = 'Seat refused: started',
        '3 a link whose first sitting has started is refused started');
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), 'not an address') = 'Seat refused: bad_address'
        AND pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), 'a@b@c.com') = 'Seat refused: bad_address',
        '3 a malformed address is refused bad_address');
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), '  ' || pg_catalog.upper(pg_temp.s('buyer_email')) || ' ')
        = 'Seat refused: own_address', '3 the buyer''s own address, in any case, is refused own_address');
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM projects.cohort_seat_mail) = 0
        AND NOT EXISTS (SELECT 1 FROM projects.cohort_seat_invites i WHERE i.membership_id = pg_temp.u('seat')),
        '3 a refusal queues nothing and opens no link');
END $$;
-- #endregion

-- #region 4–5. A new address; again; suppressed
DO $$
DECLARE
    v jsonb := pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), '  ' || pg_catalog.upper(pg_temp.s('new')))::jsonb;
    v_row projects.cohort_seat_mail;
    v_code text;
BEGIN
    SELECT i.code INTO v_code FROM projects.cohort_seat_invites i
     WHERE i.membership_id = pg_temp.u('seat') AND i.status = 'open';
    PERFORM pg_temp.ok(v_code IS NOT NULL AND v ->> 'code' = v_code AND (v ->> 'seats_left')::integer = 2,
        '4 the link is opened and the buyer told its code and the two seats left');
    SELECT * INTO v_row FROM projects.cohort_seat_mail m WHERE m.email_hash = pg_temp.hash(pg_temp.s('new'));
    PERFORM pg_temp.ok(v_row.channel = 'email' AND v_row.email = pg_temp.s('new') AND v_row.sent_at IS NULL
        AND v_row.cohort_id = pg_temp.u('cohort'),
        '4 one mail is queued, its address held lower-cased and trimmed beside its hash');
    PERFORM pg_temp.ok(v_row.email_hash = comms.fn_invite_mail_hash(pg_temp.s('new')),
        '4 the hash is comms.fn_invite_mail_hash''s, the form the opt-out list keeps');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM security.audit_logs a
                                WHERE a.action = 'session.seat_link_mailed' AND a.user_id = pg_temp.u('buyer')
                                  AND a.entity_id = v_row.invite_id AND a.metadata::text NOT LIKE '%@%'),
        '4 the send is audited against the link, without the address');
    PERFORM pg_temp.put('code', v_code);

    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), pg_temp.s('new'))::jsonb ->> 'code' = v_code
        AND pg_temp.rows_for(pg_temp.s('new')) = 1,
        '5 the same address again within 14 days answers alike and queues nothing');
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), pg_temp.s('blocked'))::jsonb ->> 'code' = v_code
        AND pg_temp.rows_for(pg_temp.s('blocked')) = 0,
        '5 a suppressed address answers alike and queues nothing');
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), pg_temp.s('stopped'))::jsonb ->> 'code' = v_code
        AND pg_temp.rows_for(pg_temp.s('stopped')) = 0,
        '5 an address that stopped invitation mail answers alike and queues nothing');
END $$;
-- #endregion

-- #region 6. Account holders
DO $$
DECLARE
    v_n integer;
BEGIN
    PERFORM pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), pg_catalog.upper(pg_temp.s('holder_email')));
    PERFORM pg_temp.ok((SELECT m.channel = 'in_app' AND m.email IS NULL AND m.sent_at IS NOT NULL
                          FROM projects.cohort_seat_mail m WHERE m.email_hash = pg_temp.hash(pg_temp.s('holder_email'))),
        '6 a verified holder who could claim is never mailed: an in-app row, no address held');
    SELECT pg_catalog.count(*) INTO v_n FROM comms.notifications n
     WHERE n.user_id = pg_temp.u('holder') AND n.type = 'session.seat_offered'
       AND n.action_url = '/invite/' || pg_temp.s('code');
    PERFORM pg_temp.ok(v_n = 1, '6 they are told session.seat_offered, linked to /invite/<code>');

    PERFORM pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), pg_temp.s('owner_email'));
    PERFORM pg_temp.ok((SELECT m.channel = 'in_app' AND m.sent_at IS NULL AND m.failed_at IS NOT NULL
                          FROM projects.cohort_seat_mail m WHERE m.email_hash = pg_temp.hash(pg_temp.s('owner_email')))
        AND NOT EXISTS (SELECT 1 FROM comms.notifications n
                         WHERE n.type = 'session.seat_offered' AND n.action_url = '/invite/' || pg_temp.s('code')
                           AND n.user_id <> pg_temp.u('holder')),
        '6 the session''s own host is told nothing, but the address is counted');
END $$;
-- #endregion

-- #region 7. Ten addresses a link
DO $$
DECLARE
    v_have integer := (SELECT pg_catalog.count(*)::integer FROM projects.cohort_seat_mail m
                        JOIN projects.cohort_seat_invites i ON i.id = m.invite_id
                       WHERE i.membership_id = pg_temp.u('seat'));
BEGIN
    PERFORM pg_temp.ok(v_have = 3, '7 three addresses are counted so far [' || v_have || ']');
    FOR k IN 1..(10 - v_have) LOOP
        PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'),
                               'cap' || k || '.' || pg_temp.s('tag') || '@example.com') LIKE '{%',
            '7 address ' || (v_have + k) || ' is taken');
    END LOOP;
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), 'eleven.' || pg_temp.s('tag') || '@example.com')
        = 'Seat refused: mail_cap', '7 the eleventh is refused mail_cap');
END $$;
-- #endregion

-- #region 8. The sender: claim, finish, retry
DO $$
DECLARE
    v_n integer := pg_temp.claim(1);
    c probe_claimed;
BEGIN
    PERFORM pg_temp.ok(v_n = 8, '8 the claim answers the eight queued mails [' || v_n || ']');
    SELECT * INTO c FROM probe_claimed WHERE round = 1 AND email = pg_temp.s('new');
    PERFORM pg_temp.ok(c.code = pg_temp.s('code') AND c.sponsor_name IS NOT NULL AND c.cohort_name = 'Probe mail cohort'
        AND c.listing_title IS NOT NULL AND c.first_start > now() + interval '44 days',
        '8 each with the code, the buyer, the cohort, the listing and the first sitting');
    PERFORM pg_temp.ok(pg_temp.claim(2) = 0, '8 a second claim inside the lease answers nothing');

    PERFORM pg_temp.finish(c.mail_id, true);
    PERFORM pg_temp.ok((SELECT m.sent_at IS NOT NULL AND m.email IS NULL FROM projects.cohort_seat_mail m WHERE m.id = c.mail_id),
        '8 finish records it sent and clears the address');

    SELECT * INTO c FROM probe_claimed WHERE round = 1 AND email = 'cap1.' || pg_temp.s('tag') || '@example.com';
    PERFORM pg_temp.finish(c.mail_id, false);
    PERFORM pg_temp.ok((SELECT m.sent_at IS NULL AND m.failed_at IS NULL AND m.email IS NOT NULL
                          FROM projects.cohort_seat_mail m WHERE m.id = c.mail_id),
        '8 a refused send stays queued with its address');
    UPDATE projects.cohort_seat_mail SET attempts = 5 WHERE id = c.mail_id;
    PERFORM pg_temp.finish(c.mail_id, false);
    PERFORM pg_temp.ok((SELECT m.failed_at IS NOT NULL AND m.email IS NULL FROM projects.cohort_seat_mail m WHERE m.id = c.mail_id),
        '8 its fifth refused attempt fails it and clears the address');
END $$;
-- #endregion

-- #region 8b. An address that stops invitation mail after it was queued (Decision #753)
UPDATE projects.cohort_seat_mail SET claimed_at = now() - interval '10 minutes'
 WHERE sent_at IS NULL AND failed_at IS NULL;
DO $$
DECLARE
    v_addr text := 'cap2.' || pg_temp.s('tag') || '@example.com';
    v_n integer;
BEGIN
    PERFORM comms.fn_record_invite_mail_opt_out(v_addr, 'stop', 'project_invitation', gen_random_uuid());
    v_n := pg_temp.claim(5);
    PERFORM pg_temp.ok(v_n = 5 AND NOT EXISTS (SELECT 1 FROM probe_claimed WHERE round = 5 AND email = v_addr),
        '8b a mail whose address stopped invitation mail since it was queued is not handed out [' || v_n || ']');
    PERFORM pg_temp.ok((SELECT m.failed_at IS NOT NULL AND m.email IS NULL FROM projects.cohort_seat_mail m
                         WHERE m.email_hash = pg_temp.hash(v_addr)),
        '8b it is dropped unsent, its address cleared');
END $$;
-- #endregion

-- #region 9. Revoked before it went; the switch off again
UPDATE projects.cohort_seat_mail SET claimed_at = now() - interval '10 minutes'
 WHERE sent_at IS NULL AND failed_at IS NULL;
UPDATE projects.cohort_seat_invites SET status = 'revoked', revoked_at = now()
 WHERE membership_id = pg_temp.u('seat') AND status = 'open';
DO $$
BEGIN
    PERFORM pg_temp.switch(false);
    PERFORM pg_temp.ok(pg_temp.claim(3) = 0, '9 with the switch off again the claim answers nothing');
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM projects.cohort_seat_mail m
                         WHERE m.channel = 'email' AND m.sent_at IS NULL AND m.failed_at IS NULL) = 5,
        '9 and what waits stays queued');
    PERFORM pg_temp.switch(true);
    PERFORM pg_temp.ok(pg_temp.claim(4) = 0, '9 a mail whose link was revoked is not handed out');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM projects.cohort_seat_mail m WHERE m.email IS NOT NULL)
        AND (SELECT pg_catalog.count(*) FROM projects.cohort_seat_mail m
              WHERE m.channel = 'email' AND m.failed_at IS NOT NULL AND m.sent_at IS NULL) = 7,
        '9 it is dropped unsent, its address cleared');
END $$;
-- #endregion

-- #region 10. The links every invitation mail carries (Decision #753)
-- A sent mail to a fresh address on a new link; then a mail left waiting for the first address, so a
-- stop has something to drop.
DO $$
DECLARE
    v_wrong text := 'wrong.' || pg_temp.s('tag') || '@example.com';
    v_mail uuid;
BEGIN
    PERFORM pg_temp.ok(pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), v_wrong) LIKE '{%',
        '10 the buyer mails a fresh address, on a new link');
    PERFORM pg_temp.put('code2', (SELECT i.code FROM projects.cohort_seat_invites i
                                   WHERE i.membership_id = pg_temp.u('seat') AND i.status = 'open'));
    PERFORM pg_temp.ok(pg_temp.claim(6) = 1, '10 the claim hands out its one mail');
    SELECT c.mail_id INTO v_mail FROM probe_claimed c WHERE c.round = 6;
    PERFORM pg_temp.finish(v_mail, true);
    PERFORM pg_temp.put('wrong_mail', v_mail::text);
    PERFORM pg_temp.put('wrong', v_wrong);
END $$;

DO $$
DECLARE
    v_sent uuid := (SELECT c.mail_id FROM probe_claimed c WHERE c.round = 1 AND c.email = pg_temp.s('new'));
    v_inv uuid := (SELECT i.id FROM projects.cohort_seat_invites i WHERE i.code = pg_temp.s('code2'));
    v_wait uuid;
    v_answer text;
BEGIN
    INSERT INTO projects.cohort_seat_mail (invite_id, cohort_id, channel, email, email_hash)
    VALUES (v_inv, pg_temp.u('cohort'), 'email', pg_temp.s('new'), comms.fn_invite_mail_hash(pg_temp.s('new')))
    RETURNING id INTO v_wait;

    PERFORM pg_temp.ok(pg_temp.press(gen_random_uuid(), 'stop') = 'gone'
        AND pg_temp.press(v_wait, 'stop') = 'gone'
        AND pg_temp.press((SELECT m.id FROM projects.cohort_seat_mail m
                            WHERE m.email_hash = pg_temp.hash(pg_temp.s('holder_email'))), 'stop') = 'gone',
        '10 an unknown row, a mail not yet sent and an in-app notice answer gone');
    PERFORM pg_temp.ok(pg_temp.press(v_sent, 'unsubscribe') = '22023' AND pg_temp.press(v_sent, NULL) = '22023',
        '10 any action but stop or wrong_recipient is refused 22023');
    PERFORM pg_temp.ok(NOT comms.fn_invite_mail_blocked(pg_temp.s('new')),
        '10 before a press, invitation mail may reach the address');

    PERFORM pg_temp.ok(pg_temp.press(v_sent, 'stop') = 'done', '10 stop answers done');
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM comms.invite_mail_opt_outs o
                         WHERE o.mail_kind = 'seat_share' AND o.mail_id = v_sent AND o.reason = 'stop'
                           AND o.email_hash = comms.fn_invite_mail_hash(pg_temp.s('new'))) = 1
        AND comms.fn_invite_mail_blocked(pg_temp.s('new')),
        '10 the address''s hash is on the opt-out list, and invitation mail may no longer reach it');
    PERFORM pg_temp.ok((SELECT m.failed_at IS NOT NULL AND m.email IS NULL AND m.sent_at IS NULL
                          FROM projects.cohort_seat_mail m WHERE m.id = v_wait),
        '10 the seat-link mail still waiting for it is dropped unsent, its address cleared');
    PERFORM pg_temp.ok((SELECT i.status = 'open' FROM projects.cohort_seat_invites i WHERE i.id = v_inv),
        '10 stopping the mail leaves the link open');
    -- Each press is made before its assertion reads: a subquery in the same expression may run first.
    v_answer := pg_temp.press(v_sent, 'stop');
    PERFORM pg_temp.ok(v_answer = 'done'
        AND (SELECT pg_catalog.count(*) FROM comms.invite_mail_opt_outs o WHERE o.mail_id = v_sent) = 1,
        '10 a second stop answers alike and writes nothing');

    v_answer := pg_temp.press(v_sent, 'wrong_recipient');
    PERFORM pg_temp.ok(v_answer = 'done'
        AND (SELECT pg_catalog.count(*) FROM comms.invite_mail_opt_outs o WHERE o.mail_id = v_sent) = 2
        AND pg_temp.told(pg_temp.u('buyer')) = 0,
        '10 a report on a link already off (region 9) is recorded and tells nobody');
END $$;

DO $$
DECLARE
    v_mail uuid := pg_temp.u('wrong_mail');
    v_inv uuid := (SELECT i.id FROM projects.cohort_seat_invites i WHERE i.code = pg_temp.s('code2'));
    v_answer text;
BEGIN
    PERFORM pg_temp.ok(pg_temp.press(v_mail, 'wrong_recipient') = 'done', '10 wrong_recipient answers done');
    PERFORM pg_temp.ok((SELECT i.status = 'revoked' AND i.revoked_at IS NOT NULL
                          FROM projects.cohort_seat_invites i WHERE i.id = v_inv),
        '10 the buyer''s open link is turned off');
    PERFORM pg_temp.ok(pg_temp.told(pg_temp.u('buyer')) = 1
        AND EXISTS (SELECT 1 FROM comms.notifications n
                     WHERE n.user_id = pg_temp.u('buyer') AND n.type = 'session.seat_link_wrong_recipient'
                       AND n.title = 'Your seat link reached the wrong person'),
        '10 the buyer is told once, session.seat_link_wrong_recipient');
    PERFORM pg_temp.ok(comms.fn_invite_mail_blocked(pg_temp.s('wrong'))
        AND EXISTS (SELECT 1 FROM comms.invite_mail_opt_outs o
                     WHERE o.mail_id = v_mail AND o.reason = 'wrong_recipient' AND o.mail_kind = 'seat_share'),
        '10 the address is on the opt-out list as a wrong recipient');
    v_answer := pg_temp.press(v_mail, 'wrong_recipient');
    PERFORM pg_temp.ok(v_answer = 'done'
        AND pg_temp.told(pg_temp.u('buyer')) = 1
        AND (SELECT pg_catalog.count(*) FROM comms.invite_mail_opt_outs o WHERE o.mail_id = v_mail) = 1,
        '10 a second report changes nothing and tells nobody again');
    v_answer := pg_temp.mail(pg_temp.u('buyer'), pg_temp.u('seat'), 'later.' || pg_temp.s('tag') || '@example.com');
    PERFORM pg_temp.ok(v_answer LIKE '{%'
        AND EXISTS (SELECT 1 FROM projects.cohort_seat_invites i
                     WHERE i.membership_id = pg_temp.u('seat') AND i.status = 'open' AND i.code <> pg_temp.s('code2')),
        '10 the buyer can share again, on a new link');
END $$;
-- #endregion

ROLLBACK;
