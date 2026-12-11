-- =============================================================================================
-- Probe: a mounted connector file can be taken out of its library by the person who added it or by
-- whoever governs that library, and taking it out touches nothing at the provider (PROJECTS FL2,
-- Decision #568 (c) and ruling 2; #314 (B)).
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
--   6. The owner's ruling 2 (2026-12-11): files.unmount_items lets a team's owners and admins take a
--      member's mount out of the team library (files.fn_manages_library), and only a mount; a stranger
--      and an archived library get nothing; a plain member takes out only what they added; the door
--      serves the adder of a personal mount too; a signed-out caller cannot run it (42501).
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

-- #region 6. A workspace's admins may take any mount out of its library (Decision #568 ruling 2)
-- A team member's mount in the team library; files.unmount_items as a stranger, as an admin, as the
-- adder, and with the library archived. The personal mount above goes through the door too.
DO $$
DECLARE
    v_team uuid;
    v_admin uuid;
    v_adder uuid;
    v_stranger uuid;
    v_conn uuid := gen_random_uuid();
    v_mount uuid := gen_random_uuid();
    v_stored uuid;
BEGIN
    SELECT t.id INTO v_team FROM org.teams t
     WHERE t.status = 'active'
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = t.id AND m.status = 'active'
                      AND m.role IN ('owner', 'admin'))
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = t.id AND m.status = 'active'
                      AND m.role NOT IN ('owner', 'admin'))
     ORDER BY t.id LIMIT 1;
    SELECT m.user_id INTO v_admin FROM org.team_members m
     WHERE m.team_id = v_team AND m.status = 'active' AND m.role IN ('owner', 'admin')
     ORDER BY m.user_id LIMIT 1;
    SELECT m.user_id INTO v_adder FROM org.team_members m
     WHERE m.team_id = v_team AND m.status = 'active' AND m.role NOT IN ('owner', 'admin')
     ORDER BY m.user_id LIMIT 1;
    SELECT p.user_id INTO v_stranger FROM org.users_public p
     WHERE NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = v_team AND m.user_id = p.user_id)
     ORDER BY p.user_id LIMIT 1;
    SELECT i.id INTO v_stored FROM files.items i
     WHERE i.source = 'supabase' AND i.deleted_at IS NULL ORDER BY i.id LIMIT 1;
    IF v_team IS NULL OR v_admin IS NULL OR v_adder IS NULL OR v_stranger IS NULL OR v_stored IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: a team with an admin and a member, a stranger, a stored file';
    END IF;
    INSERT INTO probe_ids VALUES ('team', v_team), ('admin', v_admin), ('adder', v_adder),
                                 ('stranger', v_stranger), ('tconn', v_conn), ('tmount', v_mount),
                                 ('stored', v_stored);
    PERFORM set_config('probe.tmount', v_mount::text, true), set_config('probe.team', v_team::text, true),
            set_config('probe.stored', v_stored::text, true);

    -- Its own account id: the adder may be the person region 0 already connected.
    INSERT INTO integrations.user_connections (id, user_id, provider_slug, status, granted_kinds,
                                               external_account_id)
    VALUES (v_conn, v_adder, 'google_drive', 'active', '{storage}', 'probe-team-account');
    INSERT INTO files.items (id, owner_user_id, owner_type, owner_entity_id, bucket_id, storage_path,
                             display_name, original_name, mime_type, size_bytes, category, status,
                             visibility, source, source_connection_id, external_file_id, external_web_url)
    VALUES (v_mount, v_adder, 'team', v_team, 'link', v_mount::text, 'team-mount.pdf', 'team-mount.pdf',
            'application/octet-stream', 52000, 'Document', 'uploaded', 'private', 'google_drive',
            v_conn, 'probe-team-file', 'https://drive.google.com/file/d/probe-team-file/view');
END $$;

