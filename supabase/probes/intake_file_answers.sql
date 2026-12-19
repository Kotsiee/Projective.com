-- =============================================================================================
-- Probe: a buyer question's file reaches the seller when the answer does, and stays while the work
-- runs (MARKETPLACE SC13, Decisions #639 (1), #648; files.fn_answer_files_trigger, 00001160 region 20).
--
--   1. No client role runs the share, the revocation, the use reader or the triggers; the signed-in
--      role runs only the delete guard's own check, which answers for the caller's own files.
--   2. files.fn_answer_file_ids reads every `fileId` an answers object carries, and nothing else.
--   3. A quote request carrying a file grants the seller a viewer grant tagged with the request; a file
--      somebody else owns is never shared. The seller opens it at the Link tier and not once the buyer
--      sets it to Only you (#402). A team's listing grants the team.
--   4. The buyer cannot delete a file an open request carries (PS409); a file no answer carries, and
--      any server path (here postgres, as the erasure runs), may.
--   5. Withdrawing the request revokes its grant, and the file can be deleted again.
--   6. Two requests carry one file to one seller: withdrawing the first hands the grant to the second;
--      withdrawing the second revokes it.
--   7. A grant the buyer made by hand is never touched by an answer, and one whose role the buyer
--      changes by hand stops following its answer.
--   8. A hire invitation shares on the way in and revokes when it is revoked.
--   9. An instantiated engagement shares with its owner and holds the file until it is completed.
--  10. A confirmed session seat shares with the session's owner (a team here) from its order line's
--      answers, and holds the file until the seat ends.
--  11. A project application's screening answer shares with the project's owner, holds the file while
--      the application is pending, and lets it go when the application is rejected (Decision #779).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/intake_file_answers.sql
--
-- Fixtures are discovered from the seed: a seller with two published listings of their own and an
-- active and a completed project of their own; a team's published listing; a session cohort a team
-- owns; a buyer and a stranger who are neither. The buyer's library files are written inside the
-- transaction, at the Link tier as the answer control uploads them. A clean run prints only `ok`.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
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

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key)::uuid;
$$;

-- A finished library file of the buyer's (or anybody's), at the Link tier.
CREATE FUNCTION pg_temp.library_file(p_owner uuid, p_name text) RETURNS uuid
LANGUAGE sql AS $$
    INSERT INTO files.items (owner_user_id, bucket_id, storage_path, display_name, original_name,
                             mime_type, size_bytes, status, owner_type, source, visibility)
    VALUES (p_owner, 'personal', 'users/' || p_owner || '/library/probe-sc13/' || p_name, p_name, p_name,
            'application/pdf', 2048, 'uploaded', 'user', 'supabase', 'link')
    RETURNING id;
$$;

-- An answers object whose one file question carries these files.
CREATE FUNCTION pg_temp.answers(VARIADIC p_files uuid[]) RETURNS jsonb LANGUAGE sql AS $$
    SELECT pg_catalog.jsonb_build_object('scope', 'A short brief', 'brief',
        (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('fileId', f, 'name', 'Brief.pdf'))
           FROM pg_catalog.unnest(p_files) AS f));
$$;

-- A quote request from the buyer on a listing, as marketplace.request_quote writes one.
CREATE FUNCTION pg_temp.quote(p_blueprint uuid, p_answers jsonb) RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO marketplace.quote_requests (blueprint_id, host_user_id, requester_user_id, scope, answers)
    SELECT b.id, b.freelancer_profile_id, pg_temp.id('buyer'), 'Probe scope', p_answers
      FROM marketplace.service_blueprints b WHERE b.id = p_blueprint
    RETURNING id;
$$;

CREATE FUNCTION pg_temp.withdraw(p_request uuid) RETURNS void LANGUAGE sql AS $$
    UPDATE marketplace.quote_requests SET status = 'withdrawn', closed_at = pg_catalog.now() WHERE id = p_request;
$$;

