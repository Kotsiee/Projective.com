-- stage_display_status.sql — probe for PM-S3 (audit X19, DL S3; PRODUCT_MANAGEMENT §3.4).
--
-- A stage's status says what its tickets say. projects.fn_stage_display_status is the pure rule, and
-- the truth table below runs through it; packages/types/projects/stage-status.test.ts runs the SAME rows
-- (read from this file) through its TypeScript mirror, deriveStageDisplayStatus (Decision #338, ruling
-- P5 (e)), so the two cannot drift. projects.get_stage_display_statuses reads it over real rows: the
-- tickets on a stage now, the ones that passed through it (a released escrow for the stage), an open
-- dispute on its escrows, and the stages the caller can read. The stored `project_stages.status` is the
-- money doors' alone: a client's direct write of it is refused (projects.fn_guard_stage_status), and
-- approve_stage still settles.
--
-- Seeded fixture: project prj 7f930a97 (active, public, a business client), stage 1 paid with two
-- completed tickets, stage 2 in progress with a ticket in progress and one in review (both holding
-- escrow), stage 3 open with a backlog ticket. Every check is recorded and the probe fails at the end
-- with the whole list. One transaction, ROLLED BACK. Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/stage_display_status.sql
\set ON_ERROR_STOP on
\set QUIET on
\set project '7f930a97-cfa8-4784-a7d0-61c913c2f3ce'
\set owner '292e1827-f189-4f34-ab35-27c9f0320926'
\set stage1 '2a5614e5-7032-4b5c-a46f-12ebe434fde2'
\set stage2 '2756102c-7332-4015-a56f-147ee334fc4f'
\set stage3 '285611bf-7232-4e82-a66f-1611e234fabc'
\set t1a 'c15e346f-b88d-4ed4-aaf5-c431690d3546'
\set t1b 'c25e3602-bb8d-438d-a7f5-bf78680d33b3'
\set t_progress 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9'
\set t_review 'bf5e3149-b68d-4bae-acf5-c7576b0d386c'
\set t_backlog 'be5e2fb6-b78d-4d41-abf5-c5c46c0d39ff'
\set e_progress '7cb54091-7a35-43d6-a9ea-ffaf2785e634'

BEGIN;
-- @prelude (in-flight definitions are spliced here when probing before a reset)

