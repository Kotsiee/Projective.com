-- ============================================================================
-- 00001140 functions projects automation workload
-- Consolidated verbatim from: 0007_projects_tables.sql, 0117_ticket_board_and_finance.sql, 0310_ticket_automation_engine.sql, 20260724113000_entitlements_allowances_enforcement.sql
-- ============================================================================

-- #region 0. Workload-report penalties and notices (Decision #597; PM-WP5a)

-- One penalty a workload report earns (Decision #597 (A)): its severity is the named dial's
-- (`client_no_adjust_penalty`, `reporter_no_response_penalty`, `freelancer_bad_faith_penalty`, on
-- security.penalties' 0-10 scale), and it lapses `workload_report_penalty_days` after `p_now`, the
-- courtesy-call no-show's precedent. The aggregates trigger (security.fn_recalc_penalty_aggregates)
-- does the rest: a trust_score penalty moves the subject's Standing when it holds a row, a
-- discovery_rank one the Explore rank only (T&S R5, Decision #629, amending #597 flag (b)). A business
-- holds no Standing: its penalty reaches only org.business_profiles.system_penalty_score, which nothing
-- reads yet (#597 flag (a)).
-- Returns the penalty's id. Internal: the sweep and the bad-faith flag call it.
CREATE OR REPLACE FUNCTION projects.fn_charge_workload_penalty(
    p_subject_type text,
    p_subject_id uuid,
    p_penalty_type text,
    p_report_id uuid,
    p_dial text,
    p_reason text,
    p_now timestamptz DEFAULT pg_catalog.now()
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_severity numeric;
    v_days integer;
    v_id uuid;
BEGIN
    IF p_subject_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT (pp.value #>> '{}')::numeric INTO v_severity
      FROM security.platform_params pp WHERE pp.key = p_dial;
    SELECT (pp.value #>> '{}')::integer INTO v_days
      FROM security.platform_params pp WHERE pp.key = 'workload_report_penalty_days';

    INSERT INTO security.penalties (
        subject_type, subject_id, penalty_type, source_type, source_id, severity, reason, expires_at
    ) VALUES (
        p_subject_type, p_subject_id, p_penalty_type, 'workload_report', p_report_id,
        COALESCE(v_severity, 0), p_reason,
        p_now + pg_catalog.make_interval(days => COALESCE(v_days, 90))
    )
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

-- A reporter is penalised as the freelancer they work as, else as a person (the no-show rule).
CREATE OR REPLACE FUNCTION projects.fn_workload_reporter_subject(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = p_user_id) THEN 'freelancer'
        ELSE 'user'
    END;
$$;

-- Who is told a workload report needs an answer: the client person (a seller-owned service's buyer,
-- else the project's owner) and, on a business project, every active member of the paying business
-- holding `hire`, the set projects.fn_submission_approvers reminds. Never the ticket's own assignee.
-- Any reviewer may answer (answer_workload_report asks projects.can_review_project); these are the
-- people the product tells. Internal.
CREATE OR REPLACE FUNCTION projects.fn_workload_report_answerers(p_ticket_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT ARRAY(
        SELECT DISTINCT x.uid
          FROM (
              SELECT COALESCE(p.client_user_id, p.owner_user_id) AS uid, t.current_assignee_id AS worker
                FROM projects.tickets t
                JOIN projects.projects p ON p.id = t.project_id
               WHERE t.id = p_ticket_id
              UNION
              SELECT m.user_id, t.current_assignee_id
                FROM projects.tickets t
                JOIN projects.projects p ON p.id = t.project_id
                JOIN org.business_members m ON m.business_id = p.client_business_id AND m.status = 'active'
               WHERE t.id = p_ticket_id
                 AND 'hire'::org.workspace_capability
                     = ANY (org.fn_member_capabilities('business', p.client_business_id, m.user_id))
          ) x
         WHERE x.uid IS NOT NULL AND x.uid IS DISTINCT FROM x.worker
         ORDER BY x.uid);
$$;

-- Tells the people a workload report concerns what happened to it (catalogue 00005010):
--   • `filed`: the answerers, that the work is paused until they raise the W_i or the window ends;
--   • `answered`: the reporter, that the W_i was raised and the work resumed;
--   • `lapsed`: the reporter and the answerers, that the window ended unanswered and both were
--     penalised (Decision #597 (A)).
-- Each notice links to the ticket on its board (`?tkv=`). Internal.
CREATE OR REPLACE FUNCTION projects.fn_notify_workload_report(p_report_id uuid, p_kind text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r record;
    v_href text;
    v_payload jsonb;
    v_uid uuid;
BEGIN
    SELECT wr.id, wr.ticket_id, wr.reporter_user_id, wr.reported_intensity, wr.hidden_until,
           t.title, t.slug AS ticket_slug, t.workload_intensity, p.id AS project_id, p.slug AS project_slug
      INTO r
      FROM projects.ticket_workload_reports wr
      JOIN projects.tickets t ON t.id = wr.ticket_id
      JOIN projects.projects p ON p.id = t.project_id
     WHERE wr.id = p_report_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    v_href := '/projects/' || r.project_slug || '/board?tkv=' || r.ticket_slug;
    v_payload := pg_catalog.jsonb_build_object(
        'report_id', r.id, 'ticket_id', r.ticket_id, 'hidden_until', r.hidden_until,
        'workload_intensity', r.workload_intensity, 'reported_intensity', r.reported_intensity);

    IF p_kind = 'filed' THEN
        FOREACH v_uid IN ARRAY projects.fn_workload_report_answerers(r.ticket_id) LOOP
            PERFORM comms.fn_notify(
                v_uid, 'workload_report.filed', 'Workload report',
                pg_catalog.format('Work on "%s" is paused: its freelancer says its W_i of %s is too low. '
                    || 'Raise it to resume the work, or the report lapses when its window ends.',
                    r.title, r.workload_intensity),
                'projects.tickets', r.ticket_id, v_payload, r.reporter_user_id,
                'project', r.project_id, NULL, v_href);
        END LOOP;
    ELSIF p_kind = 'answered' THEN
        PERFORM comms.fn_notify(
            r.reporter_user_id, 'workload_report.answered', 'Workload raised',
            pg_catalog.format('The client raised "%s" to W_i %s. Work has resumed.', r.title, r.workload_intensity),
            'projects.tickets', r.ticket_id, v_payload, auth.uid(),
            'project', r.project_id, NULL, v_href);
    ELSIF p_kind = 'lapsed' THEN
        FOREACH v_uid IN ARRAY (ARRAY[r.reporter_user_id] || projects.fn_workload_report_answerers(r.ticket_id)) LOOP
            PERFORM comms.fn_notify(
                v_uid, 'workload_report.lapsed', 'Workload report lapsed',
                pg_catalog.format('The workload report on "%s" was not answered in time. Work resumes at '
                    || 'W_i %s, and both sides were penalised.', r.title, r.workload_intensity),
                'projects.tickets', r.ticket_id, v_payload, NULL,
                'project', r.project_id, NULL, v_href);
        END LOOP;
    END IF;
END;
$$;

-- Audit outcome: a moderator finds the report bad-faith / unsubstantiated (PRODUCT_SPEC §Dispute
-- Mechanism 4): the report closes `dismissed_bad_faith`, the work resumes at the W_i the client set,
-- and the reporter's discovery rank takes `freelancer_bad_faith_penalty` (3, Decision #597 (A)), lapsing
-- like every workload-report penalty. Service role only until PROJECTS EX4 builds the moderator's
-- verdict (#552).
CREATE OR REPLACE FUNCTION projects.fn_flag_bad_faith_report(p_report_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_reporter uuid;
    v_ticket uuid;
BEGIN
    SELECT wr.reporter_user_id, wr.ticket_id INTO v_reporter, v_ticket
      FROM projects.ticket_workload_reports wr WHERE wr.id = p_report_id;

    UPDATE projects.ticket_workload_reports
       SET status = 'dismissed_bad_faith'::projects.workload_report_status, resolved_at = pg_catalog.now()
     WHERE id = p_report_id;

    -- The report only suspended the work — its assignee and held escrow never left (Decision #290) —
    -- so a dismissed report resumes it at the W_i the client set.
    PERFORM projects.fn_resume_reported_ticket(v_ticket, p_report_id);

    PERFORM projects.fn_charge_workload_penalty(
        projects.fn_workload_reporter_subject(v_reporter), v_reporter, 'discovery_rank', p_report_id,
        'freelancer_bad_faith_penalty', 'Workload-intensity report audited as bad-faith / unsubstantiated.');
END;
$$;

-- #endregion

-- #region Ticket board wiring, Frozen rule & finance read RPCs
-- Forward migration layered on top of 0007 (tickets + triggers), 0009 (finance engine) and 0115
-- (lifecycle RPCs). Three things:
--   1. Frozen rule (spec §Workload Intensity Reporting): filing a workload report suspends the ticket
--      in place — assignee and held escrow kept — until the client answers it (Decision #290).
--   2. Read RPCs the ticket modal needs — a per-ticket escrow breakdown (Installment Monitor) and the
--      ticket history timeline. `finance.*` stays unexposed; these SECURITY DEFINER wrappers in the
--      exposed `projects` schema read it on the caller's behalf (guarded by projects.has_project_access).
--   3. projects.force_complete_stage — releases the current stage's installment and advances the ticket
--      to (and funds) the next required stage, or completes the ticket on the final stage. Distinct from
--      projects.complete_ticket (0115), which releases everything and terminates the ticket.

-- ---------------------------------------------------------------------------------------------
-- 1a. Frozen rule — filing a workload report SUSPENDS the ticket; no money moves (Decision #290).
-- The ticket enters `reported_hidden` for the report window with its assignee and its held escrow
-- untouched, and waits for the client's answer. It used to clear the assignee instead, which cascaded
-- through projects.fn_ticket_escrow_sync's removal branch and paid the held escrow to the reporter:
-- the freelancer could release their own escrow, unapproved, with one INSERT under the
-- "File workload report" policy. A report is filed against work under way (`claimed` / `in_progress`),
-- which also keeps one report open per ticket (and uq_workload_reports_open, W10). The window's end is
-- stamped on the ticket (the card's countdown; the "View tickets" policy hides it meanwhile from
-- everyone but its assignee and the client's review authority, W5) and on the report (the clock
-- projects.fn_resolve_expired_workload_reports reads). The answerers are told (`workload_report.filed`).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_open_workload_report()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_hours integer;
    v_status public.ticket_status;
    v_until timestamptz;
BEGIN
    SELECT t.status INTO v_status FROM projects.tickets t WHERE t.id = NEW.ticket_id FOR UPDATE;
    IF v_status IS NULL OR NOT projects.fn_is_work_locked_status(v_status) THEN
        RAISE EXCEPTION 'A workload report is filed against work under way; this ticket is %.',
            COALESCE(v_status::text, 'missing')
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    SELECT (pp.value #>> '{}')::integer INTO v_hours
      FROM security.platform_params pp
     WHERE pp.key = 'workload_report_window_hours';
    v_until := pg_catalog.now() + pg_catalog.make_interval(hours => COALESCE(v_hours, 48));

    UPDATE projects.tickets
       SET status = 'reported_hidden'::public.ticket_status,
           hidden_until = v_until,
           workload_report_id = NEW.id
     WHERE id = NEW.ticket_id;

    UPDATE projects.ticket_workload_reports SET hidden_until = v_until WHERE id = NEW.id;

    PERFORM projects.fn_notify_workload_report(NEW.id, 'filed');
    RETURN NULL;
END;
$$;

-- Ends a report's suspension (Decision #290): a ticket still `reported_hidden` goes back to work and
-- its countdown is lifted. It returns to `in_progress` when the hold it entered work on is still there,
-- or on a personal project, which carries no money (#192). A ticket under way that holds no escrow
-- goes to `todo` instead (PRD-G11, #519 (b)): it is unhidden and keeps its assignee, and like any
-- unfunded ticket it re-enters work only once its escrow is held (no hold, no work, #165). Before this
-- it stayed `reported_hidden` after every way out. A ticket the client settled meanwhile (approved,
-- cancelled under Fair Exit, its freelancer removed) keeps the status that settlement gave it and is
-- only unhidden. Keyed to the report, so resolving an old report never lifts a later report's
-- suspension.
CREATE OR REPLACE FUNCTION projects.fn_resume_reported_ticket(p_ticket_id uuid, p_report_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE projects.tickets t
       SET status = CASE
               WHEN t.status <> 'reported_hidden'::public.ticket_status THEN t.status
               WHEN projects.fn_is_personal_project(t.project_id)
                    OR EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t.id AND e.status = 'held')
               THEN 'in_progress'::public.ticket_status
               ELSE 'todo'::public.ticket_status
           END,
           hidden_until = NULL
     WHERE t.id = p_ticket_id AND t.workload_report_id = p_report_id;
END;
$$;

-- The client's answer to a report (PRODUCT_SPEC §Workload Intensity Reporting, step 2): raising the
-- suspended ticket's W_i resolves the report `adjusted`, the work resumes at the new W_i and the
-- reporter is told. projects.fn_ticket_immutability_guard lets the client make exactly that edit on a
-- claimed ticket and refuses it to the reporting assignee, so a raise that lands here came from the
-- client side: the client person's own statement, or projects.answer_workload_report for any reviewer.
CREATE OR REPLACE FUNCTION projects.fn_adjust_workload_report()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_closed boolean := false;
BEGIN
    IF OLD.status = 'reported_hidden'::public.ticket_status
        AND NEW.status = 'reported_hidden'::public.ticket_status
        AND NEW.workload_intensity > OLD.workload_intensity THEN
        UPDATE projects.ticket_workload_reports
           SET status = 'adjusted'::projects.workload_report_status, resolved_at = pg_catalog.now()
         WHERE id = NEW.workload_report_id AND status = 'open'::projects.workload_report_status
        RETURNING true INTO v_closed;

        PERFORM projects.fn_resume_reported_ticket(NEW.id, NEW.workload_report_id);
        IF v_closed THEN
            PERFORM projects.fn_notify_workload_report(NEW.workload_report_id, 'answered');
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

-- A settlement closes the report (DL §3 W4; Decision #597): when a ticket leaves `reported_hidden`
-- while its report is still open, the client settled it (approved its stage, ended it under Fair Exit,
-- removed its freelancer or deleted it), and the report closes `acknowledged`: "closed because the
-- ticket was settled; nobody is penalised". One trigger covers every settlement path, PM-WP4b's
-- projects.fn_ticket_close_with_history included. The report's own resolutions (adjusted, lapsed,
-- dismissed) close it before they resume the ticket, so this never closes one twice. Fired by a plain
-- AFTER UPDATE with a WHEN (trg_close_settled_workload_report, 00001850), not `UPDATE OF status`: a
-- removal clears the assignee and projects.fn_ticket_claim_before moves the status, which an
-- `UPDATE OF status` trigger would not see. The sweep's own `acknowledged` close (OPS3) stays for a
-- report left open before this trigger existed.
CREATE OR REPLACE FUNCTION projects.fn_close_settled_report()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE projects.ticket_workload_reports wr
       SET status = 'acknowledged'::projects.workload_report_status, resolved_at = pg_catalog.now()
     WHERE wr.ticket_id = NEW.id AND wr.status = 'open'::projects.workload_report_status;
    RETURN NULL;
END;
$$;

-- 1b. Expiry sweep — the client let the window lapse (Decision #519, OPS3). Candidates are the open
-- reports whose window ended by p_now, oldest window first, at most p_limit. Each ticket is locked
-- before its report, both SKIP LOCKED, which is the order a client's W_i raise takes them in (the
-- ticket UPDATE, then fn_adjust_workload_report): a report someone is answering is skipped rather than
-- waited on, and the report's status and window are re-checked on the locked row. Under the lock:
--   • the ticket has left reported_hidden, or carries another report (it was approved, cancelled under
--     Fair Exit or its freelancer removed while this report was open): the report closes
--     `acknowledged`, "closed because the ticket was settled; nobody is penalised" (PM-WP5a 3d / W10),
--     and the ticket is not touched;
--   • otherwise the report closes `expired_penalized`, the suspended work resumes at the W_i it was
--     reported at (fn_resume_reported_ticket), and BOTH sides are penalised (PRODUCT_SPEC §Dispute
--     Mechanism 3, "both parties incur a penalty"; DL §3 W3; Decision #597 (A)): the client on
--     `trust_score` at client_no_adjust_penalty (2), the reporter on `discovery_rank` at
--     reporter_no_response_penalty (1), each lapsing workload_report_penalty_days (90) after p_now and
--     refreshing its subject's Standing (projects.fn_charge_workload_penalty). Both are told
--     (`workload_report.lapsed`).
-- Since PM-WP5a a settlement closes its report at once (projects.fn_close_settled_report), so the
-- `acknowledged` branch above only meets a report left open before that trigger, and a second open
-- report on one ticket is refused by uq_workload_reports_open (W10).
-- A report that changed under the lock is left alone with a WARNING and an ops.log_entries row
-- (`changed_under_lock`); one whose close fails is rolled back alone and logged (`resolve_failed`), and
-- the run goes on. Every argument has a default (the job calls it bare); p_now is injectable for
-- probes. Returns how many reports it closed, either way; a second run returns 0. Job
-- `projects-resolve-workload-reports` (00005060).
CREATE OR REPLACE FUNCTION projects.fn_resolve_expired_workload_reports(
    p_now timestamptz DEFAULT pg_catalog.now(),
    p_limit integer DEFAULT 200
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r record;
    v_ticket record;
    v_report record;
    v_locked boolean;
    v_count integer := 0;
    v_subject_type text;
    v_subject_id uuid;
    v_state text;
    v_message text;
BEGIN
    FOR r IN
        SELECT wr.id AS report_id, wr.ticket_id, wr.reporter_user_id, t.project_id,
               COALESCE(p.client_user_id, p.owner_user_id) AS owner_user_id, p.client_business_id
          FROM projects.ticket_workload_reports wr
          JOIN projects.tickets t ON t.id = wr.ticket_id
          JOIN projects.projects p ON p.id = t.project_id
         WHERE wr.status = 'open'::projects.workload_report_status
           AND wr.hidden_until IS NOT NULL
           AND wr.hidden_until <= p_now
         ORDER BY wr.hidden_until, wr.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF t SKIP LOCKED
    LOOP
        BEGIN
            SELECT wr.status, wr.hidden_until INTO v_report
              FROM projects.ticket_workload_reports wr
             WHERE wr.id = r.report_id
               FOR UPDATE SKIP LOCKED;
            v_locked := FOUND;
            IF NOT v_locked
               OR v_report.status IS DISTINCT FROM 'open'::projects.workload_report_status
               OR v_report.hidden_until IS NULL
               OR v_report.hidden_until > p_now THEN
                PERFORM ops.fn_log_scheduler_event(
                    'projects-resolve-workload-reports', 'changed_under_lock', 'warn',
                    pg_catalog.format('workload report %s was %s under the sweep''s lock; it was left as it is',
                           r.report_id,
                           CASE WHEN NOT v_locked THEN 'held by another transaction'
                                ELSE 'no longer a lapsed open report' END),
                    pg_catalog.jsonb_build_object('report_id', r.report_id, 'ticket_id', r.ticket_id,
                                       'status', v_report.status, 'hidden_until', v_report.hidden_until)
                );
                CONTINUE;
            END IF;

            SELECT t.status, t.workload_report_id INTO v_ticket
              FROM projects.tickets t WHERE t.id = r.ticket_id;

            IF v_ticket.status IS DISTINCT FROM 'reported_hidden'::public.ticket_status
               OR v_ticket.workload_report_id IS DISTINCT FROM r.report_id THEN
                UPDATE projects.ticket_workload_reports
                   SET status = 'acknowledged'::projects.workload_report_status, resolved_at = p_now
                 WHERE id = r.report_id;
            ELSE
                UPDATE projects.ticket_workload_reports
                   SET status = 'expired_penalized'::projects.workload_report_status, resolved_at = p_now
                 WHERE id = r.report_id;

                PERFORM projects.fn_resume_reported_ticket(r.ticket_id, r.report_id);

                IF r.client_business_id IS NOT NULL THEN
                    v_subject_type := 'business'; v_subject_id := r.client_business_id;
                ELSE
                    v_subject_type := 'user'; v_subject_id := r.owner_user_id;
                END IF;

                PERFORM projects.fn_charge_workload_penalty(
                    v_subject_type, v_subject_id, 'trust_score', r.report_id, 'client_no_adjust_penalty',
                    'Client failed to adjust workload intensity within the required window.', p_now);
                -- The reporter's lapse reaches the Reliability Index (PRODUCT_SPEC §Dispute Mechanism
                -- step 3), so it is trust_score (Decision #629); a bad-faith flag stays discovery_rank.
                PERFORM projects.fn_charge_workload_penalty(
                    projects.fn_workload_reporter_subject(r.reporter_user_id), r.reporter_user_id,
                    'trust_score', r.report_id, 'reporter_no_response_penalty',
                    'A workload-intensity report lapsed without the client''s answer.', p_now);
                PERFORM projects.fn_notify_workload_report(r.report_id, 'lapsed');
            END IF;

            v_count := v_count + 1;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                'projects-resolve-workload-reports', 'resolve_failed', 'error',
                pg_catalog.format('workload report %s could not be closed: %s (%s)', r.report_id, v_message, v_state),
                pg_catalog.jsonb_build_object('report_id', r.report_id, 'ticket_id', r.ticket_id,
                                   'project_id', r.project_id, 'sqlstate', v_state)
            );
        END;
    END LOOP;

    RETURN v_count;
END;
$$;

-- #endregion

-- #region 3. Denormalized workload counter (keeps search ranking + gauge defaults fresh)
-- org.freelancer_profiles.current_workload_intensity is the running counter the discovery ranking's
-- workload term reads through search.profiles_index (ranking.ts). Recompute it from the live sum of a freelancer's active-ticket
-- W_i whenever their assignment, status, or a ticket's intensity changes. Rounds to the integer
-- counter column; the authoritative (numeric) figure for caps/gauges comes from the RPCs below.
-- The same change re-sums the search row of every team either holder is an active member of
-- (search.fn_refresh_team_workload, 00001400); org.teams carries no counter of its own (#233 (a)).
CREATE OR REPLACE FUNCTION projects.fn_sync_workload_intensity()
RETURNS TRIGGER AS $$
DECLARE
    v_old uuid := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN OLD.current_assignee_id END;
    v_new uuid := CASE WHEN TG_OP IN ('UPDATE', 'INSERT') THEN NEW.current_assignee_id END;
BEGIN
    IF v_old IS NOT NULL THEN
        UPDATE org.freelancer_profiles fp
        SET current_workload_intensity = COALESCE((
            SELECT ROUND(SUM(t.workload_intensity))
            FROM projects.tickets t
            WHERE t.current_assignee_id = v_old
              AND projects.fn_is_held_status(t.status)
        ), 0)
        WHERE fp.user_id = v_old;
    END IF;

    IF v_new IS NOT NULL AND v_new IS DISTINCT FROM v_old THEN
        UPDATE org.freelancer_profiles fp
        SET current_workload_intensity = COALESCE((
            SELECT ROUND(SUM(t.workload_intensity))
            FROM projects.tickets t
            WHERE t.current_assignee_id = v_new
              AND projects.fn_is_held_status(t.status)
        ), 0)
        WHERE fp.user_id = v_new;
    END IF;

    -- A team's search row carries its active members' live W_i (Decision #235): re-sum every team
    -- either holder actively sits on.
    PERFORM search.fn_refresh_team_workload(ARRAY(
        SELECT tm.team_id FROM org.team_members tm
         WHERE tm.user_id IN (v_old, v_new) AND tm.status = 'active'
    ));

    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, org;

-- #endregion

-- #region 4. Concurrency-cap validation (spec §3) & gauge read-model
-- projects.fn_ticket_capacity_verdict(p_ticket_id, p_user_id) -> jsonb: the cap arithmetic itself (both
-- W_i caps, the sums over what the user holds, the refusal sentence), read under the caller's snapshot
-- and locking nothing; NULL for an unknown ticket. check_ticket_capacity, the claim's VOLATILE check,
-- takes its locks and then asks it; projects.get_claimable_ticket_ids, the board's STABLE read (O·WP6),
-- asks it without them. One computation, so the Claim the board offers and the refusal the claim raises
-- cannot drift. Answers for any user, so internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_capacity_verdict(p_ticket_id uuid, p_user_id uuid)
RETURNS jsonb AS $$
DECLARE
    v_ticket_wi      numeric(6,2);
    v_stage_id       uuid;
    v_default_global numeric(6,2);
    v_cap_global     numeric(6,2);
    v_cap_stage      numeric(6,2);
    v_cur_global     numeric(6,2);
    v_cur_stage      numeric(6,2) := 0;
    v_proj_global    numeric(6,2);
    v_proj_stage     numeric(6,2) := 0;
    v_allowed        boolean := true;
    v_scope          text := NULL;
    v_reason         text := NULL;
BEGIN
    SELECT t.workload_intensity, t.current_stage_id INTO v_ticket_wi, v_stage_id
    FROM projects.tickets t WHERE t.id = p_ticket_id;
    IF v_ticket_wi IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT (pp.value #>> '{}')::numeric INTO v_default_global
    FROM security.platform_params pp WHERE pp.key = 'global_workload_cap_default';
    v_default_global := COALESCE(v_default_global, 10.00);

    SELECT COALESCE(fp.max_workload_intensity, v_default_global) INTO v_cap_global
    FROM org.freelancer_profiles fp WHERE fp.user_id = p_user_id;
    v_cap_global := COALESCE(v_cap_global, v_default_global);

    SELECT COALESCE(SUM(t.workload_intensity), 0) INTO v_cur_global
    FROM projects.tickets t
    WHERE t.current_assignee_id = p_user_id
      AND t.id <> p_ticket_id
      AND projects.fn_is_held_status(t.status);
    v_proj_global := v_cur_global + v_ticket_wi;

    IF v_stage_id IS NOT NULL THEN
        SELECT s.max_concurrent_intensity INTO v_cap_stage
        FROM projects.project_stages s WHERE s.id = v_stage_id;

        SELECT COALESCE(SUM(t.workload_intensity), 0) INTO v_cur_stage
        FROM projects.tickets t
        WHERE t.current_assignee_id = p_user_id
          AND t.current_stage_id = v_stage_id
          AND t.id <> p_ticket_id
          AND projects.fn_is_held_status(t.status);
        v_proj_stage := v_cur_stage + v_ticket_wi;
    END IF;

    IF v_proj_global > v_cap_global THEN
        v_allowed := false; v_scope := 'global';
        v_reason := pg_catalog.format(
            'Claiming this ticket (intensity %s) would put your global workload at %s, over your cap of %s. Submit current work before taking on more.',
            pg_catalog.trim_scale(v_ticket_wi), pg_catalog.trim_scale(v_proj_global), pg_catalog.trim_scale(v_cap_global));
    ELSIF v_cap_stage IS NOT NULL AND v_proj_stage > v_cap_stage THEN
        v_allowed := false; v_scope := 'stage';
        v_reason := pg_catalog.format(
            'Claiming this ticket (intensity %s) would put your workload in this stage at %s, over the stage cap of %s.',
            pg_catalog.trim_scale(v_ticket_wi), pg_catalog.trim_scale(v_proj_stage), pg_catalog.trim_scale(v_cap_stage));
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'allowed', v_allowed,
        'scope', v_scope,
        'reason', v_reason,
        'ticket_intensity', v_ticket_wi,
        'global_current', v_cur_global,
        'global_projected', v_proj_global,
        'global_cap', v_cap_global,
        'stage_current', v_cur_stage,
        'stage_projected', v_proj_stage,
        'stage_cap', v_cap_stage
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '';

-- projects.check_ticket_capacity(p_ticket_id, p_user_id) -> jsonb verdict.
-- Excludes the ticket itself from the "current" sums so re-checking an already-held ticket is a
-- no-op rather than double-counting. Enforced by fn_assign_ticket_core on every claim/assignment.
--
-- "Held" is claimed · in_progress · in_review · reported_hidden (audit X4, DL W7), named once by
-- projects.fn_is_held_status (00001110, O·WP5b). A suspended ticket is still the reporter's — payee,
-- escrow and all — so leaving it out let a freelancer free their own capacity by filing a report and
-- claim more during the window (PRODUCT_SPEC: W_i is a sum over the tickets HELD). Every W_i sum in
-- this file (the profile counter, the gauge, the routing load) reads the same predicate; the
-- workspace and team rosters and the team search row use the same four statuses.
--
-- VOLATILE and serialised per user: two claims by one person on different tickets used to read the
-- same unlocked sum and could both pass, together breaking the cap. The per-user transaction lock is
-- taken before anything is summed, and the user's held tickets are then locked, so a second claim
-- waits for the first to commit and its sums (each statement takes a fresh snapshot here) include
-- the ticket the first one took. The lock covers a user who holds nothing yet, which a row lock alone
-- could not.
CREATE OR REPLACE FUNCTION projects.check_ticket_capacity(p_ticket_id uuid, p_user_id uuid)
RETURNS jsonb AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM projects.tickets t
                    WHERE t.id = p_ticket_id AND t.workload_intensity IS NOT NULL) THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('projects.check_ticket_capacity:' || p_user_id::text, 0));
    PERFORM 1 FROM projects.tickets t
    WHERE t.current_assignee_id = p_user_id
      AND t.id <> p_ticket_id
      AND projects.fn_is_held_status(t.status)
    FOR UPDATE;

    -- A new statement, so a fresh snapshot: the verdict's sums see every claim that committed while
    -- this one waited on the locks above.
    RETURN projects.fn_ticket_capacity_verdict(p_ticket_id, p_user_id);
END;
$$ LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '';

-- projects.get_workload_capacity(p_user_id, p_project_id) -> jsonb for the Workload Capacity Gauge.
-- Returns the live global figure (and a project-scoped figure when a project is supplied). NULL user
-- (e.g. an unauthenticated gauge) returns NULL rather than erroring.
CREATE OR REPLACE FUNCTION projects.get_workload_capacity(
    p_user_id uuid DEFAULT auth.uid(),
    p_project_id uuid DEFAULT NULL
)
RETURNS jsonb AS $$
DECLARE
    v_default_global numeric(6,2);
    v_cap            numeric(6,2);
    v_cur            numeric(6,2);
    v_cur_project    numeric(6,2);
    v_ticket_count   integer;
BEGIN
    IF p_user_id IS NULL THEN RETURN NULL; END IF;

    SELECT (value #>> '{}')::numeric INTO v_default_global
    FROM security.platform_params WHERE key = 'global_workload_cap_default';
    v_default_global := COALESCE(v_default_global, 10.00);

    SELECT COALESCE(max_workload_intensity, v_default_global) INTO v_cap
    FROM org.freelancer_profiles WHERE user_id = p_user_id;
    v_cap := COALESCE(v_cap, v_default_global);

    SELECT COALESCE(SUM(workload_intensity), 0), COUNT(*)
    INTO v_cur, v_ticket_count
    FROM projects.tickets
    WHERE current_assignee_id = p_user_id
      AND projects.fn_is_held_status(status);

    IF p_project_id IS NOT NULL THEN
        SELECT COALESCE(SUM(workload_intensity), 0) INTO v_cur_project
        FROM projects.tickets
        WHERE current_assignee_id = p_user_id
          AND project_id = p_project_id
          AND projects.fn_is_held_status(status);
    END IF;

    RETURN jsonb_build_object(
        'user_id', p_user_id,
        'current', v_cur,
        'cap', v_cap,
        'ratio', CASE WHEN v_cap > 0 THEN round(v_cur / v_cap, 4) ELSE NULL END,
        'ticket_count', v_ticket_count,
        'project_current', v_cur_project
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, projects, org, security, auth;

-- projects.get_my_workload_capacity() -> jsonb: the caller's own gauge figures (PROJECTS ST4). The one
-- client door to the reader above, which answers for any user it is handed and so stays ungranted:
-- this one takes no argument and passes auth.uid(), so it can never answer about anyone else. It adds
-- `stages`, the caller's held W_i per stage, so Claim can say before the click that a stage's hard cap
-- (which the board already shows) would be passed. Signed out it answers NULL.
CREATE OR REPLACE FUNCTION projects.get_my_workload_capacity()
RETURNS jsonb AS $$
    SELECT projects.get_workload_capacity(auth.uid(), NULL)
        || pg_catalog.jsonb_build_object('stages', COALESCE((
            SELECT pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object('stage_id', s.stage_id, 'current', s.current)
                ORDER BY s.stage_id)
            FROM (
                SELECT t.current_stage_id AS stage_id, pg_catalog.sum(t.workload_intensity) AS current
                FROM projects.tickets t
                WHERE t.current_assignee_id = auth.uid()
                  AND t.current_stage_id IS NOT NULL
                  AND projects.fn_is_held_status(t.status)
                GROUP BY t.current_stage_id
            ) s
        ), '[]'::jsonb));
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

-- projects.get_claimable_ticket_ids(p_project_id) -> uuid[]: the tickets on this project the caller may
-- claim now (O·WP6, audit L-06; Decision #338 P5 (e), Q14 option B). The board stamps it on each card as
-- `claimable`, so the Claim it offers and the Overview's tickets to claim are the door's answer, never a
-- client re-check. It asks claim_ticket's own predicates: project access, the routing (an open pull, or
-- a manual stage's pin to the caller, Decision #547), a live seat on the ticket's stage
-- (fn_holds_live_seat), no live dispute (#549) and no Fair Exit window still settling (#594); with
-- fn_assert_ticket_assignable's Ready (`todo`, the claim pool PRODUCT_SPEC §The Claim-and-Commit
-- Protocol names; Decision #744), unclaimed and described, the stage open (#608, the gate trigger's
-- own predicate), and both caps through check_ticket_capacity's own verdict
-- (projects.fn_ticket_capacity_verdict). The person-wide gates the door
-- words itself (age #190, payout readiness #196, the hold #165, the IP Transfer Deed) are not asked, so
-- a claim they refuse is still offered and refused with its own reason. A personal project is its
-- owner's alone. STABLE and lock-free, since PostgREST runs it read-only: the claim asks everything
-- again under its locks. Signed out, or with no access, it answers '{}'. plpgsql, not sql: the dispute
-- and Fair Exit predicates are defined in later files (00001260, 00001150); a sql body is checked when
-- it is created.
CREATE OR REPLACE FUNCTION projects.get_claimable_ticket_ids(p_project_id uuid)
RETURNS uuid[] AS $$
BEGIN
    RETURN (WITH candidates AS MATERIALIZED (
        SELECT t.id
          FROM projects.tickets t
          JOIN projects.project_stages s ON s.id = t.current_stage_id
         WHERE t.project_id = p_project_id
           AND auth.uid() IS NOT NULL
           AND projects.has_project_access(p_project_id)
           AND NOT projects.fn_is_personal_project(p_project_id)
           AND t.status = 'todo'::public.ticket_status
           AND t.current_assignee_id IS NULL
           AND t.description IS NOT NULL AND t.description <> '{}'::jsonb
           AND (COALESCE(s.assignment_mode, 'open_pull'::projects.assignment_routing_mode)
                    = 'open_pull'::projects.assignment_routing_mode
                OR (s.assignment_mode = 'manual'::projects.assignment_routing_mode
                    AND t.pinned_assignee_id = auth.uid()))
           AND projects.fn_holds_live_seat(t.current_stage_id, auth.uid())
           AND projects.fn_stage_is_open(t.current_stage_id)
           AND NOT finance.fn_ticket_has_live_dispute(t.id)
           AND NOT projects.fn_ticket_has_live_fair_exit_window(t.id)
    )
    SELECT COALESCE(pg_catalog.array_agg(c.id ORDER BY c.id), '{}'::uuid[])
      FROM candidates c
     WHERE COALESCE((projects.fn_ticket_capacity_verdict(c.id, auth.uid()) ->> 'allowed')::boolean, false));
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '';

-- #endregion

-- #region 5. Shared assignment core (capacity-enforcing) + reworked self-claim
-- A lock trigger fired and the hold was refused (Decision #165): the ticket becomes Needs funding and
-- the client side is told what to fund. `p_detail` is fn_hold_ticket_escrow's PF402 DETAIL. Only an
-- unfunded ticket moves; one that is held, released or refunded keeps its state. A ticket ENTERING
-- Needs funding on a business project is handed to its auto-funding (finance.fn_auto_fund_on_needs_
-- funding — PRODUCT_SPEC §Escrow, Wallets & Finance #4), and the notice says what that did.
CREATE OR REPLACE FUNCTION projects.fn_mark_needs_funding(p_ticket_id uuid, p_detail jsonb)
RETURNS void AS $$
DECLARE
    v record;
    v_entered boolean := false;
    v_auto text;
BEGIN
    UPDATE projects.tickets t
    SET payment_status = 'needs_funding'::payment_status
    WHERE t.id = p_ticket_id
      AND t.payment_status IN ('unpaid'::payment_status, 'partially_released'::payment_status)
    RETURNING true INTO v_entered;
    IF v_entered THEN
        v_auto := finance.fn_auto_fund_on_needs_funding(p_ticket_id);
    END IF;

    SELECT t.title, t.slug AS ticket_slug, p.id AS project_id, p.slug AS project_slug,
           COALESCE(p.client_user_id, p.owner_user_id) AS owner_user_id
    INTO v
    FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
    WHERE t.id = p_ticket_id;

    PERFORM comms.fn_notify(
        v.owner_user_id, 'escrow.needs_funding', 'Needs funding',
        format('"%s" can''t start until its escrow is held.', v.title) || CASE v_auto
            WHEN 'basketed' THEN ' It''s in the business basket, ready to pay.'
            WHEN 'queued' THEN ' It will be funded from the business wallet as soon as the wallet covers it.'
            ELSE '' END,
        'projects.tickets', p_ticket_id, COALESCE(p_detail, '{}'::jsonb),
        auth.uid(), 'project', v.project_id, NULL,
        '/projects/' || v.project_slug || '/board?tkv=' || v.ticket_slug
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, comms, auth;

-- Can this ticket be given to this person without seating an unpayable payee (Decision #196)? The
-- escrow's payee is the person unless a team holds the ticket's stage (the escrow hold's own rule), and
-- a team was cleared when it was seated, so a member's claim on its stage is not re-checked.
CREATE OR REPLACE FUNCTION projects.fn_ticket_assignee_payout_ready(p_ticket_id uuid, p_assignee_id uuid)
RETURNS boolean AS $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM projects.tickets t
          JOIN projects.stage_assignments sa ON sa.project_stage_id = t.current_stage_id
         WHERE t.id = p_ticket_id
           AND sa.assignee_type = 'team' AND sa.status = 'accepted' AND sa.team_id IS NOT NULL
    ) THEN
        RETURN true;
    END IF;
    RETURN finance.fn_freelancer_payout_ready(p_assignee_id);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, projects, finance, auth;

-- Can this ticket be handed to this person right now? Locks the ticket row and refuses what every
-- route to work refuses: a ticket already held, one not Ready, one with no description
-- (the purchasing gate), and — off a personal project — a minor (Decision #190) or an unpayable payee
-- (Decision #196). The binding claim (fn_assign_ticket_core) and the pin (assign_ticket_manual, which
-- reserves and holds nothing) both ask it, so a client is never told a pin landed that the freelancer
-- could not then accept. Capacity is each caller's, because each words its own refusal.
CREATE OR REPLACE FUNCTION projects.fn_assert_ticket_assignable(p_ticket_id uuid, p_assignee_id uuid)
RETURNS void AS $$
DECLARE
    v_t record;
BEGIN
    SELECT t.description, t.current_assignee_id, t.status, t.project_id INTO v_t
      FROM projects.tickets t WHERE t.id = p_ticket_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket % not found.', p_ticket_id; END IF;
    IF v_t.current_assignee_id IS NOT NULL THEN RAISE EXCEPTION 'Ticket has already been claimed.'; END IF;
    -- Only Ready work is handed out: Ready is the stage's backlog (PRODUCT_SPEC §The Claim-and-Commit
    -- Protocol; Decision #744). New is not: a removal or a claim that lapsed unfunded returns a
    -- ticket there, and funding it moves it on to Ready. Delivered, settled, cancelled or suspended
    -- work is not either, and neither is an unclaimed ticket the client already moved into work.
    IF v_t.status IS DISTINCT FROM 'todo'::public.ticket_status THEN
        RAISE EXCEPTION 'This ticket is not open to claim.' USING ERRCODE = 'check_violation';
    END IF;
    IF v_t.description IS NULL OR v_t.description = '{}'::jsonb THEN
        RAISE EXCEPTION 'A comprehensive description is required before a ticket can be claimed/funded.';
    END IF;
    -- Whoever routes the work, the person given it must be 18 or over (Decision #190) — unless the
    -- ticket is on a personal project, which only its owner ever holds (Decision #192).
    IF NOT projects.fn_is_personal_project(v_t.project_id) THEN
        PERFORM org.fn_assert_adult(p_assignee_id);
        -- ...and payable, unless a team holds the stage (Decision #196).
        IF NOT projects.fn_ticket_assignee_payout_ready(p_ticket_id, p_assignee_id) THEN
            PERFORM finance.fn_assert_payout_ready('freelancer', p_assignee_id);
        END IF;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Every path that attaches a freelancer to a ticket funnels through fn_assign_ticket_core: it locks
-- the row and re-validates the claim preconditions (fn_assert_ticket_assignable), enforces the
-- concurrency caps, stamps the claim and holds escrow. Routing RPCs that have already chosen a
-- capacity-cleared assignee pass p_enforce_capacity = false to avoid a redundant second check. A
-- claim consumes the ticket's pin (Decision #547): it is the pinned freelancer's acceptance, or the
-- pin no longer applies.
-- No hold, no work (#165): when trg_ticket_escrow_sync refuses the hold (PF402) the assignment is
-- rolled back, the ticket is recorded as Needs funding (fn_mark_needs_funding) and NULL is returned —
-- the claim did not happen, and a pin stays for the next try. A refusal cannot both be recorded and
-- raised in one transaction, so a NULL here is the refusal; on success the held escrow's id is
-- returned.
CREATE OR REPLACE FUNCTION projects.fn_assign_ticket_core(
    p_ticket_id uuid,
    p_assignee_id uuid,
    p_enforce_capacity boolean DEFAULT true
)
RETURNS uuid AS $$
DECLARE
    v_verdict  jsonb;
    v_detail   text;
BEGIN
    PERFORM projects.fn_assert_ticket_assignable(p_ticket_id, p_assignee_id);

    IF p_enforce_capacity THEN
        v_verdict := projects.check_ticket_capacity(p_ticket_id, p_assignee_id);
        IF NOT (v_verdict->>'allowed')::boolean THEN
            RAISE EXCEPTION '%', v_verdict->>'reason' USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    BEGIN
        UPDATE projects.tickets
        SET current_assignee_id = p_assignee_id,
            pinned_assignee_id = NULL,
            claimed_at = now(),
            status = 'claimed'::public.ticket_status,
            updated_at = now()
        WHERE id = p_ticket_id;
    EXCEPTION WHEN SQLSTATE 'PF402' THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        PERFORM projects.fn_mark_needs_funding(p_ticket_id, NULLIF(v_detail, '')::jsonb);
        RETURN NULL;
    END;

    -- The claim's own trigger made the hold; return it.
    RETURN (SELECT e.id FROM finance.escrows e
             WHERE e.ticket_id = p_ticket_id AND e.status = 'held'
             ORDER BY e.created_at DESC LIMIT 1);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- #endregion

-- #region 6. Assignment routing RPCs (spec §4)

-- Review authority (with `hire` on a business project) sets how a stage distributes work: Open Pull
-- or Manual. Round Robin and Parallel Stream are Planned (Decision #338, ruling P3) and refused with
-- feature_not_supported until they are built. Leaving Manual clears the stage's pins (Decision #547):
-- an open pull lets every seat holder claim, so a pin would only mislead.
CREATE OR REPLACE FUNCTION projects.set_stage_assignment_mode(p_stage_id uuid, p_mode text)
RETURNS void AS $$
DECLARE
    v_project uuid;
BEGIN
    SELECT s.project_id INTO v_project FROM projects.project_stages s WHERE s.id = p_stage_id;
    IF v_project IS NULL THEN RAISE EXCEPTION 'Stage % not found.', p_stage_id; END IF;
    IF NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'Only the project owner may configure assignment routing.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire');
    IF p_mode IN ('round_robin', 'parallel_stream') THEN
        RAISE EXCEPTION '% routing is planned and not available yet; choose open pull or manual.',
            initcap(replace(p_mode, '_', ' '))
            USING ERRCODE = 'feature_not_supported';
    END IF;

    UPDATE projects.project_stages
    SET assignment_mode = p_mode::projects.assignment_routing_mode
    WHERE id = p_stage_id;

    IF p_mode <> 'manual' THEN
        UPDATE projects.tickets SET pinned_assignee_id = NULL
         WHERE current_stage_id = p_stage_id AND pinned_assignee_id IS NOT NULL;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Manual mode (Decision #547, option B): review authority pins an open ticket on a manual stage to a
-- holder of a live seat on that stage — the roster rule the self-claim meets (audit X8 / P0 4), so a
-- pin never names someone never hired there. The pin reserves the ticket and binds nothing: no
-- escrow, no claim clock, no W_i. The freelancer accepts with their own claim (projects.claim_ticket
-- lets the pinned person through a manual stage's routing check), which asks the IP Transfer Deed,
-- re-checks capacity and holds the escrow exactly as a self-claim does, or declines
-- (projects.decline_ticket_pin). Capacity is checked here too, so the client hears it before the
-- freelancer does. Pinning an already-pinned ticket moves the pin. They are told (`ticket.assigned`).
-- A personal project has no roster: only its owner works it.
CREATE OR REPLACE FUNCTION projects.assign_ticket_manual(p_ticket_id uuid, p_assignee_id uuid)
RETURNS void AS $$
DECLARE
    v_t       record;
    v_verdict jsonb;
BEGIN
    SELECT t.project_id, t.current_stage_id, t.title, t.slug AS ticket_slug, p.slug AS project_slug, s.assignment_mode
      INTO v_t
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
      LEFT JOIN projects.project_stages s ON s.id = t.current_stage_id
     WHERE t.id = p_ticket_id;
    IF v_t.project_id IS NULL THEN RAISE EXCEPTION 'Ticket % not found.', p_ticket_id; END IF;
    IF NOT projects.can_review_project(v_t.project_id) THEN
        RAISE EXCEPTION 'Only the project owner may pin an assignee.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_t.project_id, 'hire');

    IF v_t.assignment_mode IS DISTINCT FROM 'manual'::projects.assignment_routing_mode THEN
        RAISE EXCEPTION 'Only a ticket on a stage set to manual assignment can be assigned to someone.'
            USING ERRCODE = 'check_violation';
    END IF;
    IF NOT projects.fn_is_personal_project(v_t.project_id)
        AND NOT projects.fn_holds_live_seat(v_t.current_stage_id, p_assignee_id) THEN
        RAISE EXCEPTION 'That person is not hired on this ticket''s stage, so it cannot be assigned to them.'
            USING ERRCODE = 'check_violation';
    END IF;

    PERFORM projects.fn_assert_ticket_assignable(p_ticket_id, p_assignee_id);
    v_verdict := projects.check_ticket_capacity(p_ticket_id, p_assignee_id);
    IF NOT (v_verdict->>'allowed')::boolean THEN
        RAISE EXCEPTION 'This ticket (intensity %) would put them at % against their % cap of %, so it cannot be assigned to them.',
            trim_scale((v_verdict->>'ticket_intensity')::numeric),
            trim_scale((CASE v_verdict->>'scope' WHEN 'stage' THEN v_verdict->>'stage_projected'
                                                 ELSE v_verdict->>'global_projected' END)::numeric),
            CASE v_verdict->>'scope' WHEN 'stage' THEN 'stage' ELSE 'global' END,
            trim_scale((CASE v_verdict->>'scope' WHEN 'stage' THEN v_verdict->>'stage_cap'
                                                 ELSE v_verdict->>'global_cap' END)::numeric)
            USING ERRCODE = 'check_violation';
    END IF;

    UPDATE projects.tickets SET pinned_assignee_id = p_assignee_id WHERE id = p_ticket_id;

    PERFORM comms.fn_notify(
        p_assignee_id, 'ticket.assigned', 'A ticket was assigned to you',
        format('The client assigned "%s" to you. Accept or decline it on the board, where it appears once its money is held.', v_t.title),
        'projects.tickets', p_ticket_id, '{}'::jsonb,
        auth.uid(), 'project', v_t.project_id, NULL,
        '/projects/' || v_t.project_slug || '/board?tkv=' || v_t.ticket_slug
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- The pinned freelancer declines a pin (Decision #547). Nothing was held, so nothing moves: the pin
-- clears, the ticket stays where it is for the client to pin again, and the client is told
-- (`ticket.pin_declined`). Only the person pinned may decline.
CREATE OR REPLACE FUNCTION projects.decline_ticket_pin(p_ticket_id uuid)
RETURNS void AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_t     record;
BEGIN
    SELECT t.pinned_assignee_id, t.project_id, t.title, t.slug AS ticket_slug, p.slug AS project_slug,
           COALESCE(p.client_user_id, p.owner_user_id) AS client_person
      INTO v_t
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id
       FOR UPDATE OF t;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found'; END IF;
    IF v_actor IS NULL OR v_t.pinned_assignee_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'Only the freelancer this ticket is assigned to can decline it.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    UPDATE projects.tickets SET pinned_assignee_id = NULL WHERE id = p_ticket_id;

    IF v_t.client_person IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v_t.client_person, 'ticket.pin_declined', 'An assignment was declined',
            format('"%s" was declined by the freelancer you assigned it to. Assign it to someone else.', v_t.title),
            'projects.tickets', p_ticket_id, '{}'::jsonb,
            v_actor, 'project', v_t.project_id, NULL,
            '/projects/' || v_t.project_slug || '/board?tkv=' || v_t.ticket_slug
        );
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Round-robin: assign the next ready ticket in the stage to the eligible rostered freelancer with
-- the lowest current global W_i who still has capacity (spec §4). One ticket per call keeps the
-- routing deterministic and testable. Returns a jsonb result describing what happened.
CREATE OR REPLACE FUNCTION projects.auto_assign_round_robin(p_stage_id uuid)
RETURNS jsonb AS $$
DECLARE
    v_project  uuid;
    v_ticket   uuid;
    v_assignee uuid;
    m          record;
BEGIN
    SELECT project_id INTO v_project FROM projects.project_stages WHERE id = p_stage_id;
    IF v_project IS NULL THEN RAISE EXCEPTION 'Stage % not found.', p_stage_id; END IF;
    IF NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'Only the project owner may trigger auto-assignment.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire');

    SELECT id INTO v_ticket
    FROM projects.tickets
    WHERE current_stage_id = p_stage_id
      AND current_assignee_id IS NULL
      AND status = 'todo'::ticket_status
      AND description IS DISTINCT FROM '{}'::jsonb
    -- Needs-funding tickets last, so one the client hasn't funded doesn't stall the queue behind it.
    ORDER BY (payment_status = 'needs_funding'::payment_status), COALESCE(sort_order, 2147483647), created_at
    LIMIT 1;

    IF v_ticket IS NULL THEN
        RETURN jsonb_build_object('assigned', false, 'reason', 'No ready tickets to assign in this stage.');
    END IF;

    FOR m IN
        SELECT r.profile_id AS uid, load.wi
        FROM projects.get_project_roster(v_project) r
        JOIN LATERAL (
            SELECT COALESCE(SUM(t.workload_intensity), 0) AS wi
            FROM projects.tickets t
            WHERE t.current_assignee_id = r.profile_id
              AND projects.fn_is_held_status(t.status)
        ) load ON true
        ORDER BY load.wi ASC, r.profile_id
    LOOP
        IF projects.fn_ticket_assignee_payout_ready(v_ticket, m.uid)
           AND (projects.check_ticket_capacity(v_ticket, m.uid)->>'allowed')::boolean THEN
            v_assignee := m.uid;
            EXIT;
        END IF;
    END LOOP;

    IF v_assignee IS NULL THEN
        RETURN jsonb_build_object('assigned', false, 'reason', 'No payout-ready roster member has capacity for the next ticket.');
    END IF;

    IF projects.fn_assign_ticket_core(v_ticket, v_assignee, false) IS NULL THEN
        RETURN jsonb_build_object('assigned', false, 'ticket_id', v_ticket, 'needs_funding', true,
            'reason', 'The next ticket needs funding before anyone can start it.');
    END IF;
    RETURN jsonb_build_object('assigned', true, 'ticket_id', v_ticket, 'assignee_id', v_assignee);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, security, auth;

-- Parallel-stream (one-offs, spec §4): fan every ready ticket in the stage out across the roster so
-- multiple contributors execute concurrently. Each ticket goes to the currently lowest-loaded member
-- with capacity; tickets nobody can take are left in the pool. Returns the count assigned.
CREATE OR REPLACE FUNCTION projects.assign_parallel_stream(p_stage_id uuid)
RETURNS integer AS $$
DECLARE
    v_project uuid;
    v_count   integer := 0;
    t         record;
    m         record;
BEGIN
    SELECT project_id INTO v_project FROM projects.project_stages WHERE id = p_stage_id;
    IF v_project IS NULL THEN RAISE EXCEPTION 'Stage % not found.', p_stage_id; END IF;
    IF NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'Only the project owner may open a parallel stream.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire');

    FOR t IN
        SELECT id FROM projects.tickets
        WHERE current_stage_id = p_stage_id
          AND current_assignee_id IS NULL
          AND status = 'todo'::ticket_status
          AND description IS DISTINCT FROM '{}'::jsonb
        ORDER BY COALESCE(sort_order, 2147483647), created_at
    LOOP
        FOR m IN
            SELECT r.profile_id AS uid
            FROM projects.get_project_roster(v_project) r
            JOIN LATERAL (
                SELECT COALESCE(SUM(tk.workload_intensity), 0) AS wi
                FROM projects.tickets tk
                WHERE tk.current_assignee_id = r.profile_id
                  AND projects.fn_is_held_status(tk.status)
            ) load ON true
            ORDER BY load.wi ASC, r.profile_id
        LOOP
            IF projects.fn_ticket_assignee_payout_ready(t.id, m.uid)
               AND (projects.check_ticket_capacity(t.id, m.uid)->>'allowed')::boolean THEN
                -- A refused hold leaves the ticket in the pool as Needs funding; no other member fixes that.
                IF projects.fn_assign_ticket_core(t.id, m.uid, false) IS NOT NULL THEN
                    v_count := v_count + 1;
                END IF;
                EXIT;
            END IF;
        END LOOP;
    END LOOP;

    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, security, auth;

-- #endregion

-- #region 7. Claim-TTL auto-release sweep ("Ticket Parking", spec §1)
-- A claim still only `claimed` after `claim_ttl_minutes` (default 1440) was parked: it earned nothing,
-- and the ticket goes back to the pool (Decision #516, PM-WP1). Candidates are locked FOR UPDATE SKIP
-- LOCKED, oldest claim first, at most p_limit: a ticket another transaction holds (its assignee is
-- starting it, a claim or a second sweep) is skipped rather than waited on, and Postgres re-checks
-- `status = 'claimed'` on every row it locks, so a ticket started first is never touched (DL S2). The
-- ticket's escrow decides what the release does:
--   • held AT the claim (the claim's own hold, created in the claim's transaction, so created_at =
--     claimed_at): REFUNDED to the payer in full, with every stage prepaid beyond it (Decision #430),
--     and the ticket goes back to New, unpaid. The client is told (`escrow.refunded`).
--   • PREPAID (held before the claim, so created_at < claimed_at; Decision #428): RE-ARMED. It is
--     unbound again (payee NULL) on a fresh prepaid clock from p_now (finance.fn_prepaid_escrow_ttl_hours),
--     its reservations stay reserved, and the ticket goes back to Ready (`todo`), still funded, for the
--     next claim; the prepaid sweep refunds it if nobody claims it. The client is told
--     (`ticket.claim_expired`).
-- The escrow is settled BEFORE the assignee is cleared: clearing it fires fn_ticket_escrow_sync's
-- removal branch, which releases a still-bound held escrow to the departing assignee and leaves an
-- unbound one alone. The lapsed claimant is told (`ticket.claim_expired`) and one `claim_expired`
-- ticket_history row records whose claim lapsed. A ticket whose release fails is rolled back alone,
-- raises a WARNING and writes an ops.log_entries row (`release_failed`); the run goes on. Every
-- argument has a default (the job calls it bare); p_now is injectable for probes. Returns how many
-- tickets it released; a second run returns 0. Job `projects-release-expired-claims` (00005060).
CREATE OR REPLACE FUNCTION projects.fn_release_expired_claims(
    p_now timestamptz DEFAULT now(),
    p_limit integer DEFAULT 200
)
RETURNS integer AS $$
DECLARE
    v_minutes      integer;
    v_count        integer := 0;
    r              record;
    v_t            record;
    v_escrow       record;
    v_prepaid      boolean;
    v_held_before  bigint;
    v_refunded     bigint;
    v_reservations integer;
    v_ttl_hours    integer;
    v_expires      timestamptz;
    v_new_status   ticket_status;
    v_href         text;
    v_state        text;
    v_message      text;
BEGIN
    SELECT (value #>> '{}')::integer INTO v_minutes
    FROM security.platform_params WHERE key = 'claim_ttl_minutes';
    v_minutes := GREATEST(COALESCE(v_minutes, 1440), 1);

    FOR r IN
        SELECT t.id, t.title, t.slug AS ticket_slug, t.current_stage_id AS stage_id,
               p.id AS project_id, p.slug AS project_slug,
               COALESCE(p.client_user_id, p.owner_user_id) AS client_person
          FROM projects.tickets t
          JOIN projects.projects p ON p.id = t.project_id
         WHERE t.status = 'claimed'::ticket_status
           AND t.claimed_at IS NOT NULL
           AND t.claimed_at < p_now - make_interval(mins => v_minutes)
         ORDER BY t.claimed_at, t.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF t SKIP LOCKED
    LOOP
        BEGIN
            v_ttl_hours := NULL;
            v_expires := NULL;
            SELECT t.status, t.current_assignee_id AS claimant, t.claimed_at INTO v_t
              FROM projects.tickets t WHERE t.id = r.id;
            IF v_t.status IS DISTINCT FROM 'claimed'::ticket_status OR v_t.claimed_at IS NULL
               OR v_t.claimed_at >= p_now - make_interval(mins => v_minutes) THEN
                PERFORM ops.fn_log_scheduler_event(
                    'projects-release-expired-claims', 'changed_under_lock', 'warn',
                    format('ticket %s was no longer a lapsed claim under the sweep''s lock; nothing was released', r.id),
                    jsonb_build_object('ticket_id', r.id, 'status', v_t.status)
                );
                CONTINUE;
            END IF;

            SELECT e.id, e.hold_total_cents, e.currency, e.created_at INTO v_escrow
              FROM finance.escrows e
             WHERE e.ticket_id = r.id AND e.status = 'held' AND e.revision_id IS NULL
               AND e.cohort_membership_id IS NULL
             ORDER BY e.created_at, e.id
             LIMIT 1
               FOR UPDATE;
            v_prepaid := v_escrow.id IS NOT NULL AND v_escrow.created_at < v_t.claimed_at;
            v_href := '/projects/' || r.project_slug || '/board?tkv=' || r.ticket_slug;

            IF v_prepaid THEN
                v_ttl_hours := finance.fn_prepaid_escrow_ttl_hours(r.project_id);
                v_expires := p_now + make_interval(hours => v_ttl_hours);
                UPDATE finance.escrows
                   SET payee_type = NULL, payee_id = NULL, expires_at = v_expires
                 WHERE id = v_escrow.id AND status = 'held';
                v_refunded := 0;
                v_reservations := 0;
                v_new_status := 'todo'::ticket_status;
            ELSE
                SELECT COALESCE(SUM(e.hold_total_cents), 0) INTO v_held_before
                  FROM finance.escrows e WHERE e.ticket_id = r.id AND e.status = 'held';
                PERFORM finance.fn_refund_ticket_escrow(r.id);
                SELECT v_held_before - COALESCE(SUM(e.hold_total_cents), 0) INTO v_refunded
                  FROM finance.escrows e WHERE e.ticket_id = r.id AND e.status = 'held';
                v_reservations := finance.fn_refund_ticket_reservations(r.id, NULL, 'claim_ttl_expired');
                v_new_status := 'backlog'::ticket_status;
            END IF;

            -- trg_ticket_claim_before sends a ticket whose assignee leaves to New; a re-armed one is
            -- still funded, so it then goes on to Ready.
            UPDATE projects.tickets
               SET current_assignee_id = NULL,
                   status = 'backlog'::ticket_status,
                   claimed_at = NULL,
                   updated_at = now()
             WHERE id = r.id AND status = 'claimed'::ticket_status;
            IF v_new_status = 'todo'::ticket_status THEN
                UPDATE projects.tickets
                   SET status = 'todo'::ticket_status, updated_at = now()
                 WHERE id = r.id AND status = 'backlog'::ticket_status;
            END IF;

            INSERT INTO projects.ticket_history
                (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
            VALUES (
                r.id, COALESCE(v_t.claimant, r.client_person), 'claim_expired', r.stage_id, r.stage_id,
                'claimed'::ticket_status, v_new_status,
                jsonb_build_object(
                    'claimed_at', v_t.claimed_at, 'ttl_minutes', v_minutes,
                    'escrow_id', v_escrow.id, 'prepaid', v_prepaid,
                    'refunded_cents', v_refunded, 'prepaid_stages_refunded', v_reservations,
                    'currency', v_escrow.currency, 'expires_at', v_expires, 'ttl_hours', v_ttl_hours
                )
            );

            IF v_t.claimant IS NOT NULL THEN
                PERFORM comms.fn_notify(
                    v_t.claimant, 'ticket.claim_expired', 'Your claim expired',
                    format('Work on "%s" didn''t start within %s of your claim, so it is back on the board for another freelancer. Nothing was paid for it.',
                           r.title,
                           CASE WHEN v_minutes % 1440 = 0 THEN (v_minutes / 1440) || CASE WHEN v_minutes = 1440 THEN ' day' ELSE ' days' END
                                WHEN v_minutes % 60 = 0 THEN (v_minutes / 60) || ' hours'
                                ELSE v_minutes || ' minutes' END),
                    'projects.tickets', r.id,
                    jsonb_build_object('reason', 'claim_ttl_expired', 'prepaid', v_prepaid),
                    NULL, 'project', r.project_id, NULL, v_href
                );
            END IF;
            IF r.client_person IS NOT NULL AND r.client_person IS DISTINCT FROM v_t.claimant THEN
                IF v_prepaid THEN
                    PERFORM comms.fn_notify(
                        r.client_person, 'ticket.claim_expired', 'A claim expired — still funded',
                        format('The claim on "%s" expired before work started. It is back in Ready, still funded, for the next freelancer to claim; if nobody claims it within %s, its escrow comes back to your wallet.',
                               r.title,
                               CASE WHEN v_ttl_hours % 24 = 0 THEN (v_ttl_hours / 24) || ' days' ELSE v_ttl_hours || ' hours' END),
                        'projects.tickets', r.id,
                        jsonb_build_object('escrow_id', v_escrow.id, 'amount_minor', v_escrow.hold_total_cents,
                                           'currency', v_escrow.currency, 'expires_at', v_expires,
                                           'reason', 'claim_ttl_expired'),
                        NULL, 'project', r.project_id, NULL, v_href
                    );
                ELSIF v_refunded > 0 THEN
                    PERFORM comms.fn_notify(
                        r.client_person, 'escrow.refunded', 'Escrow returned',
                        format(CASE WHEN v_reservations > 0
                                    THEN 'The claim on "%s" expired before work started, so its escrow and the later stages you prepaid are back in your wallet. The ticket is back in New.'
                                    ELSE 'The claim on "%s" expired before work started, so its escrow is back in your wallet. The ticket is back in New.' END,
                               r.title),
                        'projects.tickets', r.id,
                        jsonb_build_object('escrow_id', v_escrow.id, 'amount_minor', v_refunded,
                                           'currency', v_escrow.currency, 'reason', 'claim_ttl_expired'),
                        NULL, 'project', r.project_id, NULL, v_href
                    );
                END IF;
            END IF;

            v_count := v_count + 1;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                'projects-release-expired-claims', 'release_failed', 'error',
                format('ticket %s could not be released: %s (%s)', r.id, v_message, v_state),
                jsonb_build_object('ticket_id', r.id, 'project_id', r.project_id, 'sqlstate', v_state)
            );
        END;
    END LOOP;

    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, security, org, auth;

-- #endregion

-- #region 8. Workload-intensity report — the filing and answering doors (spec §"Reporting"; PM-WP5a)
-- The freelancer's report (PRODUCT_SPEC §Dispute Mechanism: Workload Intensity Reporting 1), granted to
-- `authenticated` (00002510; DL §3 W1). Invoker rights: the INSERT is authorised by the "File workload
-- report" RLS policy, which restricts filing to the ticket's current assignee. The door words each
-- refusal before the insert: 42501 for anyone but the assignee, 22023 for a missing or over-long
-- reason or a suggested W_i that is not above the current one, 55000 for a ticket that already has an
-- open report (uq_workload_reports_open, W10) or is not under way. Capturing claimed_intensity and
-- binding the reporter here keeps the client from hand-assembling the row. The AFTER-INSERT trigger
-- (fn_open_workload_report) then suspends the ticket for the 48h hidden window (Decision #290) and
-- tells the client.
CREATE OR REPLACE FUNCTION projects.file_workload_report(
    p_ticket_id uuid,
    p_reason text,
    p_reported_intensity numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_claimed   numeric(4,2);
    v_status    public.ticket_status;
    v_report_id uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to report a ticket''s workload.' USING ERRCODE = '42501';
    END IF;
    IF p_reason IS NULL OR pg_catalog.btrim(p_reason) = '' OR pg_catalog.char_length(p_reason) > 2000 THEN
        RAISE EXCEPTION 'Say why the W_i is too low, in at most 2000 characters.' USING ERRCODE = '22023';
    END IF;

    SELECT t.workload_intensity, t.status INTO v_claimed, v_status
      FROM projects.tickets t
     WHERE t.id = p_ticket_id AND t.current_assignee_id = auth.uid();
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only the freelancer working this ticket may report its workload.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM projects.ticket_workload_reports wr
                WHERE wr.ticket_id = p_ticket_id AND wr.status = 'open'::projects.workload_report_status) THEN
        RAISE EXCEPTION 'This ticket already has an open workload report; the client answers it first.'
            USING ERRCODE = '55000';
    END IF;
    IF NOT projects.fn_is_work_locked_status(v_status) THEN
        RAISE EXCEPTION 'A workload report is filed against work under way; this ticket is %.', v_status
            USING ERRCODE = '55000';
    END IF;
    IF p_reported_intensity IS NOT NULL
       AND (p_reported_intensity <= v_claimed OR p_reported_intensity > 99.99) THEN
        RAISE EXCEPTION 'Suggest a W_i above the ticket''s current %.', v_claimed USING ERRCODE = '22023';
    END IF;

    INSERT INTO projects.ticket_workload_reports
        (ticket_id, reporter_user_id, claimed_intensity, reported_intensity, reason)
    VALUES (p_ticket_id, auth.uid(), v_claimed, pg_catalog.round(p_reported_intensity, 2), pg_catalog.btrim(p_reason))
    RETURNING id INTO v_report_id;

    RETURN v_report_id;
END;
$$;

-- The client's answer (PRODUCT_SPEC §Dispute Mechanism: Workload Intensity Reporting 2; DL §3 W5):
-- any of the client's reviewers — review authority, projects.can_review_project, so a business's
-- other members as well as its owner — raises the suspended ticket's W_i above its current value. The
-- raise goes through the ticket's own row, so projects.fn_adjust_workload_report resolves the report
-- `adjusted`, resumes the work at the new W_i and tells the reporter; projects.
-- fn_ticket_immutability_guard admits exactly that edit for the client side. A definer, because the
-- "Manage tickets" policy lets only the client person UPDATE a ticket. Locks the ticket, then the
-- report (the sweep's order). Refuses 42501 to a stranger and to the reporter or assignee, P0002 for
-- an unknown report, 55000 when the report is no longer open on its suspended ticket, and 22023 for a
-- W_i that is not above the current one. Returns the outcome.
CREATE OR REPLACE FUNCTION projects.answer_workload_report(p_report_id uuid, p_new_intensity numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_ticket_id uuid;
    v_reporter uuid;
    t record;
    v_report_status projects.workload_report_status;
    v_after record;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to answer a workload report.' USING ERRCODE = '42501';
    END IF;
    SELECT wr.ticket_id, wr.reporter_user_id INTO v_ticket_id, v_reporter
      FROM projects.ticket_workload_reports wr WHERE wr.id = p_report_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No such workload report.' USING ERRCODE = 'P0002';
    END IF;

    SELECT tk.id, tk.project_id, tk.status, tk.workload_report_id, tk.workload_intensity, tk.current_assignee_id
      INTO t
      FROM projects.tickets tk WHERE tk.id = v_ticket_id
       FOR UPDATE;
    IF NOT projects.can_review_project(t.project_id) THEN
        RAISE EXCEPTION 'Only the client answers a workload report.' USING ERRCODE = '42501';
    END IF;
    IF v_uid = v_reporter OR v_uid = t.current_assignee_id THEN
        RAISE EXCEPTION 'A workload report is answered by the client, not by the freelancer who filed it.'
            USING ERRCODE = '42501';
    END IF;

    SELECT wr.status INTO v_report_status
      FROM projects.ticket_workload_reports wr WHERE wr.id = p_report_id
       FOR UPDATE;
    IF v_report_status IS DISTINCT FROM 'open'::projects.workload_report_status
       OR t.status IS DISTINCT FROM 'reported_hidden'::public.ticket_status
       OR t.workload_report_id IS DISTINCT FROM p_report_id THEN
        RAISE EXCEPTION 'This workload report is no longer open.' USING ERRCODE = '55000';
    END IF;
    IF p_new_intensity IS NULL OR p_new_intensity <= t.workload_intensity OR p_new_intensity > 99.99 THEN
        RAISE EXCEPTION 'Raise the W_i above its current %.', t.workload_intensity USING ERRCODE = '22023';
    END IF;

    UPDATE projects.tickets SET workload_intensity = pg_catalog.round(p_new_intensity, 2) WHERE id = t.id;

    SELECT wr.status AS report_status, tk.status AS ticket_status, tk.workload_intensity
      INTO v_after
      FROM projects.ticket_workload_reports wr
      JOIN projects.tickets tk ON tk.id = wr.ticket_id
     WHERE wr.id = p_report_id;
    RETURN pg_catalog.jsonb_build_object(
        'report_id', p_report_id,
        'ticket_id', t.id,
        'report_status', v_after.report_status,
        'ticket_status', v_after.ticket_status,
        'workload_intensity', v_after.workload_intensity
    );
END;
$$;

-- #endregion

-- #region 7. Enforcement — metered always, blocking only when switched on

-- Proposals: one outbound application spends one allowance unit from the APPLICANT (the team when a
-- team applies, otherwise the user). Anti-spam, not a paywall — the ceiling exists on every tier.
CREATE OR REPLACE FUNCTION projects.fn_meter_application_allowance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = projects, finance, security, analytics, public
AS $$
DECLARE
    v_subject_type text;
    v_subject_id uuid;
    v_ok boolean;
    v_enforced boolean;
BEGIN
    IF NEW.applicant_type = 'team' THEN
        v_subject_type := 'team';
        v_subject_id := NEW.applicant_profile_id;
    ELSE
        v_subject_type := 'user';
        v_subject_id := NEW.applicant_user_id;
    END IF;

    v_ok := finance.fn_consume_allowance (
        v_subject_type, v_subject_id, 1, 'weekly_proposals', 'proposal',
        'projects.project_applications', NEW.id
    );

    IF NOT v_ok THEN
        PERFORM analytics.fn_emit (
            'entitlement.denied',
            CASE WHEN v_subject_type = 'team' THEN 'team'::analytics.subject_kind ELSE 'user'::analytics.subject_kind END,
            v_subject_id,
            jsonb_build_object('key', 'weekly_proposals', 'attempted', 1), 1, NEW.project_id, 'allowance'
        );

        SELECT COALESCE((value #>> '{}')::boolean, false) INTO v_enforced
        FROM security.platform_params WHERE key = 'proposal_allowance_enforced';

        IF COALESCE(v_enforced, false) THEN
            RAISE EXCEPTION 'Weekly proposal allowance exhausted. It refreshes each week, and a few come back every few hours.'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

-- Withdrawing a proposal returns the unit — selectivity should never be punished twice.
CREATE OR REPLACE FUNCTION projects.fn_refund_withdrawn_application()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = projects, finance, public
AS $$
DECLARE
    v_subject_type text;
    v_subject_id uuid;
BEGIN
    IF NEW.status = 'withdrawn'::projects.application_status
        AND OLD.status IS DISTINCT FROM 'withdrawn'::projects.application_status THEN

        IF NEW.applicant_type = 'team' THEN
            v_subject_type := 'team';
            v_subject_id := NEW.applicant_profile_id;
        ELSE
            v_subject_type := 'user';
            v_subject_id := NEW.applicant_user_id;
        END IF;

        PERFORM finance.fn_refund_allowance (
            v_subject_type, v_subject_id, 1, 'weekly_proposals', 'withdrawn',
            'projects.project_applications', NEW.id
        );
    END IF;

    RETURN NULL;
END;
$$;

-- Footprint: going PUBLIC + ACTIVE is what consumes a slot. Drafting stays unlimited and free.
CREATE OR REPLACE FUNCTION projects.fn_check_public_project_footprint()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = projects, finance, security, analytics, public
AS $$
DECLARE
    v_subject_type text;
    v_subject_id uuid;
    v_key finance.entitlement_key;
    v_limit integer;
    v_usage integer;
    v_enforced boolean;
BEGIN
    IF NEW.status <> 'active'::project_status OR NEW.visibility <> 'public'::visibility THEN
        RETURN NEW;
    END IF;

    -- Nested (not short-circuited) so OLD is never referenced on an INSERT.
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'active'::project_status AND OLD.visibility = 'public'::visibility THEN
            RETURN NEW;   -- already counted; not a new slot
        END IF;
    END IF;

    IF NEW.client_business_id IS NOT NULL THEN
        v_subject_type := 'business';
        v_subject_id := NEW.client_business_id;
        v_key := 'business_public_projects';
    ELSE
        v_subject_type := 'user';
        v_subject_id := NEW.owner_user_id;
        v_key := 'active_public_projects';
    END IF;

    v_limit := finance.fn_effective_limit (v_subject_type, v_subject_id, v_key);

    IF v_limit IS NOT NULL THEN
        v_usage := finance.fn_footprint_usage (v_subject_type, v_subject_id, v_key);

        IF v_usage >= v_limit THEN
            PERFORM analytics.fn_emit (
                'entitlement.denied',
                CASE WHEN v_subject_type = 'business' THEN 'business'::analytics.subject_kind ELSE 'user'::analytics.subject_kind END,
                v_subject_id,
                jsonb_build_object('key', v_key, 'effective_limit', v_limit, 'attempted', v_usage + 1),
                v_usage + 1, NEW.id, 'allowance'
            );

            SELECT COALESCE((value #>> '{}')::boolean, false) INTO v_enforced
            FROM security.platform_params WHERE key = 'footprint_caps_enforced';

            IF COALESCE(v_enforced, false) THEN
                RAISE EXCEPTION 'You have % live public projects, the maximum for your plan. Archive or complete one, or upgrade for more.', v_limit
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
