-- =============================================================================================
-- Probe: a silent client cannot hold money forever (PM-GH1; Decision #337 ruling P3 D-9 (a), #599).
-- A submission the client neither approves nor disputes is approved 14 days after it was SENT
-- (`stage_submissions.sent_at`, FBP DB13; a row sent before that column read its `created_at`),
-- through the reviewer's own accept body, with reminders to whoever can approve at 7 and 13 days.
--
--   1. Grants: the sweep is the service role's alone; the accept body and the clock helpers are
--      nobody's; the seeded dials read 14 and [7, 13].
--   2. A participant cannot insert a submission that is already sent: a direct INSERT is a draft
--      with no send time, so nobody can backdate the clock (the hole the auto-approve would open).
--   3. Sending queues the reminders: submit_deliverable stamps `sent_at` and queues one reminder at
--      +7 and one at +13 days for the client person and each active member of the paying business
--      holding `hire` (dedupe `submission:<id>:auto_approve:<day>:<user>`); a personal project's
--      reminders go to its owner alone. The serializer states `autoApproveAt` = sent + 14 days.
--   4. A revision request cancels them, and so does any other verdict (the accept below).
--   5. The sweep, as the platform: the submission sent 15 days ago is accepted with no reviewer, its
--      escrow released into the 7-day pending window, its ticket completed, a ticket_history
--      `auto_approved` row written, both sides told `submission.auto_approved`, its reminders
--      cancelled, money conserved. Its stage settles only once nobody's work is left on it (#599 flag
--      (a), ruled): while another ticket on it is open, or anything on it is held or reserved, it stays
--      as it was. The one sent 13 days ago is untouched; the one under an open dispute is skipped and
--      logged; nothing raises.
--   5b. A Pipeline ticket is chained to its next stage, as a reviewer's Accept would chain it.
--   5c. The last open ticket of a one-stage engagement is approved automatically: its stage is settled
--      `paid` through approve_stage's own body, the handover unlocks and the engagement completes.
--   6. A second run releases nothing.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/ghosting_auto_approve.sql
--
-- Fixtures are discovered from the seed: (A) a business ticket in review with a bound, held escrow and
-- a pending submission on its stage; (B) and (C) business tickets in progress with a bound, held
-- escrow and an assignee; (D) a personal project's ticket in progress with a bound, held escrow.
-- A clean run prints only `ok` notices.
-- =============================================================================================
\set ON_ERROR_STOP on
\set QUIET on

BEGIN;

-- #region Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.act(p_uid text) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid, ''), true),
           pg_catalog.set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN ''
               ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key, true);
$$;

CREATE FUNCTION pg_temp.imbalances() RETURNS jsonb LANGUAGE sql AS $$
    SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb)
      FROM finance.v_conservation_identity c;
$$;

-- Runs p_sql and asserts it raised p_state.
CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_state text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    END;
    PERFORM pg_temp.ok(v_state = p_state, format('%s (%s, got %s)', p_what, p_state, COALESCE(v_state, 'success')));
END $$;

-- The people a submission's reminders are owed to, as the doors define them: the client person and
-- each active member of the paying business holding `hire`.
CREATE FUNCTION pg_temp.approvers(p_ticket uuid) RETURNS uuid[] LANGUAGE sql AS $$
    SELECT ARRAY(
        SELECT DISTINCT u FROM (
            SELECT COALESCE(p.client_user_id, p.owner_user_id) AS u
              FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id WHERE t.id = p_ticket
            UNION
            SELECT m.user_id
              FROM projects.tickets t
              JOIN projects.projects p ON p.id = t.project_id
              JOIN org.business_members m ON m.business_id = p.client_business_id AND m.status = 'active'
             WHERE t.id = p_ticket
               AND 'hire'::org.workspace_capability = ANY (org.fn_member_capabilities('business', p.client_business_id, m.user_id))
        ) x WHERE u IS NOT NULL ORDER BY u);
