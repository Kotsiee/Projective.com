-- =============================================================================================
-- Probe: a session plan's files reach the buyer when their reveal policy allows (MARKETPLACE SC12,
-- Decision #638; architecture/asset-delivery.md §10).
--
--   1. No client role writes a session plan version or a reveal, nor runs the service's ready stamp
--      or the publish freeze; a signed-out caller reads no version.
--   2. catalogue.save_listing refuses an attachment that is not the seller's own file (42501, DETAIL
--      `session_plan.<k>.attachments.<j>`) and a reveal policy it does not know (22023), and saves a
--      plan whose files are.
--   3. Publishing freezes the plan's files into version 1, each at its sitting with its policy, never
--      ready until the service copies the bytes; a re-publish with nothing changed writes nothing.
--   4. A buyer books a six-sitting block (finance.place_wallet_order). projects.fn_session_file_visible:
--      On booking at once; At session start from that sitting's start; After session from its end;
--      Manual only once revealed. A stranger, the host and a file outside the version read nothing.
--   5. projects.reveal_session_files: only the host; the buyer is told once (session.files_revealed);
--      a second press reveals nothing new and tells no one; a sitting with no manual file refuses.
--   6. projects.session_files and projects.session_file_location answer the same rule: the buyer's
--      files with their state, the host's sittings with their reveal, nothing for a stranger.
--   7. A re-publish with a changed plan makes version 2; the booked buyer keeps version 1.
--   8. Access follows the money (#638 (3)): the buyer cancels across the notice line; the forfeited
--      sitting keeps its file, the refunded ones close theirs, revealed or not.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/session_files.sql
--
-- Fixtures are discovered from the seed: a published set-session listing (the seed's is a team's),
-- an adult buyer with a USD wallet who does not sell it, and another adult as the stranger; seven
-- library files are written for the seller and one for the stranger inside the transaction. The clock
-- moves through the door's own `p_now` for the timed policies and by rewriting a sitting's time for the
-- cancellation, as session_settlement.sql does. A clean run prints only `ok` notices.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- The public-copy doors are the service role's since T&S SN4 (#621 (C)): these shims call each for
-- auth.uid(), as the write service does, so the checks below run unchanged.
CREATE FUNCTION pg_temp.save_listing(p_listing uuid, p_patch jsonb) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := catalogue.save_listing(auth.uid(), p_listing, p_patch);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.save_listing(uuid, jsonb) TO PUBLIC;

-- The pg_temp helpers below run as authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               CASE WHEN p_uid IS NULL THEN ''
                    ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

-- The SQLSTATE a statement raises, or NULL when it runs.
CREATE FUNCTION pg_temp.state_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE;
END $$;

-- `SQLSTATE DETAIL` of what a statement raises, or NULL when it runs.
CREATE FUNCTION pg_temp.refusal_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_detail text;
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RETURN SQLSTATE || ' ' || COALESCE(v_detail, '');
END $$;

-- A finished library file, as the upload pipeline leaves one.
CREATE FUNCTION pg_temp.library_file(p_owner uuid, p_name text) RETURNS uuid
LANGUAGE sql AS $$
    INSERT INTO files.items (owner_user_id, bucket_id, storage_path, display_name, original_name,
                             mime_type, size_bytes, status, owner_type, source)
    VALUES (p_owner, 'personal', 'users/' || p_owner || '/library/probe-sc12/' || p_name, p_name, p_name,
            'application/pdf', 2048, 'uploaded', 'user', 'supabase')
    RETURNING id;
$$;

-- One plan attachment, as the editor writes it. Its name has no digits: P2a's public-copy guard (#634)
-- reads the plan, and a run of digits from a uuid can read as a phone number.
CREATE FUNCTION pg_temp.att(p_file uuid, p_policy text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT pg_catalog.jsonb_build_object('fileId', p_file, 'name', 'Handout ' || pg_catalog.translate(pg_catalog.left(p_file::text, 6), '0123456789', 'ghijklmnop') || '.pdf',
                                         'revealPolicy', p_policy);
$$;

-- Whether the caller reads a file of the probe's session at `p_now` (the door under test).
CREATE FUNCTION pg_temp.sees(p_who uuid, p_file text, p_now timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE
    v boolean;
BEGIN
    PERFORM pg_temp.act(p_who);
    SET LOCAL ROLE authenticated;
    v := projects.fn_session_file_visible(current_setting('probe.project')::uuid,
                                          current_setting('probe.' || p_file)::uuid, p_now);
    RESET ROLE;
    RETURN v;
END $$;

-- The start or end of the probe buyer's sitting at a 0-based position, ordered as the door orders them.
CREATE FUNCTION pg_temp.sitting(p_pos integer, p_end boolean DEFAULT false) RETURNS timestamptz
LANGUAGE sql AS $$
    SELECT CASE WHEN p_end THEN se.end_time ELSE se.start_time END
      FROM projects.session_events se
     WHERE se.cohort_id = current_setting('probe.cohort')::uuid
     ORDER BY se.start_time, se.id
     OFFSET p_pos LIMIT 1;
$$;
-- #endregion

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_bp uuid;
    v_listing uuid;
    v_seller uuid;
    v_buyer uuid;
    v_wtype text;
    v_bal bigint;
    v_stranger uuid;
BEGIN
    SELECT b.id, l.id, l.owner_user_id INTO v_bp, v_listing, v_seller
      FROM marketplace.service_blueprints b
      JOIN catalogue.listings l ON l.service_blueprint_id = b.id
     WHERE b.delivery_model = 'session' AND b.is_published AND b.session_count > 1 AND NOT b.session_rolling
       AND l.status = 'published'
     ORDER BY b.id LIMIT 1;
    IF v_bp IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: need a published set-session listing (deno task db:reset)';
    END IF;
    -- Pinned so the arithmetic below is legible whatever the seed says.
    UPDATE marketplace.service_blueprints
       SET session_price_cents = 16000, session_minutes = 45, session_count = 6, currency = 'USD',
           pricing_unit = 'per_session', session_plan = '[]'::jsonb
     WHERE id = v_bp;
    -- The first sitting must fall inside the provider's hours (Decision #217 (d)).
    UPDATE scheduling.availability_presets
       SET compiled_from = CURRENT_DATE - 2, compiled_through = CURRENT_DATE + 400
     WHERE id = scheduling.fn_preset_for_blueprint(v_bp);
    INSERT INTO scheduling.availability_occurrences (preset_id, kind, starts_at, ends_at)
    SELECT pid, 'working_hours'::scheduling.availability_kind, now() - interval '2 days', now() + interval '400 days'
      FROM (SELECT scheduling.fn_preset_for_blueprint(v_bp) AS pid) s
     WHERE pid IS NOT NULL
    ON CONFLICT DO NOTHING;

    -- Neither the buyer nor the stranger may be in the selling team: an active member is a host.
    SELECT w.owner_id, w.owner_type, w.balance_cents INTO v_buyer, v_wtype, v_bal
      FROM finance.wallets w
     WHERE w.currency = 'USD' AND w.owner_type IN ('user', 'freelancer')
       AND NOT org.fn_is_minor(w.owner_id)
       AND w.owner_id <> v_seller
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm JOIN catalogue.listings l ON l.owner_team_id = tm.team_id
                        WHERE l.id = v_listing AND tm.user_id = w.owner_id)
     ORDER BY w.balance_cents DESC LIMIT 1;
    IF v_buyer IS NULL OR v_bal < 200000 THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: need an adult buyer outside the selling team with $2,000 in a USD wallet';
    END IF;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id NOT IN (v_seller, v_buyer) AND NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm JOIN catalogue.listings l ON l.owner_team_id = tm.team_id
                        WHERE l.id = v_listing AND tm.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;

    PERFORM set_config('probe.bp', v_bp::text, true);
    PERFORM set_config('probe.listing', v_listing::text, true);
    PERFORM set_config('probe.seller', v_seller::text, true);
    PERFORM set_config('probe.buyer', v_buyer::text, true);
    PERFORM set_config('probe.wtype', v_wtype, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
    PERFORM set_config('probe.a', pg_temp.library_file(v_seller, 'a.pdf')::text, true);
    PERFORM set_config('probe.b', pg_temp.library_file(v_seller, 'b.pdf')::text, true);
    PERFORM set_config('probe.c', pg_temp.library_file(v_seller, 'c.pdf')::text, true);
    PERFORM set_config('probe.d', pg_temp.library_file(v_seller, 'd.pdf')::text, true);
    PERFORM set_config('probe.e', pg_temp.library_file(v_seller, 'e.pdf')::text, true);
    PERFORM set_config('probe.g', pg_temp.library_file(v_seller, 'g.pdf')::text, true);
    PERFORM set_config('probe.x', pg_temp.library_file(v_stranger, 'x.pdf')::text, true);
END $$;

-- The plan the seller saves: session 1 On booking (a), session 2 On booking (b) and At session start (c),
-- session 3 After session (d), session 4 Manual (e); sessions 5 and 6 carry nothing.
DO $$ BEGIN PERFORM set_config('probe.plan', jsonb_build_array(
    jsonb_build_object('title', 'Kick-off', 'attachments', jsonb_build_array(pg_temp.att(current_setting('probe.a')::uuid, 'on_booking'))),
    jsonb_build_object('title', 'Drafting', 'attachments', jsonb_build_array(
        pg_temp.att(current_setting('probe.b')::uuid, 'on_booking'),
        pg_temp.att(current_setting('probe.c')::uuid, 'at_session_start'))),
    jsonb_build_object('title', 'Review', 'attachments', jsonb_build_array(pg_temp.att(current_setting('probe.d')::uuid, 'on_session_complete'))),
    jsonb_build_object('title', 'Answers', 'attachments', jsonb_build_array(pg_temp.att(current_setting('probe.e')::uuid, 'manual'))),
    jsonb_build_object('title', 'Practice'),
    jsonb_build_object('title', 'Wrap-up'))::text, true); END $$;
-- #endregion

-- #region 1. Grants: no client writes a version or a reveal, nor runs the service's doors
DO $$
BEGIN
    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok(pg_temp.state_of(pg_catalog.format(
        'INSERT INTO catalogue.session_plan_versions (blueprint_id, version, manifest) VALUES (%L, 99, ''[]'')',
        current_setting('probe.bp'))) = '42501', '1. a client cannot write a session plan version');
    PERFORM pg_temp.ok(pg_temp.state_of(
        'INSERT INTO projects.session_file_reveals (session_event_id, revealed_by) SELECT id, auth.uid() FROM projects.session_events LIMIT 1'
        ) = '42501', '1. a client cannot write a reveal');
    PERFORM pg_temp.ok(pg_temp.state_of(pg_catalog.format(
        'SELECT catalogue.mark_session_plan_version_ready(%L::uuid)', gen_random_uuid())) = '42501',
        '1. a client cannot claim a version''s bytes were copied');
    PERFORM pg_temp.ok(pg_temp.state_of(pg_catalog.format(
        'SELECT catalogue.fn_freeze_session_plan_version(%L::uuid)', current_setting('probe.listing'))) = '42501',
        '1. a client cannot run the publish freeze directly');
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    SET LOCAL ROLE anon;
    PERFORM pg_temp.ok(pg_temp.state_of('SELECT 1 FROM catalogue.session_plan_versions LIMIT 1') = '42501',
        '1. a signed-out caller reads no session plan version');
    PERFORM pg_temp.ok(pg_temp.state_of(pg_catalog.format(
        'SELECT projects.fn_session_file_visible(%L::uuid, %L::uuid)', gen_random_uuid(), gen_random_uuid())) = '42501',
        '1. a signed-out caller cannot ask the door');
    RESET ROLE;
END $$;
-- #endregion

-- #region 2. save_listing checks each attachment
DO $$
DECLARE
    v_bad jsonb;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    SET LOCAL ROLE authenticated;
    v_bad := jsonb_build_array(jsonb_build_object('title', 'One', 'attachments', jsonb_build_array(
        pg_temp.att(current_setting('probe.a')::uuid, 'on_booking'),
        pg_temp.att(current_setting('probe.x')::uuid, 'on_booking'))));
    PERFORM pg_temp.ok(pg_temp.refusal_of(pg_catalog.format('SELECT pg_temp.save_listing(%L::uuid, %L::jsonb)',
        current_setting('probe.listing'), jsonb_build_object('session_plan', v_bad)))
        = '42501 session_plan.0.attachments.1', '2. a file that is not the seller''s is refused (42501, its place named)');
    v_bad := jsonb_build_array(jsonb_build_object('title', 'One', 'attachments', jsonb_build_array(
        pg_temp.att(current_setting('probe.a')::uuid, 'whenever'))));
    PERFORM pg_temp.ok(pg_temp.refusal_of(pg_catalog.format('SELECT pg_temp.save_listing(%L::uuid, %L::jsonb)',
        current_setting('probe.listing'), jsonb_build_object('session_plan', v_bad)))
        = '22023 session_plan.0.attachments.0', '2. a reveal policy it does not know is refused (22023)');
    PERFORM pg_temp.save_listing(current_setting('probe.listing')::uuid,
        jsonb_build_object('session_plan', current_setting('probe.plan')::jsonb));
    RESET ROLE;
    PERFORM pg_temp.ok((SELECT jsonb_array_length(b.session_plan -> 1 -> 'attachments') FROM marketplace.service_blueprints b
                          WHERE b.id = current_setting('probe.bp')::uuid) = 2,
        '2. a plan whose files are the seller''s saves, attachments and all');
END $$;
-- #endregion

-- #region 3. Publishing freezes the plan's files
DO $$
DECLARE
    v_out jsonb;
    v_ver catalogue.session_plan_versions;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    SET LOCAL ROLE authenticated;
    v_out := catalogue.set_listing_status(current_setting('probe.listing')::uuid, 'published');
    RESET ROLE;
    SELECT * INTO v_ver FROM catalogue.session_plan_versions
     WHERE blueprint_id = current_setting('probe.bp')::uuid ORDER BY version DESC LIMIT 1;
    PERFORM pg_temp.ok(v_ver.version = 1 AND (v_out -> 'version' ->> 'version_id')::uuid = v_ver.id,
        '3. publishing writes version 1 and answers it');
    PERFORM pg_temp.ok(jsonb_array_length(v_ver.manifest) = 5, '3. one entry per attached file');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(v_ver.manifest) m
                                WHERE m ->> 'fileId' = current_setting('probe.c') AND (m ->> 'position')::int = 1
                                  AND m ->> 'revealPolicy' = 'at_session_start' AND (m ->> 'bytes')::bigint = 2048
                                  AND m ->> 'mime' = 'application/pdf' AND m ->> 'extension' = 'pdf'),
        '3. an entry keeps its sitting, its policy and the library''s size and type');
    PERFORM pg_temp.ok(v_ver.ready_at IS NULL, '3. a version is not ready until the service copies its bytes');
    PERFORM set_config('probe.v1', v_ver.id::text, true);

    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    SET LOCAL ROLE authenticated;
    v_out := catalogue.set_listing_status(current_setting('probe.listing')::uuid, 'published');
    RESET ROLE;
    PERFORM pg_temp.ok((SELECT count(*) FROM catalogue.session_plan_versions
                         WHERE blueprint_id = current_setting('probe.bp')::uuid) = 1
                       AND (v_out -> 'version' ->> 'created')::boolean = false,
        '3. a re-publish with nothing changed writes nothing');
END $$;
-- #endregion

-- #region 4. The buyer books the block; each policy opens on its own clock
DO $$
DECLARE
    v_basket uuid;
    v_line uuid;
    v_out jsonb;
    v_t timestamptz := date_trunc('hour', now()) + interval '2 days 3 hours 17 minutes';
BEGIN
    INSERT INTO finance.baskets (owner_type, owner_id, name)
    VALUES (current_setting('probe.wtype'), current_setting('probe.buyer')::uuid, 'Probe SC12') RETURNING id INTO v_basket;
    INSERT INTO finance.basket_items (basket_id, item_type, item_id, title, unit_price_minor, currency, scheduled_at, timezone)
    VALUES (v_basket, 'set_session', current_setting('probe.bp')::uuid, 'Probe block', 96000, 'USD', v_t, 'UTC')
    RETURNING id INTO v_line;
    PERFORM pg_temp.act(current_setting('probe.buyer')::uuid);
    SET LOCAL ROLE authenticated;
    -- Six sittings of 16000, each with its 3.5% service fee of 560.
    v_out := finance.place_wallet_order(v_basket, ARRAY[v_line], 'USD', jsonb_build_object(v_line::text, 96000),
        NULL, 'probe-sc12-' || v_line, 99360);
    RESET ROLE;
    PERFORM set_config('probe.membership', (
        SELECT m.id::text FROM projects.cohort_memberships m JOIN projects.cohorts c ON c.id = m.cohort_id
          JOIN projects.projects p ON p.id = c.project_id
         WHERE m.user_id = current_setting('probe.buyer')::uuid AND p.source_blueprint_id = current_setting('probe.bp')::uuid
         ORDER BY m.joined_at DESC LIMIT 1), true);
    -- One transaction has one now(): the publish moves an hour back and the booking half an hour back,
    -- so the re-publish in §7 lands after the booking, as it would across two transactions.
    UPDATE catalogue.session_plan_versions SET published_at = now() - interval '1 hour'
     WHERE id = current_setting('probe.v1')::uuid;
    UPDATE projects.cohort_memberships SET joined_at = now() - interval '30 minutes'
     WHERE id = current_setting('probe.membership')::uuid;
    PERFORM set_config('probe.cohort', (SELECT cohort_id::text FROM projects.cohort_memberships
                                          WHERE id = current_setting('probe.membership')::uuid), true);
    PERFORM set_config('probe.project', (SELECT project_id::text FROM projects.cohorts
                                           WHERE id = current_setting('probe.cohort')::uuid), true);
    PERFORM pg_temp.ok((SELECT count(*) FROM projects.session_events WHERE cohort_id = current_setting('probe.cohort')::uuid) = 6,
        '4. the block is booked: six sittings');
    PERFORM set_config('probe.s4', (SELECT se.id::text FROM projects.session_events se
                                      WHERE se.cohort_id = current_setting('probe.cohort')::uuid
                                      ORDER BY se.start_time, se.id OFFSET 3 LIMIT 1), true);
    PERFORM set_config('probe.s1', (SELECT se.id::text FROM projects.session_events se
                                      WHERE se.cohort_id = current_setting('probe.cohort')::uuid
                                      ORDER BY se.start_time, se.id LIMIT 1), true);
END $$;

DO $$
DECLARE
    v_buyer uuid := current_setting('probe.buyer')::uuid;
BEGIN
    PERFORM pg_temp.ok(pg_temp.sees(v_buyer, 'a'), '4. On booking: open at once');
    PERFORM pg_temp.ok(pg_temp.sees(v_buyer, 'b'), '4. On booking on a later sitting: open at once too');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'c'), '4. At session start: shut before the sitting');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'c', pg_temp.sitting(1) - interval '1 second'),
        '4. At session start: shut a second before it starts');
    PERFORM pg_temp.ok(pg_temp.sees(v_buyer, 'c', pg_temp.sitting(1)), '4. At session start: open as it starts');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'd', pg_temp.sitting(2)), '4. After session: shut while it runs');
    PERFORM pg_temp.ok(pg_temp.sees(v_buyer, 'd', pg_temp.sitting(2, true)), '4. After session: open once it ends');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'e', now() + interval '400 days'), '4. Manual: shut until revealed, however late');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'g'), '4. a file outside the version is not served');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'x'), '4. another person''s file is not served');
    PERFORM pg_temp.ok(NOT pg_temp.sees(current_setting('probe.stranger')::uuid, 'a'), '4. a stranger reads nothing');
    PERFORM pg_temp.ok(NOT pg_temp.sees(current_setting('probe.seller')::uuid, 'a'),
        '4. the host has no seat, so the door does not serve them (their library holds the file)');
