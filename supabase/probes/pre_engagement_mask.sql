-- =============================================================================================
-- Probe: the pre-engagement profanity mask and the financial floor (Decision #683; PRODUCT_SPEC
-- §Messaging 1, 1.C).
--   1. First contact (an unconnected pair that never had an escrow): comms.fn_is_pre_engagement holds;
--      "Fucking wanker" is stored "F****** w*****" with its Delta respelt (marks kept); bank details
--      are masked; an edit is masked again.
--   2. A funded pair: not pre-engagement; profanity is stored as written; a sort code and account
--      number are still masked outside the protected phase (chat never unlocks a financial detail).
--   3. Rooms: a funded project's room keeps profanity and masks an IBAN; an unfunded project shared
--      with a stranger (an invitee) masks profanity.
--   4. The send door's question, comms.fn_send_is_pre_engagement, answers for auth.uid() and raises
--      22023 for an unknown kind. (pii_corpus.sql holds the grants and the twin corpus.)
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/pre_engagement_mask.sql
-- A clean run prints only PASS notices; any gap raises `TEST FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
    v_a uuid;
    v_b uuid;
    v_t uuid;
    v_body text;
    v_delta jsonb;
    v_cats text[];
    v_room uuid;
    v_sender uuid;
BEGIN
    -- First contact: an unconnected pair that has never had an escrow.
    SELECT a.id, b.id INTO v_a, v_b
      FROM auth.users a CROSS JOIN auth.users b
     WHERE a.id < b.id
       AND NOT comms.fn_dm_pair_connected(a.id, b.id, now())
       AND NOT comms.fn_pair_ever_funded(a.id, b.id)
     LIMIT 1;
    IF v_a IS NULL THEN RAISE EXCEPTION 'TEST SETUP: no unconnected pair'; END IF;
    INSERT INTO comms.dm_threads (kind, ref, created_by_user_id)
    VALUES ('dm', 'cht-zzzzzzzzz2', v_a) RETURNING id INTO v_t;
    INSERT INTO comms.dm_participants (thread_id, user_id) VALUES (v_t, v_a), (v_t, v_b);
    IF NOT comms.fn_is_pre_engagement('thread', v_t, v_a) THEN
        RAISE EXCEPTION 'TEST FAIL: a first-contact thread is not pre-engagement';
    END IF;

    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body, body_delta)
    VALUES (v_t, v_a, 'Fucking wanker',
            '{"ops":[{"insert":"Fucking "},{"insert":"wanker","attributes":{"bold":true}}]}')
    RETURNING body, body_delta INTO v_body, v_delta;
    IF v_body IS DISTINCT FROM 'F****** w*****' THEN
        RAISE EXCEPTION 'TEST FAIL: first-contact profanity stored as %', v_body;
    END IF;
    IF v_delta IS DISTINCT FROM
       '{"ops":[{"insert":"F****** "},{"insert":"w*****","attributes":{"bold":true}}]}'::jsonb THEN
        RAISE EXCEPTION 'TEST FAIL: the Delta was not respelt over the mask: %', v_delta;
    END IF;

    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
    VALUES (v_t, v_a, 'Bank Details: 01-04-35 32644353')
    RETURNING body, pii_categories INTO v_body, v_cats;
    IF v_cats IS DISTINCT FROM ARRAY['bank_account'] OR v_body LIKE '%32644353%' THEN
        RAISE EXCEPTION 'TEST FAIL: first-contact bank details stored as % %', v_body, v_cats;
    END IF;

    -- An edit is masked again, and the edited body keeps no profanity.
    UPDATE comms.dm_messages SET body = 'oh shit', body_delta = NULL
     WHERE thread_id = v_t AND body = 'F****** w*****'
    RETURNING body INTO v_body;
    IF v_body IS DISTINCT FROM 'oh s***' THEN
        RAISE EXCEPTION 'TEST FAIL: an edit stored profanity as %', v_body;
    END IF;
    RAISE NOTICE 'PASS first contact: profanity masked (marks kept), bank details masked';

    -- A funded pair: profanity as written; financial details still masked outside the protected phase.
    v_a := NULL;
    SELECT a.id, b.id INTO v_a, v_b
      FROM auth.users a CROSS JOIN auth.users b
     WHERE a.id < b.id AND comms.fn_pair_ever_funded(a.id, b.id)
     LIMIT 1;
    IF v_a IS NULL THEN RAISE EXCEPTION 'TEST SETUP: no funded pair'; END IF;
    INSERT INTO comms.dm_threads (kind, ref, created_by_user_id)
    VALUES ('dm', 'cht-zzzzzzzzz3', v_a) RETURNING id INTO v_t;
    INSERT INTO comms.dm_participants (thread_id, user_id) VALUES (v_t, v_a), (v_t, v_b);
    IF comms.fn_is_pre_engagement('thread', v_t, v_a) THEN
        RAISE EXCEPTION 'TEST FAIL: a funded pair is pre-engagement';
    END IF;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
    VALUES (v_t, v_a, 'Fucking wanker') RETURNING body INTO v_body;
    IF v_body IS DISTINCT FROM 'Fucking wanker' THEN
        RAISE EXCEPTION 'TEST FAIL: a funded pair''s message was masked to %', v_body;
    END IF;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
    VALUES (v_t, v_a, 'my sort code is 01-04-35 and account number 32644353')
    RETURNING body, pii_categories INTO v_body, v_cats;
    IF NOT (v_cats @> ARRAY['bank_account']) OR v_body LIKE '%32644353%' THEN
        RAISE EXCEPTION 'TEST FAIL: a funded pair''s bank details stored as % %', v_body, v_cats;
    END IF;
    RAISE NOTICE 'PASS funded pair: profanity as written, bank details masked';

    -- A funded project's room: profanity as written.
    SELECT pc.id, p.owner_user_id INTO v_room, v_sender
      FROM comms.project_channels pc
      JOIN projects.projects p ON p.id = pc.project_id
     WHERE comms.fn_project_ever_funded(p.id) AND NOT p.is_personal
     LIMIT 1;
    IF v_room IS NULL THEN RAISE EXCEPTION 'TEST SETUP: no funded room'; END IF;
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
    VALUES (v_room, v_sender, 'Fucking wanker') RETURNING body INTO v_body;
    IF v_body IS DISTINCT FROM 'Fucking wanker' THEN
        RAISE EXCEPTION 'TEST FAIL: a funded room masked profanity to %', v_body;
    END IF;
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
    VALUES (v_room, v_sender, 'IBAN GB82WEST12345698765432') RETURNING body, pii_categories INTO v_body, v_cats;
    IF v_body LIKE '%GB82WEST%' THEN
        RAISE EXCEPTION 'TEST FAIL: a funded room kept an IBAN: % %', v_body, v_cats;
    END IF;

    -- An unfunded room shared with a stranger: masked.
    v_room := NULL;
    SELECT pc.id, p.owner_user_id INTO v_room, v_sender
      FROM comms.project_channels pc
      JOIN projects.projects p ON p.id = pc.project_id
     WHERE p.owner_user_id IS NOT NULL
       AND comms.fn_is_pre_engagement('room', pc.id, p.owner_user_id)
     LIMIT 1;
    IF v_room IS NULL THEN
        -- None in the seed: invite a stranger into an unfunded project, which makes its rooms one.
        SELECT pc.id, p.owner_user_id INTO v_room, v_sender
          FROM comms.project_channels pc
          JOIN projects.projects p ON p.id = pc.project_id
         WHERE p.owner_user_id IS NOT NULL AND NOT p.is_personal AND NOT comms.fn_project_ever_funded(p.id)
         LIMIT 1;
        IF v_room IS NULL THEN RAISE EXCEPTION 'TEST SETUP: no unfunded room'; END IF;
        IF comms.fn_is_pre_engagement('room', v_room, v_sender) THEN
            RAISE EXCEPTION 'TEST SETUP: the room was already pre-engagement';
        END IF;
        SELECT u.id INTO v_b FROM auth.users u
         WHERE u.id <> v_sender AND NOT comms.fn_dm_pair_connected(v_sender, u.id, now()) LIMIT 1;
        INSERT INTO projects.project_invitations (project_id, role, inviter_user_id, token, target_user_id)
        SELECT pc.project_id, 'freelancer', v_sender, 'probe-683-token', v_b
          FROM comms.project_channels pc WHERE pc.id = v_room;
        IF NOT comms.fn_is_pre_engagement('room', v_room, v_sender) THEN
            RAISE EXCEPTION 'TEST FAIL: an unfunded room shared with an invited stranger is not pre-engagement';
        END IF;
    END IF;
    IF v_room IS NOT NULL THEN
        INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
        VALUES (v_room, v_sender, 'Fucking wanker') RETURNING body INTO v_body;
        IF v_body IS DISTINCT FROM 'F****** w*****' THEN
            RAISE EXCEPTION 'TEST FAIL: a pre-engagement room stored profanity as %', v_body;
        END IF;
        RAISE NOTICE 'PASS pre-engagement room masked';
    END IF;
    RAISE NOTICE 'PASS rooms';
END $$;

-- The send door's question answers for auth.uid() only.
DO $$
DECLARE
    v_room uuid;
    v_owner uuid;
BEGIN
    SELECT pc.id, p.owner_user_id INTO v_room, v_owner
      FROM comms.project_channels pc JOIN projects.projects p ON p.id = pc.project_id
     WHERE comms.fn_project_ever_funded(p.id) AND NOT p.is_personal LIMIT 1;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    IF comms.fn_send_is_pre_engagement('room', v_room) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'TEST FAIL: the door calls a funded room pre-engagement';
    END IF;
    BEGIN
        PERFORM comms.fn_send_is_pre_engagement('nope', v_room);
        RAISE EXCEPTION 'TEST FAIL: an unknown kind did not raise';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    RAISE NOTICE 'PASS the send door question';
END $$;

ROLLBACK;
