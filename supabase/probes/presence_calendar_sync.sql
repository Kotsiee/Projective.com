-- presence_calendar_sync.sql — Decision #718: a status is one of five, with a separate calendar sync.
-- Run: docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 < this
-- Everything runs in one transaction and is rolled back.
BEGIN;

DO $$
DECLARE
    v_uid uuid;
    v_doc jsonb;
    v_ok boolean;
BEGIN
    SELECT u.id INTO v_uid FROM auth.users u WHERE u.email = 'kwamemensah@projective.dev';
    IF v_uid IS NULL THEN RAISE EXCEPTION 'seed persona missing'; END IF;
    DELETE FROM org.user_presence WHERE user_id = v_uid;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

    -- 1. No row: synced and Available.
    v_doc := org.fn_profile_presence(v_uid, true);
    IF v_doc ->> 'status' <> 'available' OR (v_doc ->> 'auto_from_calendar')::boolean IS NOT TRUE THEN
        RAISE EXCEPTION '1 no-row default: %', v_doc;
    END IF;

    -- 2. auto is no longer a status, at the door or in the table.
    BEGIN
        PERFORM org.set_my_presence('{"status":"auto"}');
        RAISE EXCEPTION '2 auto accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO org.user_presence (user_id, availability_status) VALUES (v_uid, 'auto');
        RAISE EXCEPTION '2b auto stored';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- 3. A status with a clear time keeps the sync on.
    v_doc := org.set_my_presence(jsonb_build_object('status', 'busy', 'until', now() + interval '1 hour'));
    IF v_doc ->> 'status' <> 'busy' OR NOT (v_doc ->> 'auto_from_calendar')::boolean
        OR v_doc ->> 'until' IS NULL THEN
        RAISE EXCEPTION '3 timed status: %', v_doc;
    END IF;

    -- 4. "Don't clear" on that standing status turns the sync off.
    v_doc := org.set_my_presence('{"until":null}');
    IF (v_doc ->> 'auto_from_calendar')::boolean OR v_doc ->> 'status' <> 'busy' THEN
        RAISE EXCEPTION '4 dont-clear: %', v_doc;
    END IF;

    -- 5. Turning the sync on ends the hand-set status's clear time.
    v_doc := org.set_my_presence(jsonb_build_object('status', 'focus', 'until', now() + interval '2 hours'));
    v_doc := org.set_my_presence('{"auto_from_calendar":true}');
    IF NOT (v_doc ->> 'auto_from_calendar')::boolean OR v_doc ->> 'until' IS NOT NULL THEN
        RAISE EXCEPTION '5 sync on: %', v_doc;
    END IF;

    -- 6. A status picked with no clear time turns the sync off.
    v_doc := org.set_my_presence('{"status":"not_working","until":null}');
    IF (v_doc ->> 'auto_from_calendar')::boolean OR v_doc ->> 'status' <> 'not_working' THEN
        RAISE EXCEPTION '6 picked without clear: %', v_doc;
    END IF;

    -- 7. Turning the sync off with a status keeps that status.
    v_doc := org.set_my_presence('{"auto_from_calendar":true}');
    v_doc := org.set_my_presence('{"auto_from_calendar":false,"status":"tentative","until":null}');
    IF (v_doc ->> 'auto_from_calendar')::boolean OR v_doc ->> 'status' <> 'tentative' THEN
        RAISE EXCEPTION '7 sync off: %', v_doc;
    END IF;

    -- 8. A null sync flag is refused.
    BEGIN
        PERFORM org.set_my_presence('{"auto_from_calendar":null}');
        RAISE EXCEPTION '8 null sync accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- 9. Another viewer: a lapsed status folds to Available with the flag carried.
    UPDATE org.user_presence
       SET availability_status = 'busy', availability_until = now() - interval '1 minute',
           auto_from_calendar = true, show_availability_status = true
     WHERE user_id = v_uid;
    v_doc := org.fn_profile_presence(v_uid, false);
    IF v_doc ->> 'status' <> 'available' OR v_doc ->> 'until' IS NOT NULL
        OR NOT (v_doc ->> 'auto_from_calendar')::boolean OR v_doc ? 'show_publicly' THEN
        RAISE EXCEPTION '9 visitor fold: %', v_doc;
    END IF;

    -- 10. The flag defaults on for a new row.
    SELECT column_default = 'true' AND is_nullable = 'NO' INTO v_ok
      FROM information_schema.columns
     WHERE table_schema = 'org' AND table_name = 'user_presence' AND column_name = 'auto_from_calendar';
    IF v_ok IS NOT TRUE THEN RAISE EXCEPTION '10 column default'; END IF;

    RAISE NOTICE 'presence_calendar_sync: 10 checks passed';
END;
$$;

ROLLBACK;