END $$;
-- #endregion

-- #region 5. Reveal now: only the host; the buyer is told once
DO $$
DECLARE
    v_out jsonb;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.stranger')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok(pg_temp.state_of(pg_catalog.format('SELECT projects.reveal_session_files(%L::uuid)',
        current_setting('probe.s4'))) = '42501', '5. only the session''s host may reveal');
    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    PERFORM pg_temp.ok(pg_temp.state_of(pg_catalog.format('SELECT projects.reveal_session_files(%L::uuid)',
        current_setting('probe.s1'))) = '22023', '5. a sitting with no manual file has nothing to reveal');
    v_out := projects.reveal_session_files(current_setting('probe.s4')::uuid);
    RESET ROLE;
    PERFORM pg_temp.ok((v_out ->> 'already')::boolean = false AND (v_out ->> 'notified')::int = 1,
        '5. the host reveals session 4 and its one attendee is told');
    PERFORM pg_temp.ok(pg_temp.sees(current_setting('probe.buyer')::uuid, 'e'), '5. Manual: open once revealed');
    PERFORM pg_temp.ok((SELECT count(*) FROM comms.notifications n
                         WHERE n.user_id = current_setting('probe.buyer')::uuid AND n.type = 'session.files_revealed') = 1,
        '5. the buyer has one session.files_revealed notice');

    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    SET LOCAL ROLE authenticated;
    v_out := projects.reveal_session_files(current_setting('probe.s4')::uuid);
    RESET ROLE;
    PERFORM pg_temp.ok((v_out ->> 'already')::boolean AND (v_out ->> 'notified')::int = 0
                       AND (SELECT count(*) FROM comms.notifications n
                             WHERE n.user_id = current_setting('probe.buyer')::uuid AND n.type = 'session.files_revealed') = 1,
        '5. a second press reveals nothing new and tells no one');
    PERFORM pg_temp.ok((SELECT count(*) FROM projects.session_file_reveals
                         WHERE session_event_id = current_setting('probe.s4')::uuid) = 1, '5. one reveal row per sitting');