-- The live grant on a file to a grantee, as `source_table:source_id` ('hand' when it has no source),
-- or NULL when there is none.
CREATE FUNCTION pg_temp.grant_of(p_file uuid, p_kind text, p_grantee uuid) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE(g.source_table || ':' || g.source_id, 'hand')
      FROM files.item_grants g
     WHERE g.item_id = p_file AND g.grantee_kind = p_kind::files.grantee_kind AND g.grantee_id = p_grantee
       AND g.revoked_at IS NULL;
$$;

-- Whether a person opens a file under the read predicate.
CREATE FUNCTION pg_temp.opens(p_who uuid, p_file uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
    v boolean;
BEGIN
    PERFORM pg_temp.act(p_who);
    SET LOCAL ROLE authenticated;
    v := files.fn_can_read(p_file);
    RESET ROLE;
    RETURN v;
END $$;

-- The SQLSTATE the buyer's own delete of a file raises from the library (the client role, RLS on), or
-- 'deleted' when it went through. A delete that went through is undone, so the probe can go on.
CREATE FUNCTION pg_temp.buyer_deletes(p_file uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
BEGIN
    PERFORM pg_temp.act(pg_temp.id('buyer'));
    BEGIN
        SET LOCAL ROLE authenticated;
        UPDATE files.items SET deleted_at = pg_catalog.now() WHERE id = p_file AND deleted_at IS NULL;
        RESET ROLE;
        RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'probe: undo the delete';
    EXCEPTION WHEN OTHERS THEN
        v_state := SQLSTATE;
    END;
    RESET ROLE;
    RETURN CASE WHEN v_state = 'P0099' THEN 'deleted' ELSE v_state END;
END $$;
-- #endregion

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_seller uuid;
    v_bp1 uuid;
    v_bp2 uuid;
    v_live uuid;
    v_done uuid;
    v_team_bp uuid;
    v_team uuid;
    v_cohort uuid;
    v_cohort_team uuid;
    v_buyer uuid;
    v_stranger uuid;
BEGIN
    SELECT b.freelancer_profile_id INTO v_seller
      FROM marketplace.service_blueprints b
     WHERE b.is_published AND b.owner_team_id IS NULL
       AND EXISTS (SELECT 1 FROM projects.projects p WHERE p.owner_user_id = b.freelancer_profile_id
                      AND p.owner_team_id IS NULL AND p.status = 'active')
       AND EXISTS (SELECT 1 FROM projects.projects p WHERE p.owner_user_id = b.freelancer_profile_id
                      AND p.owner_team_id IS NULL AND p.status = 'completed')
     GROUP BY b.freelancer_profile_id
    HAVING count(*) >= 2
     ORDER BY b.freelancer_profile_id LIMIT 1;
    SELECT b.id INTO v_bp1 FROM marketplace.service_blueprints b
     WHERE b.freelancer_profile_id = v_seller AND b.is_published AND b.owner_team_id IS NULL ORDER BY b.id LIMIT 1;
    SELECT b.id INTO v_bp2 FROM marketplace.service_blueprints b
     WHERE b.freelancer_profile_id = v_seller AND b.is_published AND b.owner_team_id IS NULL ORDER BY b.id DESC LIMIT 1;
    SELECT p.id INTO v_live FROM projects.projects p
     WHERE p.owner_user_id = v_seller AND p.owner_team_id IS NULL AND p.status = 'active' ORDER BY p.id LIMIT 1;
    SELECT p.id INTO v_done FROM projects.projects p
     WHERE p.owner_user_id = v_seller AND p.owner_team_id IS NULL AND p.status = 'completed' ORDER BY p.id LIMIT 1;
    SELECT b.id, b.owner_team_id INTO v_team_bp, v_team FROM marketplace.service_blueprints b
     WHERE b.is_published AND b.owner_team_id IS NOT NULL ORDER BY b.id LIMIT 1;
    SELECT c.id, p.owner_team_id INTO v_cohort, v_cohort_team FROM projects.cohorts c
      JOIN projects.projects p ON p.id = c.project_id
     WHERE p.owner_team_id IS NOT NULL ORDER BY c.id LIMIT 1;
    IF v_bp1 IS NULL OR v_bp1 = v_bp2 OR v_live IS NULL OR v_done IS NULL OR v_team_bp IS NULL OR v_cohort IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: need a seller with two listings and an active and a completed project, a team listing and a team session cohort (npm run db:reset)';
    END IF;
    -- The buyer and the stranger: two people who sell none of it and sit in neither team. The buyer is
    -- an adult, because case 11 applies to a project and a minor never joins anybody else's.
    SELECT u.user_id INTO v_buyer FROM org.users_public u
     WHERE u.user_id <> v_seller
       AND NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.user_id = u.user_id
                          AND tm.team_id IN (v_team, v_cohort_team))
       AND NOT EXISTS (SELECT 1 FROM projects.cohort_memberships m WHERE m.user_id = u.user_id AND m.cohort_id = v_cohort)
     ORDER BY u.user_id LIMIT 1;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id NOT IN (v_seller, v_buyer)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.user_id = u.user_id
                          AND tm.team_id IN (v_team, v_cohort_team))
     ORDER BY u.user_id LIMIT 1;

    PERFORM pg_catalog.set_config('probe.seller', v_seller::text, true);
    PERFORM pg_catalog.set_config('probe.bp1', v_bp1::text, true);
    PERFORM pg_catalog.set_config('probe.bp2', v_bp2::text, true);
    PERFORM pg_catalog.set_config('probe.live', v_live::text, true);
    PERFORM pg_catalog.set_config('probe.done', v_done::text, true);
    PERFORM pg_catalog.set_config('probe.team_bp', v_team_bp::text, true);
    PERFORM pg_catalog.set_config('probe.team', v_team::text, true);
    PERFORM pg_catalog.set_config('probe.cohort', v_cohort::text, true);
    PERFORM pg_catalog.set_config('probe.cohort_team', v_cohort_team::text, true);
    PERFORM pg_catalog.set_config('probe.buyer', v_buyer::text, true);
    PERFORM pg_catalog.set_config('probe.stranger', v_stranger::text, true);
    FOR i IN 1..11 LOOP
        PERFORM pg_catalog.set_config('probe.f' || i, pg_temp.library_file(v_buyer, 'brief-' || i || '.pdf')::text, true);
    END LOOP;
    PERFORM pg_catalog.set_config('probe.fx', pg_temp.library_file(v_stranger, 'theirs.pdf')::text, true);