$$;

-- The reminders still queued for a submission.
CREATE FUNCTION pg_temp.queued(p_submission uuid) RETURNS integer LANGUAGE sql AS $$
    SELECT count(*)::integer FROM comms.notification_queue q
     WHERE q.entity_table = 'projects.stage_submissions' AND q.entity_id = p_submission AND q.status = 'scheduled';
$$;

-- Whether work other than p_ticket's is still on p_stage: an open ticket standing on it or routed
-- through it, or escrow held or reserved on it. The sweep settles a stage only when there is none.
CREATE FUNCTION pg_temp.busy(p_stage uuid, p_ticket uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT EXISTS (SELECT 1 FROM projects.tickets t
                    WHERE t.id <> p_ticket
                      AND t.status NOT IN ('completed', 'cancelled')
                      AND (t.current_stage_id = p_stage
                           OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(t.required_stages, '[]')) e
                                       WHERE lower(e ->> 'stage_id') = p_stage::text)))
        OR EXISTS (SELECT 1 FROM finance.escrows e
                    WHERE e.project_stage_id = p_stage AND e.status IN ('held', 'reserved')
                      AND e.ticket_id IS DISTINCT FROM p_ticket);
$$;

GRANT EXECUTE ON FUNCTION pg_temp.s(text), pg_temp.ok(boolean, text), pg_temp.refused(text, text, text)
    TO authenticated, service_role;
-- #endregion

-- #region Fixtures
DO $$
DECLARE a record; b record; c record; d record;
BEGIN
    SELECT t.id AS ticket, t.current_stage_id AS stage, t.project_id AS project, ss.id AS submission,
           e.id AS escrow, e.amount_cents, e.payee_type, e.payee_id, t.current_assignee_id AS assignee,
           COALESCE(p.client_user_id, p.owner_user_id) AS client
      INTO a
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id AND p.client_business_id IS NOT NULL
      JOIN projects.stage_submissions ss ON ss.ticket_id = t.id AND ss.project_stage_id = t.current_stage_id
                                       AND ss.status = 'pending_review'
      JOIN finance.escrows e ON e.ticket_id = t.id AND e.status = 'held' AND e.payee_id IS NOT NULL
     WHERE t.status = 'in_review'
     ORDER BY t.id LIMIT 1;
    SELECT t.id AS ticket, t.current_stage_id AS stage, t.current_assignee_id AS assignee, e.id AS escrow
      INTO b
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id AND p.client_business_id IS NOT NULL
      JOIN finance.escrows e ON e.ticket_id = t.id AND e.status = 'held' AND e.payee_id IS NOT NULL
     WHERE t.status = 'in_progress' AND t.current_assignee_id IS NOT NULL AND t.id <> a.ticket
       AND NOT EXISTS (SELECT 1 FROM projects.stage_submissions s WHERE s.ticket_id = t.id AND s.status = 'pending_review')
     ORDER BY t.id LIMIT 1;
    SELECT t.id AS ticket, t.current_stage_id AS stage, t.current_assignee_id AS assignee, e.id AS escrow,
           COALESCE(p.client_user_id, p.owner_user_id) AS client
      INTO c
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id AND p.client_business_id IS NOT NULL
      JOIN finance.escrows e ON e.ticket_id = t.id AND e.status = 'held' AND e.payee_id IS NOT NULL
     WHERE t.status = 'in_progress' AND t.current_assignee_id IS NOT NULL AND t.id NOT IN (a.ticket, b.ticket)
       AND NOT EXISTS (SELECT 1 FROM projects.stage_submissions s WHERE s.ticket_id = t.id AND s.status = 'pending_review')
     ORDER BY t.id LIMIT 1;
    SELECT t.id AS ticket, t.current_stage_id AS stage, t.current_assignee_id AS assignee, p.owner_user_id AS owner
      INTO d
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
                              AND p.client_business_id IS NULL AND p.client_user_id IS NULL
      JOIN finance.escrows e ON e.ticket_id = t.id AND e.status = 'held' AND e.payee_id IS NOT NULL
     WHERE t.status = 'in_progress' AND t.current_assignee_id IS NOT NULL
       AND t.current_assignee_id <> p.owner_user_id
     ORDER BY t.id LIMIT 1;
    IF a.ticket IS NULL OR b.ticket IS NULL OR c.ticket IS NULL OR d.ticket IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixtures missing (a % b % c % d %) — run `npm run db:reset` for the seeded world',
            a.ticket, b.ticket, c.ticket, d.ticket;
    END IF;

    PERFORM set_config('probe.a_ticket', a.ticket::text, true);
    PERFORM set_config('probe.a_stage', a.stage::text, true);
    PERFORM set_config('probe.a_project', a.project::text, true);
    PERFORM set_config('probe.a_sub', a.submission::text, true);
    PERFORM set_config('probe.a_escrow', a.escrow::text, true);
    PERFORM set_config('probe.a_client', a.client::text, true);
    PERFORM set_config('probe.a_assignee', a.assignee::text, true);
    PERFORM set_config('probe.b_ticket', b.ticket::text, true);
    PERFORM set_config('probe.b_stage', b.stage::text, true);
    PERFORM set_config('probe.b_assignee', b.assignee::text, true);
    PERFORM set_config('probe.b_escrow', b.escrow::text, true);
    PERFORM set_config('probe.c_ticket', c.ticket::text, true);
    PERFORM set_config('probe.c_stage', c.stage::text, true);
    PERFORM set_config('probe.c_assignee', c.assignee::text, true);
    PERFORM set_config('probe.c_escrow', c.escrow::text, true);
    PERFORM set_config('probe.c_client', c.client::text, true);
    PERFORM set_config('probe.d_ticket', d.ticket::text, true);
    PERFORM set_config('probe.d_stage', d.stage::text, true);
    PERFORM set_config('probe.d_assignee', d.assignee::text, true);
    PERFORM set_config('probe.d_owner', d.owner::text, true);
