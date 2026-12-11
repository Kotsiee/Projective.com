-- =============================================================================================
-- Probe: the portfolio write doors (Decisions #439, #688) — org.save_portfolio_piece and
-- org.archive_portfolio_piece, read back through org.get_profile_portfolio.
--
-- Guards: only a freelancer writes their own portfolio; a piece is one to five pictures, videos or 3D
-- models plus an optional still cover, each a processed showcase rendition of theirs that no other
-- surface holds; whatever a write stops holding is retired; nothing is hard-deleted.
--
--   A. Create. The owner adds a piece of one item and no cover: it is stored first in the order, its
--      item in place, an empty client reads as none, and the owner's read carries it with `is_public`.
--   B. Edit. New `media` replaces the items and retires the dropped one; a new cover replaces the old
--      one and retires it; an edit without `media` or a cover keeps both; a private piece is the
--      owner's alone (a stranger and a guest never read it).
--   M. Media bound. `media` of none or of six is refused (22023); five are stored in order.
--   C. Archive. The piece leaves every read, its cover and its items are retired, the row stays
--      (never deleted), and a second archive or an edit of the archived piece is refused.
--   D. Refusals. A stranger and a guest (42501); a new piece with no media; a cover that is somebody
--      else's, a library original, a video, or already a showcase slot or another piece's cover; an
--      item that is somebody else's, a library original, not the kind it was added as, or already a
--      showcase slot or another piece's cover; a blank or over-long title, an over-long category or
--      description; a client's profile; archiving somebody else's piece (all 22023).
--   E. Grants. No client role executes the save door, the service role's since PRD-D23 (#748); anon
--      cannot archive and authenticated can.
--   F. Cap. The 61st live piece is refused.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/portfolio_doors.sql
--
-- Fixture (seeded): marisdelacroix (freelancer, portfolio pieces + showcase slots), inesduarte
-- (another freelancer — the stranger, and the owner of a foreign file), priyaraman (a client).
-- =============================================================================================

BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
CREATE TEMP TABLE probe_fails (label text);

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

-- Act as a user; NULL acts as a guest (no `sub`, so auth.uid() is NULL).
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config(
        'request.jwt.claims',
        CASE WHEN p_user IS NULL THEN json_build_object('role', 'anon')::text
             ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END,
        true
    );
$$;

CREATE FUNCTION pg_temp.fail(p_label text, p_why text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO probe_fails VALUES (p_label);
    RAISE NOTICE 'FAIL % — %', p_label, p_why;
END $$;

CREATE FUNCTION pg_temp.check(p_label text, p_ok boolean, p_got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF COALESCE(p_ok, false) THEN
        RAISE NOTICE 'ok   %', p_label;
    ELSE
        PERFORM pg_temp.fail(p_label, 'got ' || COALESCE(p_got, 'NULL'));
    END IF;
END $$;

-- Run the save door for the current actor, as the profile service does since PRD-D23 (#748): as
-- `service_role`, for auth.uid(). Its result, or `<sqlstate> <message>` when it refuses.
CREATE FUNCTION pg_temp.save(p_type text, p_owner uuid, p_piece jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out text;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := org.save_portfolio_piece(auth.uid(), p_type, p_owner, p_piece)::text;
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

CREATE FUNCTION pg_temp.archive(p_type text, p_owner uuid, p_piece uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    RETURN org.archive_portfolio_piece(p_type, p_owner, p_piece)::text;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

-- Whether the current actor's portfolio read of a handle carries a piece.
CREATE FUNCTION pg_temp.reads(p_handle text, p_piece uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(org.get_profile_portfolio(p_handle), '[]'::jsonb)) e
        WHERE (e ->> 'id')::uuid = p_piece
    );
$$;

-- A `media` list of the named fixture files, in order, each added as a picture.
CREATE FUNCTION pg_temp.media(VARIADIC p_keys text[]) RETURNS jsonb LANGUAGE sql AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('file_id', pg_temp.id(k), 'kind', 'image') ORDER BY o), '[]'::jsonb)
    FROM unnest(p_keys) WITH ORDINALITY AS x (k, o);
$$;

-- A piece's stored items, as their fixture keys in order (`?` for a file the probe did not forge).
CREATE FUNCTION pg_temp.items(p_piece uuid) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE(string_agg(COALESCE(p.k, '?') || ':' || m.kind, ',' ORDER BY m.position), '')
    FROM org.portfolio_media m LEFT JOIN probe_ids p ON p.id = m.file_id
    WHERE m.portfolio_id = p_piece;
$$;

-- Whether a fixture file has been retired (soft-deleted).
CREATE FUNCTION pg_temp.retired(p_key text) RETURNS boolean LANGUAGE sql AS $$
    SELECT deleted_at IS NOT NULL FROM files.items WHERE id = pg_temp.id(p_key);
$$;

-- A forged, processed showcase-pipeline file: what the media pipeline leaves before a door places it.
CREATE FUNCTION pg_temp.file(p_key text, p_owner uuid, p_purpose text, p_mime text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO files.items (id, owner_user_id, owner_type, bucket_id, storage_path, display_name, original_name,
                             mime_type, size_bytes, status, visibility, purpose)
    VALUES (v_id, p_owner, 'user'::files.owner_kind,
            CASE WHEN p_purpose = 'showcase' THEN 'showcase' ELSE 'library' END,
            'probe/' || v_id || '/full.webp', 'Probe ' || p_key, 'probe-' || p_key,
            p_mime, 1024, 'uploaded'::files.file_status,
            CASE WHEN p_purpose = 'showcase' THEN 'public' ELSE 'private' END::files.file_visibility,
            p_purpose::files.asset_purpose);
    INSERT INTO probe_ids VALUES (p_key, v_id);
    RETURN v_id;
END $$;
-- #endregion

-- #region Fixture
INSERT INTO probe_ids
SELECT u.username, u.user_id FROM org.users_public u
WHERE u.username IN ('marisdelacroix', 'inesduarte', 'priyaraman');

DO $$
BEGIN
    IF (SELECT count(*) FROM probe_ids) <> 3 THEN
        RAISE EXCEPTION 'portfolio_doors: fixture personas missing (need marisdelacroix, inesduarte, priyaraman)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.freelancer_profiles WHERE user_id = pg_temp.id('marisdelacroix'))
       OR EXISTS (SELECT 1 FROM org.freelancer_profiles WHERE user_id = pg_temp.id('priyaraman')) THEN
        RAISE EXCEPTION 'portfolio_doors: expected marisdelacroix to be a freelancer and priyaraman a client';
    END IF;
END $$;

SELECT pg_temp.file(k, pg_temp.id('marisdelacroix'), 'showcase', 'image/webp')
FROM unnest(ARRAY['item1', 'item2', 'item3', 'item4', 'item5', 'item6', 'spare', 'cover1', 'cover2']) k;
SELECT pg_temp.file('video', pg_temp.id('marisdelacroix'), 'showcase', 'video/mp4');
SELECT pg_temp.file('original', pg_temp.id('marisdelacroix'), 'library', 'image/jpeg');
SELECT pg_temp.file('foreign', pg_temp.id('inesduarte'), 'showcase', 'image/webp');
-- #endregion

-- #region A. Create
DO $$
DECLARE
    v_mar uuid := pg_temp.id('marisdelacroix');
    v_min integer;
    r text;
    v_id uuid;
    v_row org.portfolios;
    v_first jsonb;
BEGIN
    SELECT min(sort_order) INTO v_min FROM org.portfolios WHERE user_id = v_mar AND archived_at IS NULL;
    PERFORM pg_temp.act(v_mar);
    r := pg_temp.save('user', v_mar, jsonb_build_object(
        'title', '  Probe piece  ', 'client', '', 'category', 'Probe', 'description', 'Made by a probe.',
        'is_public', true, 'media', pg_temp.media('item1')));
    PERFORM pg_temp.check('A the owner adds a piece', r LIKE '{%"ok": true%', r);
    IF r NOT LIKE '{%' THEN
        RAISE EXCEPTION 'portfolio_doors: the create every later section edits was refused: %', r;
    END IF;
    v_id := (r::jsonb ->> 'id')::uuid;
    INSERT INTO probe_ids VALUES ('piece', v_id);

    SELECT * INTO v_row FROM org.portfolios WHERE id = v_id;
    PERFORM pg_temp.check('A the title is trimmed and an empty client is none',
        v_row.title = 'Probe piece' AND v_row.client_name IS NULL AND v_row.category = 'Probe', row_to_json(v_row)::text);
    PERFORM pg_temp.check('A a new piece goes first in the order',
        v_row.sort_order < COALESCE(v_min, 1), v_row.sort_order::text || ' vs ' || COALESCE(v_min::text, 'none'));
    PERFORM pg_temp.check('A its item is stored with its kind, and a cover is optional',
        pg_temp.items(v_id) = 'item1:image' AND v_row.cover_file_id IS NULL,
        pg_temp.items(v_id) || ' cover ' || COALESCE(v_row.cover_file_id::text, 'none'));

    v_first := org.get_profile_portfolio('marisdelacroix') -> 0;
    PERFORM pg_temp.check('A the owner''s read leads with it and carries is_public',
        (v_first ->> 'id')::uuid = v_id AND (v_first ->> 'is_public')::boolean, left(v_first::text, 120));
END $$;
-- #endregion

-- #region B. Edit
DO $$
DECLARE
    v_mar uuid := pg_temp.id('marisdelacroix');
    v_id uuid := pg_temp.id('piece');
    r text;
BEGIN
    PERFORM pg_temp.act(v_mar);
    r := pg_temp.save('user', v_mar, jsonb_build_object(
        'id', v_id, 'title', 'Renamed', 'is_public', false,
        'media', pg_temp.media('item2'), 'cover_file_id', pg_temp.id('cover1')));
    PERFORM pg_temp.check('B the owner edits the piece, replacing its items and setting a cover', r LIKE '{%"ok": true%', r);
    PERFORM pg_temp.check('B the new items replace the old', pg_temp.items(v_id) = 'item2:image', pg_temp.items(v_id));
    PERFORM pg_temp.check('B the dropped item is retired', pg_temp.retired('item1'), NULL);
    PERFORM pg_temp.check('B every field is replaced (description cleared)',
        (SELECT title = 'Renamed' AND description = '' AND category IS NULL AND NOT is_public
         FROM org.portfolios WHERE id = v_id), NULL);

    r := pg_temp.save('user', v_mar, jsonb_build_object(
        'id', v_id, 'title', 'Renamed', 'is_public', false, 'cover_file_id', pg_temp.id('cover2')));
    PERFORM pg_temp.check('B a new cover replaces the old one', r LIKE '{%"ok": true%', r);
    PERFORM pg_temp.check('B the new cover is stored',
        (SELECT cover_file_id FROM org.portfolios WHERE id = v_id) = pg_temp.id('cover2'), NULL);
    PERFORM pg_temp.check('B the replaced cover is retired', pg_temp.retired('cover1'), NULL);

    r := pg_temp.save('user', v_mar, jsonb_build_object('id', v_id, 'title', 'Renamed again', 'is_public', false));
    PERFORM pg_temp.check('B an edit without media or a cover keeps both',
        r LIKE '{%"ok": true%' AND pg_temp.items(v_id) = 'item2:image'
        AND (SELECT cover_file_id FROM org.portfolios WHERE id = v_id) = pg_temp.id('cover2'), r);

    PERFORM pg_temp.check('B the owner reads their private piece', pg_temp.reads('marisdelacroix', v_id), NULL);
    PERFORM pg_temp.act(pg_temp.id('inesduarte'));
    PERFORM pg_temp.check('B a stranger never reads a private piece', NOT pg_temp.reads('marisdelacroix', v_id), NULL);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.check('B a guest never reads a private piece', NOT pg_temp.reads('marisdelacroix', v_id), NULL);
END $$;
-- #endregion

-- #region M. Media bound (one to five)
DO $$
DECLARE
    v_mar uuid := pg_temp.id('marisdelacroix');
    v_id uuid := pg_temp.id('piece');
    v_edit jsonb := jsonb_build_object('id', pg_temp.id('piece'), 'title', 'Renamed again', 'is_public', false);
    r text;
BEGIN
    PERFORM pg_temp.act(v_mar);
    r := pg_temp.save('user', v_mar, v_edit || jsonb_build_object('media', '[]'::jsonb));
    PERFORM pg_temp.check('M an empty media list is refused', r LIKE '22023 media: add between one and five%', r);
    r := pg_temp.save('user', v_mar, v_edit || jsonb_build_object(
        'media', pg_temp.media('item2', 'item3', 'item4', 'item5', 'item6', 'spare')));
    PERFORM pg_temp.check('M six items are refused', r LIKE '22023 media: add between one and five%', r);
    r := pg_temp.save('user', v_mar, jsonb_build_object(
        'title', 'Six', 'is_public', true, 'media', pg_temp.media('item3', 'item4', 'item5', 'item6', 'spare', 'video')));
    PERFORM pg_temp.check('M a new piece of six items is refused', r LIKE '22023 media: add between one and five%', r);
    PERFORM pg_temp.check('M a refused list leaves the items as they were',
        pg_temp.items(v_id) = 'item2:image' AND NOT pg_temp.retired('item2'), pg_temp.items(v_id));

    r := pg_temp.save('user', v_mar, v_edit || jsonb_build_object(
        'media', pg_temp.media('item3', 'item2', 'item4', 'item5', 'item6')));
    PERFORM pg_temp.check('M five items are stored, in the order given',
        r LIKE '{%"ok": true%'
        AND pg_temp.items(v_id) = 'item3:image,item2:image,item4:image,item5:image,item6:image'
        AND NOT pg_temp.retired('item2'), r || ' ' || pg_temp.items(v_id));
END $$;
-- #endregion

-- #region D. Refusals (before the archive, while the piece is live)
DO $$
DECLARE
    v_mar uuid := pg_temp.id('marisdelacroix');
    v_ines uuid := pg_temp.id('inesduarte');
    v_priya uuid := pg_temp.id('priyaraman');
    v_slot uuid;
    v_new jsonb := jsonb_build_object('title', 'Refused', 'is_public', true);
    v_ok jsonb := jsonb_build_object('title', 'Refused', 'is_public', true, 'media', pg_temp.media('spare'));
    r text;
BEGIN
    PERFORM pg_temp.act(v_ines);
    r := pg_temp.save('user', v_mar, v_ok);
    PERFORM pg_temp.check('D a stranger cannot write to somebody else''s portfolio', r LIKE '42501 owner:%', r);
    r := pg_temp.archive('user', v_mar, pg_temp.id('piece'));
    PERFORM pg_temp.check('D a stranger cannot archive somebody else''s piece', r LIKE '42501 owner:%', r);
    r := pg_temp.archive('user', v_ines, pg_temp.id('piece'));
    PERFORM pg_temp.check('D nobody archives another''s piece through their own profile', r LIKE '22023 piece:%', r);

    PERFORM pg_temp.act(NULL);
    r := pg_temp.save('user', v_mar, v_ok);
    PERFORM pg_temp.check('D a guest cannot write', r LIKE '42501 owner:%', r);

    PERFORM pg_temp.act(v_mar);
    r := pg_temp.save('user', v_mar, v_new || jsonb_build_object('cover_file_id', pg_temp.id('spare')));
    PERFORM pg_temp.check('D a new piece needs media (a cover alone is not one)', r LIKE '22023 media: add a picture%', r);

    -- The cover: a still of theirs, processed, that nothing else holds.
    r := pg_temp.save('user', v_mar, v_ok || jsonb_build_object('cover_file_id', pg_temp.id('foreign')));
    PERFORM pg_temp.check('D somebody else''s file is not a cover', r LIKE '22023 cover: not a processed%', r);
    r := pg_temp.save('user', v_mar, v_ok || jsonb_build_object('cover_file_id', pg_temp.id('original')));
    PERFORM pg_temp.check('D a library original is not a cover', r LIKE '22023 cover: not a processed%', r);
    r := pg_temp.save('user', v_mar, v_ok || jsonb_build_object('cover_file_id', pg_temp.id('video')));
    PERFORM pg_temp.check('D a video is not a cover', r LIKE '22023 cover: a portfolio cover has to be a still%', r);

    SELECT s.file_id INTO v_slot FROM org.profile_showcase_items s
    JOIN files.items i ON i.id = s.file_id AND i.mime_type LIKE 'image/%' AND i.deleted_at IS NULL
    WHERE s.owner_type = 'user' AND s.owner_id = v_mar LIMIT 1;
    IF v_slot IS NULL THEN
        PERFORM pg_temp.fail('D a showcase slot''s file is not a cover', 'fixture has no image showcase slot');
    ELSE
        INSERT INTO probe_ids VALUES ('slot', v_slot);
        r := pg_temp.save('user', v_mar, v_ok || jsonb_build_object('cover_file_id', v_slot));
        PERFORM pg_temp.check('D a showcase slot''s file is not a cover', r LIKE '22023 cover: that picture is already in use%', r);
        r := pg_temp.save('user', v_mar, v_new || jsonb_build_object('media', pg_temp.media('slot')));
        PERFORM pg_temp.check('D a showcase slot''s file is not an item', r LIKE '22023 media: that file is already in use%', r);
    END IF;
    r := pg_temp.save('user', v_mar, v_ok || jsonb_build_object('title', 'Twin', 'cover_file_id', pg_temp.id('cover2')));
    PERFORM pg_temp.check('D another piece''s cover is not a cover', r LIKE '22023 cover: that picture is already in use%', r);

    -- An item: a processed rendition of theirs, of the kind it is added as, that nothing else holds.
    r := pg_temp.save('user', v_mar, v_new || jsonb_build_object('media', pg_temp.media('foreign')));
    PERFORM pg_temp.check('D somebody else''s file is not an item', r LIKE '22023 media: not processed media%', r);
    r := pg_temp.save('user', v_mar, v_new || jsonb_build_object('media', pg_temp.media('original')));
    PERFORM pg_temp.check('D a library original is not an item', r LIKE '22023 media: not processed media%', r);
    r := pg_temp.save('user', v_mar, v_new || jsonb_build_object('media', pg_temp.media('video')));
    PERFORM pg_temp.check('D a video added as a picture is refused', r LIKE '22023 media: that file is not the kind%', r);
    r := pg_temp.save('user', v_mar, v_new || jsonb_build_object('media', pg_temp.media('cover2')));
    PERFORM pg_temp.check('D another piece''s cover is not an item', r LIKE '22023 media: that file is already in use%', r);
    r := pg_temp.save('user', v_mar, v_new || jsonb_build_object('media', pg_temp.media('item2')));
    PERFORM pg_temp.check('D another piece''s item is not an item', r LIKE '22023 media: that file is already in use%', r);

    r := pg_temp.save('user', v_mar, jsonb_build_object('id', pg_temp.id('piece'), 'title', '   ', 'is_public', true));
    PERFORM pg_temp.check('D a blank title is refused', r LIKE '22023 title:%', r);
    r := pg_temp.save('user', v_mar, jsonb_build_object('id', pg_temp.id('piece'), 'title', repeat('t', 121), 'is_public', true));
    PERFORM pg_temp.check('D a 121-character title is refused', r LIKE '22023 title:%', r);
    r := pg_temp.save('user', v_mar, jsonb_build_object('id', pg_temp.id('piece'), 'title', 'ok', 'category', repeat('c', 61), 'is_public', true));
    PERFORM pg_temp.check('D a 61-character category is refused', r LIKE '22023 category:%', r);
    r := pg_temp.save('user', v_mar, jsonb_build_object('id', pg_temp.id('piece'), 'title', 'ok', 'description', repeat('d', 2001), 'is_public', true));
    PERFORM pg_temp.check('D a 2,001-character description is refused', r LIKE '22023 description:%', r);
    r := pg_temp.save('user', v_mar, jsonb_build_object('id', gen_random_uuid(), 'title', 'ok', 'is_public', true));
    PERFORM pg_temp.check('D an id that is not theirs is refused', r LIKE '22023 piece:%', r);

    PERFORM pg_temp.act(v_priya);
    r := pg_temp.save('user', v_priya, v_ok);
    PERFORM pg_temp.check('D a client''s profile has no portfolio', r LIKE '22023 owner: only a freelancer%', r);
END $$;
-- #endregion

-- #region C. Archive
DO $$
DECLARE
    v_mar uuid := pg_temp.id('marisdelacroix');
    v_id uuid := pg_temp.id('piece');
    r text;
BEGIN
    PERFORM pg_temp.act(v_mar);
    r := pg_temp.archive('user', v_mar, v_id);
    PERFORM pg_temp.check('C the owner archives the piece', r LIKE '{%"ok": true%', r);
    PERFORM pg_temp.check('C the row stays, stamped archived',
        (SELECT archived_at IS NOT NULL FROM org.portfolios WHERE id = v_id), NULL);
    PERFORM pg_temp.check('C its cover is retired', pg_temp.retired('cover2'), NULL);
    PERFORM pg_temp.check('C every item is retired',
        pg_temp.retired('item2') AND pg_temp.retired('item3') AND pg_temp.retired('item4')
        AND pg_temp.retired('item5') AND pg_temp.retired('item6'), NULL);
    PERFORM pg_temp.check('C it leaves even the owner''s read', NOT pg_temp.reads('marisdelacroix', v_id), NULL);
    r := pg_temp.archive('user', v_mar, v_id);
    PERFORM pg_temp.check('C a second archive is refused', r LIKE '22023 piece:%', r);
    r := pg_temp.save('user', v_mar, jsonb_build_object('id', v_id, 'title', 'Back', 'is_public', true));
    PERFORM pg_temp.check('C an archived piece cannot be edited', r LIKE '22023 piece:%', r);
END $$;
-- #endregion

-- #region E. Grants
DO $$
BEGIN
    PERFORM pg_temp.check('E no client role executes the save door or its body (PRD-D23, #748)',
        NOT has_function_privilege('anon', 'org.save_portfolio_piece(uuid,text,uuid,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'org.save_portfolio_piece(uuid,text,uuid,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'org.fn_save_portfolio_piece(text,uuid,jsonb)', 'EXECUTE')
        AND pg_catalog.to_regprocedure('org.save_portfolio_piece(text,uuid,jsonb)') IS NULL, NULL);
    PERFORM pg_temp.check('E the service role saves; anon cannot archive and authenticated can',
        has_function_privilege('service_role', 'org.save_portfolio_piece(uuid,text,uuid,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'org.archive_portfolio_piece(text,uuid,uuid)', 'EXECUTE')
        AND has_function_privilege('authenticated', 'org.archive_portfolio_piece(text,uuid,uuid)', 'EXECUTE'), NULL);
END $$;
-- #endregion

-- #region F. Cap
DO $$
DECLARE
    v_mar uuid := pg_temp.id('marisdelacroix');
    v_live integer;
    r text;
BEGIN
    SELECT count(*) INTO v_live FROM org.portfolios WHERE user_id = v_mar AND archived_at IS NULL;
    INSERT INTO org.portfolios (user_id, title, description, is_public, sort_order)
    SELECT v_mar, 'Filler ' || g, '', true, 1000 + g FROM generate_series(1, 60 - v_live) g;
    PERFORM pg_temp.act(v_mar);
    r := pg_temp.save('user', v_mar, jsonb_build_object(
        'title', 'One too many', 'is_public', true, 'media', pg_temp.media('spare')));
    PERFORM pg_temp.check('F the 61st live piece is refused', r LIKE '22023 piece: up to 60%', r);
END $$;
-- #endregion

-- #region Verdict
DO $$
DECLARE
    v_n int := (SELECT count(*) FROM probe_fails);
BEGIN
    IF v_n > 0 THEN
        RAISE EXCEPTION 'portfolio_doors: % failure(s): %', v_n, (SELECT string_agg(label, '; ') FROM probe_fails);
    END IF;
    RAISE NOTICE 'portfolio_doors: all checks passed';
END $$;
-- #endregion

ROLLBACK;
