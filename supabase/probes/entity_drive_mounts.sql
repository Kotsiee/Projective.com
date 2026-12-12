-- =============================================================================================
-- Probe: the team and business console drive mounts its entity's engagements and the files shared
-- with the entity, for an active member only (Decision #723).
--
-- What is asserted:
--   1. files.list_entity_projects answers a team's member with exactly the projects the team holds a
--      live stage assignment on, and a business's member with exactly the projects it commissions
--      past draft; an archived project is left out for both kinds (the user's ruling under #723), and
--      the team's set is the one its console lists (org.get_workspace_detail's `projects`).
--   2. It answers nobody else: a stranger, an entity of the other kind under the same id, a departed
--      seat (no rows, never an error that would say the entity exists).
--   3. files.list_shared_with_entity lists a file granted to the team itself to its member, once, with
--      who shared it; never to a stranger; never a grant to one member by name; and a file set to Only
--      you, or a revoked grant, leaves the list.
--   4. The member then reads the listed file's row under RLS (the service reads rows as the caller).
--   5. Both are callable by `authenticated`, not by `anon`.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/entity_drive_mounts.sql
-- Fixtures are discovered from the seed (deno task db:reset); no ids are hard-coded.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers and fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.u(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key)::uuid;
$$;

CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- A team with a live stage assignment, one of its active members, and a person in no seat of it.
SELECT pg_catalog.set_config('probe.team', sa.team_id::text, true)
FROM projects.stage_assignments sa
WHERE sa.team_id IS NOT NULL AND sa.status NOT IN ('declined', 'cancelled')
ORDER BY sa.team_id
LIMIT 1;

SELECT pg_catalog.set_config('probe.member', m.user_id::text, true)
FROM org.team_members m
WHERE m.team_id = pg_temp.u('team') AND m.status = 'active'
ORDER BY m.user_id
LIMIT 1;

SELECT pg_catalog.set_config('probe.stranger', u.user_id::text, true)
FROM org.users_public u
WHERE NOT EXISTS (
    SELECT 1 FROM org.team_members m WHERE m.team_id = pg_temp.u('team') AND m.user_id = u.user_id
)
ORDER BY u.user_id
LIMIT 1;

-- A business with a commissioned project, and one of its active members.
SELECT pg_catalog.set_config('probe.business', p.client_business_id::text, true)
FROM projects.projects p
WHERE p.client_business_id IS NOT NULL AND p.status NOT IN ('draft', 'archived')
ORDER BY p.client_business_id
LIMIT 1;

SELECT pg_catalog.set_config('probe.buyer', m.user_id::text, true)
FROM org.business_members m
WHERE m.business_id = pg_temp.u('business') AND m.status = 'active'
ORDER BY m.user_id
LIMIT 1;

-- A settled library file the stranger owns, set to Specific people and granted to the team.
SELECT pg_catalog.set_config('probe.file', i.id::text, true)
FROM files.items i
WHERE i.owner_type = 'user' AND i.status = 'uploaded' AND i.deleted_at IS NULL AND i.purpose = 'library'
  AND NOT EXISTS (
      SELECT 1 FROM org.team_members m WHERE m.team_id = pg_temp.u('team') AND m.user_id = i.owner_user_id
  )
ORDER BY i.id
LIMIT 1;

SELECT pg_temp.ok(pg_temp.u('team') IS NOT NULL AND pg_temp.u('member') IS NOT NULL
    AND pg_temp.u('business') IS NOT NULL AND pg_temp.u('buyer') IS NOT NULL
    AND pg_temp.u('file') IS NOT NULL, 'fixtures found in the seed');

UPDATE files.items SET visibility = 'restricted' WHERE id = pg_temp.u('file');
INSERT INTO files.item_grants (item_id, grantee_kind, grantee_id, role, granted_by)
SELECT i.id, 'team', pg_temp.u('team'), 'viewer', i.owner_user_id FROM files.items i WHERE i.id = pg_temp.u('file');

-- One of the team's projects archived: neither the console nor the drive lists it any more.
SELECT pg_catalog.set_config('probe.archived', ps.project_id::text, true)
FROM projects.stage_assignments sa
JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
WHERE sa.team_id = pg_temp.u('team') AND sa.status NOT IN ('declined', 'cancelled')
ORDER BY ps.project_id
LIMIT 1;
UPDATE projects.projects SET status = 'archived', archived_at = now() WHERE id = pg_temp.u('archived');

-- What the console's own project list names, for comparison.
CREATE TEMP TABLE probe_team_projects ON COMMIT DROP AS
SELECT DISTINCT ps.project_id
FROM projects.stage_assignments sa
JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
JOIN projects.projects pr ON pr.id = ps.project_id
WHERE sa.team_id = pg_temp.u('team') AND sa.status NOT IN ('declined', 'cancelled')
  AND pr.status <> 'archived';

CREATE TEMP TABLE probe_business_projects ON COMMIT DROP AS
SELECT p.id AS project_id FROM projects.projects p
WHERE p.client_business_id = pg_temp.u('business') AND p.status NOT IN ('draft', 'archived');

CREATE TEMP TABLE probe_seen (label text, id uuid) ON COMMIT DROP;
GRANT SELECT ON probe_team_projects, probe_business_projects TO authenticated;
GRANT ALL ON probe_seen TO authenticated, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;
-- #endregion

-- #region 1–2. The engagements an entity mounts, for its members only
SET LOCAL ROLE authenticated;

SELECT pg_temp.act(pg_temp.u('member'));
INSERT INTO probe_seen SELECT 'team', project_id FROM files.list_entity_projects('team', pg_temp.u('team'));
INSERT INTO probe_seen
SELECT 'console', pr.id
FROM jsonb_array_elements(
    org.get_workspace_detail('team', pg_temp.u('team')::text) -> 'projects'
) AS e(project)
JOIN projects.projects pr ON pr.slug = e.project ->> 'slug';
INSERT INTO probe_seen SELECT 'mismatch', project_id FROM files.list_entity_projects('business', pg_temp.u('team'));

SELECT pg_temp.act(pg_temp.u('buyer'));
INSERT INTO probe_seen SELECT 'business', project_id FROM files.list_entity_projects('business', pg_temp.u('business'));

SELECT pg_temp.act(pg_temp.u('stranger'));
INSERT INTO probe_seen SELECT 'stranger', project_id FROM files.list_entity_projects('team', pg_temp.u('team'));
-- #endregion

-- #region 3–4. The files shared with the entity
SELECT pg_temp.act(pg_temp.u('member'));
INSERT INTO probe_seen SELECT 'shared', item_id FROM files.list_shared_with_entity('team', pg_temp.u('team'));
INSERT INTO probe_seen SELECT 'readable', id FROM files.items WHERE id = pg_temp.u('file');

SELECT pg_temp.act(pg_temp.u('stranger'));
INSERT INTO probe_seen SELECT 'shared-stranger', item_id FROM files.list_shared_with_entity('team', pg_temp.u('team'));
RESET ROLE;

SELECT pg_temp.ok(
    (SELECT count(*) FROM probe_seen WHERE label = 'team') = (SELECT count(*) FROM probe_team_projects)
    AND NOT EXISTS (SELECT id FROM probe_seen WHERE label = 'team' EXCEPT SELECT project_id FROM probe_team_projects),
    'a team member gets exactly the projects the team delivers');
SELECT pg_temp.ok(
    NOT EXISTS (SELECT 1 FROM probe_seen WHERE label IN ('team', 'console') AND id = pg_temp.u('archived')),
    'an archived project of the team is neither mounted nor listed by its console');
SELECT pg_temp.ok(
    NOT EXISTS (SELECT id FROM probe_seen WHERE label = 'team' EXCEPT SELECT id FROM probe_seen WHERE label = 'console')
    AND NOT EXISTS (SELECT id FROM probe_seen WHERE label = 'console' EXCEPT SELECT id FROM probe_seen WHERE label = 'team')
    AND EXISTS (SELECT 1 FROM probe_seen WHERE label = 'console'),
    'the drive mounts exactly the projects the team console lists');
SELECT pg_temp.ok(
    (SELECT count(*) FROM probe_seen WHERE label = 'business') = (SELECT count(*) FROM probe_business_projects)
    AND NOT EXISTS (SELECT id FROM probe_seen WHERE label = 'business' EXCEPT SELECT project_id FROM probe_business_projects),
    'a business member gets exactly the projects the business commissions');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM probe_seen WHERE label IN ('mismatch', 'stranger')),
    'a stranger and a kind mismatch get no projects');
