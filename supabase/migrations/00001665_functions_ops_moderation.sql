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
        RETURN NEW;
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
'Keeps an ops.reports row a record: the reporter is checked on INSERT (#496 (d)); afterwards only pending → dismissed | actioned moves, and the erasure FKs may go to NULL (T&S R1).';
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
            'id, reporter_user_id, ticket_id, reason, claimed_intensity, reported_intensity, status, created_at')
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

    IF p_outcome = 'actioned' THEN
        v_penalty := security.fn_issue_content_penalty(p_report, p_severity, p_days);
    END IF;

    IF v_penalty IS NOT NULL THEN
        SELECT * INTO v_p FROM security.penalties p WHERE p.id = v_penalty;
        v_what := CASE v_report.reported_subject_type
            WHEN 'project_message' THEN 'a message' WHEN 'dm_message' THEN 'a message'
            WHEN 'stage_submission' THEN 'a submission' WHEN 'file' THEN 'a file'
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

    RETURN pg_catalog.jsonb_build_object('id', p_report, 'status', p_outcome, 'penaltyId', v_penalty);
END;
$$;

COMMENT ON FUNCTION ops.resolve_report (uuid, text, text, numeric, integer) IS
'An operator resolves a pending report, once: dismissed, or actioned with the author''s penalty and a mandatory notice; the reporter is told it was reviewed (T&S R3).';
-- #endregion