END $$;
-- #endregion

-- #region 1. Who may run what
DO $$
BEGIN
    PERFORM pg_temp.ok(NOT pg_catalog.has_function_privilege('authenticated',
        'files.fn_share_answer_files(jsonb, uuid, files.grantee_kind, uuid, text, uuid)', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('anon',
        'files.fn_share_answer_files(jsonb, uuid, files.grantee_kind, uuid, text, uuid)', 'EXECUTE'),
        '1 no client role runs the share');
    PERFORM pg_temp.ok(NOT pg_catalog.has_function_privilege('authenticated', 'files.fn_revoke_answer_files(text, uuid)', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('authenticated', 'files.fn_open_answer_uses(uuid)', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('authenticated', 'files.fn_answer_files_trigger()', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('authenticated', 'files.fn_answer_file_ids(jsonb)', 'EXECUTE'),
        '1 nor the revocation, the use reader, the id reader or the trigger');
    PERFORM pg_temp.ok(pg_catalog.has_function_privilege('authenticated', 'files.fn_answer_file_in_use(uuid)', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('anon', 'files.fn_answer_file_in_use(uuid)', 'EXECUTE'),
        '1 the delete guard''s check runs for the signed-in role only');
END $$;
-- #endregion

-- #region 2. The id reader
DO $$
DECLARE
    v uuid[];
BEGIN
    v := files.fn_answer_file_ids(pg_catalog.jsonb_build_object(
        'a', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('fileId', pg_temp.id('f1'), 'name', 'x'),
                                          pg_catalog.jsonb_build_object('fileId', pg_temp.id('f2'), 'name', 'y')),
        'b', pg_catalog.jsonb_build_array('opt-1', 'opt-2'),
        'c', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('fileId', 'not-a-file')),
        'd', 'free text', 'e', 7, 'f', true,
        'g', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('fileId', pg_temp.id('f1')))));
    PERFORM pg_temp.ok(pg_catalog.cardinality(v) = 2 AND pg_temp.id('f1') = ANY (v) AND pg_temp.id('f2') = ANY (v),
        '2 the id reader finds each file once, and skips options, text, figures and junk');
    PERFORM pg_temp.ok(pg_catalog.cardinality(files.fn_answer_file_ids('[]'::jsonb)) = 0
        AND pg_catalog.cardinality(files.fn_answer_file_ids(NULL)) = 0, '2 a non-object carries nothing');
END $$;
-- #endregion

-- #region 3–5. A quote request
DO $$
DECLARE
    v_req uuid;
    v_team_req uuid;
    v_seller uuid := pg_temp.id('seller');
BEGIN
    v_req := pg_temp.quote(pg_temp.id('bp1'), pg_temp.answers(pg_temp.id('f1'), pg_temp.id('fx')));
    PERFORM pg_catalog.set_config('probe.req', v_req::text, true);
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f1'), 'user', v_seller) = 'marketplace.quote_requests:' || v_req,
        '3 the request grants the seller its file, tagged with the request');
    PERFORM pg_temp.ok((SELECT g.role = 'viewer' AND g.granted_by = pg_temp.id('buyer') FROM files.item_grants g
                         WHERE g.item_id = pg_temp.id('f1') AND g.revoked_at IS NULL),
        '3 as a viewer, granted by the buyer');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM files.item_grants g WHERE g.item_id = pg_temp.id('fx')),
        '3 a file somebody else owns is never shared, whatever the answer says');
    PERFORM pg_temp.ok(pg_temp.opens(v_seller, pg_temp.id('f1')) AND NOT pg_temp.opens(pg_temp.id('stranger'), pg_temp.id('f1')),
        '3 the seller opens it at the Link tier; a stranger does not');
    UPDATE files.items SET visibility = 'private' WHERE id = pg_temp.id('f1');
    PERFORM pg_temp.ok(NOT pg_temp.opens(v_seller, pg_temp.id('f1')),
        '3 set to Only you, the grant pauses (#402)');
    UPDATE files.items SET visibility = 'link' WHERE id = pg_temp.id('f1');

    v_team_req := pg_temp.quote(pg_temp.id('team_bp'), pg_temp.answers(pg_temp.id('f2')));
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f2'), 'team', pg_temp.id('team')) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM files.item_grants g WHERE g.item_id = pg_temp.id('f2') AND g.grantee_kind = 'user'),
        '3 a team''s listing grants the team');

    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f1')) = 'PS409',
        '4 the buyer cannot delete a file an open request carries');
    UPDATE marketplace.quote_requests SET status = 'answered', answered_at = pg_catalog.now() WHERE id = v_req;
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f1')) = 'PS409', '4 nor once the seller has answered it');
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f3')) = 'deleted', '4 a file no answer carries is deleted');
    PERFORM pg_temp.act(pg_temp.id('stranger'));
    PERFORM pg_temp.ok(NOT files.fn_answer_file_in_use(pg_temp.id('f1')),
        '4 the check answers nothing to a caller who does not own the file');
    BEGIN
        UPDATE files.items SET deleted_at = pg_catalog.now() WHERE id = pg_temp.id('f1');
        RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'probe: undo';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN
        PERFORM pg_temp.ok(true, '4 a server path (the erasure''s) deletes it');
    END;

    PERFORM pg_temp.withdraw(v_req);
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f1'), 'user', v_seller) IS NULL
        AND (SELECT g.revoked_by = pg_temp.id('buyer') FROM files.item_grants g WHERE g.item_id = pg_temp.id('f1')),
        '5 withdrawing the request revokes its grant, in the buyer''s name');
    PERFORM pg_temp.ok(NOT pg_temp.opens(v_seller, pg_temp.id('f1')), '5 and the seller no longer opens it');
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f1')) = 'deleted', '5 and the buyer may delete it');
END $$;
-- #endregion

