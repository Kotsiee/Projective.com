-- =============================================================================================
-- Probe: the suggestive mark on public pictures (Decision #686; the owner's rule, 2026-12-03:
-- explicit or suggestive content is never shown to anyone under 18; PRODUCT_SPEC §Age guardrails 7).
--   1. files.record_publication_screening keeps the mark (p_suggestive) beside a CLEAN verdict; a
--      verdict without it leaves the picture unmarked.
--   2. files.fn_is_suggestive marks the screened library original AND every public rendition cut from
--      it (derived_from_id); an unrelated public picture stays unmarked.
--   3. An adult viewer is shown the marked picture through files.get_public_media, through a
--      profile read (org.get_profile_view's showcase) and through the directory (org.profiles_index's
--      showcase columns), with "suggestive": true in its reference and showcase_suggestive on the
--      directory row; an unmarked reference carries no key at all.
--   4. The same viewer moved to 16 by their stored date of birth is withheld it: get_public_media
--      answers NULL for it, the profile's showcase slot has no media, the directory row projects no
--      showcase bucket or path, files.fn_withholds_suggestive() is true; the unmarked picture is still
--      shown.
--   5. A person whose 18th birthday is today is shown it: the date of birth is read on every call.
--   6. A guest (anon) is no person and is shown it, marked, by the batch door and the directory
--      (Decision #686 flag (a)).
--   7. Grants: authenticated may execute fn_withholds_suggestive but not fn_is_suggestive; anon may
--      execute neither; both may execute the directory's two helpers (fn_public_suggestive,
--      fn_withheld_from_caller); the 8-argument verdict writer is the service role's alone.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing (the verdict, the rendition's
-- parent and the birthdays are set inside it). Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/suggestive_media.sql
-- A clean run prints only PASS notices; any gap raises `TEST FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
    v_teen date := (pg_catalog.now() - interval '16 years')::date;
    v_eighteen date := (pg_catalog.now() AT TIME ZONE 'UTC' - interval '18 years')::date;
    v_owner uuid;          -- the person whose showcase slot is marked
    v_handle text;
    v_slot int;            -- slot 1: the one the directory projects
    v_item uuid;           -- the public rendition in that slot
    v_source uuid;         -- a library original of the same person: what the gate screened
    v_other uuid;          -- an unrelated public picture
    v_viewer uuid;         -- the viewer, an adult until moved
    v_ref jsonb;
    v_other_ref jsonb;
    v_view jsonb;
    v_got boolean;
    v_dir_path text;       -- org.profiles_index.showcase_path of the owner, as the viewer reads it
    v_dir_mark boolean;    -- org.profiles_index.showcase_suggestive, likewise
BEGIN
    -- #region Fixtures: a seeded showcase slot, read rather than named.
    SELECT s.owner_id, s.file_id, s.position INTO v_owner, v_item, v_slot
      FROM org.profile_showcase_items s
     WHERE s.owner_type = 'user' AND s.position = 1
       AND files.fn_public_media_ref (s.file_id) IS NOT NULL
     ORDER BY s.owner_id, s.position LIMIT 1;
    SELECT u.username INTO v_handle FROM org.users_public u WHERE u.user_id = v_owner;
    SELECT i.id INTO v_source
      FROM files.items i
     WHERE i.owner_user_id = v_owner AND i.purpose = 'library'::files.asset_purpose
       AND i.deleted_at IS NULL AND i.id <> v_item
     ORDER BY i.id LIMIT 1;
    SELECT i.id INTO v_other
      FROM files.items i
     WHERE i.id <> v_item AND i.id IS DISTINCT FROM v_source
       AND files.fn_public_media_ref (i.id) IS NOT NULL
     ORDER BY i.id LIMIT 1;
    SELECT u.user_id INTO v_viewer
      FROM org.users_public u
     WHERE u.user_id <> v_owner AND NOT org.fn_is_minor (u.user_id)
     ORDER BY u.user_id LIMIT 1;

    IF v_item IS NULL OR v_handle IS NULL OR v_source IS NULL OR v_other IS NULL OR v_viewer IS NULL THEN
        RAISE EXCEPTION 'TEST FAIL fixtures: the seed has no showcase slot, library original, second public picture or adult viewer';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.profiles_index p WHERE p.entity_id = v_owner AND p.showcase_path IS NOT NULL) THEN
        RAISE EXCEPTION 'TEST FAIL fixtures: @% has no directory row with a showcase', v_handle;
    END IF;
    IF org.get_profile_view (v_handle) IS NULL THEN
        RAISE EXCEPTION 'TEST FAIL fixtures: @% has no public profile to read', v_handle;
    END IF;
    -- The slot is a rendition cut from the original, as writeRendition records one.
    UPDATE files.items SET derived_from_id = v_source WHERE id = v_item;
    -- #endregion

    -- #region 1. The verdict writer keeps the mark
    IF files.fn_is_suggestive (v_item) OR files.fn_is_suggestive (v_source) THEN
        RAISE EXCEPTION 'TEST FAIL 1: the seed already marks the fixture';
    END IF;
    SET LOCAL ROLE service_role;
    PERFORM files.record_publication_screening (
        v_other, 'catalogue', 'clean',
        '{"frames": 1, "categories": [], "text_entities": []}'::jsonb,
        '{"nudenet": "probe"}'::jsonb, v_owner, '{}'::text[]);
    PERFORM files.record_publication_screening (
        v_source, 'showcase', 'clean',
        '{"frames": 1, "categories": [], "text_entities": [], "covered": [{"label": "FEMALE_BREAST_COVERED", "score": 0.71, "frame": 0}]}'::jsonb,
        '{"nudenet": "probe"}'::jsonb, v_owner, '{}'::text[], true);
    RESET ROLE;
    IF NOT EXISTS (SELECT 1 FROM files.publication_screenings s
                    WHERE s.item_id = v_source AND s.suggestive AND s.verdict = 'clean') THEN
        RAISE EXCEPTION 'TEST FAIL 1: the marked clean verdict was not kept';
    END IF;
    IF EXISTS (SELECT 1 FROM files.publication_screenings s WHERE s.item_id = v_other AND s.suggestive) THEN
        RAISE EXCEPTION 'TEST FAIL 1: a verdict without the mark was stored marked';
    END IF;
    IF EXISTS (SELECT 1 FROM comms.notifications n WHERE n.entity_id = v_source) THEN
        RAISE EXCEPTION 'TEST FAIL 1: a marked clean verdict sent a refusal notice';
    END IF;
    RAISE NOTICE 'PASS 1: the mark is kept beside a clean verdict; no notice; an unmarked verdict stays unmarked';
    -- #endregion

    -- #region 2. Everything cut from a marked original is marked
    IF NOT files.fn_is_suggestive (v_source) THEN RAISE EXCEPTION 'TEST FAIL 2: the original is unmarked'; END IF;
    IF NOT files.fn_is_suggestive (v_item) THEN RAISE EXCEPTION 'TEST FAIL 2: its rendition is unmarked'; END IF;
    IF files.fn_is_suggestive (v_other) THEN RAISE EXCEPTION 'TEST FAIL 2: an unrelated picture is marked'; END IF;
    IF files.fn_is_suggestive (NULL) THEN RAISE EXCEPTION 'TEST FAIL 2: NULL is marked'; END IF;
    RAISE NOTICE 'PASS 2: the original and its rendition are marked; nothing else is';
    -- #endregion

    -- #region 3. An adult is shown it, told the mark
    PERFORM pg_catalog.set_config('request.jwt.claims',
        pg_catalog.json_build_object('sub', v_viewer, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_got := files.fn_withholds_suggestive ();
    SELECT m.ref INTO v_ref FROM files.get_public_media (ARRAY[v_item, v_other]) m WHERE m.id = v_item;
    SELECT m.ref INTO v_other_ref FROM files.get_public_media (ARRAY[v_item, v_other]) m WHERE m.id = v_other;
    v_view := org.get_profile_view (v_handle);
    SELECT p.showcase_path, p.showcase_suggestive INTO v_dir_path, v_dir_mark
      FROM org.profiles_index p WHERE p.entity_id = v_owner;
    RESET ROLE;
    IF v_got THEN RAISE EXCEPTION 'TEST FAIL 3: an adult is withheld'; END IF;
    IF v_dir_path IS NULL OR v_dir_mark IS NOT TRUE THEN
        RAISE EXCEPTION 'TEST FAIL 3: the adult''s directory row answered path % mark %', v_dir_path, v_dir_mark;
    END IF;
    IF v_ref IS NULL OR (v_ref ->> 'suggestive') IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'TEST FAIL 3: an adult got % for the marked picture', v_ref;
    END IF;
    IF v_other_ref IS NULL OR v_other_ref ? 'suggestive' THEN
        RAISE EXCEPTION 'TEST FAIL 3: the unmarked picture answered %', v_other_ref;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements (v_view -> 'showcase') e
                    WHERE (e ->> 'position')::int = v_slot AND e -> 'media' ->> 'id' = v_item::text
                      AND (e -> 'media' ->> 'suggestive') = 'true') THEN
        RAISE EXCEPTION 'TEST FAIL 3: the adult''s profile read lost the marked slot';
    END IF;
    RAISE NOTICE 'PASS 3: an adult is shown the marked picture (batch door, profile, directory), told it is marked';
    -- #endregion

    -- #region 4. The same viewer at 16 is withheld it
    UPDATE org.users_public SET dob = v_teen WHERE user_id = v_viewer;
    SET LOCAL ROLE authenticated;
    v_got := files.fn_withholds_suggestive ();
    SELECT m.ref INTO v_ref FROM files.get_public_media (ARRAY[v_item, v_other]) m WHERE m.id = v_item;
    SELECT m.ref INTO v_other_ref FROM files.get_public_media (ARRAY[v_item, v_other]) m WHERE m.id = v_other;
    v_view := org.get_profile_view (v_handle);
    SELECT p.showcase_path, p.showcase_suggestive INTO v_dir_path, v_dir_mark
      FROM org.profiles_index p WHERE p.entity_id = v_owner;
    RESET ROLE;
    IF NOT v_got THEN RAISE EXCEPTION 'TEST FAIL 4: a 16-year-old is not withheld'; END IF;
    IF v_dir_path IS NOT NULL OR v_dir_mark IS TRUE THEN
        RAISE EXCEPTION 'TEST FAIL 4: the 16-year-old''s directory row projected path % mark %', v_dir_path, v_dir_mark;
    END IF;
    IF v_ref IS NOT NULL THEN RAISE EXCEPTION 'TEST FAIL 4: a 16-year-old got the marked picture: %', v_ref; END IF;
    IF v_other_ref IS NULL THEN RAISE EXCEPTION 'TEST FAIL 4: a 16-year-old lost an unmarked picture'; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements (v_view -> 'showcase') e
                    WHERE (e ->> 'position')::int = v_slot AND (e -> 'media') = 'null'::jsonb) THEN
        RAISE EXCEPTION 'TEST FAIL 4: the 16-year-old''s profile read still carries the marked slot';
    END IF;
    IF (v_view::text) LIKE '%' || v_item::text || '%' THEN
        RAISE EXCEPTION 'TEST FAIL 4: the marked picture''s id reached a 16-year-old';
    END IF;
    RAISE NOTICE 'PASS 4: a 16-year-old is withheld the marked picture everywhere; the unmarked one is shown';
    -- #endregion

    -- #region 5. An 18th birthday today lifts it
    UPDATE org.users_public SET dob = v_eighteen, timezone = 'UTC' WHERE user_id = v_viewer;
    SET LOCAL ROLE authenticated;
    v_got := files.fn_withholds_suggestive ();
    SELECT m.ref INTO v_ref FROM files.get_public_media (ARRAY[v_item]) m;
    RESET ROLE;
    IF v_got OR v_ref IS NULL THEN RAISE EXCEPTION 'TEST FAIL 5: an 18th birthday today is still withheld'; END IF;
    RAISE NOTICE 'PASS 5: the stored date of birth is read on every call (18 today is shown it)';
    -- #endregion

    -- #region 6. A guest is no person
    PERFORM pg_catalog.set_config('request.jwt.claims', '{"role": "anon"}', true);
    SET LOCAL ROLE anon;
    SELECT m.ref INTO v_ref FROM files.get_public_media (ARRAY[v_item]) m;
    SELECT p.showcase_path, p.showcase_suggestive INTO v_dir_path, v_dir_mark
      FROM org.profiles_index p WHERE p.entity_id = v_owner;
    RESET ROLE;
    IF v_ref IS NULL OR (v_ref ->> 'suggestive') IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'TEST FAIL 6: a guest got % (a guest has no date of birth to withhold by)', v_ref;
    END IF;
    IF v_dir_path IS NULL OR v_dir_mark IS NOT TRUE THEN
        RAISE EXCEPTION 'TEST FAIL 6: the guest''s directory row answered path % mark %', v_dir_path, v_dir_mark;
    END IF;
    RAISE NOTICE 'PASS 6: a guest is shown the marked picture (batch door, directory), told it is marked (flag (a))';
    -- #endregion

    -- #region 7. Grants
    IF NOT pg_catalog.has_function_privilege('authenticated', 'files.fn_withholds_suggestive()', 'EXECUTE') THEN
        RAISE EXCEPTION 'TEST FAIL 7: authenticated cannot ask whether it is withheld';
    END IF;
    IF pg_catalog.has_function_privilege('anon', 'files.fn_withholds_suggestive()', 'EXECUTE') THEN
        RAISE EXCEPTION 'TEST FAIL 7: anon may execute fn_withholds_suggestive';
    END IF;
    IF pg_catalog.has_function_privilege('authenticated', 'files.fn_is_suggestive(uuid)', 'EXECUTE')
       OR pg_catalog.has_function_privilege('anon', 'files.fn_is_suggestive(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'TEST FAIL 7: a client may ask about any file''s mark';
    END IF;
    IF pg_catalog.has_function_privilege('authenticated',
            'files.record_publication_screening(uuid,text,text,jsonb,jsonb,uuid,text[],boolean)', 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role',
            'files.record_publication_screening(uuid,text,text,jsonb,jsonb,uuid,text[],boolean)', 'EXECUTE') THEN
        RAISE EXCEPTION 'TEST FAIL 7: the verdict writer is not the service role''s alone';
    END IF;
    IF NOT pg_catalog.has_function_privilege('anon', 'files.fn_public_suggestive(uuid)', 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('anon', 'files.fn_withheld_from_caller(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'TEST FAIL 7: a guest cannot read the directory''s mark columns';
    END IF;
    RAISE NOTICE 'PASS 7: grants';
    -- #endregion
END;
$$;

ROLLBACK;