END $$;
-- #endregion

-- #region 1. Grants and the dials
SELECT pg_temp.ok(has_function_privilege('service_role',
        'projects.fn_auto_approve_stale_submissions(timestamptz, integer)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated',
        'projects.fn_auto_approve_stale_submissions(timestamptz, integer)', 'EXECUTE')
    AND NOT has_function_privilege('anon',
        'projects.fn_auto_approve_stale_submissions(timestamptz, integer)', 'EXECUTE'),
    '1 the sweep runs as the service role, and no client role may run it');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'projects.fn_accept_submission(uuid, boolean, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'projects.fn_accept_submission(uuid, boolean, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'projects.fn_complete_ticket_stage(uuid, uuid)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'projects.fn_complete_ticket_stage(uuid, uuid)', 'EXECUTE'),
    '1 the accept body and the stage-completion body are internal: nobody calls them directly');
SELECT pg_temp.ok(projects.fn_submission_auto_approve_days() = 14
    AND projects.fn_submission_reminder_days() = ARRAY[7, 13],
    '1 the seeded dials: approve after 14 days, remind at 7 and 13');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM ops.scheduled_jobs j
    WHERE j.name = 'projects-auto-approve-submissions' AND j.kind = 'sql'
      AND j.command = 'SELECT projects.fn_auto_approve_stale_submissions();'),
    '1 projects-auto-approve-submissions is registered as an hourly sql job');
-- #endregion

-- #region 2. A direct INSERT cannot send a submission or backdate its clock
SELECT pg_temp.act(pg_temp.s('b_assignee')); SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at) '
    'VALUES (%L, %L, %L, %L, %L, now() - interval ''30 days'')',
    pg_temp.s('b_stage'), pg_temp.s('b_ticket'), pg_temp.s('b_assignee'), 'Backdated', 'pending_review'),
    '42501', '2 a direct INSERT of a sent, backdated submission is refused');
