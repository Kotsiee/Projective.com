-- =============================================================================================
-- Probe: a rights-holder's notice reaches the review sink, an operator takes the listing down and
-- lifts the hold, and the seller answers (MARKETPLACE SC8; Decisions #496, #533, SC8's own row).
--
--   1. The notice door exists and is the service role's alone; while `copyright_notices_enabled` is
--      off it files nothing (55000).
--   2. A notice files one `notice` report of reason intellectual_property on a published listing: no
--      reporter, the listing's creator as the reported person, the listing's row frozen as its
--      snapshot, the notice block stored. A malformed notice, a second one from the same address for
--      the same listing, a listing that is not on sale and a sixth notice in a day are refused.
--   3. The takedown is an operator's: it holds the listing, pauses it through the status door's own
--      write (its blueprint follows), tells the seller (the creator and every publish_listings holder
--      of a team listing, never a plain member), and hides it from the public while its owner still
--      reads it with the reason.
--   4. While the hold stands the seller cannot publish (PT423), copy or delete the listing; draft,
--      paused and archived stay theirs; no client writes the hold.
--   5. The seller's counter-notice is recorded on the report, once; nobody else files one.
--   6. The desk shows the hold, the counter-notice and the two repeat counts (#496 (b) ruled "both":
--      the person who created the listing and the workspace that owns it). An actioned claim keeps the
--      hold and counts; a dismissed one lifts it; the operator's lift door lifts it too.
--   7. Nothing is hard-deleted: every report stays, and no client deletes one.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing (the switch is turned on inside the
-- transaction only). Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/copyright_notice.sql
-- A clean run prints only ok notices; any failure raises `PROBE FAIL: …`.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- The public-copy doors are the service role's since T&S SN4 (#621 (C)): these shims call each for
-- auth.uid(), as the write service does, so the checks below run unchanged.
CREATE FUNCTION pg_temp.duplicate_listing(p_listing uuid) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := catalogue.duplicate_listing(auth.uid(), p_listing);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.duplicate_listing(uuid) TO PUBLIC;

-- The pg_temp helpers run as other roles, and 00002500 gives a new function no PUBLIC EXECUTE; this
-- hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

-- Act as a signed-in person: the claims PostgREST would set (the role is set by the caller).
CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- The SQLSTATE a statement raises, or NULL when it runs. A refusal rolls the statement back with it.
CREATE FUNCTION pg_temp.state_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE;
END $$;

-- A well-formed notice block from `p_email` (the engineering draft of #496 (C)'s fields).
CREATE FUNCTION pg_temp.notice(p_email text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object(
        'complainant', jsonb_build_object('name', 'Probe Rights Ltd', 'email', p_email, 'role', 'owner',
                                          'organisation', NULL, 'address', '1 Probe Street, London'),
        'work', jsonb_build_object('description', 'The original illustration series "Probe Tides"',
                                   'url', 'https://example.com/probe-tides'),
        'infringement', jsonb_build_object('description', 'The listing sells my illustrations as its own files.'),
        'statements', jsonb_build_object('goodFaith', true, 'accurate', true, 'authorised', true),
        'signature', 'Probe Rights Ltd');
$$;

-- A listing as it stands, read past RLS (the operator cannot read a paused listing that is not theirs).
CREATE FUNCTION pg_temp.listing(p_id uuid) RETURNS catalogue.listings LANGUAGE sql SECURITY DEFINER AS $$
    SELECT * FROM catalogue.listings WHERE id = p_id;
$$;

-- Whether a service listing's blueprint is published, read past RLS.
CREATE FUNCTION pg_temp.blueprint_published(p_listing uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
    SELECT b.is_published FROM marketplace.service_blueprints b
      JOIN catalogue.listings l ON l.service_blueprint_id = b.id WHERE l.id = p_listing;
$$;

-- The notices a person holds of one type, read past their RLS.
CREATE FUNCTION pg_temp.notices(p_user uuid, p_type text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
    SELECT pg_catalog.count(*) FROM comms.notifications nt WHERE nt.user_id = p_user AND nt.type = p_type;
$$;
-- #endregion

-- #region 0. Fixture (as postgres) — two published listings, a team's and a person's; the operator
DO $$
DECLARE
    v_personal record;
    v_team record;
    v_operator uuid;
    v_member uuid;
    v_holder uuid;
BEGIN
    SELECT l.id, l.owner_user_id INTO v_personal
      FROM catalogue.listings l
     WHERE l.status = 'published' AND l.owner_team_id IS NULL AND NOT org.fn_is_minor(l.owner_user_id)
       AND l.kind = 'service'
       -- A service the payout gate does not hold, so section 4's direct publish meets the hold alone.
       AND EXISTS (SELECT 1 FROM marketplace.service_blueprints b WHERE b.id = l.service_blueprint_id
                      AND b.delivery_model NOT IN ('session', 'group_session'))
     ORDER BY l.id LIMIT 1;
    SELECT l.id, l.owner_user_id, l.owner_team_id INTO v_team
      FROM catalogue.listings l
     WHERE l.status = 'published' AND l.owner_team_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = l.owner_team_id AND m.status = 'active'
                      AND m.user_id <> l.owner_user_id AND m.role = 'member')
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = l.owner_team_id AND m.status = 'active'
                      AND m.user_id <> l.owner_user_id AND m.role IN ('admin', 'lead'))
     ORDER BY l.id LIMIT 1;
    SELECT a.user_id INTO v_operator FROM ops.admin_users a ORDER BY a.user_id LIMIT 1;
    IF v_personal.id IS NULL OR v_team.id IS NULL OR v_operator IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixture (personal %, team %, operator %)', v_personal.id, v_team.id, v_operator;
    END IF;
    SELECT m.user_id INTO v_member FROM org.team_members m
     WHERE m.team_id = v_team.owner_team_id AND m.status = 'active' AND m.role = 'member' AND m.user_id <> v_team.owner_user_id
     ORDER BY m.user_id LIMIT 1;
    SELECT m.user_id INTO v_holder FROM org.team_members m
     WHERE m.team_id = v_team.owner_team_id AND m.status = 'active' AND m.role IN ('admin', 'lead')
       AND m.user_id <> v_team.owner_user_id
     ORDER BY m.user_id LIMIT 1;
    PERFORM set_config('probe.listing', v_personal.id::text, true);
    PERFORM set_config('probe.seller', v_personal.owner_user_id::text, true);
    PERFORM set_config('probe.team_listing', v_team.id::text, true);
    PERFORM set_config('probe.team_creator', v_team.owner_user_id::text, true);
    PERFORM set_config('probe.team', v_team.owner_team_id::text, true);
    PERFORM set_config('probe.member', v_member::text, true);
    PERFORM set_config('probe.holder', v_holder::text, true);
    PERFORM set_config('probe.operator', v_operator::text, true);
    PERFORM set_config('probe.reports_before', (SELECT count(*) FROM ops.reports)::text, true);
    RAISE NOTICE 'fixture listing=% team_listing=% operator=%', v_personal.id, v_team.id, v_operator;
END $$;
-- #endregion

-- #region 1. The door, the service role's alone, shut while the switch is off
DO $$
BEGIN
    PERFORM pg_temp.ok(to_regprocedure('ops.file_copyright_notice(uuid, jsonb)') IS NOT NULL,
        '1 a notice has somewhere to go: ops.file_copyright_notice exists');
    PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', 'ops.file_copyright_notice(uuid, jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'ops.file_copyright_notice(uuid, jsonb)', 'EXECUTE'),
        '1 only the service role files a notice (behind the form''s rate limit)');
    PERFORM pg_temp.ok(COALESCE((SELECT value FROM security.platform_params WHERE key = 'copyright_notices_enabled'), 'true'::jsonb) = 'false'::jsonb,
        '1 the switch ships off (⚖️ counsel)');
END $$;

SET LOCAL ROLE service_role;
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_copyright_notice(%L, %L::jsonb)',
        current_setting('probe.listing'), pg_temp.notice('off@example.com'))) = '55000',
        '1 while the switch is off a notice files nothing (55000)');