END $$;
-- #endregion

-- #region 6. The list and the location answer the same rule
DO $$
DECLARE
    v jsonb;
    v_loc jsonb;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.buyer')::uuid);
    SET LOCAL ROLE authenticated;
    v := projects.session_files(current_setting('probe.project')::uuid);
    v_loc := projects.session_file_location(current_setting('probe.project')::uuid, current_setting('probe.a')::uuid);
    PERFORM pg_temp.ok(projects.session_file_location(current_setting('probe.project')::uuid,
                                                      current_setting('probe.c')::uuid) IS NULL,
        '6. a shut file has no location');
    RESET ROLE;
    PERFORM pg_temp.ok(v ->> 'role' = 'attendee' AND jsonb_array_length(v -> 'files') = 5, '6. the buyer lists the five files of their version');
    PERFORM pg_temp.ok((SELECT array_agg(f ->> 'fileId' ORDER BY f ->> 'fileId') FROM jsonb_array_elements(v -> 'files') f
                         WHERE (f ->> 'open')::boolean)
                       = (SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[current_setting('probe.a'), current_setting('probe.b'),
                                                                           current_setting('probe.e')]) x),
        '6. open now: the two On booking files and the revealed one');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(v -> 'files') f
                                WHERE f ->> 'fileId' = current_setting('probe.c') AND NOT (f ->> 'open')::boolean
                                  AND (f ->> 'opensAt')::timestamptz = pg_temp.sitting(1)),
        '6. a timed file says when it opens');
    PERFORM pg_temp.ok((v_loc ->> 'versionId')::uuid = current_setting('probe.v1')::uuid
                       AND (v_loc ->> 'blueprintId')::uuid = current_setting('probe.bp')::uuid
                       AND v_loc -> 'file' ->> 'fileId' = current_setting('probe.a')
                       AND (v_loc ->> 'ready')::boolean = false,
        '6. an open file''s location names its frozen version, not ready yet');

    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    SET LOCAL ROLE authenticated;
    v := projects.session_files(current_setting('probe.project')::uuid);
    RESET ROLE;
    PERFORM pg_temp.ok(v ->> 'role' = 'host'
                       AND EXISTS (SELECT 1 FROM jsonb_array_elements(v -> 'sittings') s
                                    WHERE (s ->> 'eventId')::uuid = current_setting('probe.s4')::uuid
                                      AND (s ->> 'manualFiles')::int = 1 AND s ->> 'revealedAt' IS NOT NULL)
                       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v -> 'sittings') s
                                        WHERE (s ->> 'eventId')::uuid = current_setting('probe.s1')::uuid),
        '6. the host lists each sitting with a manual file, and whether it is revealed');

    PERFORM pg_temp.act(current_setting('probe.stranger')::uuid);
    SET LOCAL ROLE authenticated;
    v := projects.session_files(current_setting('probe.project')::uuid);
    v_loc := projects.session_file_location(current_setting('probe.project')::uuid, current_setting('probe.a')::uuid);
    RESET ROLE;
    PERFORM pg_temp.ok(v IS NULL AND v_loc IS NULL, '6. a stranger lists nothing and locates nothing');