SELECT pg_temp.refused(format(
    'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, sent_at) '
    'VALUES (%L, %L, %L, %L, %L, now() - interval ''30 days'')',
    pg_temp.s('b_stage'), pg_temp.s('b_ticket'), pg_temp.s('b_assignee'), 'Backdated draft', 'draft'),
    '42501', '2 a draft that carries a send time is refused');
RESET ROLE;
-- #endregion

-- #region 3. Sending queues the reminders
SELECT pg_temp.act(pg_temp.s('b_assignee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.b_payload', projects.submit_deliverable(
    pg_temp.s('b_ticket')::uuid, pg_temp.s('b_stage')::uuid, 'GH1 probe: thirteen days')::text, true);
RESET ROLE;
SELECT pg_catalog.set_config('probe.b_sub', (pg_temp.s('b_payload')::jsonb ->> 'id'), true);

SELECT pg_temp.act(pg_temp.s('c_assignee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.c_sub', (projects.submit_deliverable(
    pg_temp.s('c_ticket')::uuid, pg_temp.s('c_stage')::uuid, 'GH1 probe: disputed') ->> 'id'), true);
RESET ROLE;

SELECT pg_temp.act(pg_temp.s('d_assignee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.d_sub', (projects.submit_deliverable(
    pg_temp.s('d_ticket')::uuid, pg_temp.s('d_stage')::uuid, 'GH1 probe: revised') ->> 'id'), true);
RESET ROLE;
SELECT pg_temp.act(NULL);

DO $$
DECLARE
    v_sub uuid := pg_temp.s('b_sub')::uuid;
    v_sent timestamptz;
    v_who uuid[] := pg_temp.approvers(pg_temp.s('b_ticket')::uuid);
    v_rows integer;
    v_right integer;
BEGIN
    SELECT sent_at INTO v_sent FROM projects.stage_submissions WHERE id = v_sub;
    PERFORM pg_temp.ok(v_sent IS NOT NULL AND (SELECT status FROM projects.tickets
        WHERE id = pg_temp.s('b_ticket')::uuid) = 'in_review', '3 submit_deliverable stamps sent_at and puts the ticket in review');
    PERFORM pg_temp.ok(cardinality(v_who) >= 2, format('3 fixture: the business ticket has %s approvers', cardinality(v_who)));
    SELECT count(*), count(*) FILTER (
               WHERE q.type = 'submission.awaiting_review'
                 AND q.user_id = ANY (v_who)
                 AND q.dedupe_key = format('submission:%s:auto_approve:%s:%s', v_sub,
                         EXTRACT(day FROM q.scheduled_for - v_sent)::integer, q.user_id)
                 AND q.scheduled_for IN (v_sent + interval '7 days', v_sent + interval '13 days'))
      INTO v_rows, v_right
      FROM comms.notification_queue q
     WHERE q.entity_table = 'projects.stage_submissions' AND q.entity_id = v_sub AND q.status = 'scheduled';
    PERFORM pg_temp.ok(v_rows = 2 * cardinality(v_who) AND v_right = v_rows,
        format('3 two reminders (+7, +13 days) per approver are queued at send: %s of %s', v_right, v_rows));
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.notification_queue q
        WHERE q.entity_id = v_sub AND q.user_id = pg_temp.s('b_assignee')::uuid),
        '3 the freelancer who sent it is not reminded');
    PERFORM pg_temp.ok((pg_temp.s('b_payload')::jsonb ->> 'autoApproveAt')::timestamptz = v_sent + interval '14 days',
        '3 the serializer states autoApproveAt = sent + 14 days');
    PERFORM pg_temp.ok(pg_temp.queued(pg_temp.s('d_sub')::uuid) = 2
        AND (SELECT bool_and(q.user_id = pg_temp.s('d_owner')::uuid) FROM comms.notification_queue q
              WHERE q.entity_id = pg_temp.s('d_sub')::uuid AND q.status = 'scheduled'),
        '3 a personal project''s two reminders go to its owner alone');
END $$;
-- #endregion

-- #region 4. A revision request cancels the reminders
SELECT pg_temp.act(pg_temp.s('d_owner')); SET LOCAL ROLE authenticated;
SELECT projects.review_submission(pg_temp.s('d_sub')::uuid, 'request_revision', '{"global":"GH1 probe: changes"}');
RESET ROLE;
SELECT pg_temp.act(NULL);
SELECT pg_temp.ok(pg_temp.queued(pg_temp.s('d_sub')::uuid) = 0
    AND (SELECT count(*) FROM comms.notification_queue q
          WHERE q.entity_id = pg_temp.s('d_sub')::uuid AND q.status = 'cancelled') = 2,
    '4 a revision request cancels both reminders');
-- #endregion

-- #region 5. The sweep, as the platform
-- A sent 15 days ago, B 13 days ago, C 15 days ago under an open dispute.
UPDATE projects.stage_submissions SET sent_at = now() - interval '15 days' WHERE id = pg_temp.s('a_sub')::uuid;
UPDATE projects.stage_submissions SET sent_at = now() - interval '13 days' WHERE id = pg_temp.s('b_sub')::uuid;
UPDATE projects.stage_submissions SET sent_at = now() - interval '15 days' WHERE id = pg_temp.s('c_sub')::uuid;
INSERT INTO finance.disputes (subject_kind, escrow_id, ticket_id, stage_id, claimant_side, opened_by_profile, reason)
VALUES ('ticket_escrow', pg_temp.s('c_escrow')::uuid, pg_temp.s('c_ticket')::uuid, pg_temp.s('c_stage')::uuid,
        'payer', pg_temp.s('c_client')::uuid, 'GH1 probe: the work in review is disputed');
SELECT pg_catalog.set_config('probe.before', pg_temp.imbalances()::text, true);
SELECT pg_catalog.set_config('probe.a_busy', pg_temp.busy(pg_temp.s('a_stage')::uuid, pg_temp.s('a_ticket')::uuid)::text, true);
SELECT pg_catalog.set_config('probe.a_stage_status', (SELECT status::text FROM projects.project_stages
    WHERE id = pg_temp.s('a_stage')::uuid), true);
SELECT pg_catalog.set_config('probe.a_amount', (SELECT amount_cents FROM finance.escrows
    WHERE id = pg_temp.s('a_escrow')::uuid)::text, true);

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('probe.run1', projects.fn_auto_approve_stale_submissions()::text, true);
RESET ROLE;

DO $$
DECLARE
    v_sub record;
    v_esc record;
    v_payees uuid[];
    v_who uuid[] := pg_temp.approvers(pg_temp.s('a_ticket')::uuid);
BEGIN
    SELECT * INTO v_sub FROM projects.stage_submissions WHERE id = pg_temp.s('a_sub')::uuid;
    SELECT * INTO v_esc FROM finance.escrows WHERE id = pg_temp.s('a_escrow')::uuid;
    PERFORM pg_temp.ok(pg_temp.s('run1')::integer = 1, format('5 the sweep approved exactly one submission (%s)', pg_temp.s('run1')));
    PERFORM pg_temp.ok(v_sub.status = 'accepted' AND v_sub.reviewed_by IS NULL AND v_sub.reviewed_at IS NOT NULL,
        '5 the 15-day submission is accepted, with no reviewer');
    PERFORM pg_temp.ok(v_esc.status = 'released' AND v_esc.platform_fee_cents > 0,
        '5 its escrow is released and its fee kept');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM finance.pending_releases pr
        WHERE pr.escrow_id = v_esc.id AND pr.state = 'pending' AND pr.available_at > now() + interval '6 days'),
        '5 the payout sits in the 7-day pending window');
    PERFORM pg_temp.ok((SELECT status = 'completed' AND payment_status = 'released' FROM projects.tickets
        WHERE id = pg_temp.s('a_ticket')::uuid), '5 its ticket is completed and paid');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM projects.ticket_history h
        WHERE h.ticket_id = pg_temp.s('a_ticket')::uuid AND h.action_type = 'auto_approved'
          AND h.changes ->> 'submission_id' = pg_temp.s('a_sub')
          AND h.actor_id = pg_temp.s('a_client')::uuid),
        '5 a ticket_history auto_approved row names the submission, the client person standing in');
    v_payees := ARRAY(SELECT e.payee_id FROM finance.escrows e WHERE e.id = v_esc.id AND e.payee_type = 'freelancer'
                      UNION SELECT psp.member_user_id FROM finance.payout_splits psp WHERE psp.escrow_id = v_esc.id);
    PERFORM pg_temp.ok(cardinality(v_payees) > 0 AND (SELECT bool_and(EXISTS (SELECT 1 FROM comms.notifications n
        WHERE n.user_id = u AND n.type = 'submission.auto_approved' AND n.entity_id = v_sub.id))
        FROM unnest(v_payees) u), '5 everyone it paid is told submission.auto_approved');
    PERFORM pg_temp.ok((SELECT bool_and(EXISTS (SELECT 1 FROM comms.notifications n
        WHERE n.user_id = u AND n.type = 'submission.auto_approved' AND n.entity_id = v_sub.id))
        FROM unnest(v_who) u), '5 the client side (the client person and every hire holder) is told submission.auto_approved');
    PERFORM pg_temp.ok(pg_temp.queued(v_sub.id) = 0, '5 its reminders are cancelled');
    PERFORM pg_temp.ok(pg_temp.imbalances() = pg_temp.s('before')::jsonb, '5 money is conserved in every currency');
    IF pg_temp.s('a_busy')::boolean THEN
        PERFORM pg_temp.ok((SELECT status::text = pg_temp.s('a_stage_status') FROM projects.project_stages
            WHERE id = pg_temp.s('a_stage')::uuid)
            AND (SELECT status = 'active' FROM projects.projects WHERE id = pg_temp.s('a_project')::uuid),
            '5 other work is on its stage, so the stage is left as it was and the engagement stays active');
    ELSE
        PERFORM pg_temp.ok((SELECT status = 'paid' FROM projects.project_stages WHERE id = pg_temp.s('a_stage')::uuid),
            '5 nothing else is on its stage, so the stage is settled');
    END IF;

    PERFORM pg_temp.ok((SELECT status = 'pending_review' FROM projects.stage_submissions WHERE id = pg_temp.s('b_sub')::uuid)
        AND (SELECT status = 'held' FROM finance.escrows WHERE id = pg_temp.s('b_escrow')::uuid)
        AND pg_temp.queued(pg_temp.s('b_sub')::uuid) > 0,
        '5 the 13-day submission is untouched, its escrow held and its reminders queued');
    PERFORM pg_temp.ok((SELECT status = 'pending_review' FROM projects.stage_submissions WHERE id = pg_temp.s('c_sub')::uuid)
        AND (SELECT status = 'held' FROM finance.escrows WHERE id = pg_temp.s('c_escrow')::uuid),
        '5 the disputed submission is skipped, its escrow held');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM ops.log_entries l
        WHERE l.scope = 'ops.scheduler'
          AND l.client_id = 'scheduler:projects-auto-approve-submissions:open_dispute:' || pg_temp.s('c_sub')),
        '5 the disputed skip is logged to ops.log_entries');