END $$;
RESET ROLE;
UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'copyright_notices_enabled';
-- #endregion

-- #region 2. A notice files one report
SET LOCAL ROLE service_role;
DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
    v_out jsonb;
    v_r ops.reports;
    v_i integer;
BEGIN
    v_out := ops.file_copyright_notice(v_listing, pg_temp.notice('Claims@Example.com'));
    SELECT * INTO v_r FROM ops.reports WHERE id = (v_out ->> 'id')::uuid;
    PERFORM set_config('probe.report', v_r.id::text, true);
    PERFORM pg_temp.ok(v_r.source = 'notice' AND v_r.reporter_user_id IS NULL AND v_r.status = 'pending'
        AND v_r.reason = 'intellectual_property' AND v_r.reported_subject_type = 'listing'
        AND v_r.reported_subject_id = v_listing AND v_r.reported_user_id = current_setting('probe.seller')::uuid,
        '2 a notice is a pending notice report on the listing, against its creator, with no reporter');
    PERFORM pg_temp.ok(v_r.evidence_snapshot ->> 'subjectType' = 'listing'
        AND (v_r.evidence_snapshot -> 'row' ->> 'id')::uuid = v_listing
        AND v_r.evidence_snapshot -> 'row' ? 'owner_team_id'
        AND v_r.evidence_snapshot ? 'capturedAt',
        '2 the listing''s row is frozen as the snapshot, in the listing report''s shape');
    PERFORM pg_temp.ok(v_r.notice -> 'complainant' ->> 'email' = 'claims@example.com'
        AND (v_r.notice -> 'statements' ->> 'goodFaith')::boolean,
        '2 the notice block is stored (the address lower-cased)');

    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_copyright_notice(%L, %L::jsonb)',
        v_listing, pg_temp.notice('claims@example.com'))) = '23505',
        '2 a second notice from one address for one listing is refused while the first is pending (23505)');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_copyright_notice(%L, %L::jsonb)',
        v_listing, pg_temp.notice('other@example.com') #- '{statements,goodFaith}')) = '22023',
        '2 a notice without its good-faith statement is refused (22023)');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_copyright_notice(%L, %L::jsonb)',
        v_listing, pg_temp.notice('not-an-address'))) = '22023',
        '2 a notice without a real address is refused (22023)');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_copyright_notice(%L, %L::jsonb)',
        gen_random_uuid(), pg_temp.notice('other@example.com'))) = 'P0002',
        '2 a notice must name a listing on sale (P0002)');

    FOR v_i IN 1..4 LOOP
        PERFORM ops.file_copyright_notice(
            (SELECT l.id FROM catalogue.listings l WHERE l.status = 'published' AND l.id <> v_listing
                AND l.id <> current_setting('probe.team_listing')::uuid ORDER BY l.id OFFSET v_i - 1 LIMIT 1),
            pg_temp.notice('claims@example.com'));
    END LOOP;
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_copyright_notice(%L, %L::jsonb)',
        current_setting('probe.team_listing'), pg_temp.notice('claims@example.com'))) = 'PR429',
        '2 a sixth notice from one address in a day is refused (PR429)');

    v_out := ops.file_copyright_notice(current_setting('probe.team_listing')::uuid, pg_temp.notice('team@example.com'));
    PERFORM set_config('probe.team_report', v_out ->> 'id', true);
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.seller')::uuid);
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'INSERT INTO ops.reports (source, reported_subject_type, reported_subject_id, reason, evidence_snapshot, notice)
         VALUES (''notice'', ''listing'', %L, ''intellectual_property'', ''{}''::jsonb, ''{}''::jsonb)',
        current_setting('probe.listing'))) = '42501',
        '2 no client writes a notice row directly (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_copyright_notice(%L, %L::jsonb)',
        current_setting('probe.listing'), pg_temp.notice('x@example.com'))) = '42501',
        '2 nor calls the notice door (42501)');
