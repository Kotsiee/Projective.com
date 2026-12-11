-- =============================================================================================
-- Probe: a mounted connector file can be taken out of its library by the person who added it, and
-- taking it out touches nothing at the provider (PROJECTS FL2, Decision #568 (c); #314 (B)).
--
-- What is asserted, as postgres unless named:
--   1. A mount is never metered: adding one leaves its owner's storage_usage where it was.
--   2. As another person: stamping the owner's mount deleted touches no row.
--   3. As the owner: the mount's name and visibility stay the connector service's (42501), and the
--      soft-delete stamp is theirs: UPDATE … RETURNING answers the row, as removeAssets reads it.
--   4. A removed mount is never purged: deleted 31 days ago, files.claim_purge claims none of it and
--      its purged_at stays NULL, so no Storage delete is ever aimed at a `link/{id}` address.
--   5. Re-adding brings the same row back (mountAsset's write, as the service role): one row per
--      object per connection (items_external_unique), live again.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   deno task test:probes mount_unmount
-- Fixtures are discovered from the seed (deno task db:reset); no ids are hard-coded.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers and fixtures
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.usage_of(p_owner uuid) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE((SELECT u.bytes_used || '/' || u.item_count FROM files.storage_usage u
                      WHERE u.owner_type = 'user'::files.owner_kind AND u.owner_id = p_owner), 'none');
$$;

DO $$
DECLARE
    v_owner uuid;
    v_other uuid;
    v_conn uuid := gen_random_uuid();
    v_mount uuid := gen_random_uuid();
BEGIN
    SELECT u.owner_id INTO v_owner FROM files.storage_usage u
     WHERE u.owner_type = 'user'::files.owner_kind ORDER BY u.owner_id LIMIT 1;
    SELECT p.user_id INTO v_other FROM org.users_public p
     WHERE p.user_id <> v_owner ORDER BY p.user_id LIMIT 1;
    IF v_owner IS NULL OR v_other IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: two people, one with files (deno task db:reset)';
    END IF;
    INSERT INTO probe_ids VALUES ('owner', v_owner), ('other', v_other), ('conn', v_conn),
                                 ('mount', v_mount);
    PERFORM set_config('probe.usage_before', pg_temp.usage_of(v_owner), true),
            set_config('probe.mount', v_mount::text, true), set_config('probe.owner', v_owner::text, true);

    INSERT INTO integrations.user_connections (id, user_id, provider_slug, status, granted_kinds)
    VALUES (v_conn, v_owner, 'google_drive', 'active', '{storage}');
    -- The row mountAsset writes: a `link`/id address, uploaded, private, the provider's references.
    INSERT INTO files.items (id, owner_user_id, owner_type, bucket_id, storage_path, display_name,
                             original_name, mime_type, size_bytes, category, status, visibility, source,
                             source_connection_id, external_file_id, external_web_url)
    VALUES (v_mount, v_owner, 'user', 'link', v_mount::text, 'probe-mount.pdf', 'probe-mount.pdf',
            'application/octet-stream', 52000, 'Document', 'uploaded', 'private', 'google_drive',
            v_conn, 'probe-drive-file', 'https://drive.google.com/file/d/probe-drive-file/view');
END $$;
-- #endregion

-- #region 1. A mount is never metered
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.usage_of(pg_temp.id('owner')) = current_setting('probe.usage_before'),
        format('adding a mount leaves its owner''s storage usage alone (%s → %s)',
            current_setting('probe.usage_before'), pg_temp.usage_of(pg_temp.id('owner'))));
END $$;
-- #endregion

-- #region 2. Another person cannot take it out
SELECT set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('other'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_rows integer;
BEGIN
    UPDATE files.items SET deleted_at = now() WHERE id = current_setting('probe.mount')::uuid;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    PERFORM set_config('probe.other_rows', v_rows::text, true);
END $$;
RESET ROLE;
DO $$
BEGIN
    PERFORM pg_temp.ok(current_setting('probe.other_rows') = '0'
        AND (SELECT i.deleted_at IS NULL FROM files.items i WHERE i.id = pg_temp.id('mount')),
        'another person''s stamp touches no row, and the mount stays live');
END $$;
-- #endregion

-- #region 3. The owner keeps the stamp, and only the stamp
SELECT set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('owner'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_rename text := 'allowed';
    v_scope text := 'allowed';
    v_back uuid;
    v_source text;
BEGIN
    BEGIN
        UPDATE files.items SET display_name = 'renamed.pdf' WHERE id = current_setting('probe.mount')::uuid;
    EXCEPTION WHEN insufficient_privilege THEN
        v_rename := SQLSTATE;
    END;
    BEGIN
        UPDATE files.items SET visibility = 'link' WHERE id = current_setting('probe.mount')::uuid;
    EXCEPTION WHEN insufficient_privilege THEN
        v_scope := SQLSTATE;
    END;
    UPDATE files.items SET deleted_at = now()
     WHERE id = current_setting('probe.mount')::uuid
       AND owner_user_id = current_setting('probe.owner')::uuid AND deleted_at IS NULL
    RETURNING id, source::text INTO v_back, v_source;
    PERFORM set_config('probe.rename', v_rename, true), set_config('probe.scope', v_scope, true),
            set_config('probe.back', COALESCE(v_back::text, 'none'), true),
            set_config('probe.back_source', COALESCE(v_source, 'none'), true);
END $$;
RESET ROLE;
DO $$
BEGIN
    PERFORM pg_temp.ok(current_setting('probe.rename') = '42501',
        format('the owner cannot rename a mount (%s)', current_setting('probe.rename')));
    PERFORM pg_temp.ok(current_setting('probe.scope') = '42501',
        format('the owner cannot change a mount''s visibility (%s)', current_setting('probe.scope')));
    PERFORM pg_temp.ok(current_setting('probe.back') = pg_temp.id('mount')::text
        AND current_setting('probe.back_source') = 'google_drive',
        'the owner stamps their mount deleted, and the write answers the row with its source');
    PERFORM pg_temp.ok(
        (SELECT i.deleted_at IS NOT NULL AND i.display_name = 'probe-mount.pdf'
                AND i.source_connection_id = pg_temp.id('conn')
                AND i.external_file_id = 'probe-drive-file'
           FROM files.items i WHERE i.id = pg_temp.id('mount')),
        'the removed row keeps its provider references: only the stamp moved');
    PERFORM pg_temp.ok(pg_temp.usage_of(pg_temp.id('owner')) = current_setting('probe.usage_before'),
        'removing a mount leaves its owner''s storage usage alone');
END $$;
-- #endregion

-- #region 4. A removed mount is never purged
UPDATE files.items SET deleted_at = now() - interval '31 days' WHERE id = pg_temp.id('mount');
CREATE TEMP TABLE probe_claim (item_id uuid, bucket_id text, storage_path text);
INSERT INTO probe_claim SELECT * FROM files.claim_purge (1000);
DO $$
BEGIN
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM probe_claim c WHERE c.item_id = pg_temp.id('mount')),
        'a mount removed 31 days ago is not claimed for purging');
    PERFORM pg_temp.ok((SELECT i.purged_at IS NULL FROM files.items i WHERE i.id = pg_temp.id('mount')),
        'its purged_at stays NULL');
END $$;
-- #endregion

-- #region 5. Re-adding brings the same row back
SELECT set_config('probe.conn', pg_temp.id('conn')::text, true);
SET LOCAL ROLE service_role;
UPDATE files.items SET deleted_at = NULL
 WHERE source_connection_id = current_setting('probe.conn')::uuid
   AND external_file_id = 'probe-drive-file';
RESET ROLE;
DO $$
BEGIN
    PERFORM pg_temp.ok(
        (SELECT count(*) = 1 AND bool_and(i.id = pg_temp.id('mount') AND i.deleted_at IS NULL)
           FROM files.items i
          WHERE i.source_connection_id = pg_temp.id('conn') AND i.external_file_id = 'probe-drive-file'),
        'adding it again revives the one row for that object and connection');
END $$;
-- #endregion

ROLLBACK;