END $$;
-- #endregion

-- #region 5b. A Pipeline ticket is chained to its next stage, as a reviewer's Accept would chain it
SAVEPOINT chain;
DO $$
DECLARE
    v_next uuid;
    v_ticket record;
    v_outcome text;
BEGIN
    SELECT s.id INTO v_next
      FROM projects.tickets t
      JOIN projects.project_stages s ON s.project_id = t.project_id AND s.id <> t.current_stage_id
                                     AND s.archived_at IS NULL AND s.status IN ('open', 'assigned', 'in_progress')
     WHERE t.id = pg_temp.s('b_ticket')::uuid
     ORDER BY s.sort_order, s.id LIMIT 1;
    IF v_next IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: 5b fixture: ticket B''s project has no second open stage';
    END IF;
    UPDATE projects.tickets
       SET required_stages = jsonb_build_array(
               jsonb_build_object('stage_id', pg_temp.s('b_stage'), 'order', 1),
               jsonb_build_object('stage_id', v_next, 'order', 2)),
           due_date = NULL
     WHERE id = pg_temp.s('b_ticket')::uuid;
    -- Priced inside the seeded payer wallet, so the next stage's hold succeeds. A ticket carries no price
    -- of its own (Decision #598): the next stage's price is set, triggers lifted for that one write, since
    -- somebody may be seated there and lock it.
    PERFORM set_config('session_replication_role', 'replica', true);
    UPDATE projects.project_stages SET unit_price_cents = 100000 WHERE id = v_next;
    PERFORM set_config('session_replication_role', 'origin', true);
    UPDATE projects.stage_submissions SET sent_at = now() - interval '15 days' WHERE id = pg_temp.s('b_sub')::uuid;
    -- The chain's hold is a business spend like any other (BB3); this case is about the chain, so the
    -- payer's vault carries no approval threshold here (business_spend_gate.sql covers the threshold).
    UPDATE finance.wallets w SET approval_threshold_cents = NULL
      FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = pg_temp.s('b_ticket')::uuid AND w.owner_type = 'business' AND w.owner_id = p.client_business_id;
    UPDATE security.platform_params SET value = '{"default": 0}'::jsonb WHERE key = 'vault_approval_threshold_cents';

    PERFORM pg_temp.ok(projects.fn_auto_approve_stale_submissions() = 1, '5b the sweep approves the two-stage ticket''s submission');
    SELECT current_stage_id, status, current_assignee_id INTO v_ticket FROM projects.tickets WHERE id = pg_temp.s('b_ticket')::uuid;
    SELECT h.action_type INTO v_outcome FROM projects.ticket_history h
     WHERE h.ticket_id = pg_temp.s('b_ticket')::uuid AND h.action_type LIKE 'chain\_%'
     ORDER BY h.created_at DESC LIMIT 1;
    PERFORM pg_temp.ok((SELECT status = 'released' FROM finance.escrows WHERE id = pg_temp.s('b_escrow')::uuid),
        '5b its first stage''s escrow is released');
    -- PM-D7a's Chain Reaction (Decision #593): the payee carries on with a live seat on
    -- the next stage, else the ticket enters the next stage unassigned and claimable, its escrow held as a prepayment.
    PERFORM pg_temp.ok(v_ticket.current_stage_id = v_next AND v_outcome = 'chain_held'
        AND ((v_ticket.status = 'in_progress' AND v_ticket.current_assignee_id = pg_temp.s('b_assignee')::uuid)
             OR (v_ticket.status = 'todo' AND v_ticket.current_assignee_id IS NULL)),
        format('5b the Chain Reaction carried it on into its next stage (%s, %s, %s)', v_outcome, v_ticket.status,
               CASE WHEN v_ticket.current_assignee_id IS NULL THEN 'unassigned' ELSE 'same payee' END));
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM finance.escrows e
        WHERE e.ticket_id = pg_temp.s('b_ticket')::uuid AND e.project_stage_id = v_next AND e.status = 'held'),
        '5b the next stage''s escrow is held at once');