END $$;
RESET ROLE;
-- #endregion

-- #region 3. The operator takes the listing down
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.seller')::uuid);
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.take_down_listing(%L, %L)',
        current_setting('probe.report'), 'Upheld notice')) = '42501',
        '3 only an operator takes a listing down (42501)');
END $$;

SELECT pg_temp.act(current_setting('probe.operator')::uuid);
DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
    v_l catalogue.listings;
    v_out jsonb;
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.take_down_listing(%L, %L)',
        current_setting('probe.report'), '   ')) = '22023',
        '3 a takedown says why (22023)');
    v_out := ops.take_down_listing(current_setting('probe.report')::uuid,
        'A rights-holder''s notice says these files are their illustrations.');
    v_l := pg_temp.listing(v_listing);
    PERFORM pg_temp.ok(v_l.status = 'paused' AND v_l.takedown_at IS NOT NULL
        AND v_l.takedown_by = current_setting('probe.operator')::uuid
        AND v_l.takedown_report_id = current_setting('probe.report')::uuid
        AND v_l.takedown_reason LIKE 'A rights-holder%',
        '3 the listing is paused and held: who, when, why and the report it answers');
    PERFORM pg_temp.ok(v_out ->> 'listingId' = v_listing::text AND v_out -> 'complainant' ->> 'email' = 'claims@example.com',
        '3 the door answers the listing and, to the operator''s service, the complainant to mail');
    IF v_l.kind = 'service' THEN
        PERFORM pg_temp.ok(NOT pg_temp.blueprint_published(v_listing),
            '3 its blueprint follows the pause');
    END IF;
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.take_down_listing(%L, %L)',
        current_setting('probe.report'), 'Again')) = '55000',
        '3 a held listing is not taken down twice (55000)');
    PERFORM pg_temp.ok(pg_temp.notices(current_setting('probe.seller')::uuid, 'moderation.action') >= 1,
        '3 the seller is told (moderation.action)');

    PERFORM ops.take_down_listing(current_setting('probe.team_report')::uuid, 'A second rights-holder''s claim.');
    PERFORM pg_temp.ok(pg_temp.notices(current_setting('probe.team_creator')::uuid, 'moderation.action') >= 1
        AND pg_temp.notices(current_setting('probe.holder')::uuid, 'moderation.action') >= 1,
        '3 a team listing''s creator and its publish_listings holders are told');
    PERFORM pg_temp.ok(pg_temp.notices(current_setting('probe.member')::uuid, 'moderation.action') = 0,
        '3 a plain member is not');
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
SELECT pg_temp.act(NULL);
DO $$
BEGIN
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM catalogue.listings WHERE id = current_setting('probe.listing')::uuid),
        '3 the public no longer reads the listing (Explore and /view answer 404)');
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.seller')::uuid);
DO $$
BEGIN
    PERFORM pg_temp.ok((SELECT takedown_reason IS NOT NULL FROM catalogue.listings WHERE id = current_setting('probe.listing')::uuid),
        '3 its seller still reads it, with the reason');
    PERFORM pg_temp.ok((ops.get_listing_takedown(current_setting('probe.listing')::uuid) ->> 'reason') LIKE 'A rights-holder%',
        '3 and reads the hold through the seller''s door');