-- #region 6–7. One file, two requests; grants made by hand
DO $$
DECLARE
    v_a uuid;
    v_b uuid;
    v_c uuid;
    v_d uuid;
    v_seller uuid := pg_temp.id('seller');
BEGIN
    v_a := pg_temp.quote(pg_temp.id('bp1'), pg_temp.answers(pg_temp.id('f4')));
    v_b := pg_temp.quote(pg_temp.id('bp2'), pg_temp.answers(pg_temp.id('f4')));
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f4'), 'user', v_seller) = 'marketplace.quote_requests:' || v_a,
        '6 the second request leaves the first one''s grant as it is');
    PERFORM pg_temp.withdraw(v_a);
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f4'), 'user', v_seller) = 'marketplace.quote_requests:' || v_b,
        '6 withdrawing the first hands the grant to the open second');
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f4')) = 'PS409', '6 which still holds the file');
    PERFORM pg_temp.withdraw(v_b);
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f4'), 'user', v_seller) IS NULL,
        '6 withdrawing the second revokes it');

    -- A grant the buyer makes by hand, through the Access tab's door.
    PERFORM pg_temp.act(pg_temp.id('buyer'));
    SET LOCAL ROLE authenticated;
    PERFORM files.set_item_access(pg_temp.id('f5'), NULL, NULL,
        pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'user', 'id', v_seller, 'role', 'viewer')));
    RESET ROLE;
    v_c := pg_temp.quote(pg_temp.id('bp1'), pg_temp.answers(pg_temp.id('f5')));
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f5'), 'user', v_seller) = 'hand',
        '7 an answer leaves a hand-made grant as it is');
    PERFORM pg_temp.withdraw(v_c);
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f5'), 'user', v_seller) = 'hand',
        '7 and the withdrawal never revokes it');

    v_d := pg_temp.quote(pg_temp.id('bp2'), pg_temp.answers(pg_temp.id('f6')));
    PERFORM pg_temp.act(pg_temp.id('buyer'));
    SET LOCAL ROLE authenticated;
    PERFORM files.set_item_access(pg_temp.id('f6'), NULL, NULL,
        pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'user', 'id', v_seller, 'role', 'editor')));
    RESET ROLE;
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f6'), 'user', v_seller) = 'hand',
        '7 a role the buyer sets by hand takes the grant off its answer');
    PERFORM pg_temp.withdraw(v_d);
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f6'), 'user', v_seller) = 'hand',
        '7 so the withdrawal leaves it');
