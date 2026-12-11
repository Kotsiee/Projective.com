-- =============================================================================================
-- Probe: the named ticket-status sets — every `public.ticket_status` against the three SQL predicates
-- that name them (O·WP5b; Decision #338, ruling P5 (e) = Decision #341 flag (n); ADC Q14 A; audit L-09).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/work_status_parity.sql
--
-- The table between @matrix-begin and @matrix-end is the ONE truth table of the named ticket-status
-- sets. This probe holds each SQL predicate to every row; `packages/types/projects/work-status.parity.test.ts`
-- reads the same lines and holds the TypeScript sets to them, so a status added to one side only fails
-- one of the two runners. The columns:
--   in_work      projects.fn_is_work_status         WORK_STATUSES          entering one needs a held
--                                                                           escrow (#165)
--   work_locked  projects.fn_is_work_locked_status  WORK_LOCKED_STATUSES   somebody is working it right
--                                                   (ticketWorkLocked)      now: the client's drag waits
--   held         projects.fn_is_held_status         HELD_TICKET_STATUSES   counts against its holder's
--                                                                           W_i caps (DL W7)
-- It also checks that the table names every enum value once, that NULL answers NULL as the inline lists
-- it replaced did, that work-locked ⊂ in work ⊂ held, that each predicate is an IMMUTABLE invoker the
-- planner inlines (so a `WHERE` over `tickets.status` keeps its index), and who may execute it.
-- A clean run prints one PASS notice; a mismatch raises `FAIL …` naming every row that differs.
-- =============================================================================================

BEGIN;
-- @prelude (in-flight definitions are spliced here when probing before a reset)

CREATE TEMP TABLE probe_matrix (status text, in_work boolean, work_locked boolean, held boolean) ON COMMIT DROP;
-- @matrix-begin
INSERT INTO probe_matrix VALUES
    ('backlog',         false, false, false),
    ('todo',            false, false, false),
    ('claimed',         true , true , true ),
    ('in_progress',     true , true , true ),
    ('in_review',       true , false, true ),
    ('completed',       false, false, false),
    ('cancelled',       false, false, false),
    ('reported_hidden', false, false, true );
-- @matrix-end

DO $$
DECLARE
    v_fail text[] := ARRAY[]::text[];
    v_enum text[];
    v_rows text[];
    r record;
    v_line text;
    v_inlined boolean;
BEGIN
    -- (a) The table names every enum value exactly once: a new status needs its row here first.
    SELECT pg_catalog.array_agg(e::text ORDER BY e) INTO v_enum
      FROM pg_catalog.unnest(pg_catalog.enum_range(NULL::public.ticket_status)) e;
    SELECT pg_catalog.array_agg(m.status ORDER BY m.status::public.ticket_status) INTO v_rows
      FROM probe_matrix m;
    IF v_rows IS DISTINCT FROM v_enum THEN
        v_fail := v_fail || pg_catalog.format('(a) the matrix names %s, the enum %s', v_rows, v_enum);
    END IF;

    -- (b) Every predicate answers every row as the table does.
    FOR r IN
        SELECT m.*,
               projects.fn_is_work_status(m.status::public.ticket_status) AS got_in_work,
               projects.fn_is_work_locked_status(m.status::public.ticket_status) AS got_work_locked,
               projects.fn_is_held_status(m.status::public.ticket_status) AS got_held
          FROM probe_matrix m
         ORDER BY m.status::public.ticket_status
    LOOP
        IF r.got_in_work IS DISTINCT FROM r.in_work THEN
            v_fail := v_fail || pg_catalog.format('(b) fn_is_work_status(%s) = %s, the table says %s',
                r.status, r.got_in_work, r.in_work);
        END IF;
        IF r.got_work_locked IS DISTINCT FROM r.work_locked THEN
            v_fail := v_fail || pg_catalog.format('(b) fn_is_work_locked_status(%s) = %s, the table says %s',
                r.status, r.got_work_locked, r.work_locked);
        END IF;
        IF r.got_held IS DISTINCT FROM r.held THEN
            v_fail := v_fail || pg_catalog.format('(b) fn_is_held_status(%s) = %s, the table says %s',
                r.status, r.got_held, r.held);
        END IF;
    END LOOP;

    -- (c) NULL in, NULL out: `NOT fn_is_…(OLD.status)` keeps the shape `OLD.status NOT IN (…)` had.
    IF projects.fn_is_work_status(NULL) IS NOT NULL
        OR projects.fn_is_work_locked_status(NULL) IS NOT NULL
        OR projects.fn_is_held_status(NULL) IS NOT NULL THEN
        v_fail := v_fail || '(c) a predicate answers a NULL status with a boolean'::text;
    END IF;

    -- (d) The sets nest: work-locked ⊂ in work ⊂ held, and the frozen `reported_hidden` is held, not work.
    FOR r IN SELECT m.status FROM probe_matrix m
              WHERE (m.work_locked AND NOT m.in_work) OR (m.in_work AND NOT m.held)
    LOOP
        v_fail := v_fail || pg_catalog.format('(d) %s breaks work-locked ⊂ in work ⊂ held', r.status);
    END LOOP;

    -- (e) Each is an IMMUTABLE SQL invoker with no SET clause, so the planner inlines it.
    FOR r IN
        SELECT p.oid::regprocedure AS fn, p.provolatile, l.lanname, p.prosecdef, p.proconfig
          FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
          JOIN pg_catalog.pg_language l ON l.oid = p.prolang
         WHERE n.nspname = 'projects'
           AND p.proname IN ('fn_is_work_status', 'fn_is_work_locked_status', 'fn_is_held_status')
    LOOP
        IF r.provolatile <> 'i' OR r.lanname <> 'sql' OR r.prosecdef OR r.proconfig IS NOT NULL THEN
            v_fail := v_fail || pg_catalog.format(
                '(e) %s must be an IMMUTABLE LANGUAGE sql invoker with no SET clause (volatile %s, %s, '
                    || 'definer %s, config %s)', r.fn, r.provolatile, r.lanname, r.prosecdef, r.proconfig);
        END IF;
    END LOOP;
    IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'projects'
           AND p.proname IN ('fn_is_work_status', 'fn_is_work_locked_status', 'fn_is_held_status')) <> 3 THEN
        v_fail := v_fail || '(e) expected exactly one overload of each predicate'::text;
    END IF;

    -- (f) Inlined in a capacity-shaped read: the plan filters on `status` itself, never a function call.
    v_inlined := true;
    FOR v_line IN EXECUTE
        'EXPLAIN (VERBOSE, COSTS OFF) SELECT pg_catalog.sum(t.workload_intensity) FROM projects.tickets t '
            || 'WHERE t.current_assignee_id = pg_catalog.gen_random_uuid() AND projects.fn_is_held_status(t.status)'
    LOOP
        IF v_line LIKE '%fn_is_held_status%' THEN
            v_inlined := false;
        END IF;
    END LOOP;
    IF NOT v_inlined THEN
        v_fail := v_fail || '(f) projects.fn_is_held_status is called per row, not inlined'::text;
    END IF;

    -- (g) Executable where the inline lists ran: by the signed-in writers (INVOKER triggers, and
    -- projects.file_workload_report) and the service role; never by a guest.
    FOR r IN
        SELECT p.oid::regprocedure AS fn, p.oid
          FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'projects'
           AND p.proname IN ('fn_is_work_status', 'fn_is_work_locked_status', 'fn_is_held_status')
    LOOP
        IF NOT pg_catalog.has_function_privilege('authenticated', r.oid, 'EXECUTE')
            OR NOT pg_catalog.has_function_privilege('service_role', r.oid, 'EXECUTE')
            OR pg_catalog.has_function_privilege('anon', r.oid, 'EXECUTE') THEN
            v_fail := v_fail || pg_catalog.format(
                '(g) %s: authenticated and service_role execute it, anon does not', r.fn);
        END IF;
    END LOOP;

    IF pg_catalog.cardinality(v_fail) > 0 THEN
        RAISE EXCEPTION 'FAIL work_status_parity: %', pg_catalog.array_to_string(v_fail, E'\n  ');
    END IF;
    RAISE NOTICE 'PASS work_status_parity: 8 statuses × 3 sets, NULL-preserving, nested, inlined, granted';
END;
$$;

ROLLBACK;