END $$;
-- #endregion

-- #region 4. The hold: off sale until an operator lifts it
DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
    v_out jsonb[];
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.set_listing_status(%L, ''published'')', v_listing)) = 'PT423',
        '4 the seller cannot publish a held listing (PT423)');
    v_out := catalogue.set_listings_status(ARRAY[v_listing], 'published');
    PERFORM pg_temp.ok(v_out[1] ->> 'code' = 'PT423', '4 nor through the batch');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.set_listing_status(%L, ''draft'')', v_listing)) IS NULL
        AND pg_temp.state_of(format('SELECT catalogue.set_listing_status(%L, ''paused'')', v_listing)) IS NULL,
        '4 draft and paused stay the seller''s');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT pg_temp.duplicate_listing(%L)', v_listing)) = 'PT423',
        '4 a held listing is not copied (PT423)');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.delete_listing(%L)', v_listing)) = 'PT423',
        '4 nor deleted (PT423)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET takedown_at = NULL, takedown_reason = NULL, takedown_by = NULL, takedown_report_id = NULL WHERE id = %L',
        v_listing)) = '42501',
        '4 no client lifts the hold by a direct write (42501)');
END $$;
RESET ROLE;
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET status = ''published'', published_at = COALESCE(published_at, now()) WHERE id = %L',
        current_setting('probe.listing'))) = '23514',
        '4 nothing — not even a definer or the service role — puts a held listing on sale (23514)');
