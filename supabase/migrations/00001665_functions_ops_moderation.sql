-- =============================================================================================
-- 00001665_functions_ops_moderation.sql — the moderation doors (Category 1).
-- `ops.reports` (00000013) is the one review sink (T&S R1; Decisions #148, #340 T4, #496, #533).
-- People's reports arrive through `ops.file_report`, detector findings through
-- `ops.file_automated_finding`; SC8 adds the notice door, R3 the reviewer's resolve door. The record
-- guard `ops.fn_guard_report` (trigger, 00001897) keeps a report immutable for every role.
-- `ops.fn_count_refusal` (T&S P1d; ruling T4) counts the send doors' Tier 1 refusals into
-- `ops.refusal_counts` for auth.uid(), granted to `authenticated`; it takes and keeps no text.
-- Grants in 00002510 (service_role only); Zod SSOT @projective/types/ops (reports.ts:
-- REPORT_REASONS, REPORT_SUBJECT_TYPES, REPORT_DETECTORS, REPORT_DAILY_CAP mirror the literals).
-- =============================================================================================

-- #region [reports] 1. The record guard (trigger function)
-- BEFORE INSERT OR UPDATE on ops.reports, for every role, the owner included.
-- INSERT: a `user` row names its reporter; an `automated` or `notice` row names none (#496 (A)). This
--   is checked here, on filing only, so the reporter FK's ON DELETE SET NULL can always run (#496 (d)).
-- UPDATE: nothing about what was reported changes — source, reporter, detector, subject, reported
--   person, reason, snapshot, notice, created_at. The two FKs that erasure nulls may go to NULL.
--   Status moves only pending → dismissed | actioned; a resolved report is final, its notes and time
--   fixed (resolved_by may still go to NULL on the reviewer's erasure).
CREATE OR REPLACE FUNCTION ops.fn_guard_report ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF (NEW.source = 'user') <> (NEW.reporter_user_id IS NOT NULL) THEN
            RAISE EXCEPTION USING ERRCODE = '23514',
                MESSAGE = 'reports: a user report names its reporter; an automated finding or a notice names none';
        END IF;
        IF NEW.counter_notice IS NOT NULL OR NEW.counter_notice_by IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '23514',
                MESSAGE = 'reports: a report is filed without a counter-notice; the seller answers it later';
        END IF;
        RETURN NEW;
    END IF;

    -- A counter-notice (MARKETPLACE SC8, #496) is written once, while the claim is pending
    -- (ops.file_counter_notice); afterwards only its filer's FK may go to NULL, on their erasure.
    IF OLD.counter_notice IS NOT NULL AND (
           NEW.counter_notice IS DISTINCT FROM OLD.counter_notice
        OR NEW.counter_noticed_at IS DISTINCT FROM OLD.counter_noticed_at
        OR (NEW.counter_notice_by IS DISTINCT FROM OLD.counter_notice_by AND NEW.counter_notice_by IS NOT NULL)
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'reports: a counter-notice is a record — it is never rewritten';
    END IF;
    IF OLD.counter_notice IS NULL AND NEW.counter_notice IS NOT NULL AND OLD.status <> 'pending' THEN
        RAISE EXCEPTION USING ERRCODE = '23514',
            MESSAGE = 'reports: a decided claim takes no counter-notice';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.detector IS DISTINCT FROM OLD.detector
       OR NEW.reported_subject_type IS DISTINCT FROM OLD.reported_subject_type
       OR NEW.reported_subject_id IS DISTINCT FROM OLD.reported_subject_id
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.evidence_snapshot IS DISTINCT FROM OLD.evidence_snapshot
       OR NEW.notice IS DISTINCT FROM OLD.notice
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR (NEW.reporter_user_id IS DISTINCT FROM OLD.reporter_user_id AND NEW.reporter_user_id IS NOT NULL)
       OR (NEW.reported_user_id IS DISTINCT FROM OLD.reported_user_id AND NEW.reported_user_id IS NOT NULL) THEN
        RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'reports: a report is a record — only its resolution changes';
    END IF;

    IF OLD.status <> 'pending' AND (
           NEW.status IS DISTINCT FROM OLD.status
        OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR (NEW.resolved_by IS DISTINCT FROM OLD.resolved_by AND NEW.resolved_by IS NOT NULL)
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514',
            MESSAGE = pg_catalog.format('reports: a %s report is final', OLD.status);
    END IF;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION ops.fn_guard_report () IS
'Keeps an ops.reports row a record: the reporter is checked on INSERT (#496 (d)); afterwards only pending → dismissed | actioned moves, a pending copyright claim takes one counter-notice (MARKETPLACE SC8), and the erasure FKs may go to NULL (T&S R1).';
-- #endregion

-- #region [reports] 2. A person's report
-- Called by ReportsBackendService.fileReport as the service role, AFTER it has read the subject under
-- the reporter's own JWT (the read is the permission check) and built the snapshot from the stored
-- row. Re-checks what it can:
--   * a reporter, a known subject type and a reason a person may choose — `evasion_fragmentation` is
--     the fragmentation detector's alone (Decision #533 (B)); the snapshot is an object;
--   * one PENDING report per reporter and subject (23505; the partial unique index, 00004002, holds it
--     against a race);
--   * at most 20 reports per reporter per rolling 24 hours (PR429; REPORT_DAILY_CAP). Filings by one
--     reporter are serialised on an advisory lock, so two at once cannot both pass the count.
-- Returns {id, status, created_at}. Refusals: 22023 (a malformed argument), 23505 (already reported),
-- PR429 (the cap), 23503 (an unknown reporter or reported person).
CREATE OR REPLACE FUNCTION ops.file_report (
    p_reporter uuid,
    p_subject_type text,
    p_subject_id uuid,
    p_reason text,
    p_reported_user uuid,
    p_snapshot jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_cap constant integer := 20;
    v_row ops.reports%ROWTYPE;
BEGIN
    IF p_reporter IS NULL OR p_subject_id IS NULL OR p_subject_type IS NULL OR p_reason IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'reports: reporter, subject and reason are required';
    END IF;
    IF p_reason = 'evasion_fragmentation' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'reason: evasion_fragmentation is raised by the detector, not by a person';
    END IF;
    IF p_snapshot IS NULL OR pg_catalog.jsonb_typeof(p_snapshot) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'reports: the snapshot must be an object';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ops.reports:' || p_reporter::text, 0));

    IF EXISTS (
        SELECT 1 FROM ops.reports r
        WHERE r.reporter_user_id = p_reporter
          AND r.reported_subject_type = p_subject_type
          AND r.reported_subject_id = p_subject_id
          AND r.status = 'pending'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'reports: you have already reported this';
    END IF;
    IF (
        SELECT pg_catalog.count(*) FROM ops.reports r
        WHERE r.reporter_user_id = p_reporter
          AND r.created_at > pg_catalog.now() - interval '24 hours'
    ) >= v_cap THEN
        RAISE EXCEPTION USING ERRCODE = 'PR429', MESSAGE = 'reports: too many reports today';
    END IF;

    INSERT INTO ops.reports (source, reporter_user_id, reported_subject_type, reported_subject_id,
                             reported_user_id, reason, evidence_snapshot)
    VALUES ('user', p_reporter, p_subject_type, p_subject_id, p_reported_user, p_reason, p_snapshot)
    RETURNING * INTO v_row;

    RETURN pg_catalog.jsonb_build_object('id', v_row.id, 'status', v_row.status, 'created_at', v_row.created_at);
END;
$$;

COMMENT ON FUNCTION ops.file_report (uuid, text, uuid, text, uuid, jsonb) IS
'Service role only: file one person''s report into ops.reports (T&S R1). One pending report per reporter and subject; 20 per reporter per 24 hours (PR429).';
-- #endregion

-- #region [reports] 3. A detector's finding
-- Called by the detectors (SN3, SN4, SN6) through ReportsBackendService.fileAutomatedFinding as the
-- service role. No reporter; the detector is named. The evidence is ids, categories and scores only —
-- the service's Zod refuses anything else, and nothing here stores text or bytes. A finding never
-- penalises anyone until a reviewer actions it (Decision #340 T4).
-- Returns {id, status, created_at}. Refusals: 22023 (a malformed argument), 23514 (an unknown
-- detector, subject type or reason).
CREATE OR REPLACE FUNCTION ops.file_automated_finding (
    p_detector text,
    p_subject_type text,
    p_subject_id uuid,
    p_reported_user uuid,
    p_reason text,
    p_evidence jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row ops.reports%ROWTYPE;
BEGIN
    IF p_detector IS NULL OR p_subject_id IS NULL OR p_subject_type IS NULL OR p_reason IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'reports: detector, subject and reason are required';
    END IF;
    IF p_evidence IS NULL OR pg_catalog.jsonb_typeof(p_evidence) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'reports: the evidence must be an object';
    END IF;

    INSERT INTO ops.reports (source, detector, reported_subject_type, reported_subject_id,
                             reported_user_id, reason, evidence_snapshot)
    VALUES ('automated', p_detector, p_subject_type, p_subject_id, p_reported_user, p_reason, p_evidence)
    RETURNING * INTO v_row;

    RETURN pg_catalog.jsonb_build_object('id', v_row.id, 'status', v_row.status, 'created_at', v_row.created_at);
END;
$$;

COMMENT ON FUNCTION ops.file_automated_finding (text, text, uuid, uuid, text, jsonb) IS
'Service role only: file one detector finding into ops.reports (T&S R1). Evidence is ids, categories and scores; a reviewer confirms before any penalty.';
-- #endregion

-- #region [refusals] 4. A Tier 1 refusal, counted (T&S P1d; Decision #340, ruling T4)
-- The send doors call it under the sender's JWT when the pre-filter refuses (send-screen.ts): one more
-- refusal on today's (UTC) row for auth.uid(), per distinct category. It takes no text and keeps none.
-- A caller can count only against themself, so a direct call inflates nothing but their own tally.
-- Refusals: 42501 (no caller), 22023 (no surface or no category), 23514 (an unknown surface or
-- category, the table's CHECKs).
CREATE OR REPLACE FUNCTION ops.fn_count_refusal (p_surface text, p_categories text[])
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'refusals: sign in';
    END IF;
    IF p_surface IS NULL OR p_categories IS NULL OR pg_catalog.cardinality(p_categories) = 0
       OR pg_catalog.array_position(p_categories, NULL) IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'refusals: a surface and at least one category are required';
    END IF;

    INSERT INTO ops.refusal_counts AS rc (user_id, day, surface, category, refusals)
    SELECT v_uid, (pg_catalog.now() AT TIME ZONE 'UTC')::date, p_surface, c.category, 1
      FROM (SELECT DISTINCT pg_catalog.unnest(p_categories) AS category) c
    ON CONFLICT (user_id, day, surface, category) DO UPDATE SET refusals = rc.refusals + 1;
END;
$$;

COMMENT ON FUNCTION ops.fn_count_refusal (text, text[]) IS
'Count one Tier 1 refusal per category for auth.uid() today (T&S P1d; ruling T4). No text is taken or kept.';
-- #endregion

-- #region [reports] 5. The reviewer's doors (T&S R3)
-- /admin/reports reads and resolves the sink through these (Decisions #148, #340 T4, #533, #632). Each is
-- an operator door: granted to authenticated (00002510) and refused inside, 42501, to anyone but
-- security.is_admin(). The queue read is also the page's gate.

-- The subject tables a report can name, and the columns a reviewer reads of each: the same columns the
-- filing side freezes (REPORT_SUBJECT_ROWS, @projective/types/ops), so the subject read and the snapshot
-- show the same fields. Internal; identifiers come only from this fixed map.
CREATE OR REPLACE FUNCTION ops.fn_report_subject_source (p_subject_type text)
RETURNS TABLE (schema_name text, table_name text, key_column text, columns text)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT s.schema_name, s.table_name, s.key_column, s.columns
      FROM (VALUES
        ('project_message', 'comms', 'project_messages', 'id',
            'id, sender_user_id, body, channel_id, reply_to_id, created_at, edited_at, deleted_at'),
        ('dm_message', 'comms', 'dm_messages', 'id',
            'id, sender_user_id, body, thread_id, project_id, reply_to_id, created_at, deleted_at'),
        ('stage_submission', 'projects', 'stage_submissions', 'id',
            'id, submitted_by, title, notes, project_stage_id, ticket_id, number, status, created_at, updated_at'),
        ('file', 'files', 'items', 'id',
            'id, owner_user_id, display_name, mime_type, content_hash, bucket_id, storage_path, link_url, created_at, updated_at'),
        ('profile', 'org', 'users_public', 'user_id',
            'user_id, username, first_name, last_name, headline, bio, created_at, updated_at'),
        ('listing', 'catalogue', 'listings', 'id',
            'id, owner_user_id, owner_team_id, title, description_text, kind, status, created_at, updated_at'),
        ('service', 'marketplace', 'service_blueprints', 'id',
            'id, freelancer_profile_id, title, description_text, created_at, updated_at'),
        ('project', 'projects', 'projects', 'id',
            'id, owner_user_id, title, description_text, status, created_at, updated_at'),
        ('review', 'reviews', 'entity_reviews', 'id',
            'id, reviewer_user_id, title, comment, reply_user_id, reply_comment, target_entity_type, target_entity_id, created_at, edited_at'),
        ('workload_report', 'projects', 'ticket_workload_reports', 'id',
            'id, reporter_user_id, ticket_id, reason, claimed_intensity, reported_intensity, status, created_at'),
        ('conversation', 'comms', 'dm_threads', 'id',
            'id, created_by_user_id, kind, title, created_at'),
        ('ticket', 'projects', 'tickets', 'id',
            'id, project_id, title, text_description, tasks, due_date_proposed_note, status, created_at, updated_at'),
        ('submission_feedback', 'projects', 'stage_submissions', 'id',
            'id, reviewed_by, feedback, project_stage_id, ticket_id, number, status, reviewed_at, updated_at'),
        ('revision_request', 'projects', 'stage_revision_requests', 'id',
            'id, requested_by, reason, project_stage_id, ticket_id, submission_id, status, created_at'),
        ('scheduling_event', 'scheduling', 'events', 'id',
            'id, created_by, title, description, project_id, channel_id, starts_at, ends_at, created_at, updated_at')
      ) AS s (subject_type, schema_name, table_name, key_column, columns)
     WHERE s.subject_type = p_subject_type;
$$;

-- One person as the desk names them: id, handle and name, or NULL (an erased account).
CREATE OR REPLACE FUNCTION ops.fn_report_desk_person (p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.jsonb_build_object(
               'userId', u.user_id,
               'handle', u.username,
               'displayName', NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''))
      FROM org.users_public u
     WHERE u.user_id = p_user;
$$;

-- The review queue: one status's reports (at most 200), each with its evidence, its author, the
-- author's last 30 days of Tier 1 refusal counts (ops.refusal_counts), their 10 newest penalties and
-- their Standing penalty now; plus every status's count and the two penalty dials the resolve form
-- starts from. Pending reports come child_safety first, then oldest first (#533: reviewed first);
-- resolved ones newest first. Refusals: 42501 (not an operator), 22023 (an unknown status, source or
-- detector).
CREATE OR REPLACE FUNCTION ops.list_reports_for_review (
    p_status text DEFAULT 'pending',
    p_source text DEFAULT NULL,
    p_detector text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'reports: only a platform operator can read the review queue';
    END IF;
    IF p_status IS NULL OR p_status NOT IN ('pending', 'dismissed', 'actioned') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'status: pending, dismissed or actioned';
    END IF;
    IF p_source IS NOT NULL AND p_source NOT IN ('user', 'automated', 'notice') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'source: user, automated or notice';
    END IF;
    IF p_detector IS NOT NULL AND p_detector NOT IN ('nudenet', 'ocr', 'sightengine', 'presidio', 'fragmentation') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'detector: not a detector the sink knows';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'status', p_status,
        'counts', (
            SELECT pg_catalog.jsonb_build_object(
                'pending', pg_catalog.count(*) FILTER (WHERE r.status = 'pending'),
                'actioned', pg_catalog.count(*) FILTER (WHERE r.status = 'actioned'),
                'dismissed', pg_catalog.count(*) FILTER (WHERE r.status = 'dismissed'),
                'childSafety', pg_catalog.count(*) FILTER (WHERE r.status = 'pending' AND r.reason = 'child_safety'))
              FROM ops.reports r
        ),
        'items', COALESCE((
            SELECT pg_catalog.jsonb_agg(q.item ORDER BY q.urgent, q.pending_at, q.resolved_at DESC NULLS LAST, q.id)
              FROM (
                SELECT r.id,
                       CASE WHEN r.status = 'pending' AND r.reason = 'child_safety' THEN 0 ELSE 1 END AS urgent,
                       CASE WHEN r.status = 'pending' THEN r.created_at END AS pending_at,
                       r.resolved_at,
                       pg_catalog.jsonb_build_object(
                           'id', r.id,
                           'source', r.source,
                           'detector', r.detector,
                           'reason', r.reason,
                           'subjectType', r.reported_subject_type,
                           'subjectId', r.reported_subject_id,
                           'status', r.status,
                           'createdAt', r.created_at,
                           'resolvedAt', r.resolved_at,
                           'resolutionNotes', r.resolution_notes,
                           'snapshot', r.evidence_snapshot,
                           'notice', r.notice,
                           -- A copyright claim's seller answer, and the hold it took (MARKETPLACE SC8).
                           'counterNotice', r.counter_notice,
                           'counterNoticedAt', r.counter_noticed_at,
                           'takedown', (
                               SELECT pg_catalog.jsonb_build_object(
                                          'listingId', l.id, 'takenDownAt', l.takedown_at,
                                          'reason', l.takedown_reason, 'status', l.status)
                                 FROM catalogue.listings l
                                WHERE l.takedown_report_id = r.id
                                LIMIT 1),
                           -- The repeat counts (#496 (b), ruled both): actioned copyright claims on a
                           -- listing or service against the person who created it, and against the
                           -- workspace that owns it. Shown only; nothing acts on them (#496 (C)).
                           'strikes', CASE WHEN r.reason = 'intellectual_property'
                                            AND r.reported_subject_type IN ('listing', 'service') THEN
                               pg_catalog.jsonb_build_object(
                                   'person', CASE WHEN r.reported_user_id IS NULL THEN 0 ELSE (
                                       SELECT pg_catalog.count(*) FROM ops.reports s
                                        WHERE s.reason = 'intellectual_property' AND s.status = 'actioned'
                                          AND s.reported_subject_type IN ('listing', 'service')
                                          AND s.reported_user_id = r.reported_user_id) END,
                                   'workspace', (
                                       SELECT pg_catalog.jsonb_build_object(
                                                  'teamId', t.id, 'handle', t.slug, 'name', t.name,
                                                  'count', (
                                                      SELECT pg_catalog.count(*) FROM ops.reports s
                                                       WHERE s.reason = 'intellectual_property' AND s.status = 'actioned'
                                                         AND s.reported_subject_type IN ('listing', 'service')
                                                         AND ops.fn_report_subject_team(s.reported_subject_type,
                                                                 s.reported_subject_id, s.evidence_snapshot) = t.id))
                                         FROM org.teams t
                                        WHERE t.id = ops.fn_report_subject_team(r.reported_subject_type,
                                                         r.reported_subject_id, r.evidence_snapshot)))
                           END,
                           'author', ops.fn_report_desk_person(r.reported_user_id),
                           'reporter', ops.fn_report_desk_person(r.reporter_user_id),
                           'refusals', COALESCE((
                               SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                          'day', rc.day, 'surface', rc.surface, 'category', rc.category,
                                          'refusals', rc.refusals)
                                      ORDER BY rc.day DESC, rc.surface, rc.category)
                                 FROM ops.refusal_counts rc
                                WHERE rc.user_id = r.reported_user_id
                                  AND rc.day >= (pg_catalog.now() - pg_catalog.make_interval(days => 30))::date
                           ), '[]'::jsonb),
                           'penalties', COALESCE((
                               SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                          'penaltyType', p.penalty_type, 'sourceType', p.source_type,
                                          'severity', p.severity, 'status', p.status,
                                          'issuedAt', p.issued_at, 'expiresAt', p.expires_at)
                                      ORDER BY p.issued_at DESC)
                                 FROM (SELECT * FROM security.penalties p0
                                        WHERE p0.subject_id = r.reported_user_id
                                          AND p0.subject_type IN ('user', 'freelancer')
                                        ORDER BY p0.issued_at DESC LIMIT 10) p
                           ), '[]'::jsonb),
                           'standingPenalty', CASE WHEN r.reported_user_id IS NULL THEN 0 ELSE security.fn_standing_penalty(
                               CASE WHEN EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = r.reported_user_id)
                                    THEN 'freelancer' ELSE 'user' END,
                               r.reported_user_id) END
                       ) AS item
                  FROM ops.reports r
                 WHERE r.status = p_status
                   AND (p_source IS NULL OR r.source = p_source)
                   AND (p_detector IS NULL OR r.detector = p_detector)
                 ORDER BY 2, 3, 4 DESC NULLS LAST, 1
                 LIMIT 200
              ) q
        ), '[]'::jsonb),
        'defaults', COALESCE((SELECT pp.value FROM security.platform_params pp WHERE pp.key = 'moderation_penalty_defaults'), '{}'::jsonb),
        'max', COALESCE((SELECT pp.value FROM security.platform_params pp WHERE pp.key = 'moderation_penalty_max'),
                        '{"severity": 50, "days": 730}'::jsonb)
    );
END;
$$;

COMMENT ON FUNCTION ops.list_reports_for_review (text, text, text) IS
'The reviewer queue for /admin/reports: one status''s reports with evidence, author, refusal counts and penalties, the counts and the penalty dials. Operators only (T&S R3).';

-- The rows a report names, read now: its subject's stored row, and every row a finding's evidence names
-- by id ("ids", at most 50, the same subject type). An automated finding keeps ids only, so this is how
-- a reviewer sees what it pointed at. It reads private content, so every read is audited
-- (security.audit_logs 'report.subject_read', the operator and the report; never the content).
-- Refusals: 42501 (not an operator), P0002 (no such report).
CREATE OR REPLACE FUNCTION ops.read_report_subject (p_report uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_report ops.reports%ROWTYPE;
    v_src record;
    v_ids uuid[];
    v_subject jsonb;
    v_referenced jsonb := '[]'::jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'reports: only a platform operator can open what a report names';
    END IF;
    SELECT * INTO v_report FROM ops.reports r WHERE r.id = p_report;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'reports: no such report';
    END IF;
    SELECT * INTO v_src FROM ops.fn_report_subject_source(v_report.reported_subject_type);

    EXECUTE pg_catalog.format('SELECT to_jsonb(x) FROM (SELECT %s FROM %I.%I WHERE %I = $1) x',
                              v_src.columns, v_src.schema_name, v_src.table_name, v_src.key_column)
       INTO v_subject USING v_report.reported_subject_id;

    IF pg_catalog.jsonb_typeof(v_report.evidence_snapshot -> 'ids') = 'array' THEN
        SELECT pg_catalog.array_agg(e.v::uuid) INTO v_ids
          FROM (SELECT v FROM pg_catalog.jsonb_array_elements_text(v_report.evidence_snapshot -> 'ids') AS v
                 WHERE v ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                 LIMIT 50) e;
        IF v_ids IS NOT NULL THEN
            EXECUTE pg_catalog.format(
                'SELECT COALESCE(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) FROM (SELECT %s FROM %I.%I WHERE %I = ANY ($1)) x',
                v_src.columns, v_src.schema_name, v_src.table_name, v_src.key_column)
               INTO v_referenced USING v_ids;
        END IF;
    END IF;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (auth.uid(), 'report.subject_read', 'ops.reports', p_report,
            pg_catalog.jsonb_build_object('subjectType', v_report.reported_subject_type,
                                          'referenced', COALESCE(pg_catalog.cardinality(v_ids), 0)));

    RETURN pg_catalog.jsonb_build_object('subject', v_subject, 'referenced', v_referenced);
END;
$$;

COMMENT ON FUNCTION ops.read_report_subject (uuid) IS
'An operator opens the rows a report names (its subject now, and the ids a finding lists); audited, never logged with content (T&S R3).';

-- A reviewer resolves a pending report: dismissed (no violation) or actioned (violation verified), with
-- notes, once. resolved_by and resolved_at are set with the status in this one statement. Actioned
-- writes the author's penalty (security.fn_issue_content_penalty, R4: size and lapse default per reason,
-- capped), whose trigger moves their Standing (R5). The author of an actioned report is told, mandatory
-- (moderation.action): what was upheld and the penalty's effect, never who reported. A person who
-- reported is told only that it was reviewed (report.reviewed), whatever the outcome. Refusals: 42501,
-- P0002, 55000 (already resolved), 22023 'outcome: …' / 'notes: …' / 'severity: …' / 'days: …'.
-- Returns {id, status, penaltyId}.
CREATE OR REPLACE FUNCTION ops.resolve_report (
    p_report uuid,
    p_outcome text,
    p_notes text,
    p_severity numeric DEFAULT NULL,
    p_days integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_operator uuid := auth.uid();
    v_notes text := pg_catalog.btrim(COALESCE(p_notes, ''));
    v_report ops.reports%ROWTYPE;
    v_penalty uuid;
    v_p security.penalties%ROWTYPE;
    v_what text;
    v_why text;
    v_effect text;
    v_lifted uuid;
BEGIN
    IF v_operator IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'reports: only a platform operator can resolve a report';
    END IF;
    IF p_outcome IS NULL OR p_outcome NOT IN ('dismissed', 'actioned') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outcome: dismissed or actioned';
    END IF;
    IF pg_catalog.length(v_notes) = 0 OR pg_catalog.length(v_notes) > 2000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'notes: say what you found, in at most 2000 characters';
    END IF;
    IF p_outcome = 'dismissed' AND (p_severity IS NOT NULL OR p_days IS NOT NULL) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'severity: only an actioned report carries a penalty';
    END IF;

    SELECT * INTO v_report FROM ops.reports r WHERE r.id = p_report FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'reports: no such report';
    END IF;
    IF v_report.status <> 'pending' THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = pg_catalog.format('reports: this report was already %s', v_report.status);
    END IF;

    UPDATE ops.reports r
       SET status = p_outcome, resolution_notes = v_notes, resolved_by = v_operator, resolved_at = pg_catalog.now()
     WHERE r.id = p_report;

    -- A dismissed copyright claim lifts the hold it took (MARKETPLACE SC8, #496 (B)); an actioned one
    -- keeps it, so the listing stays off sale until an operator lifts it.
    IF p_outcome = 'dismissed' THEN
        SELECT l.id INTO v_lifted FROM catalogue.listings l WHERE l.takedown_report_id = p_report LIMIT 1;
        IF v_lifted IS NOT NULL THEN
            PERFORM ops.fn_lift_takedown(v_lifted, v_operator, 'The claim was dismissed: ' || v_notes);
        END IF;
    END IF;

    IF p_outcome = 'actioned' THEN
        v_penalty := security.fn_issue_content_penalty(p_report, p_severity, p_days);
    END IF;

    IF v_penalty IS NOT NULL THEN
        SELECT * INTO v_p FROM security.penalties p WHERE p.id = v_penalty;
        v_what := CASE v_report.reported_subject_type
            WHEN 'project_message' THEN 'a message' WHEN 'dm_message' THEN 'a message'
            WHEN 'stage_submission' THEN 'a submission' WHEN 'file' THEN 'a file'
            WHEN 'conversation' THEN 'a conversation''s name' WHEN 'ticket' THEN 'a ticket'
            WHEN 'submission_feedback' THEN 'review feedback' WHEN 'revision_request' THEN 'a revision request'
            WHEN 'scheduling_event' THEN 'a calendar entry'
            WHEN 'profile' THEN 'your profile' WHEN 'listing' THEN 'a listing'
            WHEN 'service' THEN 'a service' WHEN 'project' THEN 'a project brief'
            WHEN 'review' THEN 'a review' ELSE 'a workload report' END;
        v_why := CASE v_report.reason
            WHEN 'contact_leakage' THEN 'moving contact or payment off Projective'
            WHEN 'evasion_fragmentation' THEN 'contact details split across messages'
            WHEN 'harassment' THEN 'harassment, threats or sharing someone''s private details'
            WHEN 'hate' THEN 'hate speech or symbols'
            WHEN 'sexual_content' THEN 'sexual or explicit content'
            WHEN 'child_safety' THEN 'content that sexualises or endangers a minor'
            WHEN 'violence' THEN 'violence or graphic content'
            WHEN 'illegal_content' THEN 'illegal content or activity'
            WHEN 'spam_or_scam' THEN 'spam, a scam or fake activity'
            WHEN 'impersonation' THEN 'pretending to be someone else'
            WHEN 'intellectual_property' THEN 'using someone''s work without permission'
            ELSE 'breaking Projective''s rules' END;
        v_effect := CASE WHEN v_p.expires_at IS NULL
            THEN pg_catalog.format('Your Standing is lowered by %s points.', pg_catalog.round(v_p.severity, 2))
            ELSE pg_catalog.format('Your Standing is lowered by %s points until %s.', pg_catalog.round(v_p.severity, 2),
                                   pg_catalog.to_char(v_p.expires_at AT TIME ZONE 'UTC', 'FMDD Mon YYYY'))
        END;
        PERFORM comms.fn_notify(
            v_report.reported_user_id, 'moderation.action', 'A moderation decision on your account',
            pg_catalog.format('A Projective reviewer found that %s broke our rules on %s. %s', v_what, v_why, v_effect),
            'security.penalties', v_penalty, '{}'::jsonb, NULL);
    END IF;

    IF v_report.source = 'user' AND v_report.reporter_user_id IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v_report.reporter_user_id, 'report.reviewed', 'Your report was reviewed',
            'A Projective reviewer looked at what you reported. Thank you for telling us.',
            NULL, NULL, '{}'::jsonb, NULL);
    END IF;

    RETURN pg_catalog.jsonb_build_object('id', p_report, 'status', p_outcome, 'penaltyId', v_penalty,
                                         'liftedListingId', v_lifted);
END;
$$;

COMMENT ON FUNCTION ops.resolve_report (uuid, text, text, numeric, integer) IS
'An operator resolves a pending report, once: dismissed, or actioned with the author''s penalty and a mandatory notice; the reporter is told it was reviewed (T&S R3).';
-- #endregion

-- #region [reports] 6. Copyright notices, the takedown hold and the counter-notice (MARKETPLACE SC8)
-- Decision #496: a rights-holder needs no account (A), and an operator's takedown holds a listing off
-- sale until an operator lifts it (B). The notice regime itself — the fields a valid notice needs, the
-- counter-notice and its waiting period, the repeat-infringer rule — is counsel's (C): these doors are
-- the mechanism, behind `copyright_notices_enabled` (00005001), which no build switches on. A strike is
-- an actioned intellectual_property report on a listing; the desk counts them against the person who
-- created the listing and the workspace that owns it (#496 (b), ruled "both"), and nothing acts on the
-- count until counsel sets the rule.

-- Who is told about a listing's hold: the person who created it, and on a team's listing every active
-- member holding publish_listings (Decision #500's managers), each once. Internal.
CREATE OR REPLACE FUNCTION ops.fn_listing_sellers (p_listing uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT DISTINCT x.user_id
      FROM (
        SELECT l.owner_user_id AS user_id
          FROM catalogue.listings l
         WHERE l.id = p_listing
        UNION
        SELECT m.user_id
          FROM catalogue.listings l
          JOIN org.team_members m ON m.team_id = l.owner_team_id AND m.status = 'active'
         WHERE l.id = p_listing
           AND 'publish_listings'::org.workspace_capability = ANY (org.fn_member_capabilities('team', m.team_id, m.user_id))
      ) x
     WHERE x.user_id IS NOT NULL;
$$;

-- Where a listing's seller manages it: the team's console for a team listing, the person's otherwise.
CREATE OR REPLACE FUNCTION ops.fn_listing_console_url (p_listing uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE WHEN t.slug IS NULL THEN '/catalogue/' ELSE '/teams/' || t.slug || '/catalogue/' END
           || COALESCE(b.slug, p.slug)
      FROM catalogue.listings l
      LEFT JOIN org.teams t ON t.id = l.owner_team_id
      LEFT JOIN marketplace.service_blueprints b ON b.id = l.service_blueprint_id
      LEFT JOIN catalogue.products p ON p.id = l.product_id
     WHERE l.id = p_listing;
$$;

-- The workspace a report's listing or service belongs to: the team that owns it now, or, when the
-- listing is gone, the team its frozen snapshot names. NULL for a person's own listing. Internal.
CREATE OR REPLACE FUNCTION ops.fn_report_subject_team (p_subject_type text, p_subject_id uuid, p_snapshot jsonb)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_subject_type
        WHEN 'listing' THEN COALESCE(
            (SELECT l.owner_team_id FROM catalogue.listings l WHERE l.id = p_subject_id),
            CASE WHEN NOT EXISTS (SELECT 1 FROM catalogue.listings l WHERE l.id = p_subject_id)
                 THEN NULLIF(p_snapshot -> 'row' ->> 'owner_team_id', '')::uuid END)
        WHEN 'service' THEN (SELECT b.owner_team_id FROM marketplace.service_blueprints b WHERE b.id = p_subject_id)
    END;
$$;

-- A rights-holder's notice, filed by the public form's service AFTER its rate limit and its Turnstile
-- check (CopyrightNoticeBackendService), never through ops.file_report (#496 (A)). Service role only.
-- The notice names one listing on sale; the door freezes that listing's row as the evidence, in a listing
-- report's shape, and files a pending `notice` report of reason intellectual_property against the
-- person who created the listing, with no reporter. Re-checks the block's shape (the Zod schema is
-- CopyrightNoticeSchema), one pending notice per address and listing (23505), and five notices per
-- address per rolling 24 hours (PR429), serialised per address. Refusals: 55000 the switch is off ·
-- 22023 'field: …' a malformed notice · P0002 no listing on sale there · 23505 · PR429.
-- Returns {id, status, created_at}.
CREATE OR REPLACE FUNCTION ops.file_copyright_notice (p_listing uuid, p_notice jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_cap constant integer := 5;
    v_email text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_notice #>> '{complainant,email}', '')));
    v_listing catalogue.listings%ROWTYPE;
    v_row ops.reports%ROWTYPE;
BEGIN
    IF NOT COALESCE((SELECT pp.value = 'true'::jsonb FROM security.platform_params pp
                      WHERE pp.key = 'copyright_notices_enabled'), false) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'notices: copyright notices are not open yet';
    END IF;
    IF p_listing IS NULL OR p_notice IS NULL OR pg_catalog.jsonb_typeof(p_notice) <> 'object'
       OR pg_catalog.pg_column_size(p_notice) > 16384 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'notice: a notice is one listing and its block, at most 16 KB';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_notice #>> '{complainant,name}', ''))) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: give the name of the rights-holder or their agent';
    END IF;
    IF pg_catalog.length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'email: give an address we can reach you at';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_notice #>> '{complainant,address}', ''))) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'address: give a postal address';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_notice #>> '{work,description}', ''))) NOT BETWEEN 1 AND 2000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'work: describe the work you own';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_notice #>> '{infringement,description}', ''))) NOT BETWEEN 1 AND 4000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'infringement: say how the listing uses it';
    END IF;
    IF (p_notice #> '{statements,goodFaith}') IS DISTINCT FROM 'true'::jsonb
       OR (p_notice #> '{statements,accurate}') IS DISTINCT FROM 'true'::jsonb
       OR (p_notice #> '{statements,authorised}') IS DISTINCT FROM 'true'::jsonb THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'statements: a notice needs every statement';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_notice ->> 'signature', ''))) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'signature: sign the notice with your full name';
    END IF;

    SELECT * INTO v_listing FROM catalogue.listings l
     WHERE l.id = p_listing AND l.status = 'published' AND l.takedown_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'listing: no listing is on sale at that address';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ops.reports:notice:' || v_email, 0));
    IF EXISTS (
        SELECT 1 FROM ops.reports r
         WHERE r.source = 'notice' AND r.status = 'pending'
           AND r.reported_subject_type = 'listing' AND r.reported_subject_id = p_listing
           AND r.notice #>> '{complainant,email}' = v_email
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'notices: a notice from this address about this listing is already being reviewed';
    END IF;
    IF (
        SELECT pg_catalog.count(*) FROM ops.reports r
         WHERE r.source = 'notice' AND r.notice #>> '{complainant,email}' = v_email
           AND r.created_at > pg_catalog.now() - interval '24 hours'
    ) >= v_cap THEN
        RAISE EXCEPTION USING ERRCODE = 'PR429', MESSAGE = 'notices: too many notices from this address today';
    END IF;

    INSERT INTO ops.reports (source, reported_subject_type, reported_subject_id, reported_user_id, reason,
                             evidence_snapshot, notice)
    VALUES (
        'notice', 'listing', p_listing, v_listing.owner_user_id, 'intellectual_property',
        pg_catalog.jsonb_build_object(
            'subjectType', 'listing',
            'capturedAt', pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'row', (SELECT pg_catalog.to_jsonb(x) FROM (
                SELECT v_listing.id, v_listing.owner_user_id, v_listing.owner_team_id, v_listing.title,
                       v_listing.description_text, v_listing.kind, v_listing.status,
                       v_listing.created_at, v_listing.updated_at) x (id, owner_user_id, owner_team_id, title,
                                                                      description_text, kind, status,
                                                                      created_at, updated_at))),
        pg_catalog.jsonb_set(p_notice, '{complainant,email}', pg_catalog.to_jsonb(v_email))
    )
    RETURNING * INTO v_row;

    RETURN pg_catalog.jsonb_build_object('id', v_row.id, 'status', v_row.status, 'created_at', v_row.created_at);
END;
$$;

COMMENT ON FUNCTION ops.file_copyright_notice (uuid, jsonb) IS
'Service role only: file a rights-holder''s notice about one listing on sale as a pending `notice` report (MARKETPLACE SC8, Decision #496 (A)). Off while copyright_notices_enabled is false (55000); one pending notice per address and listing; 5 per address per 24 hours (PR429).';

-- The operator takes a listing down on a pending copyright claim (#496 (B)): the hold is set and the
-- listing paused through the status door's own write (catalogue.fn_apply_listing_status), its blueprint
-- following, in this one transaction; never a bare status write beside it. The claim stays pending: the
-- operator decides it later (ops.resolve_report), after any counter-notice. Tells the listing's sellers
-- (moderation.action, mandatory) with the operator's reason; the complainant's address is answered to
-- the operator's service, which mails them. Audited. Refusals: 42501 not an operator · 22023 'reason: …'
-- or 'report: …' · P0002 no such report or listing · 55000 already decided, or already held.
-- Returns {listingId, reportId, status, complainant: {name, email} | null}.
CREATE OR REPLACE FUNCTION ops.take_down_listing (p_report uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_operator uuid := auth.uid();
    v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
    v_report ops.reports%ROWTYPE;
    v_listing_id uuid;
    v_listing catalogue.listings%ROWTYPE;
    v_seller uuid;
    v_url text;
BEGIN
    IF v_operator IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'reports: only a platform operator can take a listing down';
    END IF;
    IF pg_catalog.length(v_reason) NOT BETWEEN 1 AND 2000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'reason: say why the listing is coming down, in at most 2000 characters';
    END IF;

    SELECT * INTO v_report FROM ops.reports r WHERE r.id = p_report FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'reports: no such report';
    END IF;
    IF v_report.status <> 'pending' THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = pg_catalog.format('reports: this report was already %s', v_report.status);
    END IF;
    IF v_report.reason <> 'intellectual_property' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'report: only a copyright claim takes a listing down';
    END IF;
    v_listing_id := CASE v_report.reported_subject_type
        WHEN 'listing' THEN v_report.reported_subject_id
        WHEN 'service' THEN (SELECT l.id FROM catalogue.listings l
                              WHERE l.service_blueprint_id = v_report.reported_subject_id ORDER BY l.id LIMIT 1)
    END;
    IF v_listing_id IS NULL AND v_report.reported_subject_type NOT IN ('listing', 'service') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'report: this report does not name a listing';
    END IF;

    SELECT * INTO v_listing FROM catalogue.listings l WHERE l.id = v_listing_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'listing: that listing no longer exists';
    END IF;
    IF v_listing.takedown_at IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'listing: this listing is already taken down';
    END IF;

    -- Off sale first, through the status door's write; then the hold, which a published row refuses.
    IF v_listing.status = 'published' THEN
        PERFORM catalogue.fn_apply_listing_status(v_listing_id, 'paused');
    END IF;
    UPDATE catalogue.listings l
       SET takedown_at = pg_catalog.now(), takedown_by = v_operator, takedown_reason = v_reason,
           takedown_report_id = p_report, updated_at = pg_catalog.now()
     WHERE l.id = v_listing_id;

    v_url := ops.fn_listing_console_url(v_listing_id);
    FOR v_seller IN SELECT s FROM ops.fn_listing_sellers(v_listing_id) s ORDER BY 1 LOOP
        PERFORM comms.fn_notify(
            v_seller, 'moderation.action', 'A listing was taken down',
            pg_catalog.format('“%s” is off sale after a copyright claim. The reviewer''s reason: %s It stays off sale until a reviewer lifts the hold; you can answer the claim with a counter-notice from the listing.',
                              v_listing.title, v_reason),
            'catalogue.listings', v_listing_id, '{}'::jsonb, NULL, NULL, NULL, NULL, v_url);
    END LOOP;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_operator, 'listing.taken_down', 'catalogue.listings', v_listing_id,
            pg_catalog.jsonb_build_object('reportId', p_report, 'source', v_report.source));

    RETURN pg_catalog.jsonb_build_object(
        'listingId', v_listing_id,
        'reportId', p_report,
        'status', (SELECT l.status FROM catalogue.listings l WHERE l.id = v_listing_id),
        'complainant', CASE WHEN v_report.source = 'notice' THEN pg_catalog.jsonb_build_object(
            'name', v_report.notice #>> '{complainant,name}',
            'email', v_report.notice #>> '{complainant,email}') END);
END;
$$;

COMMENT ON FUNCTION ops.take_down_listing (uuid, text) IS
'An operator takes the listing a pending copyright claim names off sale and holds it there (MARKETPLACE SC8, Decision #496 (B)): paused through the status door''s write, held, its sellers told, audited.';

-- Lift a hold (internal): the hold's columns go empty, the listing keeps its status (paused, for its
-- seller to publish again), its sellers are told, and the lift is audited with the operator's words.
-- Shared by the operator's lift door and a dismissed claim (ops.resolve_report).
CREATE OR REPLACE FUNCTION ops.fn_lift_takedown (p_listing uuid, p_operator uuid, p_notes text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_listing catalogue.listings%ROWTYPE;
    v_report ops.reports%ROWTYPE;
    v_seller uuid;
    v_url text;
BEGIN
    SELECT * INTO v_listing FROM catalogue.listings l WHERE l.id = p_listing FOR UPDATE;
    SELECT * INTO v_report FROM ops.reports r WHERE r.id = v_listing.takedown_report_id;

    UPDATE catalogue.listings l
       SET takedown_at = NULL, takedown_by = NULL, takedown_reason = NULL, takedown_report_id = NULL,
           updated_at = pg_catalog.now()
     WHERE l.id = p_listing;

    v_url := ops.fn_listing_console_url(p_listing);
    FOR v_seller IN SELECT s FROM ops.fn_listing_sellers(p_listing) s ORDER BY 1 LOOP
        PERFORM comms.fn_notify(
            v_seller, 'moderation.action', 'A listing''s hold was lifted',
            pg_catalog.format('The hold on “%s” has been lifted. It is %s: publish it again whenever you are ready.',
                              v_listing.title, v_listing.status),
            'catalogue.listings', p_listing, '{}'::jsonb, NULL, NULL, NULL, NULL, v_url);
    END LOOP;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (p_operator, 'listing.takedown_lifted', 'catalogue.listings', p_listing,
            pg_catalog.jsonb_build_object('reportId', v_listing.takedown_report_id, 'notes', p_notes));

    RETURN pg_catalog.jsonb_build_object(
        'listingId', p_listing,
        'reportId', v_listing.takedown_report_id,
        'status', v_listing.status,
        'complainant', CASE WHEN v_report.source = 'notice' THEN pg_catalog.jsonb_build_object(
            'name', v_report.notice #>> '{complainant,name}',
            'email', v_report.notice #>> '{complainant,email}') END);
END;
$$;

-- The operator lifts a hold for a reason the claim's own resolution does not carry (a complainant's
-- withdrawal after the claim was actioned; a counter-notice's waiting period ended with no word, as
-- counsel words it). Refusals: 42501 not an operator · 22023 'notes: …' · P0002 no such listing ·
-- 55000 not held. Returns what ops.fn_lift_takedown answers.
CREATE OR REPLACE FUNCTION ops.lift_listing_takedown (p_listing uuid, p_notes text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_operator uuid := auth.uid();
    v_notes text := pg_catalog.btrim(COALESCE(p_notes, ''));
    v_held timestamptz;
BEGIN
    IF v_operator IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'reports: only a platform operator can lift a takedown';
    END IF;
    IF pg_catalog.length(v_notes) NOT BETWEEN 1 AND 2000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'notes: say why the hold is lifted, in at most 2000 characters';
    END IF;
    SELECT l.takedown_at INTO v_held FROM catalogue.listings l WHERE l.id = p_listing FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'listing: that listing no longer exists';
    END IF;
    IF v_held IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'listing: this listing is not taken down';
    END IF;
    RETURN ops.fn_lift_takedown(p_listing, v_operator, v_notes);
END;
$$;

COMMENT ON FUNCTION ops.lift_listing_takedown (uuid, text) IS
'An operator lifts a listing''s takedown hold, with notes (MARKETPLACE SC8, Decision #496 (B)): the listing stays paused for its seller, who is told; audited.';

-- The seller answers a takedown: someone who manages the listing (catalogue.fn_manages_listing) files
-- one counter-notice on the claim the hold answers, while it is pending. Its fields are counsel's
-- (#496 (C)); the Zod schema is CounterNoticeSchema, re-checked here. The complainant is told by the
-- seller's service, which reads the address as the service role (never answered to the seller).
-- Refusals: 42501 signed out / not a manager · 22023 'field: …' · 55000 not held, or the claim is decided ·
-- P0002 the hold names no claim · 23505 already answered. Returns {reportId, counterNoticedAt}.
CREATE OR REPLACE FUNCTION ops.file_counter_notice (p_listing uuid, p_counter jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_listing catalogue.listings%ROWTYPE;
    v_report ops.reports%ROWTYPE;
    v_at timestamptz := pg_catalog.now();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sign in to answer a takedown';
    END IF;
    IF NOT catalogue.fn_manages_listing(p_listing) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only someone who manages this listing can answer its takedown';
    END IF;
    IF p_counter IS NULL OR pg_catalog.jsonb_typeof(p_counter) <> 'object'
       OR pg_catalog.pg_column_size(p_counter) > 16384 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'counter: a counter-notice is one block, at most 16 KB';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_counter ->> 'name', ''))) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: give your full name';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_counter ->> 'address', ''))) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'address: give a postal address for the claimant to reach you';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_counter ->> 'explanation', ''))) NOT BETWEEN 1 AND 4000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'explanation: say why the listing was taken down by mistake';
    END IF;
    IF (p_counter #> '{statements,mistake}') IS DISTINCT FROM 'true'::jsonb
       OR (p_counter #> '{statements,consent}') IS DISTINCT FROM 'true'::jsonb THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'statements: a counter-notice needs every statement';
    END IF;
    IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_counter ->> 'signature', ''))) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'signature: sign with your full name';
    END IF;

    SELECT * INTO v_listing FROM catalogue.listings l WHERE l.id = p_listing FOR UPDATE;
    IF v_listing.takedown_at IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'counter: this listing is not taken down';
    END IF;
    SELECT * INTO v_report FROM ops.reports r WHERE r.id = v_listing.takedown_report_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'counter: this hold names no claim to answer';
    END IF;
    IF v_report.counter_notice IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'counter: this claim has already been answered';
    END IF;
    IF v_report.status <> 'pending' THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'counter: this claim has already been decided';
    END IF;

    UPDATE ops.reports r
       SET counter_notice = p_counter, counter_notice_by = v_uid, counter_noticed_at = v_at
     WHERE r.id = v_report.id;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'report.counter_notice', 'ops.reports', v_report.id,
            pg_catalog.jsonb_build_object('listingId', p_listing));

    RETURN pg_catalog.jsonb_build_object('reportId', v_report.id, 'counterNoticedAt', v_at);
END;
$$;

COMMENT ON FUNCTION ops.file_counter_notice (uuid, jsonb) IS
'Someone who manages a held listing answers the copyright claim behind the hold with one counter-notice, while it is pending (MARKETPLACE SC8, Decision #496); recorded on the report, audited.';

-- What a listing's managers see of its hold: when, the operator's reason, and whether a counter-notice
-- was sent. NULL when the listing is not held or the caller does not manage it; never the claim itself
-- (how much of it a seller is shown is counsel's, #496 (A)).
CREATE OR REPLACE FUNCTION ops.get_listing_takedown (p_listing uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.jsonb_build_object(
               'takenDownAt', l.takedown_at,
               'reason', l.takedown_reason,
               'counterNoticedAt', r.counter_noticed_at,
               'claimDecided', COALESCE(r.status <> 'pending', false))
      FROM catalogue.listings l
      LEFT JOIN ops.reports r ON r.id = l.takedown_report_id
     WHERE l.id = p_listing
       AND l.takedown_at IS NOT NULL
       AND catalogue.fn_manages_listing(p_listing);
$$;

COMMENT ON FUNCTION ops.get_listing_takedown (uuid) IS
'A held listing''s hold as its managers see it: {takenDownAt, reason, counterNoticedAt, claimDecided}; NULL otherwise (MARKETPLACE SC8).';
-- #endregion

-- #region [tier3] 6. The Tier 3 queue's doors (T&S SN6; EPI §6.2; Decision #340, ruling T2.2, T4)
-- The drain (ModerationBackendService.drainQueue, as service_role) leases rows, reads each message and
-- its sender's fragmentation window, and finishes or backs off each row. All four are service_role
-- only (00002510); the queue holds no text, and these hand the stored body to the drain alone, which
-- sends it to the self-hosted safety node and nowhere else (EPI §3.5).

-- Lease up to p_limit rows for two minutes: never-leased rows, and rows whose lease or back-off has run
-- out, oldest first, skipping rows another drain holds (FOR UPDATE SKIP LOCKED).
CREATE OR REPLACE FUNCTION ops.lease_moderation_queue (p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, message_kind text, message_id uuid, reason text, attempts integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    UPDATE ops.moderation_queue q
       SET leased_until = pg_catalog.now() + interval '2 minutes'
     WHERE q.id IN (
        SELECT c.id FROM ops.moderation_queue c
         WHERE c.leased_until IS NULL OR c.leased_until < pg_catalog.now()
         ORDER BY c.enqueued_at, c.id
         LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500))
         FOR UPDATE SKIP LOCKED)
    RETURNING q.id, q.message_kind, q.message_id, q.reason, q.attempts;
END;
$$;

COMMENT ON FUNCTION ops.lease_moderation_queue (integer) IS
'Leases up to p_limit (1–500) Tier 3 queue rows for two minutes, oldest first, skipping locked rows and rows still leased or backed off (T&S SN6). service_role only.';

-- The drained rows, gone.
CREATE OR REPLACE FUNCTION ops.complete_moderation_queue (p_ids uuid[])
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH gone AS (DELETE FROM ops.moderation_queue q WHERE q.id = ANY (p_ids) RETURNING 1)
    SELECT pg_catalog.count(*)::integer FROM gone;
$$;

COMMENT ON FUNCTION ops.complete_moderation_queue (uuid[]) IS
'Deletes the Tier 3 queue rows a drain has scored (T&S SN6). service_role only.';

-- A failed attempt (the node down, a typed 503): counted, its error code kept, and the row backed off
-- 2^attempts minutes, at most an hour. It waits (fail open, EPI §3.2): Tier 2 already holds.
CREATE OR REPLACE FUNCTION ops.retry_moderation_queue (p_id uuid, p_error text)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE ops.moderation_queue q
       SET attempts = q.attempts + 1,
           last_error = pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(p_error), ''), 'error'), 64),
           leased_until = pg_catalog.now()
               + LEAST(interval '1 minute' * pg_catalog.power(2, LEAST(q.attempts, 10)), interval '1 hour')
     WHERE q.id = p_id;
$$;

COMMENT ON FUNCTION ops.retry_moderation_queue (uuid, text) IS
'Records a failed Tier 3 attempt on a queue row (its error code, never a payload) and backs it off 2^attempts minutes, at most an hour (T&S SN6). service_role only.';

-- One protected surface row as Tier 3 reads it (T&S P2c step 6): its author, the text its reader sees,
-- one string a line, and when it was written. Nothing for a row that is gone, an entity channel, or a
-- conversation with no name.
--   conversation        a group's name; its creator;
--   ticket              title, description, checklist and due-date note; no author (a ticket keeps none);
--   stage_submission    title, notes and description; the submitter;
--   submission_feedback the review feedback; the reviewer;
--   revision_request    the reason; the person who asked;
--   scheduling_event    title and agenda; the person who wrote the entry;
--   file                the name the person it reached is shown (comms.fn_mask_file_name); its owner.
-- Internal: ops.tier3_window reads it.
CREATE OR REPLACE FUNCTION ops.fn_tier3_surface (p_kind text, p_id uuid)
RETURNS TABLE (id uuid, author uuid, body text, created_at timestamp with time zone)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT t.id, t.created_by_user_id, t.title, t.created_at
      FROM comms.dm_threads t
     WHERE p_kind = 'conversation' AND t.id = p_id AND t.kind <> 'entity_channel'::comms.conversation_kind
    UNION ALL
    SELECT k.id, NULL::uuid,
           pg_catalog.concat_ws(E'\n', k.title, comms.fn_jsonb_text(k.description), comms.fn_jsonb_text(k.tasks),
                                k.due_date_proposed_note),
           COALESCE(k.updated_at, k.created_at)
      FROM projects.tickets k
     WHERE p_kind = 'ticket' AND k.id = p_id
    UNION ALL
    SELECT s.id, s.submitted_by,
           pg_catalog.concat_ws(E'\n', s.title, s.notes, comms.fn_jsonb_text(s.description)), s.created_at
      FROM projects.stage_submissions s
     WHERE p_kind = 'stage_submission' AND s.id = p_id
    UNION ALL
    SELECT s.id, s.reviewed_by, comms.fn_jsonb_text(s.feedback), COALESCE(s.reviewed_at, s.updated_at)
      FROM projects.stage_submissions s
     WHERE p_kind = 'submission_feedback' AND s.id = p_id
    UNION ALL
    SELECT r.id, r.requested_by, r.reason, r.created_at
      FROM projects.stage_revision_requests r
     WHERE p_kind = 'revision_request' AND r.id = p_id
    UNION ALL
    SELECT e.id, e.created_by,
           pg_catalog.concat_ws(E'\n', e.title, comms.fn_markup_shown_text(e.description)),
           COALESCE(e.updated_at, e.created_at)
      FROM scheduling.events e
     WHERE p_kind = 'scheduling_event' AND e.id = p_id
    UNION ALL
    SELECT i.id, i.owner_user_id, comms.fn_mask_file_name(i.display_name), i.created_at
      FROM files.items i
     WHERE p_kind = 'file' AND i.id = p_id;
$$;

-- One message and its sender's fragmentation window (T2.2): the stored row, and every message the same
-- sender sent into the same room or conversation in the p_minutes before it, at most p_max in all,
-- oldest first, read here at drain time so no second copy of any body exists. The subject is flagged;
-- deleted messages are left out. Answers nothing when the message is gone. For each message it also
-- says whether a pending automated finding already names it, a Presidio one as its subject or a
-- fragmentation one among its ids, so the drain files one episode once.
CREATE OR REPLACE FUNCTION ops.tier3_window (
    p_kind text,
    p_message uuid,
    p_minutes integer DEFAULT 5,
    p_max integer DEFAULT 8
)
RETURNS TABLE (message_id uuid, sender_user_id uuid, body text, pii_masked boolean, created_at timestamp with time zone,
               is_subject boolean, leak_pending boolean, fragment_pending boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_minutes integer := GREATEST(1, LEAST(COALESCE(p_minutes, 5), 60));
    v_max integer := GREATEST(1, LEAST(COALESCE(p_max, 8), 50));
BEGIN
    IF p_kind = 'dm_message' THEN
        RETURN QUERY
        SELECT w.id, w.sender_user_id, w.body, w.pii_masked, w.created_at, w.id = p_message,
               EXISTS (SELECT 1 FROM ops.reports r
                        WHERE r.status = 'pending' AND r.source = 'automated' AND r.detector = 'presidio'
                          AND r.reported_subject_type = p_kind AND r.reported_subject_id = w.id),
               EXISTS (SELECT 1 FROM ops.reports r
                        WHERE r.status = 'pending' AND r.source = 'automated' AND r.detector = 'fragmentation'
                          AND r.reported_subject_type = p_kind
                          AND (r.evidence_snapshot -> 'ids') ? (w.id::text))
          FROM (
            SELECT m.id, m.sender_user_id, m.body, m.pii_masked, m.created_at
              FROM comms.dm_messages s
              JOIN comms.dm_messages m
                ON m.thread_id = s.thread_id AND m.sender_user_id = s.sender_user_id
               AND m.created_at <= s.created_at
               AND m.created_at > s.created_at - pg_catalog.make_interval(mins => v_minutes)
               AND m.deleted_at IS NULL
             WHERE s.id = p_message AND s.deleted_at IS NULL
             ORDER BY m.created_at DESC, m.id DESC
             LIMIT v_max) w
         ORDER BY w.created_at, w.id;
    ELSIF p_kind = 'project_message' THEN
        RETURN QUERY
        SELECT w.id, w.sender_user_id, w.body, w.pii_masked, w.created_at, w.id = p_message,
               EXISTS (SELECT 1 FROM ops.reports r
                        WHERE r.status = 'pending' AND r.source = 'automated' AND r.detector = 'presidio'
                          AND r.reported_subject_type = p_kind AND r.reported_subject_id = w.id),
               EXISTS (SELECT 1 FROM ops.reports r
                        WHERE r.status = 'pending' AND r.source = 'automated' AND r.detector = 'fragmentation'
                          AND r.reported_subject_type = p_kind
                          AND (r.evidence_snapshot -> 'ids') ? (w.id::text))
          FROM (
            SELECT m.id, m.sender_user_id, m.body, m.pii_masked, m.created_at
              FROM comms.project_messages s
              JOIN comms.project_messages m
                ON m.channel_id = s.channel_id AND m.sender_user_id = s.sender_user_id
               AND m.created_at <= s.created_at
               AND m.created_at > s.created_at - pg_catalog.make_interval(mins => v_minutes)
               AND m.deleted_at IS NULL
             WHERE s.id = p_message AND s.deleted_at IS NULL
             ORDER BY m.created_at DESC, m.id DESC
             LIMIT v_max) w
         ORDER BY w.created_at, w.id;
    ELSIF p_kind IN ('conversation', 'ticket', 'stage_submission', 'submission_feedback', 'revision_request',
                     'scheduling_event', 'file') THEN
        -- A protected surface row (T&S P2c) is scored alone: one row, the subject, with the text its reader
        -- sees and who wrote it (a ticket names no author: NULL, and its reviewer reads its history).
        RETURN QUERY
        SELECT s.id, s.author, s.body,
               EXISTS (SELECT 1 FROM ops.moderation_queue q
                        WHERE q.message_kind = p_kind AND q.message_id = s.id AND q.reason = 'near_miss'),
               s.created_at, true,
               EXISTS (SELECT 1 FROM ops.reports r
                        WHERE r.status = 'pending' AND r.source = 'automated' AND r.detector = 'presidio'
                          AND r.reported_subject_type = p_kind AND r.reported_subject_id = s.id),
               false
          FROM ops.fn_tier3_surface(p_kind, p_message) s
         WHERE COALESCE(s.body, '') <> '';
    ELSE
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'tier3: an unknown queue kind';
    END IF;
END;
$$;

COMMENT ON FUNCTION ops.tier3_window (text, uuid, integer, integer) IS
'A Tier 3 subject message and its sender''s fragmentation window: their messages into the same room or conversation in the p_minutes before it, at most p_max, oldest first, deleted ones left out, each with whether a pending Presidio or fragmentation finding already names it (T&S SN6, ruling T2.2). A protected surface row (T&S P2c) answers alone, through ops.fn_tier3_surface. Read at drain time, so no copy of a body is kept. service_role only.';
-- #endregion