-- The checks below run as `authenticated`; a pg_temp helper needs its PUBLIC EXECUTE back (#477).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
SELECT set_config('probe.fails', '', false) IS NOT NULL AS _probe \gset

CREATE FUNCTION pg_temp.fail(p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM set_config('probe.fails', current_setting('probe.fails') || E'\n  - ' || p_what, false);
    RAISE NOTICE 'FAIL %', p_what;
END $f$;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN PERFORM pg_temp.fail(p_what); RETURN; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $f$;

-- Run one statement in its own subtransaction; it must be refused with SQLSTATE `p_state`.
CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_msg text;
BEGIN
    BEGIN
        EXECUTE p_sql;
        RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'accepted';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN
        PERFORM pg_temp.fail(p_what || ': accepted');
        RETURN;
    WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        IF SQLSTATE IS DISTINCT FROM p_state THEN
            PERFORM pg_temp.fail(format('%s: refused with %s, not %s (%s)', p_what, SQLSTATE, p_state, v_msg));
            RETURN;
        END IF;
        RAISE NOTICE 'ok  % (refused: %)', p_what, v_msg;
    END;
END $f$;

-- The same statement must be accepted. It is kept (the probe rolls back as a whole).
CREATE FUNCTION pg_temp.accepted(p_sql text, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_msg text;
BEGIN
    EXECUTE p_sql;
    RAISE NOTICE 'ok  %', p_what;
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.fail(format('%s: refused with %s (%s)', p_what, SQLSTATE, v_msg));
END $f$;

-- A savepoint's ROLLBACK TO also undoes probe.fails, so a case rolled back fails here first.
CREATE FUNCTION pg_temp.flush() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF current_setting('probe.fails') <> '' THEN
        RAISE EXCEPTION 'ASSERT FAILED:%', current_setting('probe.fails');
    END IF;
END $f$;

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE sql AS $f$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$f$;

-- What the reader says of one stage, as whoever the claims name.
CREATE FUNCTION pg_temp.shown(p_stage uuid) RETURNS text LANGUAGE sql AS $f$
    SELECT d.display_status || CASE WHEN d.blocked THEN '+blocked' ELSE '' END
      FROM projects.get_stage_display_statuses(
               ARRAY(SELECT ps.project_id FROM projects.project_stages ps WHERE ps.id = p_stage)) d
     WHERE d.stage_id = p_stage;
$f$;

-- ── A. The rule: one truth table, through the SQL function ───────────────────────────────────────
CREATE TEMP TABLE truth (
    name text, settlement text, children text, unfunded text, disputed boolean,
    expect_status text, expect_blocked boolean
) ON COMMIT DROP;

-- #region Truth table — read verbatim by packages/types/projects/stage-status.test.ts, one row per line:
-- (name, stored settlement, children's ticket_status, each child's needs_funding, open dispute,
--  expected display status, expected blocked)
INSERT INTO truth VALUES
    ('a stage with no work is draft', 'open', '{}', '{}', false, 'draft', false),
    ('one backlog ticket', 'open', '{backlog}', '{false}', false, 'backlog', false),
    ('backlog and ready reads ready', 'open', '{backlog,todo}', '{false,false}', false, 'ready', false),
    ('a claim outranks ready', 'assigned', '{todo,claimed}', '{false,false}', false, 'claimed', false),
    ('one backlog and one in progress reads in progress', 'in_progress', '{backlog,in_progress}', '{false,false}', false, 'in_progress', false),
    ('work in review reads in progress', 'in_progress', '{in_review}', '{false}', false, 'in_progress', false),
    ('done and in review reads in progress', 'in_progress', '{completed,in_review}', '{false,false}', false, 'in_progress', false),
    ('a done ticket beside a backlog one reads backlog', 'in_progress', '{completed,backlog}', '{false,false}', false, 'backlog', false),
    ('every child done reads completed before payment', 'in_progress', '{completed,completed}', '{false,false}', false, 'completed', false),
    ('done and cancelled reads completed', 'in_progress', '{completed,cancelled}', '{false,false}', false, 'completed', false),
    ('every child cancelled reads draft', 'in_progress', '{cancelled,cancelled}', '{false,false}', false, 'draft', false),
    ('paid wins over open work', 'paid', '{backlog,in_progress}', '{false,true}', false, 'completed', false),
    ('paid with no children', 'paid', '{}', '{}', false, 'completed', false),
    ('paid wins over a dispute', 'paid', '{in_progress}', '{false}', true, 'completed', false),
    ('cancelled wins over open work', 'cancelled', '{in_progress}', '{false}', false, 'cancelled', false),
    ('cancelled wins over a dispute', 'cancelled', '{in_review}', '{false}', true, 'cancelled', false),
    ('an open dispute outranks the work', 'in_progress', '{in_progress,completed}', '{false,false}', true, 'disputed', false),
    ('an open dispute outranks completed work', 'in_progress', '{completed}', '{false}', true, 'disputed', false),
    ('a disputed stage still carries its block', 'in_progress', '{reported_hidden}', '{false}', true, 'disputed', true),
    ('a workload report reads in progress, blocked', 'in_progress', '{reported_hidden}', '{false}', false, 'in_progress', true),
    ('a report beside live work blocks it', 'in_progress', '{in_progress,reported_hidden}', '{false,false}', false, 'in_progress', true),
    ('a refused hold blocks a claimed stage', 'assigned', '{claimed}', '{true}', false, 'claimed', true),
    ('a refused hold blocks in progress', 'in_progress', '{in_progress,todo}', '{true,false}', false, 'in_progress', true),
    ('a done child that once needed funding does not block', 'in_progress', '{completed,in_progress}', '{true,false}', false, 'in_progress', false),
    ('a cancelled child that needed funding does not block', 'in_progress', '{cancelled,todo}', '{true,false}', false, 'ready', false),
    ('a cancelled child beside a report still blocks', 'in_progress', '{cancelled,reported_hidden}', '{false,false}', false, 'in_progress', true),
    ('reserved submitted reads from its children', 'submitted', '{in_review}', '{false}', false, 'in_progress', false),
    ('reserved revisions reads from its children', 'revisions', '{in_progress}', '{false}', false, 'in_progress', false),
    ('reserved approved reads from its children', 'approved', '{completed}', '{false}', false, 'completed', false),
    ('reserved approved is not terminal', 'approved', '{todo}', '{false}', false, 'ready', false),
    ('a staffed stage with no tickets is draft', 'assigned', '{}', '{}', false, 'draft', false),
    ('a funded stage with no tickets is draft', 'in_progress', '{}', '{}', false, 'draft', false);
-- #endregion

DO $do$
DECLARE
    r record;
    v record;
BEGIN
    FOR r IN SELECT * FROM truth ORDER BY name LOOP
        SELECT * INTO v FROM projects.fn_stage_display_status(
            r.settlement::public.stage_status, r.children::public.ticket_status[], r.unfunded::boolean[], r.disputed);
        RAISE NOTICE '%', format('matrix  %-11s %-30s %-20s disputed=%s  ->  %s%s', r.settlement, r.children,
            r.unfunded, CASE WHEN r.disputed THEN 't' ELSE 'f' END, v.display_status,
            CASE WHEN v.blocked THEN ' +blocked' ELSE '' END);
        PERFORM pg_temp.check(v.display_status = r.expect_status AND v.blocked = r.expect_blocked,
            format('A: %s (%s, blocked %s)', r.name, v.display_status, v.blocked));
    END LOOP;
END $do$;

SELECT pg_temp.check(
    (SELECT count(DISTINCT expect_status) = 8 FROM truth)
    AND (SELECT count(DISTINCT settlement) = 8 FROM truth),
    'A: the table reaches every display status and every stored settlement');
SELECT pg_temp.check(
    (SELECT provolatile = 'i' FROM pg_proc WHERE oid = 'projects.fn_stage_display_status'::regproc),
    'A: the rule is IMMUTABLE (pure)');

-- ── B. The stored status is the money doors' alone ───────────────────────────────────────────────
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format('UPDATE projects.project_stages SET status = %L WHERE id = %L', 'paid', :'stage3'),
    '42501', 'B: the owner''s direct UPDATE of a stage''s status is refused');
SELECT pg_temp.refused(format('UPDATE projects.project_stages SET status = %L WHERE id = %L', 'submitted', :'stage2'),
    '42501', 'B: a reserved status cannot be written directly either');
SELECT pg_temp.accepted(format('UPDATE projects.project_stages SET status = status, name = name WHERE id = %L', :'stage3'),
    'B: an UPDATE that leaves the status as it is goes through');
SELECT pg_temp.accepted(format('UPDATE projects.project_stages SET description_text = %L WHERE id = %L', 'S3 probe brief', :'stage3'),
    'B: the FOR ALL policy keeps every other column');
SELECT pg_temp.refused(format(
    'INSERT INTO projects.project_stages (project_id, name, sort_order, status) VALUES (%L, %L, 99, %L)',
    :'project', 'S3 probe stage', 'paid'),
    '42501', 'B: a stage inserted past open is refused');
SELECT pg_temp.refused(format('SELECT projects.apply_write_batch(%L::jsonb)', jsonb_build_array(jsonb_build_object(
    'kind', 'update', 'table', 'project_stages', 'id', :'stage3', 'field', 'stages',
    'patch', jsonb_build_object('status', 'paid')))),
    '42501', 'B: the setup write batch cannot carry a status either');
RESET ROLE;
SELECT pg_temp.check((SELECT status = 'open' FROM projects.project_stages WHERE id = :'stage3'),
    'B: stage 3 is still open');
SELECT pg_temp.check(has_function_privilege('anon', 'projects.get_stage_display_statuses(uuid[])', 'EXECUTE')
    AND has_function_privilege('authenticated', 'projects.get_stage_display_statuses(uuid[])', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'projects.fn_stage_display_status(public.stage_status, public.ticket_status[], boolean[], boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'projects.fn_stage_display_status(public.stage_status, public.ticket_status[], boolean[], boolean)', 'EXECUTE'),
    'B: the reader serves guests and members; the pure rule is internal');

-- ── C. The reader over the seeded stages ─────────────────────────────────────────────────────────
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.shown(:'stage1') AS s1, pg_temp.shown(:'stage2') AS s2, pg_temp.shown(:'stage3') AS s3 \gset
RESET ROLE;
SELECT pg_temp.check(:'s1' = 'completed', format('C: a paid stage reads completed (%s)', :'s1'));
SELECT pg_temp.check(:'s2' = 'in_progress', format('C: work in progress and in review reads in progress (%s)', :'s2'));
SELECT pg_temp.check(:'s3' = 'backlog', format('C: an open stage with one backlog ticket reads backlog (%s)', :'s3'));

-- One backlog and one in-progress ticket on one stage: the backlog ticket joins stage 2.
UPDATE projects.tickets
   SET current_stage_id = :'stage2', required_stages = jsonb_build_array(jsonb_build_object('order', 0, 'stage_id', :'stage2'))
 WHERE id = :'t_backlog';
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.shown(:'stage2') AS s2, pg_temp.shown(:'stage3') AS s3 \gset
RESET ROLE;
SELECT pg_temp.check(:'s2' = 'in_progress', format('C: one backlog and one in-progress ticket read in progress (%s)', :'s2'));
SELECT pg_temp.check(:'s3' = 'draft', format('C: the stage it left has no work and reads draft (%s)', :'s3'));

-- A refused hold on a ticket still standing blocks the stage.
SAVEPOINT blocked;
UPDATE projects.tickets SET payment_status = 'needs_funding' WHERE id = :'t_progress';
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.shown(:'stage2') AS s2 \gset
RESET ROLE;
SELECT pg_temp.check(:'s2' = 'in_progress+blocked', format('C: a ticket whose hold was refused blocks its stage (%s)', :'s2'));
SELECT pg_temp.flush();
ROLLBACK TO SAVEPOINT blocked;

-- An open dispute on one of the stage's escrows.
SAVEPOINT disputed;
INSERT INTO finance.disputes (subject_kind, escrow_id, ticket_id, stage_id, claimant_side, opened_by_profile, reason)
VALUES ('ticket_escrow', :'e_progress', :'t_progress', :'stage2', 'payer', :'owner', 'S3 probe: the work is late');
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.shown(:'stage2') AS s2 \gset
RESET ROLE;
SELECT pg_temp.check(:'s2' = 'disputed', format('C: a stage with an open dispute reads disputed (%s)', :'s2'));
UPDATE finance.disputes SET status = 'resolved_release', resolved_at = now() WHERE escrow_id = :'e_progress';
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.shown(:'stage2') AS s2 \gset
RESET ROLE;
SELECT pg_temp.check(:'s2' = 'in_progress', format('C: a ruled dispute no longer marks it (%s)', :'s2'));
SELECT pg_temp.flush();
ROLLBACK TO SAVEPOINT disputed;

-- Tickets that passed through a stage are its completed children. Stage 1's two tickets move on to
-- stage 3, and stage 1's settlement is set back to unsettled by hand (as the platform: no client may):
-- its released escrows still say the work there was done.
SAVEPOINT passed;
UPDATE projects.project_stages SET status = 'in_progress' WHERE id = :'stage1';
UPDATE projects.tickets SET current_stage_id = :'stage3' WHERE id IN (:'t1a', :'t1b');
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.shown(:'stage1') AS s1, pg_temp.shown(:'stage3') AS s3 \gset
RESET ROLE;
SELECT pg_temp.check(:'s1' = 'completed', format('C: a stage whose tickets passed through it reads completed (%s)', :'s1'));
SELECT pg_temp.check(:'s3' = 'completed', format('C: the stage they stand on now reads their own state (%s)', :'s3'));
SELECT pg_temp.check(:'s1' IS NOT NULL AND (SELECT status = 'in_progress' FROM projects.project_stages WHERE id = :'stage1'),
    'C: the platform (no client role) still writes the stored status');
SELECT pg_temp.flush();
ROLLBACK TO SAVEPOINT passed;

-- A caller who cannot read a project's stages reads none of their statuses.
SELECT pg_temp.as_user(:'owner');
SELECT p.id AS private_project
  FROM projects.projects p
 WHERE NOT (p.status = 'active' AND p.visibility = 'public')
   AND p.owner_user_id <> :'owner'
   AND NOT projects.has_project_access(p.id)
   AND NOT projects.can_edit_project_details(p.id)
   AND EXISTS (SELECT 1 FROM projects.project_stages ps WHERE ps.project_id = p.id)
 ORDER BY p.id
 LIMIT 1 \gset
SELECT pg_temp.check(:'private_project' <> '', 'C: fixture — another person''s private project with stages');
SET LOCAL ROLE authenticated;
SELECT count(*) AS foreign_rows FROM projects.get_stage_display_statuses(ARRAY[:'private_project']::uuid[]) \gset
RESET ROLE;
SELECT pg_temp.check(:'foreign_rows' = '0', format('C: a private project''s stages are not disclosed (%s rows)', :'foreign_rows'));
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true) IS NOT NULL AS _anon \gset
SET LOCAL ROLE anon;
SELECT count(*) AS guest_public FROM projects.get_stage_display_statuses(ARRAY[:'project']::uuid[]) \gset
SELECT count(*) AS guest_private FROM projects.get_stage_display_statuses(ARRAY[:'private_project']::uuid[]) \gset
RESET ROLE;
SELECT pg_temp.check(:'guest_public' = '3', format('C: a guest reads an active public project''s stages, as its stage rows (%s)', :'guest_public'));
SELECT pg_temp.check(:'guest_private' = '0', format('C: a guest reads no private project''s stages (%s)', :'guest_private'));

-- ── D. approve_stage still settles, through its door ─────────────────────────────────────────────
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.approve_stage(:'project', :'stage2') AS approve_result \gset
SELECT pg_temp.shown(:'stage2') AS s2 \gset
RESET ROLE;
SELECT pg_temp.check((SELECT status = 'paid' FROM projects.project_stages WHERE id = :'stage2'),
    'D: approve_stage writes paid through the guard');
SELECT pg_temp.check((:'approve_result'::jsonb ->> 'released_count')::int = 2,
    format('D: approve_stage released both held escrows (%s)', :'approve_result'::jsonb ->> 'released_count'));
SELECT pg_temp.check(:'s2' = 'completed', format('D: the approved stage reads completed (%s)', :'s2'));

SELECT pg_temp.flush();
ROLLBACK;