END $$;
-- #endregion

-- #region 5. The seller's counter-notice
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.member')::uuid);
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_counter_notice(%L, %L::jsonb)',
        current_setting('probe.listing'), jsonb_build_object('name', 'X', 'explanation', 'Mine', 'statements',
            jsonb_build_object('mistake', true, 'consent', true), 'signature', 'X'))) = '42501',
        '5 only someone who manages the listing answers its takedown (42501)');
END $$;
SELECT pg_temp.act(current_setting('probe.seller')::uuid);
DO $$
DECLARE
    v_counter jsonb := jsonb_build_object(
        'name', 'Probe Seller', 'address', '2 Seller Road, Leeds',
        'explanation', 'I drew these myself in 2023; the files carry my working layers.',
        'statements', jsonb_build_object('mistake', true, 'consent', true), 'signature', 'Probe Seller');
    v_r ops.reports;
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_counter_notice(%L, %L::jsonb)',
        current_setting('probe.listing'), v_counter #- '{statements,mistake}')) = '22023',
        '5 a counter-notice without its statement is refused (22023)');
    PERFORM ops.file_counter_notice(current_setting('probe.listing')::uuid, v_counter);
    SELECT * INTO v_r FROM ops.reports WHERE id = current_setting('probe.report')::uuid;
    PERFORM pg_temp.ok(v_r IS NULL, '5 the seller does not read the complainant''s report');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.file_counter_notice(%L, %L::jsonb)',
        current_setting('probe.listing'), v_counter)) = '23505',
        '5 one counter-notice per takedown (23505)');
    PERFORM pg_temp.ok((ops.get_listing_takedown(current_setting('probe.listing')::uuid) ->> 'counterNoticedAt') IS NOT NULL,
        '5 the seller reads that their counter-notice was sent');
END $$;
RESET ROLE;
DO $$
DECLARE
    v_r ops.reports;
BEGIN
    SELECT * INTO v_r FROM ops.reports WHERE id = current_setting('probe.report')::uuid;
    PERFORM pg_temp.ok(v_r.counter_notice ->> 'signature' = 'Probe Seller'
        AND v_r.counter_notice_by = current_setting('probe.seller')::uuid AND v_r.counter_noticed_at IS NOT NULL
        AND v_r.status = 'pending',
        '5 the counter-notice is recorded on the report, which stays pending');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE ops.reports SET counter_notice = ''{"name": "changed"}''::jsonb WHERE id = %L', v_r.id)) = '42501',
        '5 and is never rewritten, not even by the owner (42501)');
END $$;
-- #endregion

-- #region 6. The desk: the hold, the counter-notice, the two counts; actioned keeps, dismissed lifts
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.operator')::uuid);
DO $$
DECLARE
    v_item jsonb;
    v_team_item jsonb;