SELECT pg_temp.ok((SELECT count(*) FROM probe_seen WHERE label = 'shared' AND id = pg_temp.u('file')) = 1,
    'the team member lists the file shared with the team, once');
SELECT pg_temp.ok((SELECT count(*) FROM probe_seen WHERE label = 'readable') = 1,
    'the team member reads the shared row under RLS');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM probe_seen WHERE label = 'shared-stranger'),
    'a stranger lists nothing shared with the team');

-- A grant to one member by name is theirs, not the team's.
UPDATE files.item_grants SET grantee_kind = 'user', grantee_id = pg_temp.u('member')
WHERE item_id = pg_temp.u('file') AND grantee_id = pg_temp.u('team');
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(pg_temp.u('member'));
INSERT INTO probe_seen SELECT 'by-name', item_id FROM files.list_shared_with_entity('team', pg_temp.u('team'));
RESET ROLE;
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM probe_seen WHERE label = 'by-name'),
    'a grant naming one member is not listed as shared with the team');

-- Back to the team; then Only you, then a revoke, each leave the list.
UPDATE files.item_grants SET grantee_kind = 'team', grantee_id = pg_temp.u('team')
WHERE item_id = pg_temp.u('file') AND grantee_id = pg_temp.u('member');
UPDATE files.items SET visibility = 'private' WHERE id = pg_temp.u('file');
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(pg_temp.u('member'));
INSERT INTO probe_seen SELECT 'private', item_id FROM files.list_shared_with_entity('team', pg_temp.u('team'));
RESET ROLE;
UPDATE files.items SET visibility = 'restricted' WHERE id = pg_temp.u('file');
UPDATE files.item_grants SET revoked_at = pg_catalog.now(), revoked_by = granted_by
WHERE item_id = pg_temp.u('file') AND grantee_id = pg_temp.u('team');
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(pg_temp.u('member'));
INSERT INTO probe_seen SELECT 'revoked', item_id FROM files.list_shared_with_entity('team', pg_temp.u('team'));
RESET ROLE;
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM probe_seen WHERE label IN ('private', 'revoked')),
    'a file set to Only you, or a revoked grant, leaves the list');
-- #endregion

-- #region 5. Grants
SELECT pg_temp.ok(
    has_function_privilege('authenticated', 'files.list_entity_projects(text, uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'files.list_shared_with_entity(files.grantee_kind, uuid, integer)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'files.list_entity_projects(text, uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'files.list_shared_with_entity(files.grantee_kind, uuid, integer)', 'EXECUTE'),
    'both are callable by authenticated, not by anon');
-- #endregion

ROLLBACK;