END $$;
-- #endregion

-- #region 7. A changed plan makes version 2; the booked buyer keeps version 1
DO $$
DECLARE
    v_plan jsonb := current_setting('probe.plan')::jsonb;
BEGIN
    v_plan := jsonb_set(v_plan, '{4}', jsonb_build_object('title', 'Practice', 'attachments',
        jsonb_build_array(pg_temp.att(current_setting('probe.g')::uuid, 'on_booking'))));
    PERFORM pg_temp.act(current_setting('probe.seller')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.save_listing(current_setting('probe.listing')::uuid, jsonb_build_object('session_plan', v_plan));
    PERFORM catalogue.set_listing_status(current_setting('probe.listing')::uuid, 'published');
    RESET ROLE;
    PERFORM pg_temp.ok((SELECT max(version) FROM catalogue.session_plan_versions
                         WHERE blueprint_id = current_setting('probe.bp')::uuid) = 2, '7. a changed plan freezes version 2');
    PERFORM pg_temp.ok(NOT pg_temp.sees(current_setting('probe.buyer')::uuid, 'g'),
        '7. the buyer booked on version 1, so the new file is not theirs');
    PERFORM pg_temp.ok(pg_temp.sees(current_setting('probe.buyer')::uuid, 'a'), '7. and version 1 still serves them');
END $$;
-- #endregion

-- #region 8. Access follows the money
DO $$
BEGIN
    -- Session 1 moves inside the notice, so it forfeits; the block was paid days ago (session_settlement §7).
    UPDATE projects.session_events SET start_time = now() + interval '12 hours', end_time = now() + interval '12 hours 45 minutes'
     WHERE id = current_setting('probe.s1')::uuid;
    UPDATE finance.escrows SET created_at = now() - interval '3 days'
     WHERE cohort_membership_id = current_setting('probe.membership')::uuid;
END $$;

DO $$
DECLARE
    v_out jsonb;
    v_buyer uuid := current_setting('probe.buyer')::uuid;
BEGIN
    PERFORM pg_temp.act(v_buyer);
    SET LOCAL ROLE authenticated;
    v_out := projects.cancel_cohort_membership(current_setting('probe.membership')::uuid);
    RESET ROLE;
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'partial', '8. the cancel is partial: session 1 forfeits, the rest refund');
    PERFORM pg_temp.ok(pg_temp.sees(v_buyer, 'a'), '8. the forfeited sitting keeps its file');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'b'), '8. a refunded sitting''s On booking file closes');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'e'), '8. a refunded sitting''s revealed file closes too');
    PERFORM pg_temp.ok(NOT pg_temp.sees(v_buyer, 'c', now() + interval '400 days'), '8. a refunded sitting never opens its timed file');
END $$;
-- #endregion

ROLLBACK;