BEGIN
    SELECT i INTO v_item FROM jsonb_array_elements(ops.list_reports_for_review('pending', 'notice') -> 'items') i
     WHERE i ->> 'id' = current_setting('probe.report');
    PERFORM pg_temp.ok(v_item -> 'takedown' ->> 'listingId' = current_setting('probe.listing')
        AND v_item -> 'takedown' ->> 'reason' LIKE 'A rights-holder%'
        AND v_item -> 'counterNotice' ->> 'signature' = 'Probe Seller'
        AND v_item ->> 'counterNoticedAt' IS NOT NULL,
        '6 the desk shows the hold and the counter-notice');
    PERFORM pg_temp.ok((v_item -> 'strikes' ->> 'person')::integer = 0,
        '6 a pending claim is no strike yet');

    PERFORM ops.resolve_report(current_setting('probe.report')::uuid, 'actioned', 'The complainant''s claim stands.');
    PERFORM pg_temp.ok((pg_temp.listing(current_setting('probe.listing')::uuid)).takedown_at IS NOT NULL,
        '6 an actioned claim keeps the hold');
    SELECT i INTO v_item FROM jsonb_array_elements(ops.list_reports_for_review('actioned', 'notice') -> 'items') i
     WHERE i ->> 'id' = current_setting('probe.report');
    PERFORM pg_temp.ok((v_item -> 'strikes' ->> 'person')::integer = 1,
        '6 and is a strike against the person who created the listing');

    PERFORM ops.resolve_report(current_setting('probe.team_report')::uuid, 'actioned', 'Upheld for the team.');
    SELECT i INTO v_team_item FROM jsonb_array_elements(ops.list_reports_for_review('actioned', 'notice') -> 'items') i
     WHERE i ->> 'id' = current_setting('probe.team_report');
    PERFORM pg_temp.ok((v_team_item -> 'strikes' -> 'workspace' ->> 'teamId') = current_setting('probe.team')
        AND (v_team_item -> 'strikes' -> 'workspace' ->> 'count')::integer = 1
        AND (v_team_item -> 'strikes' ->> 'person')::integer = 1,
        '6 a team listing''s strike counts against the team and against its creator (#496 (b): both)');

    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.lift_listing_takedown(%L, %L)',
        current_setting('probe.listing'), '')) = '22023',
        '6 a lift says why (22023)');
    PERFORM ops.lift_listing_takedown(current_setting('probe.listing')::uuid,
        'The complainant withdrew after the parties settled.');
    PERFORM pg_temp.ok((SELECT l.takedown_at IS NULL AND l.takedown_reason IS NULL AND l.status = 'paused'
                          FROM pg_temp.listing(current_setting('probe.listing')::uuid) l),
        '6 the operator''s lift door lifts the hold; the listing stays paused for its seller');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT ops.lift_listing_takedown(%L, %L)',
        current_setting('probe.listing'), 'Again')) = '55000',
        '6 a listing that is not held has nothing to lift (55000)');
END $$;

SELECT pg_temp.act(current_setting('probe.seller')::uuid);
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.set_listing_status(%L, ''published'')',
        current_setting('probe.listing'))) IS NULL,
        '6 once lifted, the seller publishes it again');
END $$;
RESET ROLE;

-- A dismissed claim lifts its own hold: a fresh notice, taken down, then dismissed.
SET LOCAL ROLE service_role;
DO $$
BEGIN
    PERFORM set_config('probe.report3', ops.file_copyright_notice(current_setting('probe.listing')::uuid,
        pg_temp.notice('third@example.com')) ->> 'id', true);
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.operator')::uuid);
DO $$
BEGIN
    PERFORM ops.take_down_listing(current_setting('probe.report3')::uuid, 'Held while we check a third claim.');
    PERFORM ops.resolve_report(current_setting('probe.report3')::uuid, 'dismissed', 'The claim names a different work.');
    PERFORM pg_temp.ok((SELECT l.takedown_at IS NULL AND l.status = 'paused'
                          FROM pg_temp.listing(current_setting('probe.listing')::uuid) l),
        '6 a dismissed claim lifts its hold; the listing waits, paused, for its seller');
    PERFORM pg_temp.ok((SELECT (i -> 'strikes' ->> 'person')::integer FROM jsonb_array_elements(
            ops.list_reports_for_review('dismissed', 'notice') -> 'items') i
         WHERE i ->> 'id' = current_setting('probe.report3')) = 1,
        '6 a dismissed claim adds no strike (the person''s count is still the one actioned claim)');
END $$;
-- #endregion

-- #region 7. Nothing is hard-deleted
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('DELETE FROM ops.reports WHERE id = %L',
        current_setting('probe.report'))) = '42501',
        '7 no client deletes a report (42501)');
END $$;
RESET ROLE;
DO $$
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM ops.reports) = current_setting('probe.reports_before')::bigint + 7,
        '7 every notice filed is still a report (five from one address, the team''s, the third)');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM catalogue.listings WHERE id = current_setting('probe.listing')::uuid),
        '7 and the listing itself is kept');
END $$;
-- #endregion

ROLLBACK;