END $$;
-- #endregion

-- #region 8. A hire invitation
DO $$
DECLARE
    v_inv uuid;
    v_seller uuid := pg_temp.id('seller');
BEGIN
    INSERT INTO projects.project_invitations (project_id, target_user_id, role, inviter_user_id, token, answers, message)
    SELECT p.id, v_seller, 'freelancer', pg_temp.id('buyer'), 'probe-sc13-' || pg_catalog.gen_random_uuid(),
           pg_temp.answers(pg_temp.id('f7')), 'Probe hire'
      FROM projects.projects p WHERE p.id = pg_temp.id('done')
    RETURNING id INTO v_inv;
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f7'), 'user', v_seller) = 'projects.project_invitations:' || v_inv,
        '8 a hire invitation grants the person it invites');
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f7')) = 'PS409', '8 and holds the file while pending');
    UPDATE projects.project_invitations SET status = 'revoked', revoked_at = pg_catalog.now() WHERE id = v_inv;
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f7'), 'user', v_seller) IS NULL
        AND pg_temp.buyer_deletes(pg_temp.id('f7')) = 'deleted',
        '8 revoking it revokes the grant and frees the file');
END $$;
-- #endregion

-- #region 9. An instantiated engagement
DO $$
DECLARE
    v_seller uuid := pg_temp.id('seller');
