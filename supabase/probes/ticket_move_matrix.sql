-- =============================================================================================
-- Probe: the ticket move matrix — every status × stage × role move `projects.fn_assert_ticket_move`
-- allows or refuses (PM-WP6; Decision #338, rulings P5 (a), (b), (e); Decision #596 (a); ADC Q14 A).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/ticket_move_matrix.sql
--
-- The table between @matrix-begin and @matrix-end is the ONE truth table of who may move a ticket. This
-- probe holds the SQL rule to every cell of it; `packages/types/projects/board.matrix.test.ts` reads the
-- same lines and holds `ticketMoveAllowed` to them, so the board's canMove flag and the database refuse
-- exactly the same moves. Each row is a role, whether the ticket is claimed, whether the move changes
-- its stage, then 8 groups of 8 cells: FROM status (group) × TO status (cell), both in the enum's order
-- (backlog, todo, claimed, in_progress, in_review, completed, cancelled, reported_hidden); `Y` allowed,
-- `.` refused with 42501.
--
-- The roles, built on a seeded business-client project:
--   owner           the client person (review authority and `manage_projects`)
--   owner_assignee  the client person working the ticket themselves (both sides)
--   member          an active member of the paying business with `manage_projects` revoked
--   ticket_manager  a freelancer the business made a ticket manager (Decision #294)
--   assignee        the freelancer working the ticket
--   bystander       another freelancer with none of the above
--   admin           a platform operator (`ops.admin_users`)
-- A clean run prints one PASS notice; a mismatch raises `FAIL …` naming every cell that differs.
-- =============================================================================================

BEGIN;
-- @prelude (in-flight definitions are spliced here when probing before a reset)

CREATE TEMP TABLE probe_matrix (role text, assigned boolean, stage_change boolean, cells text) ON COMMIT DROP;
-- @matrix-begin
INSERT INTO probe_matrix VALUES
    ('owner',          false, false, 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY'),
    ('owner',          false, true , 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY'),
    ('member',         false, false, 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY'),
    ('member',         false, true , 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY'),
    ('ticket_manager', false, false, 'YYYYY.YY|YYYYY.YY|YYYYY.YY|YYYYY.YY|YYYYY.YY|YYYYYYYY|YYYYY.YY|YYYYY.YY'),
    ('ticket_manager', false, true , 'YYYYY.YY|YYYYY.YY|YYYYY.YY|YYYYY.YY|YYYYY.YY|YYYYYYYY|YYYYY.YY|YYYYY.YY'),
    ('bystander',      false, false, 'Y.......|.Y......|..Y.....|...Y....|....Y...|.....Y..|......Y.|.......Y'),
    ('bystander',      false, true , '........|........|........|........|........|........|........|........'),
    ('admin',          false, false, 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY'),
    ('admin',          false, true , 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY'),
    ('owner',          true , false, 'YY.YYY..|YY.YYY..|..Y.....|...Y....|YY.YYY..|YY.YYY..|YY.YYYY.|.......Y'),
    ('owner',          true , true , 'YY.YYY..|YY.YYY..|........|........|YY.YYY..|YY.YYY..|YY.YYYY.|........'),
    ('owner_assignee', true , false, 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|.......Y'),
    ('owner_assignee', true , true , 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|........'),
    ('member',         true , false, 'Y.......|.Y......|..Y.....|...Y....|....Y...|.....Y..|......Y.|.......Y'),
    ('member',         true , true , '........|........|........|........|........|........|........|........'),
    ('ticket_manager', true , false, 'Y.......|.Y......|..Y.....|...Y....|....Y...|.....Y..|......Y.|.......Y'),
    ('ticket_manager', true , true , '........|........|........|........|........|........|........|........'),
    ('assignee',       true , false, 'Y.......|.Y.YY...|.YYYY...|.Y.YY...|.Y.YY...|.....Y..|......Y.|.......Y'),
    ('assignee',       true , true , '........|........|........|........|........|........|........|........'),
    ('bystander',      true , false, 'Y.......|.Y......|..Y.....|...Y....|....Y...|.....Y..|......Y.|.......Y'),
    ('bystander',      true , true , '........|........|........|........|........|........|........|........'),
    ('admin',          true , false, 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY'),
    ('admin',          true , true , 'YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY|YYYYYYYY');
-- @matrix-end

-- #region Fixtures (as postgres)
DO $$
DECLARE
    v_project record;
    v_member uuid;
    v_admin uuid;
    v_users uuid[];
BEGIN
    SELECT p.id, COALESCE(p.client_user_id, p.owner_user_id) AS owner, p.client_business_id AS business,
           (SELECT s.id FROM projects.project_stages s WHERE s.project_id = p.id ORDER BY s.sort_order, s.id LIMIT 1) AS stage_a,
           (SELECT s.id FROM projects.project_stages s WHERE s.project_id = p.id ORDER BY s.sort_order, s.id OFFSET 1 LIMIT 1) AS stage_b
      INTO v_project
      FROM projects.projects p
     WHERE p.client_business_id IS NOT NULL
       AND NOT projects.fn_is_personal_project(p.id)
       AND (SELECT count(*) FROM projects.project_stages s WHERE s.project_id = p.id) >= 2
       AND EXISTS (SELECT 1 FROM org.business_members m
                    WHERE m.business_id = p.client_business_id AND m.status = 'active'
                      AND m.user_id <> COALESCE(p.client_user_id, p.owner_user_id))
     ORDER BY p.id
     LIMIT 1;
    IF v_project.id IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a seeded business-client project with two stages and a second active business member (deno task db:reset)';
    END IF;

    SELECT au.user_id INTO v_admin FROM ops.admin_users au
     WHERE au.user_id <> v_project.owner ORDER BY au.user_id LIMIT 1;
    IF v_admin IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a seeded operator in ops.admin_users';
    END IF;

    SELECT m.user_id INTO v_member FROM org.business_members m
     WHERE m.business_id = v_project.business AND m.status = 'active'
       AND m.user_id NOT IN (v_project.owner, v_admin)
     ORDER BY m.user_id LIMIT 1;
    UPDATE org.business_members
       SET revoked_capabilities = array_append(revoked_capabilities, 'manage_projects'::org.workspace_capability),
           granted_capabilities = array_remove(granted_capabilities, 'manage_projects'::org.workspace_capability)
     WHERE business_id = v_project.business AND user_id = v_member;

    -- Three freelancers with no tie to the paying business: a ticket manager, the assignee, a bystander.
    SELECT array_agg(u ORDER BY u) INTO v_users FROM (
        SELECT fp.user_id AS u FROM org.freelancer_profiles fp
         WHERE fp.user_id NOT IN (v_project.owner, v_member, v_admin)
           AND NOT EXISTS (SELECT 1 FROM org.business_members m
                            WHERE m.business_id = v_project.business AND m.user_id = fp.user_id)
           AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = fp.user_id)
         ORDER BY fp.user_id LIMIT 3) x;
    IF coalesce(array_length(v_users, 1), 0) < 3 THEN
        RAISE EXCEPTION 'FAIL no fixture: need three seeded freelancers outside the paying business';
    END IF;
    DELETE FROM projects.project_participants WHERE project_id = v_project.id AND profile_id = ANY (v_users);
    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role, can_manage_tickets)
    VALUES (v_project.id, 'freelancer', v_users[1], 'manager', true),
           (v_project.id, 'freelancer', v_users[2], 'member', false),
           (v_project.id, 'freelancer', v_users[3], 'member', false);

    PERFORM set_config('probe.project', v_project.id::text, true);
    PERFORM set_config('probe.stage_a', v_project.stage_a::text, true);
    PERFORM set_config('probe.stage_b', v_project.stage_b::text, true);
    PERFORM set_config('probe.owner', v_project.owner::text, true);
    PERFORM set_config('probe.owner_assignee', v_project.owner::text, true);
    PERFORM set_config('probe.member', v_member::text, true);
    PERFORM set_config('probe.ticket_manager', v_users[1]::text, true);
    PERFORM set_config('probe.assignee', v_users[2]::text, true);
    PERFORM set_config('probe.bystander', v_users[3]::text, true);
    PERFORM set_config('probe.admin', v_admin::text, true);
    RAISE NOTICE 'fixture project=% owner=% member=% ticket_manager=% assignee=% bystander=% admin=%',
        v_project.id, v_project.owner, v_member, v_users[1], v_users[2], v_users[3], v_admin;
END $$;

-- Every role is what its row says it is, so a cell can only differ because of the move rule.
DO $$
DECLARE
    r record;
    v_project uuid := current_setting('probe.project')::uuid;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('owner', true, true, false, false), ('member', true, false, false, false),
        ('ticket_manager', false, false, true, false), ('assignee', false, false, false, false),
        ('bystander', false, false, false, false), ('admin', false, false, false, true)
    ) v(role, reviewer, manages, ticket_manager, admin) LOOP
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', current_setting('probe.' || r.role), 'role', 'authenticated')::text, true);
        IF projects.can_review_project(v_project) IS DISTINCT FROM r.reviewer
            OR projects.fn_business_actor_can(v_project, 'manage_projects') IS DISTINCT FROM r.manages
            OR projects.is_ticket_manager(v_project) IS DISTINCT FROM r.ticket_manager
            OR security.is_admin() IS DISTINCT FROM r.admin THEN
            RAISE EXCEPTION 'FAIL fixture role % is reviewer=% manages=% ticket_manager=% admin=%, expected % % % %',
                r.role, projects.can_review_project(v_project),
                projects.fn_business_actor_can(v_project, 'manage_projects'),
                projects.is_ticket_manager(v_project), security.is_admin(),
                r.reviewer, r.manages, r.ticket_manager, r.admin;
        END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claims', '', true);
END $$;
-- #endregion

-- #region Every cell
DO $$
DECLARE
    v_statuses ticket_status[] := enum_range(NULL::ticket_status);
    v_project uuid := current_setting('probe.project')::uuid;
    v_a uuid := current_setting('probe.stage_a')::uuid;
    v_b uuid := current_setting('probe.stage_b')::uuid;
    r record;
    v_cells text;
    v_from int;
    v_to int;
    v_assignee uuid;
    v_got text;
    v_want text;
    v_errors text[] := '{}';
    v_checked int := 0;
BEGIN
    IF array_length(v_statuses, 1) <> 8 THEN
        RAISE EXCEPTION 'FAIL ticket_status has % values; the matrix is written for 8', array_length(v_statuses, 1);
    END IF;
    FOR r IN SELECT * FROM probe_matrix ORDER BY assigned, role, stage_change LOOP
        v_cells := replace(r.cells, '|', '');
        IF length(v_cells) <> 64 THEN
            RAISE EXCEPTION 'FAIL matrix row % % % has % cells, not 64', r.role, r.assigned, r.stage_change, length(v_cells);
        END IF;
        v_assignee := CASE WHEN NOT r.assigned THEN NULL
                           WHEN r.role = 'owner_assignee' THEN current_setting('probe.owner')::uuid
                           ELSE current_setting('probe.assignee')::uuid END;
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', current_setting('probe.' || r.role), 'role', 'authenticated')::text, true);
        FOR v_from IN 1..8 LOOP
            FOR v_to IN 1..8 LOOP
                BEGIN
                    PERFORM projects.fn_assert_ticket_move(v_project, v_assignee, v_statuses[v_from],
                        v_statuses[v_to], v_a, CASE WHEN r.stage_change THEN v_b ELSE v_a END);
                    v_got := 'Y';
                EXCEPTION WHEN insufficient_privilege THEN
                    v_got := '.';
                END;
                v_want := substr(v_cells, (v_from - 1) * 8 + v_to, 1);
                v_checked := v_checked + 1;
                IF v_got <> v_want THEN
                    v_errors := v_errors || format('%s assigned=%s stage_change=%s %s -> %s: expected %s, got %s',
                        r.role, r.assigned, r.stage_change, v_statuses[v_from], v_statuses[v_to], v_want, v_got);
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;
    PERFORM set_config('request.jwt.claims', '', true);
    IF array_length(v_errors, 1) > 0 THEN
        RAISE EXCEPTION 'FAIL % of % cells differ from the matrix:%', array_length(v_errors, 1), v_checked,
            E'\n  ' || array_to_string(v_errors, E'\n  ');
    END IF;
    RAISE NOTICE 'PASS all % cells of the move matrix hold in projects.fn_assert_ticket_move', v_checked;
END $$;
-- #endregion

ROLLBACK;