-- As a stranger: governs nothing, removes nothing.
SELECT set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('stranger'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('probe.s_manages',
    files.fn_manages_library ('team', current_setting('probe.team')::uuid)::text, true);
SELECT set_config('probe.s_rows',
    (SELECT count(*) FROM files.unmount_items (ARRAY[current_setting('probe.tmount')::uuid]))::text, true);
RESET ROLE;
SELECT set_config('probe.s_live',
    (SELECT (i.deleted_at IS NULL)::text FROM files.items i WHERE i.id = pg_temp.id('tmount')), true);

-- As the admin: governs the team library and not a personal one; names the mount and a stored file.
SELECT set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('admin'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('probe.a_manages',
    files.fn_manages_library ('team', current_setting('probe.team')::uuid)::text, true);
SELECT set_config('probe.a_personal', files.fn_manages_library ('user', NULL)::text, true);
SELECT set_config('probe.a_back', COALESCE((
    SELECT string_agg(u::text, ',') FROM files.unmount_items (
        ARRAY[current_setting('probe.tmount')::uuid, current_setting('probe.stored')::uuid]) u), 'none'), true);
RESET ROLE;

DO $$
BEGIN
    PERFORM pg_temp.ok(current_setting('probe.s_manages') = 'false' AND current_setting('probe.s_rows') = '0'
        AND current_setting('probe.s_live') = 'true',
        'a stranger governs no team library and the door stamps none of its mounts');
    PERFORM pg_temp.ok(current_setting('probe.a_manages') = 'true'
        AND current_setting('probe.a_personal') = 'false',
        'a team admin governs the team library, and the door never treats a personal library as theirs');
    PERFORM pg_temp.ok(current_setting('probe.a_back') = pg_temp.id('tmount')::text,
        format('the admin takes another member''s mount out, and only it (%s)', current_setting('probe.a_back')));
    PERFORM pg_temp.ok(
        (SELECT i.deleted_at IS NULL FROM files.items i WHERE i.id = pg_temp.id('stored'))
        AND (SELECT i.deleted_at IS NOT NULL AND i.external_file_id = 'probe-team-file'
                    AND i.source_connection_id = pg_temp.id('tconn') AND i.purged_at IS NULL
               FROM files.items i WHERE i.id = pg_temp.id('tmount')),
        'a stored file named beside it stays live; the mount keeps its provider references');
END $$;

-- Archived: nobody, the admin included. Revive the mount first, as a re-add does.
UPDATE files.items SET deleted_at = NULL WHERE id = pg_temp.id('tmount');
UPDATE org.teams SET status = 'archived' WHERE id = pg_temp.id('team');
SELECT set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('admin'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('probe.x_manages',
    files.fn_manages_library ('team', current_setting('probe.team')::uuid)::text, true);
SELECT set_config('probe.x_rows',
    (SELECT count(*) FROM files.unmount_items (ARRAY[current_setting('probe.tmount')::uuid]))::text, true);
RESET ROLE;
UPDATE org.teams SET status = 'active' WHERE id = pg_temp.id('team');

-- The adder, through the door: their team mount and their personal one.
UPDATE files.items SET deleted_at = NULL WHERE id = pg_temp.id('mount');
SELECT set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('adder'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('probe.d_manages',
    files.fn_manages_library ('team', current_setting('probe.team')::uuid)::text, true);
SELECT set_config('probe.d_rows',
    (SELECT count(*) FROM files.unmount_items (ARRAY[current_setting('probe.tmount')::uuid]))::text, true);
RESET ROLE;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('owner'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('probe.o_rows',
    (SELECT count(*) FROM files.unmount_items (ARRAY[current_setting('probe.mount')::uuid]))::text, true);
RESET ROLE;

DO $$
BEGIN
    PERFORM pg_temp.ok(current_setting('probe.x_manages') = 'false' AND current_setting('probe.x_rows') = '0',
        'in an archived library nobody governs its mounts and the door stamps none, the admin included');
    PERFORM pg_temp.ok(current_setting('probe.d_manages') = 'false' AND current_setting('probe.d_rows') = '1',
        'a plain member governs nothing, yet takes out the mount they added');
    PERFORM pg_temp.ok(current_setting('probe.o_rows') = '1'
        AND pg_temp.usage_of(pg_temp.id('owner')) = current_setting('probe.usage_before'),
        'the door takes a personal mount out for its owner, and their usage stays where it was');
END $$;

-- Signed out: the door is not there.
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
DO $$
DECLARE
    v_state text := 'allowed';
BEGIN
    BEGIN
        PERFORM files.unmount_items (ARRAY[current_setting('probe.tmount')::uuid]);
    EXCEPTION WHEN insufficient_privilege THEN
        v_state := SQLSTATE;
    END;
    PERFORM set_config('probe.anon', v_state, true);
END $$;
RESET ROLE;
DO $$
BEGIN
    PERFORM pg_temp.ok(current_setting('probe.anon') = '42501',
        format('a signed-out caller cannot run the door (%s)', current_setting('probe.anon')));
END $$;
-- #endregion

ROLLBACK;