END $$;
ROLLBACK TO SAVEPOINT chain;
-- #endregion

-- #region 5c. The last open ticket of a one-stage engagement: the stage settles, the engagement completes
SAVEPOINT settle;
SELECT pg_temp.act(pg_temp.s('d_assignee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.d_sub2', (projects.submit_deliverable(
    pg_temp.s('d_ticket')::uuid, pg_temp.s('d_stage')::uuid, 'GH1 probe: the last ticket') ->> 'id'), true);
RESET ROLE;
SELECT pg_temp.act(NULL);
DO $$
DECLARE
    v_project uuid := (SELECT project_id FROM projects.tickets WHERE id = pg_temp.s('d_ticket')::uuid);
    v_before jsonb := pg_temp.imbalances();
BEGIN
    IF pg_temp.busy(pg_temp.s('d_stage')::uuid, pg_temp.s('d_ticket')::uuid)
       OR EXISTS (SELECT 1 FROM projects.project_stages s WHERE s.project_id = v_project
                   AND s.id <> pg_temp.s('d_stage')::uuid AND s.archived_at IS NULL
                   AND s.status NOT IN ('paid', 'cancelled'))
       OR EXISTS (SELECT 1 FROM projects.tickets t WHERE t.project_id = v_project
                   AND t.id <> pg_temp.s('d_ticket')::uuid AND t.status NOT IN ('completed', 'cancelled')) THEN
        RAISE EXCEPTION 'PROBE FAIL: 5c fixture: D''s engagement has more than its one ticket and stage left';
    END IF;
    UPDATE projects.stage_submissions SET sent_at = now() - interval '15 days' WHERE id = pg_temp.s('d_sub2')::uuid;

    PERFORM pg_temp.ok(projects.fn_auto_approve_stale_submissions() = 1, '5c the sweep approves the last open ticket''s submission');
    PERFORM pg_temp.ok((SELECT status = 'completed' FROM projects.tickets WHERE id = pg_temp.s('d_ticket')::uuid),
        '5c its ticket is completed');
    PERFORM pg_temp.ok((SELECT status = 'paid' AND completed_at IS NOT NULL FROM projects.project_stages
        WHERE id = pg_temp.s('d_stage')::uuid), '5c its stage is settled paid: nobody''s work is left on it');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM projects.project_activity a
        WHERE a.project_id = v_project AND a.kind = 'stage_settled'
          AND a.payload ->> 'stage_id' = pg_temp.s('d_stage') AND (a.payload ->> 'automatic')::boolean
          AND a.actor_user_id = pg_temp.s('d_owner')::uuid),
        '5c a stage_settled activity row records it as automatic, the client person standing in');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM comms.notifications n
        WHERE n.user_id = pg_temp.s('d_owner')::uuid AND n.type = 'stage.approved'
          AND n.entity_id = pg_temp.s('d_stage')::uuid AND n.body LIKE '%settled automatically%'),
        '5c the client is told the stage was settled automatically');
    PERFORM pg_temp.ok((SELECT status = 'completed' AND handover_unlocked_at IS NOT NULL FROM projects.projects
        WHERE id = v_project), '5c the engagement completes and its handover unlocks');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM projects.project_status_history h
        WHERE h.project_id = v_project AND h.to_status = 'completed'),
        '5c the completion is in the status history');
    PERFORM pg_temp.ok(pg_temp.imbalances() = v_before, '5c money is conserved: settling the stage moved nothing more');
END $$;
ROLLBACK TO SAVEPOINT settle;
-- #endregion

-- #region 6. A second run releases nothing
SELECT pg_catalog.set_config('probe.before2', pg_temp.imbalances()::text, true);
SELECT pg_catalog.set_config('probe.held2', (SELECT count(*) FROM finance.escrows WHERE status = 'held')::text, true);
SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('probe.run2', projects.fn_auto_approve_stale_submissions()::text, true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('run2')::integer = 0
    AND (SELECT count(*) FROM finance.escrows WHERE status = 'held')::text = pg_temp.s('held2')
    AND pg_temp.imbalances() = pg_temp.s('before2')::jsonb,
    '6 a second run approves nothing and releases nothing');
-- #endregion

ROLLBACK;