BEGIN
    INSERT INTO projects.service_instantiations (project_id, blueprint_id, owner_user_id, idempotency_key, intake_answers, currency)
    VALUES (pg_temp.id('live'), pg_temp.id('bp1'), pg_temp.id('buyer'), 'probe-sc13-live',
            pg_temp.answers(pg_temp.id('f8')), 'USD');
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f8'), 'user', v_seller) LIKE 'projects.service_instantiations:%',
        '9 an engagement''s request grants the engagement''s owner');
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f8')) = 'PS409', '9 and holds the file while it runs');

    INSERT INTO projects.service_instantiations (project_id, blueprint_id, owner_user_id, idempotency_key, intake_answers, currency)
    VALUES (pg_temp.id('done'), pg_temp.id('bp2'), pg_temp.id('buyer'), 'probe-sc13-done',
            pg_temp.answers(pg_temp.id('f9')), 'USD');
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f9'), 'user', v_seller) IS NOT NULL
        AND pg_temp.buyer_deletes(pg_temp.id('f9')) = 'deleted',
        '9 a completed engagement keeps the grant but no longer holds the file');
END $$;
-- #endregion

-- #region 10. A session seat
DO $$
DECLARE
    v_line uuid;
    v_seat uuid;
BEGIN
    INSERT INTO finance.order_lines (order_id, item_type, item_id, title, line_total_minor, currency, fulfilment, intake_answers)
    SELECT l.order_id, l.item_type, l.item_id, 'Probe seat', 0, l.currency, 'session', pg_temp.answers(pg_temp.id('f10'))
      FROM finance.order_lines l ORDER BY l.created_at LIMIT 1
    RETURNING id INTO v_line;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id)
    VALUES (pg_temp.id('cohort'), pg_temp.id('buyer'), 1, 'active', v_line)
    RETURNING id INTO v_seat;
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f10'), 'team', pg_temp.id('cohort_team')) = 'finance.order_lines:' || v_line,
        '10 a confirmed seat grants the session''s owner from its order line''s answers');
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f10')) = 'PS409', '10 and holds the file while the seat runs');
    UPDATE projects.cohort_memberships SET status = 'cancelled', cancelled_at = pg_catalog.now() WHERE id = v_seat;
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f10')) = 'deleted', '10 an ended seat frees it');
END $$;
-- #endregion

-- #region 11. A project application (Decision #779)
DO $$
DECLARE
    v_app uuid;
    v_seller uuid := pg_temp.id('seller');
BEGIN
    INSERT INTO projects.project_applications
        (project_id, applicant_user_id, applicant_type, applicant_profile_id, status, screening_questions,
         screening_answers)
    VALUES (pg_temp.id('live'), pg_temp.id('buyer'), 'freelancer', pg_temp.id('buyer'), 'pending',
            '[{"id":"brief","kind":"file","label":"Brief"}]'::jsonb, pg_temp.answers(pg_temp.id('f11')))
    RETURNING id INTO v_app;
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f11'), 'user', v_seller) = 'projects.project_applications:' || v_app,
        '11 an application''s screening answer grants the project''s owner');
    PERFORM pg_temp.ok(pg_temp.buyer_deletes(pg_temp.id('f11')) = 'PS409', '11 and holds the file while it is pending');
    UPDATE projects.project_applications SET status = 'rejected' WHERE id = v_app;
    PERFORM pg_temp.ok(pg_temp.grant_of(pg_temp.id('f11'), 'user', v_seller) IS NULL
        AND pg_temp.buyer_deletes(pg_temp.id('f11')) = 'deleted',
        '11 rejecting it revokes the grant and frees the file');
END $$;
-- #endregion

ROLLBACK;
