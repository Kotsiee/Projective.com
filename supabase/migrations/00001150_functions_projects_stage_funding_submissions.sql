-- ============================================================================
-- 00001150 functions projects stage funding submissions
-- Consolidated verbatim from: 0120_submissions_engine.sql, 0305_stage_funding_payout.sql, 0311_e7_private_channels_pii_handover.sql
-- ============================================================================

-- #endregion

-- #region 1b. The review clock — the ghosting auto-approve's dials, approvers and reminders (PM-GH1)
-- A submission the client neither approves nor disputes is approved `submission_auto_approve_days` (14)
-- after it was SENT (`stage_submissions.sent_at`, FBP DB13; a row sent before that column existed reads
-- its `created_at`), through the reviewer's own Accept body (projects.fn_auto_approve_stale_submissions,
-- Decision #337 ruling P3 D-9 (a), #599). Whoever can approve it is reminded on each of
-- `submission_reminder_days` ([7, 13]) after it was sent. Both dials are seeded in 00005001 and mirrored
-- in @projective/types (SUBMISSION_AUTO_APPROVE_DAYS, SUBMISSION_REMINDER_DAYS) under a contract test;
-- a dial missing or not a number reads its seeded value. Internal.
CREATE OR REPLACE FUNCTION projects.fn_submission_auto_approve_days()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT GREATEST(COALESCE((
        SELECT CASE WHEN pg_catalog.jsonb_typeof(p.value) = 'number' THEN (p.value #>> '{}')::numeric::integer END
          FROM security.platform_params p
         WHERE p.key = 'submission_auto_approve_days'),
        14), 1);
$$;

-- The reminder days, ascending, each inside the window (1 … days − 1). An empty array sends none.
CREATE OR REPLACE FUNCTION projects.fn_submission_reminder_days()
RETURNS integer[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT ARRAY(
            SELECT DISTINCT x.d
              FROM (SELECT (e #>> '{}')::numeric::integer AS d
                      FROM pg_catalog.jsonb_array_elements(p.value) e
                     WHERE pg_catalog.jsonb_typeof(e) = 'number') x
             WHERE x.d BETWEEN 1 AND projects.fn_submission_auto_approve_days() - 1
             ORDER BY x.d)
          FROM security.platform_params p
         WHERE p.key = 'submission_reminder_days' AND pg_catalog.jsonb_typeof(p.value) = 'array'),
        ARRAY[7, 13]);
$$;

-- Who may approve a submission, so who is reminded of it and told when it is approved automatically:
-- the client person (a seller-owned service's buyer, else the project's owner) and, on a business
-- project, every active member of the paying business holding `hire`, the capability an Accept asks
-- of a business actor (projects.fn_assert_business_actor). Never the person who sent it.
CREATE OR REPLACE FUNCTION projects.fn_submission_approvers(p_submission_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT ARRAY(
        SELECT DISTINCT x.uid
          FROM (
              SELECT COALESCE(p.client_user_id, p.owner_user_id) AS uid, ss.submitted_by
                FROM projects.stage_submissions ss
                JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
                JOIN projects.projects p ON p.id = ps.project_id
               WHERE ss.id = p_submission_id
              UNION
              SELECT m.user_id, ss.submitted_by
                FROM projects.stage_submissions ss
                JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
                JOIN projects.projects p ON p.id = ps.project_id
                JOIN org.business_members m ON m.business_id = p.client_business_id AND m.status = 'active'
               WHERE ss.id = p_submission_id
                 AND 'hire'::org.workspace_capability
                     = ANY (org.fn_member_capabilities('business', p.client_business_id, m.user_id))
          ) x
         WHERE x.uid IS NOT NULL AND x.uid IS DISTINCT FROM x.submitted_by
         ORDER BY x.uid);
$$;

-- Queues a sent submission's reminders: one per approver per reminder day, at the send time plus that
-- many days, keyed `submission:<id>:auto_approve:<day>:<user>` so arming it again moves rather than
-- repeats them. A day already past (a row sent long ago) is skipped. Returns how many it queued.
CREATE OR REPLACE FUNCTION projects.fn_arm_submission_reminders(p_submission_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v record;
    v_days integer := projects.fn_submission_auto_approve_days();
    v_day integer;
    v_left integer;
    v_uid uuid;
    v_at timestamptz;
    v_count integer := 0;
BEGIN
    SELECT ss.id, ss.title, COALESCE(ss.sent_at, ss.created_at) AS sent, p.id AS project_id
      INTO v
      FROM projects.stage_submissions ss
      JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE ss.id = p_submission_id AND ss.status = 'pending_review';
    IF v.id IS NULL THEN
        RETURN 0;
    END IF;

    FOREACH v_day IN ARRAY projects.fn_submission_reminder_days() LOOP
        v_at := v.sent + pg_catalog.make_interval(days => v_day);
        CONTINUE WHEN v_at <= pg_catalog.now();
        v_left := v_days - v_day;
        FOREACH v_uid IN ARRAY projects.fn_submission_approvers(p_submission_id) LOOP
            IF comms.fn_enqueue(
                v_uid, 'submission.awaiting_review', 'A submission is waiting for your review',
                pg_catalog.format('"%s" is approved automatically %s unless you approve it or ask for changes first.',
                    v.title, CASE WHEN v_left = 1 THEN 'tomorrow' ELSE pg_catalog.format('in %s days', v_left) END),
                v_at, pg_catalog.format('submission:%s:auto_approve:%s:%s', v.id, v_day, v_uid),
                'projects.stage_submissions', v.id,
                pg_catalog.jsonb_build_object(
                    'reminder_day', v_day,
                    'auto_approve_at', v.sent + pg_catalog.make_interval(days => v_days)),
                'project', v.project_id, NULL, NULL, 'reminder'
            ) IS NOT NULL THEN
                v_count := v_count + 1;
            END IF;
        END LOOP;
    END LOOP;
    RETURN v_count;
END;
$$;

-- The clock follows the row (AFTER INSERT OR UPDATE OF status, bound in 00001820). Entering
-- `pending_review` arms the reminders, whichever door sent it (submit_deliverable,
-- send_submission_draft, the Review column's own row). Leaving it cancels every reminder still queued
-- for it, whatever ended the wait: a verdict, a paid round funded, a move out of review, a stage settled
-- or exited, a dispute's ruling, or the auto-approve itself.
CREATE OR REPLACE FUNCTION projects.tg_submission_review_clock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.status = 'pending_review'
       AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending_review') THEN
        PERFORM projects.fn_arm_submission_reminders(NEW.id);
    ELSIF TG_OP = 'UPDATE' AND OLD.status = 'pending_review'
          AND NEW.status IS DISTINCT FROM 'pending_review' THEN
        PERFORM comms.fn_cancel_queued(NULL, 'projects.stage_submissions', NEW.id);
    END IF;
    RETURN NULL;
END;
$$;

-- #endregion

-- #region 2. Serializer — one submission row (+ its files) as jsonb
-- Shared shape returned by every submission RPC so the frontend contract stays stable. File URLs are
-- resolved client-side via the files API from `file_id`; we return durable metadata here.
CREATE OR REPLACE FUNCTION projects.fn_serialize_submission(p_submission_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, files, auth
AS $$
    SELECT jsonb_build_object(
        'id', ss.id,
        'number', COALESCE(ss.number, 0),
        'title', ss.title,
        'ticketId', ss.ticket_id,
        'stageId', ss.project_stage_id,
        'description', ss.description,
        'checkedItemIds', ss.checked_item_ids,
        'status', ss.status,
        'submittedAt', ss.created_at,
        'reviewedAt', ss.reviewed_at,
        -- When the ghosting auto-approve accepts it (#599): sent + the window, while it awaits review.
        'autoApproveAt', CASE WHEN ss.status = 'pending_review'
            THEN COALESCE(ss.sent_at, ss.created_at)
                 + make_interval(days => projects.fn_submission_auto_approve_days()) END,
        'authorId', ss.submitted_by,
        'authorName', COALESCE(NULLIF(TRIM(CONCAT_WS(' ', up.first_name, up.last_name)), ''), up.username),
        'feedback', ss.feedback,
        'revisionOf', ss.revision_of,
        'files', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', fi.id,
                'name', fi.display_name,
                'mimeType', fi.mime_type,
                'size', fi.size_bytes,
                'url', ''
            ) ORDER BY fi.display_name)
            FROM projects.submission_files sf
            JOIN files.items fi ON fi.id = sf.file_id
            WHERE sf.submission_id = ss.id
        ), '[]'::jsonb)
    )
    FROM projects.stage_submissions ss
    LEFT JOIN org.users_public up ON up.user_id = ss.submitted_by
    WHERE ss.id = p_submission_id;
$$;

-- #endregion

-- #region 3. get_stage_submissions — read-model for the Submissions surface
CREATE OR REPLACE FUNCTION projects.get_stage_submissions(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, org, files, auth
AS $$
DECLARE
    v_result jsonb;
BEGIN
    IF NOT projects.has_project_access(p_project_id) THEN
        RAISE EXCEPTION 'You do not have access to this project.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT COALESCE(jsonb_agg(projects.fn_serialize_submission(ss.id) ORDER BY ss.created_at DESC), '[]'::jsonb)
        INTO v_result
    FROM projects.stage_submissions ss
    WHERE ss.project_stage_id = p_stage_id
        AND EXISTS (SELECT 1 FROM projects.project_stages ps WHERE ps.id = ss.project_stage_id AND ps.project_id = p_project_id);

    RETURN v_result;
END;
$$;

-- #endregion

-- #region 4. The review door — submit_deliverable · send_submission_draft
-- A submission reaches the client's review queue through exactly these two RPCs: submit_deliverable
-- files a new one, send_submission_draft sends a draft the caller already holds. Both run the same
-- three internal steps, so a sent draft and a fresh submission are indistinguishable afterwards:
--   fn_assert_can_submit     the ticket is in the stage, the caller is its assignee or an active member
--                            of the stage's accepted team (the payee fn_hold_ticket_escrow resolves).
--   fn_link_submission_files every file exists and is the caller's (or their team's); refused, never skipped.
--   fn_enter_review          resolves the ticket's open revision rounds (Decision #167), records
--                            revision_of, and moves the ticket into "Review" (in_review).
-- The submission is pending_review *before* the ticket flips, so the Kanban ledger trigger
-- (fn_ticket_review_submission) sees it and skips its placeholder.

-- Who reads an unsent draft (Decision #338, ruling P5 (d)): its submitter, and the active members of the
-- team whose live seat on the stage the submitter works under. The caller and the submitter must both be
-- active members of a team holding an `assigned` or `accepted` seat on the stage (the live set
-- projects.fn_holds_live_seat reads). The "View submissions" and "Insert own submissions" policies call
-- it, and a policy runs as the invoking role, so it is granted to `authenticated` (00002510). It answers
-- only about auth.uid().
CREATE OR REPLACE FUNCTION projects.fn_shares_submitter_team(p_stage_id uuid, p_submitter uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL AND p_stage_id IS NOT NULL AND p_submitter IS NOT NULL AND EXISTS (
        SELECT 1
          FROM projects.stage_assignments sa
          JOIN org.team_members mine ON mine.team_id = sa.team_id
           AND mine.user_id = auth.uid() AND mine.status = 'active'
          JOIN org.team_members theirs ON theirs.team_id = sa.team_id
           AND theirs.user_id = p_submitter AND theirs.status = 'active'
         WHERE sa.project_stage_id = p_stage_id
           AND sa.assignee_type = 'team'
           AND sa.team_id IS NOT NULL
           AND sa.status IN ('assigned', 'accepted')
    );
$$;

-- The next number on a stage, under the stage's numbering lock (PM-WP9). The lock is held to the end of
-- the transaction, so a second insert on the same stage waits for the first to commit and then reads
-- its row: VOLATILE, so the MAX below takes a fresh snapshot after the wait. Internal: called by the
-- numbering trigger and by send_submission_draft for a draft older than numbering at insert.
CREATE OR REPLACE FUNCTION projects.fn_next_submission_number(p_stage_id uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_number integer;
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('submission_number:' || p_stage_id::text));
    SELECT COALESCE(MAX(ss.number), 0) + 1 INTO v_number
      FROM projects.stage_submissions ss
     WHERE ss.project_stage_id = p_stage_id;
    RETURN v_number;
END;
$$;

-- Every submission is numbered when it is inserted, drafts included (PM-WP9; audit D14): the number is
-- the submission's address inside its stage (`/submissions/stg-…/<handle>/<number>`), so a draft needs
-- one before it is sent, and sending keeps it. A number the inserter names is ignored, so no client picks
-- its own address; only a session with no user (the seeds) keeps the number it names, and the UNIQUE
-- (project_stage_id, number) still refuses a collision. An abandoned draft leaves a gap, which is allowed.
-- DEFINER, because the MAX must count rows the inserter cannot read (another submitter's draft).
-- BEFORE INSERT, bound in 00001820.
CREATE OR REPLACE FUNCTION projects.fn_assign_submission_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL AND NEW.number IS NOT NULL THEN
        RETURN NEW;
    END IF;
    NEW.number := projects.fn_next_submission_number(NEW.project_stage_id);
    RETURN NEW;
END;
$$;

-- Locks the ticket so two submissions on it resolve its revision rounds one after the other.
CREATE OR REPLACE FUNCTION projects.fn_assert_can_submit(p_ticket_id uuid, p_stage_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_actor    uuid := auth.uid();
    v_project  uuid;
    v_stage    uuid;
    v_assignee uuid;
BEGIN
    SELECT t.project_id, t.current_stage_id, t.current_assignee_id
      INTO v_project, v_stage, v_assignee
      FROM projects.tickets t
     WHERE t.id = p_ticket_id
       FOR UPDATE;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
    END IF;
    IF v_actor IS NULL OR NOT projects.has_project_access(v_project) THEN
        RAISE EXCEPTION 'You do not have access to submit on this project.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.project_stages ps WHERE ps.id = p_stage_id AND ps.project_id = v_project) THEN
        RAISE EXCEPTION 'Stage % does not belong to project %.', p_stage_id, v_project USING ERRCODE = 'check_violation';
    END IF;
    IF v_stage IS DISTINCT FROM p_stage_id THEN
        RAISE EXCEPTION 'That ticket is not part of this stage.' USING ERRCODE = 'check_violation';
    END IF;
    IF v_assignee IS DISTINCT FROM v_actor AND NOT EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
         WHERE sa.project_stage_id = p_stage_id
           AND sa.assignee_type = 'team'
           AND sa.status = 'accepted'
           AND sa.team_id IS NOT NULL
           AND org.is_active_team_member(sa.team_id)
    ) THEN
        RAISE EXCEPTION 'Only the ticket''s assignee can submit work on it.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN v_project;
END;
$$;

-- Every accept token that takes a file: its category, the part of it the file sits in, its extension,
-- and the two retired words. The SQL twin of `acceptTokensOf` (packages/types/files/accept-tree.ts),
-- whose test reads the CASE below. The extension is the uploaded name's: a file can be renamed in a
-- library, and a new name does not make it another type. A saved link is a link and nothing else.
CREATE OR REPLACE FUNCTION projects.fn_accept_tokens_of(
    p_category      files.file_category,
    p_original_name text,
    p_source        files.file_source
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_branch text;
    v_base   text := btrim(regexp_replace(p_original_name, '^.*[\\/]', ''), E' \t\r\n');
    v_ext    text;
    v_tokens text[] := '{}'::text[];
BEGIN
    IF p_source = 'link' THEN
        RETURN ARRAY['link'];
    END IF;

    v_branch := CASE p_category
        WHEN 'Image'        THEN 'image/raster'
        WHEN 'Vector'       THEN 'image/vector'
        WHEN 'Video'        THEN 'video'
        WHEN 'Audio'        THEN 'audio'
        WHEN 'Document'     THEN 'doc/text'
        WHEN 'Ebook'        THEN 'doc/text'
        WHEN 'Spreadsheet'  THEN 'doc/sheet'
        WHEN 'Presentation' THEN 'doc/slides'
        WHEN '3D'           THEN 'model/3d'
        WHEN 'CAD'          THEN 'model/cad'
        WHEN 'Code'         THEN 'code/source'
        WHEN 'Config'       THEN 'code/config'
        WHEN 'Data'         THEN 'data/file'
        WHEN 'Database'     THEN 'data/database'
        WHEN 'GIS'          THEN 'data/map'
        WHEN 'Scientific'   THEN 'data/science'
        WHEN 'Medical'      THEN 'data/science'
        WHEN 'Font'         THEN 'font'
        WHEN 'Compression'  THEN 'archive'
        WHEN 'Executable'   THEN 'app/installer'
        WHEN 'Package'      THEN 'app/package'
    END;
    IF v_branch IS NOT NULL THEN
        v_tokens := ARRAY[split_part(v_branch, '/', 1), v_branch];
        IF v_tokens[1] IN ('model', 'data', 'font', 'app') THEN
            v_tokens := array_append(v_tokens, 'file');
        END IF;
    END IF;

    -- What follows the last dot; a name with no dot, or only a leading one, is its own extension
    -- (`Dockerfile`, `.gitignore`), as `fileExtension` reads it.
    v_ext := lower(CASE
        WHEN v_base ~ '^.+\.' THEN substring(v_base FROM '[^.]*$')
        ELSE regexp_replace(v_base, '^\.', '')
    END);
    IF v_ext <> '' THEN
        v_tokens := array_append(v_tokens, '.' || v_ext);
        IF v_ext = 'pdf' THEN
            v_tokens := array_append(v_tokens, 'pdf');
        END IF;
    END IF;
    RETURN v_tokens;
END;
$$;

-- Validates the new ids together with the files the submission already links (a draft can hold
-- attachments from earlier sittings), then links the new ones once each. Returns the linked count.
-- Every file must be a type the stage accepts (`allowed_file_kinds`; none listed = any): judged here,
-- as the work is sent, so a draft may hold anything and a stage's later change of mind re-judges
-- nothing already sent.
CREATE OR REPLACE FUNCTION projects.fn_link_submission_files(p_submission_id uuid, p_file_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, files, auth
AS $$
DECLARE
    v_actor   uuid := auth.uid();
    v_accepts text[];
    v_id      uuid;
    v_item    record;
    v_count   integer;
BEGIN
    SELECT ps.allowed_file_kinds INTO v_accepts
      FROM projects.stage_submissions ss
      JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
     WHERE ss.id = p_submission_id;

    FOR v_id IN
        SELECT f.id FROM unnest(COALESCE(p_file_ids, '{}'::uuid[])) AS f(id)
        UNION
        SELECT sf.file_id FROM projects.submission_files sf WHERE sf.submission_id = p_submission_id
    LOOP
        SELECT fi.display_name, fi.original_name, fi.category, fi.source,
               fi.owner_user_id, fi.owner_type, fi.owner_entity_id, fi.deleted_at
          INTO v_item
          FROM files.items fi
         WHERE fi.id = v_id;
        IF NOT FOUND OR v_item.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'One of the attached files no longer exists — remove it and submit again.'
                USING ERRCODE = 'PU422',
                      DETAIL = jsonb_build_object('code', 'file_unknown', 'file_id', v_id)::text;
        END IF;
        IF NOT (
            v_item.owner_user_id = v_actor
            OR (v_item.owner_type = 'team'::files.owner_kind AND org.is_active_team_member(v_item.owner_entity_id))
        ) THEN
            RAISE EXCEPTION '"%" is not your file to submit.', v_item.display_name
                USING ERRCODE = 'PU422',
                      DETAIL = jsonb_build_object('code', 'file_foreign', 'file_id', v_id)::text;
        END IF;
        IF cardinality(v_accepts) > 0 AND NOT (
            v_accepts && projects.fn_accept_tokens_of(v_item.category, v_item.original_name, v_item.source)
        ) THEN
            RAISE EXCEPTION '"%" is not a type of file this stage accepts.', v_item.display_name
                USING ERRCODE = 'PU422',
                      DETAIL = jsonb_build_object('code', 'file_type', 'file_id', v_id)::text;
        END IF;
    END LOOP;

    INSERT INTO projects.submission_files (submission_id, file_id)
    SELECT p_submission_id, f.id
      FROM (SELECT DISTINCT unnest(COALESCE(p_file_ids, '{}'::uuid[])) AS id) f
     WHERE NOT EXISTS (
        SELECT 1 FROM projects.submission_files sf
         WHERE sf.submission_id = p_submission_id AND sf.file_id = f.id
     );

    SELECT count(*) INTO v_count FROM projects.submission_files sf WHERE sf.submission_id = p_submission_id;
    RETURN v_count;
END;
$$;

-- A CTE, because a ticket can hold more than one open round and a bare UPDATE … RETURNING INTO
-- refuses a second row; the newest round's submission is the one this submission revises.
CREATE OR REPLACE FUNCTION projects.fn_enter_review(p_submission_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_ticket      uuid;
    v_revision_of uuid;
BEGIN
    SELECT ss.ticket_id INTO v_ticket FROM projects.stage_submissions ss WHERE ss.id = p_submission_id;

    WITH resolved AS (
        UPDATE projects.stage_revision_requests rv
           SET status = 'resolved', resolved_at = now()
         WHERE rv.ticket_id = v_ticket AND rv.status = 'open'
        RETURNING rv.submission_id, rv.created_at
    )
    SELECT r.submission_id INTO v_revision_of FROM resolved r ORDER BY r.created_at DESC LIMIT 1;

    IF v_revision_of IS NOT NULL THEN
        UPDATE projects.stage_submissions SET revision_of = v_revision_of WHERE id = p_submission_id;
    END IF;

    UPDATE projects.tickets
    SET status = 'in_review'::ticket_status,
        updated_at = now()
    WHERE id = v_ticket
        AND status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status);
END;
$$;

CREATE OR REPLACE FUNCTION projects.submit_deliverable(
    p_ticket_id        uuid,
    p_stage_id         uuid,
    p_title            text,
    p_description      jsonb DEFAULT '{}'::jsonb,
    p_checked_item_ids jsonb DEFAULT '[]'::jsonb,
    p_file_ids         uuid[] DEFAULT '{}'::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, files, auth
AS $$
DECLARE
    v_actor      uuid := auth.uid();
    v_number     integer;
    v_submission uuid;
    v_files      integer;
    v_started_at timestamptz := clock_timestamp();
BEGIN
    RAISE LOG '[SUBMISSION_MUTATION] submit_deliverable begin ts=% actor=% ticket=% stage=%',
        v_started_at, v_actor, p_ticket_id, p_stage_id;

    PERFORM projects.fn_assert_can_submit(p_ticket_id, p_stage_id);

    -- Numbered at insert (trg_assign_submission_number); an untitled submission is named by its number.
    INSERT INTO projects.stage_submissions
        (project_stage_id, ticket_id, submitted_by, title, notes, description, checked_item_ids, status, sent_at)
    VALUES
        (p_stage_id, p_ticket_id, v_actor,
         COALESCE(NULLIF(btrim(p_title), ''), 'New Submission'),
         NULL, COALESCE(p_description, '{}'::jsonb), COALESCE(p_checked_item_ids, '[]'::jsonb),
         'pending_review', now())
    RETURNING id, number INTO v_submission, v_number;
    IF NULLIF(btrim(p_title), '') IS NULL THEN
        UPDATE projects.stage_submissions SET title = 'New Submission #' || v_number WHERE id = v_submission;
    END IF;

    v_files := projects.fn_link_submission_files(v_submission, p_file_ids);
    PERFORM projects.fn_enter_review(v_submission);

    RAISE LOG '[SUBMISSION_MUTATION] submit_deliverable ok submission=% number=% files=% duration_ms=%',
        v_submission, v_number, v_files,
        round(extract(epoch FROM (clock_timestamp() - v_started_at)) * 1000, 2);

    RETURN projects.fn_serialize_submission(v_submission);
END;
$$;

-- Sends the caller's own draft. A missing row, someone else's row and an already-sent row are one
-- refusal (PC409), so the door reveals nothing about drafts the caller does not hold. p_file_ids are
-- the files staged since the draft was saved; p_checked_item_ids NULL keeps the draft's own list. The
-- draft keeps the number it was given at insert, which is its address (PM-WP9).
CREATE OR REPLACE FUNCTION projects.send_submission_draft(
    p_submission_id    uuid,
    p_checked_item_ids jsonb DEFAULT NULL,
    p_file_ids         uuid[] DEFAULT '{}'::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, files, auth
AS $$
DECLARE
    v_actor      uuid := auth.uid();
    v_ticket     uuid;
    v_stage      uuid;
    v_number     integer;
    v_files      integer;
    v_started_at timestamptz := clock_timestamp();
BEGIN
    RAISE LOG '[SUBMISSION_MUTATION] send_submission_draft begin ts=% actor=% submission=%',
        v_started_at, v_actor, p_submission_id;

    SELECT ss.ticket_id, ss.project_stage_id, ss.number
      INTO v_ticket, v_stage, v_number
      FROM projects.stage_submissions ss
     WHERE ss.id = p_submission_id
       AND ss.submitted_by = v_actor
       AND ss.status = 'draft'
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That draft can no longer be submitted.' USING ERRCODE = 'PC409';
    END IF;

    PERFORM projects.fn_assert_can_submit(v_ticket, v_stage);

    -- Only a draft saved before submissions were numbered at insert has none; it takes the next one.
    IF v_number IS NULL THEN
        v_number := projects.fn_next_submission_number(v_stage);
    END IF;

    UPDATE projects.stage_submissions
    SET status = 'pending_review',
        number = v_number,
        checked_item_ids = COALESCE(p_checked_item_ids, checked_item_ids),
        sent_at = now(),
        updated_at = now()
    WHERE id = p_submission_id;

    v_files := projects.fn_link_submission_files(p_submission_id, p_file_ids);
    PERFORM projects.fn_enter_review(p_submission_id);

    RAISE LOG '[SUBMISSION_MUTATION] send_submission_draft ok submission=% number=% files=% duration_ms=%',
        p_submission_id, v_number, v_files,
        round(extract(epoch FROM (clock_timestamp() - v_started_at)) * 1000, 2);

    RETURN projects.fn_serialize_submission(p_submission_id);
END;
$$;

-- #endregion

-- #region 5. review_submission — client/owner adjudication (spec §3 reviewer guard)
CREATE OR REPLACE FUNCTION projects.review_submission(
    p_submission_id uuid,
    p_decision      text,
    p_feedback      jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_actor      uuid := auth.uid();
    v_project    uuid;
    v_stage      uuid;
    v_ticket     uuid;
    v_new_status text;
    v_sub_status text;
    v_submitter  uuid;
    v_sub_title  text;
    v_stage_status stage_status;
    v_paid       uuid[];
    v_allowed    integer;
    v_used       integer;
    v_price      bigint;
    v_currency   text;
    v_revision   uuid;
    v_started_at timestamptz := clock_timestamp();
BEGIN
    RAISE LOG '[SUBMISSION_MUTATION] review_submission begin ts=% actor=% submission=% decision=%',
        v_started_at, v_actor, p_submission_id, p_decision;

    -- Locked so two concurrent reviews of one submission cannot both land.
    SELECT ps.project_id, ss.project_stage_id, ss.ticket_id, ss.status, ss.submitted_by, ss.title
        INTO v_project, v_stage, v_ticket, v_sub_status, v_submitter, v_sub_title
    FROM projects.stage_submissions ss
    JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
    WHERE ss.id = p_submission_id
    FOR UPDATE OF ss;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Submission % not found.', p_submission_id USING ERRCODE = 'no_data_found';
    END IF;

    -- RBAC: only the owner / paying client business may approve or reject a deliverable.
    IF NOT projects.can_review_project(v_project) THEN
        RAISE WARNING '[SUBMISSION_MUTATION] denied actor=% cannot review project=%', v_actor, v_project;
        RAISE EXCEPTION 'You are not authorized to review deliverables on this project.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- Only a submission awaiting review is adjudicated: a reviewer can read an unsent `draft` under RLS,
    -- and re-reviewing an `accepted` / `revisions_requested` one would rewrite a decision already made.
    -- Checked after the RBAC guard so a non-reviewer learns nothing about the submission's state.
    IF v_sub_status IS DISTINCT FROM 'pending_review' THEN
        RAISE EXCEPTION 'Only a submission awaiting review can be reviewed.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    IF p_decision NOT IN ('accept', 'request_revision') THEN
        RAISE EXCEPTION 'Unsupported review decision %. Use accept | request_revision.', p_decision
            USING ERRCODE = 'check_violation';
    END IF;
    -- Accepting settles the ticket's escrow, so on a business project it is a `hire` decision; asking
    -- for a revision moves no money and stays review authority.
    IF p_decision = 'accept' THEN
        PERFORM projects.fn_assert_business_actor(v_project, 'hire');
    END IF;

    v_new_status := CASE p_decision WHEN 'accept' THEN 'accepted' ELSE 'revisions_requested' END;

    -- The stage row is locked for either verdict and a settled stage refused, so an acceptance racing
    -- approve_stage or cancel_stage_fair_exit settles the ticket once (Decision #194).
    SELECT ps.status INTO v_stage_status FROM projects.project_stages ps WHERE ps.id = v_stage FOR UPDATE;
    IF v_stage_status IN ('paid'::stage_status, 'cancelled'::stage_status) THEN
        RAISE EXCEPTION 'This stage is already % — its submissions can no longer be reviewed.', v_stage_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- The revision allotment (Decision #167), read and consumed under the STAGE's row lock so two
    -- reviewers cannot both take the last free round. Free while the allotment is unlimited (NULL),
    -- not yet used up, or extra rounds cost nothing. Past it the request is refused BEFORE anything is
    -- written, with the price a round can be bought at (projects.request_paid_revision).
    IF p_decision = 'request_revision' THEN
        SELECT ps.file_revisions_allowed, ps.revisions_used, ps.extra_revision_price_cents,
               upper(COALESCE(p.currency, 'USD'))
          INTO v_allowed, v_used, v_price, v_currency
          FROM projects.project_stages ps
          JOIN projects.projects p ON p.id = ps.project_id
         WHERE ps.id = v_stage
           FOR UPDATE OF ps;
        IF NOT (v_allowed IS NULL OR v_used < v_allowed OR v_price = 0) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'PR402',
                MESSAGE = format('All %s free revisions on this stage are used — %s', v_allowed,
                    CASE WHEN v_price IS NULL THEN 'this stage sells no extra rounds.'
                         ELSE 'buy a revision to send it back.' END),
                DETAIL = jsonb_build_object(
                    'code', 'paid_revision_required', 'price_minor', v_price, 'currency', v_currency,
                    'used', v_used, 'allowed', v_allowed
                )::text;
        END IF;
    END IF;

    -- Acceptance is the shared Accept body, which the ghosting auto-approve takes too: it settles the
    -- submission and the ticket's work on this stage, and tells everyone it paid (Decision #194, #599).
    -- It is the client's own approval, so what it releases clears in the payee's Standing days.
    IF p_decision = 'accept' THEN
        PERFORM finance.fn_open_client_approval();
        v_paid := projects.fn_accept_submission(p_submission_id, false, p_feedback);
        PERFORM finance.fn_close_client_approval();
    END IF;

    IF p_decision = 'request_revision' THEN
        UPDATE projects.stage_submissions
        SET status = v_new_status,
            reviewed_by = v_actor,
            reviewed_at = now(),
            feedback = COALESCE(p_feedback, feedback),
            updated_at = now()
        WHERE id = p_submission_id;

        -- Either verdict settles the submission, so a paid round raised on it and never paid is moot.
        UPDATE projects.stage_revision_requests
           SET status = 'cancelled'
         WHERE submission_id = p_submission_id AND status = 'awaiting_payment';

        UPDATE projects.project_stages SET revisions_used = revisions_used + 1 WHERE id = v_stage;

        -- Record a formal revision request and bounce the ticket back into progress.
        INSERT INTO projects.stage_revision_requests
            (project_stage_id, ticket_id, requested_by, request_type, reason, status, submission_id)
        VALUES
            (v_stage, v_ticket, v_actor, 'revision',
             COALESCE(p_feedback->>'global', 'Revision requested'), 'open', p_submission_id)
        RETURNING id INTO v_revision;

        UPDATE projects.tickets
        SET status = 'in_progress'::ticket_status, updated_at = now()
        WHERE id = v_ticket AND status = 'in_review'::ticket_status;

        PERFORM projects.fn_notify_revision(v_revision);

        INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
        VALUES (
            v_project, v_actor, 'submission_reviewed',
            jsonb_build_object('submission_id', p_submission_id, 'decision', p_decision, 'status', v_new_status,
                'released_count', 0),
            'projects.stage_submissions', p_submission_id
        );
    END IF;

    RAISE LOG '[SUBMISSION_MUTATION] review_submission ok submission=% -> % duration_ms=%',
        p_submission_id, v_new_status,
        round(extract(epoch FROM (clock_timestamp() - v_started_at)) * 1000, 2);

    RETURN projects.fn_serialize_submission(p_submission_id)
        || jsonb_build_object('released_count', COALESCE(cardinality(v_paid), 0));
END;
$$;

-- #endregion

-- #region 5a. The Accept body — a reviewer's and the ghosting auto-approve's (Decision #194, #599)
-- Shared by projects.review_submission and projects.fn_auto_approve_stale_submissions, so an acceptance
-- releases the ticket's escrow, opens the 7-day pending window, judges a deadline bonus by when the
-- submission was SENT (finance.fn_escrow_bonus_met, #468, #578) and runs the Chain Reaction the same
-- way whoever made it. It assumes its caller's checks: the submission and its stage locked, the
-- submission `pending_review`, the stage unsettled, and the authority (review authority holding `hire`
-- on a business project, or the platform with no auth.uid()). With `p_auto` the platform accepted it:
-- no reviewer is recorded, the ticket's history gets an `auto_approved` row (the client person
-- standing in as its actor), and both sides are told `submission.auto_approved`: everyone it paid, the
-- person who sent it, and everyone who could have approved it. Returns the escrows it released. Internal.
CREATE OR REPLACE FUNCTION projects.fn_accept_submission(
    p_submission_id uuid,
    p_auto boolean,
    p_feedback jsonb DEFAULT NULL
)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v record;
    v_actor uuid := auth.uid();
    v_paid uuid[] := '{}'::uuid[];
    v_days integer := projects.fn_submission_auto_approve_days();
    v_url text;
    v_uid uuid;
BEGIN
    SELECT ss.id, ss.ticket_id, ss.project_stage_id AS stage_id, ss.submitted_by, ss.title,
           COALESCE(ss.sent_at, ss.created_at) AS sent,
           p.id AS project_id, p.slug AS project_slug,
           COALESCE(p.client_user_id, p.owner_user_id) AS client_person
      INTO v
      FROM projects.stage_submissions ss
      JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE ss.id = p_submission_id;
    IF v.id IS NULL THEN
        RAISE EXCEPTION 'Submission % not found.', p_submission_id USING ERRCODE = 'no_data_found';
    END IF;
    v_url := '/projects/' || v.project_slug || '/submissions';

    UPDATE projects.stage_submissions
       SET status = 'accepted',
           reviewed_by = CASE WHEN p_auto THEN NULL ELSE v_actor END,
           reviewed_at = pg_catalog.now(),
           feedback = COALESCE(p_feedback, feedback),
           updated_at = pg_catalog.now()
     WHERE id = p_submission_id;

    -- Accepted, so a paid round raised on it and never paid is moot.
    UPDATE projects.stage_revision_requests
       SET status = 'cancelled'
     WHERE submission_id = p_submission_id AND status = 'awaiting_payment';

    -- Acceptance is the ticket's payout (Decision #194): its work on this stage settles through the
    -- guarded status path, which releases its held escrow.
    v_paid := projects.fn_settle_ticket_stage(v.ticket_id, v.stage_id,
        CASE WHEN p_auto THEN 'submission_auto_approved' ELSE 'submission_accepted' END);

    IF p_auto THEN
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, changes)
        VALUES (
            v.ticket_id, v.client_person, 'auto_approved', v.stage_id, v.stage_id,
            pg_catalog.jsonb_build_object('submission_id', v.id, 'sent_at', v.sent, 'after_days', v_days,
                'released_count', pg_catalog.cardinality(v_paid))
        );
        PERFORM projects.fn_notify_payees(
            v_paid, ARRAY[v.submitted_by], 'submission.auto_approved', 'Submission approved automatically',
            CASE WHEN pg_catalog.cardinality(v_paid) > 0
                 THEN pg_catalog.format('"%s" was approved automatically after %s days without a review — your payout has been released.', v.title, v_days)
                 ELSE pg_catalog.format('"%s" was approved automatically after %s days without a review.', v.title, v_days) END,
            'projects.stage_submissions', v.id, v.project_id, v_url
        );
        FOREACH v_uid IN ARRAY projects.fn_submission_approvers(v.id) LOOP
            PERFORM comms.fn_notify(
                v_uid, 'submission.auto_approved', 'Submission approved automatically',
                pg_catalog.format('"%s" was approved automatically: %s days passed after it was sent with no approval and no request for changes.', v.title, v_days),
                'projects.stage_submissions', v.id,
                pg_catalog.jsonb_build_object('released_count', pg_catalog.cardinality(v_paid), 'after_days', v_days),
                NULL, 'project', v.project_id, NULL, v_url
            );
        END LOOP;
    ELSE
        PERFORM projects.fn_notify_payees(
            v_paid, ARRAY[v.submitted_by], 'submission.accepted', 'Submission accepted',
            CASE WHEN pg_catalog.cardinality(v_paid) > 0
                 THEN pg_catalog.format('"%s" was accepted — your payout has been released.', v.title)
                 ELSE pg_catalog.format('"%s" was accepted.', v.title) END,
            'projects.stage_submissions', v.id, v.project_id, v_url
        );
    END IF;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v.project_id, COALESCE(v_actor, v.client_person), 'submission_reviewed',
        pg_catalog.jsonb_build_object('submission_id', v.id, 'decision', 'accept', 'status', 'accepted',
            'released_count', pg_catalog.cardinality(v_paid), 'automatic', p_auto),
        'projects.stage_submissions', v.id
    );
    RETURN v_paid;
END;
$$;

-- #endregion

-- #region 5c. The ghosting auto-approve (PM-GH1; Decision #337 ruling P3 D-9 (a), #599)
-- A silent client cannot hold money forever. Every submission still `pending_review`
-- `submission_auto_approve_days` (14) after it was sent, whose ticket is in review on that stage with a
-- bound, held escrow, is accepted through projects.fn_accept_submission (p_auto => true), the reviewer's
-- own Accept body. The platform acts with no auth.uid(), which projects.fn_assert_business_actor and the
-- ticket guards treat as the platform; no reviewer is recorded. Candidates are locked FOR UPDATE SKIP
-- LOCKED, oldest first and those under an open dispute last, at most p_limit, and each is checked again
-- under its ticket's and stage's locks. A submission whose escrow is disputed
-- (finance.fn_escrow_has_open_dispute) is left to the dispute, logged once a day; one whose acceptance a
-- door refuses (PD409 a dispute opened meanwhile, PF402, anything else) has its work rolled back alone and
-- is logged. Every skip writes an ops.log_entries row; the sweep never raises. After each acceptance the
-- engagement completes if nothing is left to settle (projects.fn_complete_project, EX1, Decision #569).
-- An acceptance alone does not settle its stage (#569 (a)), so the sweep then settles the stage itself once
-- nobody's work is left on it (projects.fn_settle_stage_if_finished, #599 flag (a), owner ruling): that is
-- what completes a ghosted engagement, its handover and reviews included. Every argument
-- has a default (the job calls it bare); p_now is injectable for probes. Returns how many it approved; a
-- second run returns 0. Job `projects-auto-approve-submissions` (00005060), hourly.
CREATE OR REPLACE FUNCTION projects.fn_auto_approve_stale_submissions(
    p_now timestamptz DEFAULT pg_catalog.now(),
    p_limit integer DEFAULT 100
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    c_job constant text := 'projects-auto-approve-submissions';
    v_days integer := projects.fn_submission_auto_approve_days();
    v_cutoff timestamptz;
    v_count integer := 0;
    r record;
    v_ticket record;
    v_stage public.stage_status;
    v_state text;
    v_msg text;
BEGIN
    v_cutoff := COALESCE(p_now, pg_catalog.now()) - pg_catalog.make_interval(days => v_days);

    FOR r IN
        SELECT ss.id, ss.ticket_id, ss.project_stage_id AS stage_id, ps.project_id
          FROM projects.stage_submissions ss
          JOIN projects.tickets t ON t.id = ss.ticket_id
          JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
         WHERE ss.status = 'pending_review'
           AND COALESCE(ss.sent_at, ss.created_at) <= v_cutoff
           AND t.status = 'in_review'::public.ticket_status
           AND t.current_stage_id = ss.project_stage_id
           AND EXISTS (SELECT 1 FROM finance.escrows e
                        WHERE e.ticket_id = ss.ticket_id AND e.status = 'held' AND e.payee_id IS NOT NULL)
         ORDER BY EXISTS (SELECT 1 FROM finance.escrows e
                           WHERE e.ticket_id = ss.ticket_id AND e.status = 'held'
                             AND finance.fn_escrow_has_open_dispute(e.id)),
                  COALESCE(ss.sent_at, ss.created_at), ss.id
         LIMIT GREATEST(COALESCE(p_limit, 100), 1)
           FOR UPDATE OF ss SKIP LOCKED
    LOOP
        BEGIN
            SELECT t.status, t.current_stage_id INTO v_ticket
              FROM projects.tickets t WHERE t.id = r.ticket_id FOR UPDATE;
            SELECT ps.status INTO v_stage
              FROM projects.project_stages ps WHERE ps.id = r.stage_id FOR UPDATE;
            IF (SELECT ss.status FROM projects.stage_submissions ss WHERE ss.id = r.id) IS DISTINCT FROM 'pending_review'
               OR v_ticket.status IS DISTINCT FROM 'in_review'::public.ticket_status
               OR v_ticket.current_stage_id IS DISTINCT FROM r.stage_id
               OR v_stage IN ('paid'::public.stage_status, 'cancelled'::public.stage_status) THEN
                PERFORM ops.fn_log_scheduler_event(
                    c_job, 'changed_under_lock', 'warn',
                    pg_catalog.format('submission %s was no longer awaiting review under the sweep''s lock; nothing was approved', r.id),
                    pg_catalog.jsonb_build_object('submission_id', r.id, 'ticket_id', r.ticket_id)
                );
                CONTINUE;
            END IF;
            IF EXISTS (SELECT 1 FROM finance.escrows e
                        WHERE e.ticket_id = r.ticket_id AND e.status = 'held'
                          AND finance.fn_escrow_has_open_dispute(e.id)) THEN
                PERFORM ops.fn_log_scheduler_event(
                    c_job, 'open_dispute:' || r.id::text, 'warn',
                    pg_catalog.format('submission %s is past its %s days, but its escrow is disputed, so the dispute decides it', r.id, v_days),
                    pg_catalog.jsonb_build_object('submission_id', r.id, 'ticket_id', r.ticket_id),
                    true
                );
                CONTINUE;
            END IF;

            PERFORM projects.fn_accept_submission(r.id, true);
            v_count := v_count + 1;
            -- Its stage settles once nobody's work is left on it (#599 flag (a)); a refusal there is
            -- logged and leaves the acceptance standing.
            BEGIN
                PERFORM projects.fn_settle_stage_if_finished(r.stage_id);
            EXCEPTION WHEN OTHERS THEN
                GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
                PERFORM ops.fn_log_scheduler_event(
                    c_job, 'stage_settle_failed', 'error',
                    pg_catalog.format('stage %s was not settled after submission %s was approved (%s): %s',
                        r.stage_id, r.id, v_state, v_msg),
                    pg_catalog.jsonb_build_object('submission_id', r.id, 'stage_id', r.stage_id, 'sqlstate', v_state)
                );
            END;
            PERFORM projects.fn_complete_project(r.project_id, NULL, 'Approved automatically');
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                c_job,
                CASE v_state WHEN 'PD409' THEN 'open_dispute' WHEN 'PF402' THEN 'hold_refused' ELSE 'approve_failed' END,
                CASE WHEN v_state IN ('PD409', 'PF402') THEN 'warn' ELSE 'error' END,
                pg_catalog.format('submission %s was not approved automatically (%s): %s', r.id, v_state, v_msg),
                pg_catalog.jsonb_build_object('submission_id', r.id, 'ticket_id', r.ticket_id, 'sqlstate', v_state)
            );
        END;
    END LOOP;
    RETURN v_count;
END;
$$;

-- #endregion

-- #region 5b. Paid revisions (Decision #167)
-- A round past the stage's free allotment is bought, not requested. request_paid_revision raises the
-- round `awaiting_payment` with its price snapshotted, and that row is what a `paid_revision` basket line
-- pays for (basket_items.revision_id). fund_paid_revision, run by finance.place_wallet_order as the
-- payer, holds the round's escrow on the ticket and only THEN opens it — so the freelancer is never asked
-- to revise unpaid. Until it is paid the submission stays `pending_review`.

-- Tell the freelancer a round is open: `submission.revision_requested` to whoever submitted the work and
-- `ticket.revision_requested` to the ticket's assignee when that is somebody else (a teammate), so one
-- person is never told twice about one round. Internal; called by review_submission and fund_paid_revision.
CREATE OR REPLACE FUNCTION projects.fn_notify_revision(p_revision_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, comms, org
AS $$
DECLARE
    v record;
BEGIN
    SELECT rv.request_type, rv.requested_by, rv.ticket_id, ss.submitted_by, ss.title AS submission_title,
           t.current_assignee_id AS assignee, t.slug AS ticket_slug, t.title AS ticket_title,
           p.id AS project_id, p.slug AS project_slug
      INTO v
      FROM projects.stage_revision_requests rv
      JOIN projects.tickets t ON t.id = rv.ticket_id
      JOIN projects.projects p ON p.id = t.project_id
      LEFT JOIN projects.stage_submissions ss ON ss.id = rv.submission_id
     WHERE rv.id = p_revision_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    PERFORM comms.fn_notify(
        v.submitted_by, 'submission.revision_requested',
        CASE WHEN v.request_type = 'paid_revision' THEN 'Paid revision funded' ELSE 'Revision requested' END,
        CASE WHEN v.request_type = 'paid_revision' THEN 'Paid revision, funded, you can start.'
             ELSE format('The client asked for changes to "%s".', COALESCE(v.submission_title, v.ticket_title)) END,
        'projects.stage_revision_requests', p_revision_id,
        jsonb_build_object('ticket_id', v.ticket_id, 'paid', v.request_type = 'paid_revision'),
        v.requested_by, 'project', v.project_id, NULL, '/projects/' || v.project_slug || '/submissions'
    );
    IF v.assignee IS DISTINCT FROM v.submitted_by THEN
        PERFORM comms.fn_notify(
            v.assignee, 'ticket.revision_requested', 'Revision requested',
            format('"%s" is back in progress for a revision.', v.ticket_title),
            'projects.tickets', v.ticket_id,
            jsonb_build_object('revision_id', p_revision_id, 'paid', v.request_type = 'paid_revision'),
            v.requested_by, 'project', v.project_id, NULL,
            '/projects/' || v.project_slug || '/board?tkv=' || v.ticket_slug
        );
    END IF;
END;
$$;

-- Raise a paid round on a submission awaiting review, once its stage's free rounds are used. Reviewer
-- guard first, so a non-reviewer learns nothing of the submission's state. Idempotent per submission: a
-- second press refreshes the open-for-payment round's feedback and price instead of minting another.
-- Returns what the basket line needs: { revision_id, price_minor, currency, title, stage_id, ticket_id }.
CREATE OR REPLACE FUNCTION projects.request_paid_revision(p_submission_id uuid, p_feedback jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v record;
    v_revision uuid;
    v_reason text := COALESCE(NULLIF(btrim(p_feedback->>'global'), ''), 'Revision requested');
BEGIN
    SELECT ss.status, ss.ticket_id, ss.project_stage_id AS stage_id, ps.project_id, ps.name AS stage_name,
           ps.file_revisions_allowed AS allowed, ps.revisions_used AS used,
           ps.extra_revision_price_cents AS price, upper(COALESCE(p.currency, 'USD')) AS currency
      INTO v
      FROM projects.stage_submissions ss
      JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE ss.id = p_submission_id
       FOR UPDATE OF ss;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Submission % not found.', p_submission_id USING ERRCODE = 'no_data_found';
    END IF;
    IF v_actor IS NULL OR NOT projects.can_review_project(v.project_id) THEN
        RAISE EXCEPTION 'You are not authorized to review deliverables on this project.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v.status IS DISTINCT FROM 'pending_review' THEN
        RAISE EXCEPTION 'Only a submission awaiting review can be sent back.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF v.allowed IS NULL OR v.used < v.allowed OR v.price = 0 THEN
        RAISE EXCEPTION 'This stage still has a free revision — request it instead.' USING ERRCODE = 'PC409';
    END IF;
    IF v.price IS NULL THEN
        RAISE EXCEPTION 'This stage sells no extra revisions.' USING ERRCODE = 'PU422';
    END IF;

    UPDATE projects.stage_revision_requests
       SET reason = v_reason, price_cents = v.price
     WHERE submission_id = p_submission_id AND status = 'awaiting_payment'
    RETURNING id INTO v_revision;
    IF v_revision IS NULL THEN
        INSERT INTO projects.stage_revision_requests
            (project_stage_id, ticket_id, requested_by, request_type, reason, status, submission_id, price_cents)
        VALUES
            (v.stage_id, v.ticket_id, v_actor, 'paid_revision', v_reason, 'awaiting_payment', p_submission_id, v.price)
        RETURNING id INTO v_revision;
    END IF;

    RETURN jsonb_build_object(
        'revision_id', v_revision,
        'price_minor', v.price,
        'currency', v.currency,
        'title', 'Paid revision · ' || v.stage_name,
        'stage_id', v.stage_id,
        'ticket_id', v.ticket_id
    );
END;
$$;

-- Pay for a raised round: the payer rule fund_ticket applies, then the escrow hold, then the round
-- opens exactly as a free one does (submission → revisions_requested, ticket → in progress, the
-- freelancer told "Paid revision, funded, you can start."). Called as the payer by
-- finance.place_wallet_order for a `paid_revision` line. A refused hold (PF402, #165's shape) rolls the
-- whole call back, so the round stays awaiting payment.
CREATE OR REPLACE FUNCTION projects.fund_paid_revision(p_revision_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, org, auth
AS $$
DECLARE
    v record;
    v_escrow uuid;
    v_wallet uuid;
BEGIN
    PERFORM org.fn_assert_adult(auth.uid());
    SELECT rv.status, rv.reason, rv.requested_by, rv.submission_id, rv.ticket_id, rv.project_stage_id,
           rv.request_type, rv.price_cents, ps.extra_revision_price_cents AS stage_price,
           ps.project_id, p.client_business_id AS payer, COALESCE(p.client_user_id, p.owner_user_id) AS owner, ss.status AS submission_status,
           upper(COALESCE(p.currency, 'USD')) AS currency
      INTO v
      FROM projects.stage_revision_requests rv
      JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
      LEFT JOIN projects.stage_submissions ss ON ss.id = rv.submission_id
     WHERE rv.id = p_revision_id
       FOR UPDATE OF rv;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That revision no longer exists.' USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.fn_can_fund_project(v.project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can pay for this revision'
            USING ERRCODE = 'PK403';
    END IF;
    IF v.status <> 'awaiting_payment' THEN
        RAISE EXCEPTION 'This revision is already paid for or was withdrawn.' USING ERRCODE = 'PC409';
    END IF;
    IF v.submission_status IS DISTINCT FROM 'pending_review' THEN
        RAISE EXCEPTION 'The submission this revision was for has already been decided.' USING ERRCODE = 'PC409';
    END IF;
    -- The escrow holds the round's snapshot, so the snapshot must still be the stage's price: a round
    -- whose price no longer matches is raised again (request_paid_revision re-snapshots), never paid.
    IF v.request_type <> 'paid_revision' OR v.price_cents IS DISTINCT FROM v.stage_price THEN
        RAISE EXCEPTION 'This revision''s price no longer matches the stage''s terms — raise it again.'
            USING ERRCODE = 'PC409';
    END IF;

    -- The business spend gate, for the funder (BB3): KYB, their envelope, the threshold. The hold then
    -- finds this spend covered and does not count it again. Nothing for an individual's own wallet.
    IF v.payer IS NOT NULL THEN
        SELECT w.id INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v.payer AND w.currency = v.currency;
        PERFORM finance.fn_assert_business_spend(v_wallet, auth.uid(),
            v.price_cents + finance.fn_client_fee_minor(v.price_cents, v.currency), 'revisions', p_revision_id);
    END IF;

    v_escrow := finance.fn_hold_revision_escrow(p_revision_id);

    UPDATE projects.stage_revision_requests SET status = 'open' WHERE id = p_revision_id;
    UPDATE projects.stage_submissions
       SET status = 'revisions_requested',
           reviewed_by = v.requested_by,
           reviewed_at = now(),
           feedback = jsonb_build_object('global', v.reason),
           updated_at = now()
     WHERE id = v.submission_id;
    UPDATE projects.tickets
       SET status = 'in_progress'::ticket_status, updated_at = now()
     WHERE id = v.ticket_id AND status = 'in_review'::ticket_status;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v.project_id, auth.uid(), 'submission_reviewed',
        jsonb_build_object('submission_id', v.submission_id, 'decision', 'request_revision',
                           'status', 'revisions_requested', 'paid_revision_id', p_revision_id),
        'projects.stage_submissions', v.submission_id
    );

    PERFORM projects.fn_notify_revision(p_revision_id);

    RETURN jsonb_build_object('revision_id', p_revision_id, 'escrow_id', v_escrow, 'status', 'open');
END;
$$;

-- #endregion

-- #region Decision #197 — what funding a stage takes, and the client's quote for it.
-- THE definition projects.fund_stage holds by and finance.begin_card_payment charges by, so a card
-- payment can never settle into a stage that then refuses it: every ticket in the stage that is unpaid
-- or needs funding, is not finished, and has no held escrow — claimed or not — at its own price in the
-- stage (projects.fn_ticket_stage_price, Decision #414), plus the deadline bonus each holds beside it
-- (projects.fn_ticket_stage_bonus, FBP DB13) and the client's service fee
-- (projects.fn_ticket_stage_client_fee, Decision #764): `amount_cents` is the whole hold, what the
-- client pays; `bonus_cents` and `client_fee_cents` are the parts of it that are bonuses and fees.
-- `lowest_price_cents` is the cheapest priced ticket, held against the minimum stage price.
-- `unpriced_count` > 0 means the stage cannot be funded until those tickets are priced. Internal: the
-- callers have already checked who may fund.
CREATE OR REPLACE FUNCTION projects.fn_stage_funding_need(p_stage_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH need AS (
        SELECT q.price, CASE WHEN COALESCE(q.price, 0) > 0
                             THEN projects.fn_ticket_stage_bonus(q.id, p_stage_id, q.price) ELSE 0 END AS bonus,
               projects.fn_ticket_stage_client_fee(q.id, q.price) AS client_fee
          FROM (
            SELECT t.id, projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps) AS price
              FROM projects.tickets t
              JOIN projects.project_stages ps ON ps.id = t.current_stage_id
             WHERE t.current_stage_id = p_stage_id
               -- Whatever its payment history, a ticket holding nothing is fundable (PM-WP4b): the
               -- NOT EXISTS below is what decides, the mirror only rules out held and finished money.
               AND projects.fn_payment_status_fundable(t.payment_status)
               AND t.archived_at IS NULL
               AND t.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)
               AND NOT EXISTS (
                   SELECT 1 FROM finance.escrows e
                    WHERE e.ticket_id = t.id AND e.revision_id IS NULL
                      AND (e.status = 'held' OR (e.status = 'reserved' AND e.project_stage_id = t.current_stage_id))
               )
          ) q
    )
    SELECT pg_catalog.jsonb_build_object(
        'ticket_count', count(*),
        'unpriced_count', count(*) FILTER (WHERE COALESCE(n.price, 0) <= 0),
        'amount_cents', COALESCE(sum(n.price + n.bonus + n.client_fee) FILTER (WHERE COALESCE(n.price, 0) > 0), 0),
        'bonus_cents', COALESCE(sum(n.bonus) FILTER (WHERE COALESCE(n.price, 0) > 0), 0),
        'client_fee_cents', COALESCE(sum(n.client_fee) FILTER (WHERE COALESCE(n.price, 0) > 0), 0),
        'lowest_price_cents', min(n.price) FILTER (WHERE COALESCE(n.price, 0) > 0)
    )
      FROM need n;
$$;

-- The stage-funding quote a client reads before paying (the board's Fund stage, the wallet's dialog):
-- the same payer rule as fund_stage, the stage's status and currency, fn_stage_funding_need, and the
-- paying wallet with its balance — so the surface can offer the wallet when it covers the stage and
-- the card when it does not. Read-only; fund_stage and begin_card_payment re-check everything.
CREATE OR REPLACE FUNCTION projects.get_stage_funding_quote(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb AS $$
DECLARE
    v_payer uuid;
    v_owner uuid;
    v_currency text;
    v_status stage_status;
    v_name text;
    v_wallet_type text;
    v_balance bigint;
BEGIN
    -- The quote is the funder's read, so it asks the funder predicate fund_stage asks (BB2).
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this stage'
            USING ERRCODE = 'PK403';
    END IF;
    -- `v_owner` is the CLIENT PERSON: the owner, or a seller-owned service's buyer (Decision #427).
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), upper(COALESCE(p.currency, 'USD'))
      INTO v_payer, v_owner, v_currency
      FROM projects.projects p WHERE p.id = p_project_id;

    SELECT ps.status, ps.name INTO v_status, v_name
      FROM projects.project_stages ps
     WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    v_wallet_type := finance.fn_escrow_payer_wallet_type(v_payer, CASE WHEN v_payer IS NULL THEN v_owner END);
    SELECT w.balance_cents INTO v_balance
      FROM finance.wallets w
     WHERE w.owner_type = v_wallet_type AND w.owner_id = COALESCE(v_payer, v_owner) AND w.currency = v_currency;

    RETURN projects.fn_stage_funding_need(p_stage_id) || jsonb_build_object(
        'stage_id', p_stage_id,
        'stage_name', v_name,
        'stage_status', v_status::text,
        'fundable', v_status IN ('open'::stage_status, 'assigned'::stage_status, 'in_progress'::stage_status),
        'currency', v_currency,
        'min_stage_price_cents', finance.fn_min_stage_price_minor(v_currency),
        'min_card_payment_cents', finance.fn_min_card_payment_minor(v_currency),
        'payer_scope', CASE WHEN v_payer IS NOT NULL THEN 'business' ELSE 'personal' END,
        'payer_id', COALESCE(v_payer, v_owner),
        'wallet_balance_cents', COALESCE(v_balance, 0)
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, projects, finance, org, auth;

-- One ticket's funding quote (Decisions #428, #430), read before Buy now / Add to basket: every stage it
-- runs through at its own price in order — its funding stage (fn_ticket_funding_stage) `now`
-- (`funded` once held), those before it `done`, those after it `later`, or `prepaid` once reserved —
-- each `fundable` by fn_ticket_stage_fundable while no ticket gate stands; why nothing can be funded
-- (`blocked`: fund_ticket's ticket gates in order, then `stage_finished` · `unpriced` · `paid`); the
-- prepaid refund window; and the paying wallet. Read-only; fund_ticket, place_wallet_order and
-- begin_card_payment re-check everything at the commit.
CREATE OR REPLACE FUNCTION projects.get_ticket_funding_quote(p_project_id uuid, p_ticket_id uuid)
RETURNS jsonb AS $$
DECLARE
    v_payer uuid;
    v_owner uuid;
    v_currency text;
    v_blueprint uuid;
    v_wallet_type text;
    v_balance bigint;
    t record;
    v_held boolean;
    v_amount bigint;
    v_stage_name text;
    v_stage_status text;
    v_stages jsonb;
    v_blocked text;
    v_ticket_block text;
    v_any_fundable boolean;
    v_any_unpriced boolean;
BEGIN
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this ticket'
            USING ERRCODE = 'PK403';
    END IF;
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), upper(COALESCE(p.currency, 'USD')),
           p.source_blueprint_id
      INTO v_payer, v_owner, v_currency, v_blueprint
      FROM projects.projects p WHERE p.id = p_project_id;

    SELECT tk.id, tk.title, tk.slug, tk.text_description, tk.payment_status::text AS payment_status,
           tk.status::text AS ticket_status, tk.required_stages, tk.unit_price_cents,
           tk.current_assignee_id AS assignee,
           projects.fn_ticket_funding_stage(tk.id) AS funding_stage_id
      INTO t
      FROM projects.tickets tk
     WHERE tk.id = p_ticket_id AND tk.project_id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ticket not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    v_held := EXISTS (SELECT 1 FROM finance.escrows e
                       WHERE e.ticket_id = p_ticket_id AND e.status = 'held' AND e.revision_id IS NULL);

    SELECT projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps), ps.name, ps.status::text
      INTO v_amount, v_stage_name, v_stage_status
      FROM projects.project_stages ps WHERE ps.id = t.funding_stage_id;

    -- The gates on the whole ticket, in fund_ticket's order; each stage's own is fn_ticket_stage_fundable.
    v_ticket_block := CASE
        WHEN btrim(t.text_description) = '' THEN 'description'
        WHEN t.ticket_status IN ('completed', 'cancelled') THEN 'finished'
        WHEN t.funding_stage_id IS NULL THEN 'no_stage'
    END;

    WITH listed AS (
        SELECT ps.id, ps.slug, ps.name, ps.status::text AS stage_status, x.i,
               COALESCE((x.e->>'order')::int, 0) AS ord,
               projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps) AS amount,
               projects.fn_ticket_stage_fundable(p_ticket_id, ps.id) AS refusal
          FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                        ELSE '[]'::jsonb END) WITH ORDINALITY AS x(e, i)
          JOIN projects.project_stages ps ON ps.id::text = x.e->>'stage_id' AND ps.project_id = p_project_id
        UNION ALL
        -- A ticket sitting in a stage it does not list (one listing none, #421) is funded there too.
        SELECT ps.id, ps.slug, ps.name, ps.status::text, 0::bigint, -2147483648,
               projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps),
               projects.fn_ticket_stage_fundable(p_ticket_id, ps.id)
          FROM projects.project_stages ps
         WHERE ps.id = t.funding_stage_id
           AND NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements(
                        CASE WHEN jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                             ELSE '[]'::jsonb END) x
                WHERE x->>'stage_id' = ps.id::text)
    ), ranked AS (
        SELECT l.*, row_number() OVER (ORDER BY l.ord, l.i) AS pos FROM listed l
    ), here AS (
        SELECT r.pos FROM ranked r WHERE r.id = t.funding_stage_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'stage_id', r.id,
               'slug', r.slug,
               'name', r.name,
               'order', r.pos - 1,
               'stage_status', r.stage_status,
               -- The whole hold there: the price, the deadline bonus (FBP DB13) and the service fee.
               'amount_cents', projects.fn_ticket_stage_hold(p_ticket_id, r.id, r.amount),
               'price_cents', r.amount,
               'client_fee_cents', projects.fn_ticket_stage_client_fee(p_ticket_id, r.amount),
               'bonus_cents', projects.fn_ticket_stage_bonus(p_ticket_id, r.id, r.amount),
               'bonus_cutoff_at', CASE WHEN projects.fn_ticket_stage_bonus(p_ticket_id, r.id, r.amount) > 0
                                       THEN projects.fn_ticket_stage_bonus_cutoff(p_ticket_id, r.id) END,
               'phase', CASE
                   WHEN r.id = t.funding_stage_id THEN CASE
                       WHEN v_held OR r.refusal = 'held' THEN 'funded'
                       WHEN r.refusal = 'prepaid' THEN 'prepaid'
                       ELSE 'now' END
                   WHEN r.pos < (SELECT h.pos FROM here h) THEN 'done'
                   WHEN r.refusal = 'prepaid' THEN 'prepaid'
                   ELSE 'later' END,
               'fundable', v_ticket_block IS NULL AND r.refusal IS NULL
           ) ORDER BY r.pos), '[]'::jsonb),
           COALESCE(bool_or(r.refusal IS NULL), false),
           COALESCE(bool_or(r.refusal = 'unpriced'), false)
      INTO v_stages, v_any_fundable, v_any_unpriced
      FROM ranked r;

    v_blocked := CASE
        WHEN v_ticket_block IS NOT NULL THEN v_ticket_block
        WHEN v_any_fundable THEN NULL
        WHEN v_stage_status IN ('approved', 'paid', 'cancelled') THEN 'stage_finished'
        WHEN v_any_unpriced THEN 'unpriced'
        ELSE 'paid'
    END;

    v_wallet_type := finance.fn_escrow_payer_wallet_type(v_payer, CASE WHEN v_payer IS NULL THEN v_owner END);
    SELECT w.balance_cents INTO v_balance
      FROM finance.wallets w
     WHERE w.owner_type = v_wallet_type AND w.owner_id = COALESCE(v_payer, v_owner) AND w.currency = v_currency;

    RETURN jsonb_build_object(
        'project_id', p_project_id,
        'ticket_id', t.id,
        'ticket_slug', t.slug,
        'ticket_title', t.title,
        'funding_stage_id', t.funding_stage_id,
        'funding_stage_name', v_stage_name,
        'amount_cents', GREATEST(COALESCE(projects.fn_ticket_stage_hold(p_ticket_id, t.funding_stage_id, v_amount), 0), 0),
        'client_fee_cents', projects.fn_ticket_stage_client_fee(p_ticket_id, v_amount),
        'bonus_cents', projects.fn_ticket_stage_bonus(p_ticket_id, t.funding_stage_id, v_amount),
        'currency', v_currency,
        'blocked', v_blocked,
        'stages', v_stages,
        'engagement', CASE WHEN v_blueprint IS NOT NULL THEN 'service' ELSE 'project' END,
        'ttl_hours', finance.fn_prepaid_escrow_ttl_hours(p_project_id),
        -- Held with no payee (the refund clock runs) when nobody would be paid at the hold.
        'prepaid', (SELECT tp.payee_id IS NULL FROM finance.fn_ticket_payee(t.funding_stage_id, t.assignee) tp),
        'min_stage_price_cents', finance.fn_min_stage_price_minor(v_currency),
        'min_card_payment_cents', finance.fn_min_card_payment_minor(v_currency),
        'payer_scope', CASE WHEN v_payer IS NOT NULL THEN 'business' ELSE 'personal' END,
        'payer_id', COALESCE(v_payer, v_owner),
        'wallet_balance_cents', COALESCE(v_balance, 0)
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, projects, finance, org, auth;
-- #endregion

-- #region US-005 — Fund a stage's escrow: every unfunded ticket, prepaid until claimed (Decision #197).
-- `p_expected_minor` is the figure the payer confirmed, in the project's currency (FCA N8): the wallet
-- path passes the quote it showed, a card settlement the amount the payment was taken for (or, when it
-- converted, what the conversion produced) and finance.fund_with_conversion its quote's `to_minor`. It
-- is checked against what the locked tickets need, by the one definition the quote and the card intent
-- read (fn_stage_funding_need), before anything is held: a ticket re-priced between the quote and the
-- commit refuses the whole stage (PC409 `price_changed`, DETAIL the amount it needs now) and nothing
-- moves. Required, with no default, so no caller funds a stage on a figure nobody saw.
CREATE OR REPLACE FUNCTION projects.fund_stage(p_project_id uuid, p_stage_id uuid, p_expected_minor bigint)
RETURNS jsonb AS $$
DECLARE
    v_status stage_status;
    v_currency text;
    v_stage_name text;
    v_tickets uuid[];
    v_ticket uuid;
    v_escrow uuid;
    v_funded int := 0;
    v_total bigint := 0;
    v_payer uuid;
    v_owner uuid;
    v_needed bigint;
    v_available bigint;
    v_need jsonb;
    v_unpriced int;
    v_wallet uuid;
BEGIN
    PERFORM org.fn_assert_adult(auth.uid());
    -- Funding moves the CLIENT's money into escrow, so project access is not the test — a freelancer on
    -- the project has access too, and a business member holding `spend` may have none (BF23). The
    -- funder predicate is: the owner of a personal project, or a holder of vault `spend` on the paying
    -- business's wallet — the same capability the business checkout asks for (BB2).
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this stage'
            USING ERRCODE = 'PK403';
    END IF;
    -- `v_owner` is the CLIENT PERSON: the owner, or a seller-owned service's buyer (Decision #427).
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id) INTO v_payer, v_owner
      FROM projects.projects p WHERE p.id = p_project_id;

    SELECT ps.status, ps.name, p.currency
    INTO v_status, v_stage_name, v_currency
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    -- AC1, widened by Decision #197: a stage is funded before anyone is hired (open), once hired
    -- (assigned), or while work runs (in_progress — for tickets added since). Nothing later.
    IF v_status NOT IN ('open'::stage_status, 'assigned'::stage_status, 'in_progress'::stage_status) THEN
        RAISE EXCEPTION 'Only an open, assigned or in-progress stage can be funded (this one is %).', v_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- Lock the candidate tickets before any hold, in id order (Decision #189): a concurrent fund_stage or
    -- fund_ticket on the same ticket waits here, then re-reads it as funded and leaves it out. Every
    -- ticket lock is taken before a hold touches the payer's wallet row, so two doors never wait on
    -- each other.
    SELECT COALESCE(array_agg(c.id ORDER BY c.id), '{}') INTO v_tickets
      FROM (
        SELECT tk.id
          FROM projects.tickets tk
         WHERE tk.current_stage_id = p_stage_id
           AND projects.fn_payment_status_fundable(tk.payment_status)
           AND tk.archived_at IS NULL
           AND tk.status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status)
           -- Holding nothing on it: a re-pooled ticket whose Fair Exit window still owns its old escrow
           -- is settled by that window first (Decision #594), never funded twice.
           AND NOT EXISTS (SELECT 1 FROM finance.escrows e
                            WHERE e.ticket_id = tk.id AND e.status = 'held' AND e.revision_id IS NULL)
         ORDER BY tk.id
           FOR UPDATE
      ) c;

    -- What the locked set needs, by the one definition the card intent charged by (Decision #197). A
    -- ticket with no price refuses the whole stage before anything moves, never funding part of it.
    v_need := projects.fn_stage_funding_need(p_stage_id);
    v_unpriced := (v_need ->> 'unpriced_count')::int;
    IF v_unpriced > 0 THEN
        RAISE EXCEPTION '% — price % before funding the stage.',
            CASE WHEN v_unpriced = 1 THEN 'A ticket in this stage has no price yet'
                 ELSE v_unpriced || ' tickets in this stage have no price yet' END,
            CASE WHEN v_unpriced = 1 THEN 'it' ELSE 'them' END
            USING ERRCODE = 'PC409';
    END IF;

    PERFORM finance.fn_assert_min_stage_price((v_need ->> 'lowest_price_cents')::bigint, COALESCE(v_currency, 'USD'));

    -- The figure the payer confirmed, against what the locked set needs (FCA N8). A stage with nothing
    -- left to fund falls through to the refusal below, which says so.
    IF p_expected_minor IS NULL THEN
        RAISE EXCEPTION 'expectedAmountMinor: say how much you confirmed for this stage' USING ERRCODE = '22023';
    END IF;
    v_needed := (v_need ->> 'amount_cents')::bigint;
    IF v_needed > 0 AND v_needed <> p_expected_minor THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PC409',
            MESSAGE = format('price_changed: the amount to fund this stage changed — it is now %s minor units of %s',
                             v_needed, upper(COALESCE(v_currency, 'USD'))),
            DETAIL = jsonb_build_object('reason', 'price_changed', 'amount_minor', v_needed,
                                        'expected_minor', p_expected_minor,
                                        'currency', upper(COALESCE(v_currency, 'USD')))::text;
    END IF;

    -- A business stage passes the spend gate ONCE, for the whole stage and for the funder (BB3): KYB,
    -- the funder's envelope, the threshold against the stage's total. Its cover then lets each hold
    -- below through without counting again.
    IF v_payer IS NOT NULL THEN
        SELECT w.id INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v_payer AND w.currency = upper(COALESCE(v_currency, 'USD'));
        PERFORM finance.fn_assert_business_spend(v_wallet, auth.uid(), (v_need ->> 'amount_cents')::bigint,
            'project_stages', p_stage_id);
    END IF;

    -- Each hold refuses (PF402) on its own and the transaction makes the stage all or nothing; an
    -- individual's whole stage is checked first so the refusal names the stage, not one ticket.
    IF v_payer IS NULL THEN
        SELECT w.balance_cents INTO v_available
          FROM finance.wallets w
         WHERE w.owner_id = v_owner
           AND w.owner_type = finance.fn_person_wallet_type(v_owner)
           AND w.currency = upper(COALESCE(v_currency, 'USD'));
        IF COALESCE(v_available, 0) < v_needed THEN
            RAISE EXCEPTION 'Your wallet does not hold enough to fund this stage — pay by card instead.'
                USING ERRCODE = 'PF402';
        END IF;
    END IF;

    -- Hold escrow for each not-yet-funded ticket in the stage — prepaid (no payee) where nobody has
    -- claimed it yet, bound at the claim (Decision #197). fn_hold_ticket_escrow
    -- draws on the gate's cover above (AC2), isolates the escrow to project_stage_id (AC3) and
    -- writes the wallet-debit ledger entry (AC6). Each hold also tells its assignee they can start
    -- (AC5, `escrow.funded`).
    FOREACH v_ticket IN ARRAY v_tickets LOOP
        v_escrow := finance.fn_hold_ticket_escrow(v_ticket);
        IF v_escrow IS NOT NULL THEN
            v_funded := v_funded + 1;
        END IF;
    END LOOP;
    PERFORM finance.fn_close_spend_cover(v_wallet);

    IF v_funded = 0 THEN
        RAISE EXCEPTION 'Nothing in this stage is waiting for funding.' USING ERRCODE = 'PC409';
    END IF;

    -- A funded ticket still in New is Ready now, on the stage's freelancers' boards (Decision #428).
    WITH promoted AS (
        UPDATE projects.tickets tk
           SET status = 'todo'::ticket_status, updated_at = now()
         WHERE tk.id = ANY (v_tickets)
           AND tk.status = 'backlog'::ticket_status
           AND tk.payment_status = 'escrow_funded'::payment_status
        RETURNING tk.id
    )
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_status, new_status, changes)
    SELECT pr.id, COALESCE(auth.uid(), v_owner), 'status_changed', 'backlog'::ticket_status, 'todo'::ticket_status,
           jsonb_build_object('from_status', 'backlog', 'to_status', 'todo', 'reason', 'funded')
      FROM promoted pr;

    SELECT COALESCE(SUM(hold_total_cents), 0) INTO v_total
    FROM finance.escrows
    WHERE project_stage_id = p_stage_id AND status = 'held';

    -- AC4: assigned -> active (in_progress). An open stage stays open until it is hired.
    UPDATE projects.project_stages
    SET status = 'in_progress'::stage_status
    WHERE id = p_stage_id AND status = 'assigned'::stage_status;

    RETURN jsonb_build_object(
        'funded_count', v_funded,
        'total_held_cents', v_total,
        'awaiting_claim_count', (SELECT count(*) FROM finance.escrows e
                                  WHERE e.project_stage_id = p_stage_id AND e.status = 'held' AND e.payee_id IS NULL),
        'currency', COALESCE(v_currency, 'USD'),
        'stage_status', CASE WHEN v_status = 'assigned'::stage_status THEN 'in_progress' ELSE v_status::text END
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, comms, org, auth;

-- #region Decisions #166, #430 — Fund ONE ticket (single-ticket Buy now, a basket ticket line).
-- The same payer rule as fund_stage, then the PRODUCT_SPEC §5 purchasing gate (no description, not
-- purchasable), then the stages the payer chose: `p_stage_ids`, absent or empty for the stage the ticket
-- is funded in (fn_ticket_funding_stage). Every one must pass projects.fn_ticket_stage_fundable, and the
-- whole selection is checked against an individual's wallet and the business spend gate ONCE, so it is
-- bought all or nothing. The funding stage is held at the ticket's own price there through
-- fn_hold_ticket_escrow; each later stage is prepaid through fn_reserve_ticket_stage_escrow and held
-- when the ticket arrives (Decision #430). The stage's status is NOT moved: its other tickets are still
-- unfunded, so the stage stays partially funded and fund_stage remains the separate whole-stage action.
-- Called as the payer by finance.place_wallet_order (one stage per basket ticket line) and
-- finance.settle_card_payment (a card lock that names a ticket: its funding stage). A ticket nobody has
-- claimed is held PREPAID, its payee bound at the claim (Decision #197).
CREATE OR REPLACE FUNCTION projects.fund_ticket(p_project_id uuid, p_ticket_id uuid, p_stage_ids uuid[] DEFAULT NULL)
RETURNS jsonb AS $$
DECLARE
    v_payer uuid;
    v_owner uuid;
    v_currency text;
    t record;
    v_balance bigint;
    v_escrow uuid;
    v_wallet uuid;
    v_new_status text;
    v_selection uuid[];
    v_stage uuid;
    v_refusal text;
    v_price bigint;
    v_total bigint := 0;
    v_hold boolean := false;
    v_reservation uuid;
    v_reserved uuid[] := '{}'::uuid[];
BEGIN
    PERFORM org.fn_assert_adult(auth.uid());
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this ticket'
            USING ERRCODE = 'PK403';
    END IF;
    -- `v_owner` is the CLIENT PERSON: the owner, or a seller-owned service's buyer (Decision #427).
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), upper(COALESCE(p.currency, 'USD'))
      INTO v_payer, v_owner, v_currency
      FROM projects.projects p WHERE p.id = p_project_id;

    -- The stage it is funded in: where it sits, else the first stage a New ticket runs through (#428).
    SELECT tk.title, tk.text_description, tk.payment_status::text AS payment_status,
           projects.fn_ticket_funding_stage(tk.id) AS stage_id, tk.current_stage_id AS placed_stage_id,
           tk.status::text AS ticket_status, tk.required_stages, tk.unit_price_cents
      INTO t
      FROM projects.tickets tk
     WHERE tk.id = p_ticket_id AND tk.project_id = p_project_id
       FOR UPDATE OF tk;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ticket not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;
    IF btrim(t.text_description) = '' THEN
        RAISE EXCEPTION '"%" needs a description before it can be bought.', t.title USING ERRCODE = 'PU422';
    END IF;
    IF t.ticket_status IN ('completed', 'cancelled') THEN
        RAISE EXCEPTION '"%" is finished, so there is nothing left to fund.', t.title USING ERRCODE = 'PC409';
    END IF;
    IF t.stage_id IS NULL THEN
        RAISE EXCEPTION 'Move "%" into a stage before buying it.', t.title USING ERRCODE = 'PC409';
    END IF;

    -- The selection, each stage once: the funding stage when none is named.
    v_selection := ARRAY(
        SELECT DISTINCT s FROM unnest(COALESCE(NULLIF(p_stage_ids, '{}'::uuid[]), ARRAY[t.stage_id])) s
    );
    FOREACH v_stage IN ARRAY v_selection LOOP
        v_refusal := projects.fn_ticket_stage_fundable(p_ticket_id, v_stage);
        IF v_refusal IS NOT NULL THEN
            RAISE EXCEPTION '%', CASE
                WHEN v_refusal = 'held' THEN format('"%s" is already paid for.', t.title)
                WHEN v_refusal = 'prepaid' THEN format('That stage of "%s" is already paid for.', t.title)
                WHEN v_refusal = 'passed' THEN format('"%s" has already moved past that stage.', t.title)
                WHEN v_refusal = 'stage_finished' AND v_stage = t.stage_id
                    THEN format('The stage "%s" sits in has finished.', t.title)
                WHEN v_refusal = 'stage_finished' THEN format('That stage of "%s" has finished.', t.title)
                WHEN v_refusal = 'unpriced' AND v_stage = t.stage_id THEN format('"%s" has no price yet.', t.title)
                WHEN v_refusal = 'unpriced' THEN format('"%s" has no price in that stage yet.', t.title)
                ELSE format('"%s" doesn''t run through that stage.', t.title)
            END USING ERRCODE = 'PC409';
        END IF;
        SELECT projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps) INTO v_price
          FROM projects.project_stages ps WHERE ps.id = v_stage;
        -- The whole hold: the price, the deadline bonus (FBP DB13) and the service fee.
        PERFORM finance.fn_assert_min_stage_price(v_price, v_currency);
        v_total := v_total + projects.fn_ticket_stage_hold(p_ticket_id, v_stage, v_price);
        v_hold := v_hold OR v_stage = t.stage_id;
    END LOOP;

    -- An individual is checked up front, as fund_stage does, so the refusal says what to do next.
    IF v_payer IS NULL THEN
        SELECT w.balance_cents INTO v_balance
          FROM finance.wallets w
         WHERE w.owner_id = v_owner
           AND w.owner_type = finance.fn_person_wallet_type(v_owner)
           AND w.currency = v_currency;
        IF COALESCE(v_balance, 0) < v_total THEN
            RAISE EXCEPTION 'Your wallet does not hold enough to fund "%" — pay by card instead.', t.title
                USING ERRCODE = 'PF402';
        END IF;
    ELSE
        -- The business spend gate, for the funder (BB3), counted once for the whole selection. Inside a
        -- basket the basket already counted this line and its cover passes it; on its own (a card lock)
        -- this is the earliest door. The hold below draws on this count; a reservation never re-asks.
        SELECT w.id INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v_payer AND w.currency = v_currency;
        PERFORM finance.fn_assert_business_spend(v_wallet, auth.uid(), v_total, 'tickets', p_ticket_id);
    END IF;

    -- Funded from New (Decision #428): placed in its funding stage and Ready there, so the hold below
    -- puts it on that stage's freelancers' boards. A refused hold rolls the placement back with it.
    IF v_hold AND (t.placed_stage_id IS NULL OR t.ticket_status = 'backlog') THEN
        UPDATE projects.tickets
           SET current_stage_id = t.stage_id,
               status = CASE WHEN status = 'backlog'::ticket_status THEN 'todo'::ticket_status ELSE status END,
               updated_at = now()
         WHERE id = p_ticket_id
        RETURNING status::text INTO v_new_status;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (p_ticket_id, COALESCE(auth.uid(), v_owner),
             CASE WHEN t.placed_stage_id IS NULL THEN 'stage_moved' ELSE 'status_changed' END,
             t.placed_stage_id, t.stage_id, t.ticket_status::ticket_status, v_new_status::ticket_status,
             jsonb_build_object('from_status', t.ticket_status, 'to_status', v_new_status, 'reason', 'funded'));
    END IF;

    IF v_hold THEN
        v_escrow := finance.fn_hold_ticket_escrow(p_ticket_id);
        IF v_escrow IS NULL THEN
            RAISE EXCEPTION 'The escrow for "%" could not be held.', t.title USING ERRCODE = 'PF402';
        END IF;
    END IF;

    -- Each later stage chosen, prepaid now and held when the ticket gets there (Decision #430).
    FOREACH v_stage IN ARRAY v_selection LOOP
        CONTINUE WHEN v_stage = t.stage_id;
        v_reservation := finance.fn_reserve_ticket_stage_escrow(p_ticket_id, v_stage);
        IF v_reservation IS NULL THEN
            RAISE EXCEPTION 'That stage of "%" is already paid for.', t.title USING ERRCODE = 'PC409';
        END IF;
        v_reserved := v_reserved || v_stage;
        v_escrow := COALESCE(v_escrow, v_reservation);
    END LOOP;

    RETURN jsonb_build_object(
        'ticket_id', p_ticket_id,
        'escrow_id', v_escrow,
        'stage_id', t.stage_id,
        'amount_cents', v_total,
        'currency', v_currency,
        'held', v_hold,
        'reserved_stage_ids', to_jsonb(v_reserved),
        'prepaid', v_hold AND EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = v_escrow AND e.payee_id IS NULL),
        'placed', v_hold AND t.placed_stage_id IS NULL,
        'status', COALESCE(v_new_status, t.ticket_status)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, comms, org, auth;

-- The payer takes ONE prepaid stage back (Decision #556 (d)). While that stage of the ticket is only
-- reserved (the ticket has not reached it, so nobody has claimed or worked it there), its reservation
-- comes back whole and fee-free through finance.fn_refund_ticket_reservations, in this transaction.
-- Whoever may fund the project may take it back (projects.fn_can_fund_project, PK403 otherwise). A
-- stage with no reservation (never prepaid, held on arrival, or already refunded) is refused with
-- PF409, so a replay returns nothing twice. The ticket row is locked first, so no arrival races the
-- refund. Returns what came back, for the payer's own confirmation.
CREATE OR REPLACE FUNCTION projects.refund_ticket_stage_reservation(p_ticket_id uuid, p_stage_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_amount bigint;
    v_currency text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to refund a prepaid stage.' USING ERRCODE = '42501';
    END IF;
    SELECT t.project_id INTO v_project FROM projects.tickets t WHERE t.id = p_ticket_id FOR UPDATE;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Ticket not found.' USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.fn_can_fund_project(v_project) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can refund a prepaid stage'
            USING ERRCODE = 'PK403';
    END IF;
    SELECT e.hold_total_cents, e.currency INTO v_amount, v_currency
      FROM finance.escrows e
     WHERE e.ticket_id = p_ticket_id AND e.project_stage_id = p_stage_id AND e.status = 'reserved';
    IF v_amount IS NULL
        OR finance.fn_refund_ticket_reservations(p_ticket_id, p_stage_id, 'refunded_by_payer') = 0 THEN
        RAISE EXCEPTION 'This stage isn''t prepaid: the ticket has reached it, or its prepayment already came back.'
            USING ERRCODE = 'PF409';
    END IF;
    RETURN jsonb_build_object('ticket_id', p_ticket_id, 'stage_id', p_stage_id,
                              'amount_cents', v_amount, 'currency', v_currency);
END;
$$;
-- #endregion

-- #endregion

-- #region LG3 — the client's funding doors ask for the Escrow Terms once per version
-- A payer's first funding accepts the Escrow Terms at the version in effect (org.fn_require_legal_acceptance;
-- `p_legal` carries the version the dialog showed). Each door funds through the internal one and asks
-- last, so its own refusals (not a funder, nothing to fund, the spend gate) are said first and an
-- unaccepted version unwinds the funding whole. Only these take a client's call: the internal
-- fund_stage / fund_ticket / fund_paid_revision stay the doors that checkout (finance.place_wallet_order,
-- a bought service's instantiation), a card settlement and finance.fund_with_conversion call, so a payer
-- is asked where they act and never again mid-settlement. The client's fund_stage carries the figure the
-- payer confirmed through to the internal one (FCA N8).
CREATE OR REPLACE FUNCTION projects.fund_stage(
    p_project_id uuid,
    p_stage_id uuid,
    p_expected_minor bigint,
    p_legal jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_result jsonb := projects.fund_stage(p_project_id, p_stage_id, p_expected_minor);
BEGIN
    PERFORM org.fn_require_legal_acceptance('escrow-terms', p_legal);
    RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION projects.fund_ticket(
    p_project_id uuid,
    p_ticket_id uuid,
    p_stage_ids uuid[],
    p_legal jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_result jsonb := projects.fund_ticket(p_project_id, p_ticket_id, p_stage_ids);
BEGIN
    PERFORM org.fn_require_legal_acceptance('escrow-terms', p_legal);
    RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION projects.fund_paid_revision(p_revision_id uuid, p_legal jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_result jsonb := projects.fund_paid_revision(p_revision_id);
BEGIN
    PERFORM org.fn_require_legal_acceptance('escrow-terms', p_legal);
    RETURN v_result;
END;
$$;
-- #endregion

-- #region Decisions #198, #594 — Fair Exit: the floor, the quote, the previews, the doors and the contest window (PM-WP4a).
-- Ending work early pays at least what it has earned (Decision #338, ruling P1). The server derives a
-- FLOOR per ticket (projects.fn_fair_exit_floor, the one place it is derived) and the client's tier may
-- only raise it, so each ticket settles at GREATEST(the client's tier, its floor). The work stops at once
-- (its tickets close `cancelled`), but each escrow the exit ends stays held for a contest window
-- (`fair_exit_contest_hours`, 48; projects.fair_exit_windows, Decision #594): uncontested, it settles at
-- its tier when the window closes (projects.fn_settle_fair_exit_windows); contested, only the dispute's
-- ruling or an accepted offer settles it. A prepaid escrow nobody claimed earned nothing and has nobody
-- to contest for it, so it goes back whole at once (Decision #197). Tiers are {0, 25, 50, 75, 100}.

-- The contest window's length in hours (`fair_exit_contest_hours`, 48, the dispute cooling-off). Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_contest_hours()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT GREATEST(COALESCE(
        (SELECT (pp.value #>> '{}')::integer FROM security.platform_params pp WHERE pp.key = 'fair_exit_contest_hours'),
        48), 1);
$$;

-- Whether an escrow, or any escrow of a ticket, is owned by a Fair Exit window that has not settled: such
-- money counts as settled for a project's cancel (Decision #594 ruling 2) and is paid out by nothing but
-- its window or its dispute. Internal.
CREATE OR REPLACE FUNCTION projects.fn_escrow_in_fair_exit_window(p_escrow_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                    WHERE w.escrow_id = p_escrow_id AND w.status <> 'settled');
$$;

CREATE OR REPLACE FUNCTION projects.fn_ticket_has_live_fair_exit_window(p_ticket_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                    WHERE w.ticket_id = p_ticket_id AND w.status <> 'settled');
$$;

-- THE floor (PM-WP4a step 3): what ending this ticket's work on this stage must pay at least, and why.
--   a. Start and deadline known — the stage clock's `started_at` (projects.fn_stamp_stage_started) and
--      the ticket's own `due_date`, else the stage's (projects.fn_stage_deadline): the elapsed share,
--      clamped to [0, 1] (a deadline at or before the start counts as fully elapsed), gives 0 under 25 %,
--      50 from 25 % to 75 %, and 100 over 75 % (`finance-model.md` §3). A submission of this ticket on
--      this stage that the client has accepted, or one awaiting their review ("or final submission"),
--      gives 100.
--   b. Otherwise the ticket's submissions on the stage decide: an accepted one 100, one on file
--      (awaiting review, or sent back for changes) 50, none 0. A draft never counts (ruling P5 (d)).
--   c. A prepaid escrow nobody claimed is refunded whole (Decision #197): `unclaimed_prepaid`, 0.
-- Read before the exit closes anything, because closing a ticket in review sends its submission back.
-- STABLE; the quote, both previews and every door call it, and nothing in TS recomputes it. Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_floor(p_ticket_id uuid, p_stage_id uuid)
RETURNS TABLE (floor_tier integer, basis text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_start timestamptz;
    v_deadline timestamptz;
    v_share numeric;
    v_accepted boolean;
    v_pending boolean;
    v_on_file boolean;
BEGIN
    IF EXISTS (SELECT 1 FROM finance.escrows e
                WHERE e.ticket_id = p_ticket_id AND e.status = 'held' AND e.payee_id IS NULL) THEN
        RETURN QUERY SELECT 0, 'unclaimed_prepaid'::text;
        RETURN;
    END IF;

    SELECT COALESCE(bool_or(ss.status = 'accepted'), false),
           COALESCE(bool_or(ss.status = 'pending_review'), false),
           COALESCE(bool_or(ss.status IN ('pending_review', 'revisions_requested')), false)
      INTO v_accepted, v_pending, v_on_file
      FROM projects.stage_submissions ss
     WHERE ss.ticket_id = p_ticket_id AND ss.project_stage_id = p_stage_id AND ss.status <> 'draft';

    SELECT ps.started_at INTO v_start FROM projects.project_stages ps WHERE ps.id = p_stage_id;
    v_deadline := COALESCE((SELECT t.due_date FROM projects.tickets t WHERE t.id = p_ticket_id),
                           projects.fn_stage_deadline(p_stage_id));

    IF v_start IS NOT NULL AND v_deadline IS NOT NULL THEN
        IF v_accepted THEN
            RETURN QUERY SELECT 100, 'accepted_submission'::text;
            RETURN;
        END IF;
        IF v_pending THEN
            RETURN QUERY SELECT 100, 'final_submission'::text;
            RETURN;
        END IF;
        v_share := CASE WHEN v_deadline <= v_start THEN 1
                        ELSE LEAST(GREATEST(
                                 EXTRACT(EPOCH FROM (pg_catalog.now() - v_start))
                                 / EXTRACT(EPOCH FROM (v_deadline - v_start)), 0), 1) END;
        RETURN QUERY SELECT CASE WHEN v_share < 0.25 THEN 0 WHEN v_share <= 0.75 THEN 50 ELSE 100 END,
                            CASE WHEN v_share < 0.25 THEN 'elapsed_under_25'
                                 WHEN v_share <= 0.75 THEN 'elapsed_mid' ELSE 'elapsed_over_75' END::text;
        RETURN;
    END IF;

    RETURN QUERY SELECT CASE WHEN v_accepted THEN 100 WHEN v_on_file THEN 50 ELSE 0 END,
                        CASE WHEN v_accepted THEN 'accepted_submission'
                             WHEN v_on_file THEN 'submission_on_file' ELSE 'nothing_delivered' END::text;
END;
$$;

-- What a Fair Exit at p_tier settles on a stage (or on one of its tickets, p_ticket_id), read without
-- moving anything: every escrow still held on the tickets that hold escrow on the stage — the set a
-- door ends — each split by finance.fn_escrow_split_quote at the higher of p_tier and its ticket's floor,
-- exactly as the window will settle it (a release of the same client to the same seller meanwhile can
-- only lower the commission). The client's service fee comes back in proportion: `service_fee_cents` is
-- the part that does not, and the rest is inside `client_refunded_cents`. A ticket a live window already owns is left out: it was ended
-- before. A ticket holding a prepaid escrow nobody claimed is refunded whole, so it pays nobody.
-- p_claimed_only narrows to tickets somebody holds: projects.fn_settle_project_escrow refunds every other
-- ticket whole first (Decisions #456, #467). `raised_count` is the claimed tickets whose floor is above
-- p_tier. One answer for the confirmations and the doors' reports. Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_quote_for(
    p_stage_id uuid,
    p_ticket_id uuid,
    p_tier integer,
    p_claimed_only boolean
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN (
        WITH settled AS (
            SELECT DISTINCT e.ticket_id
              FROM finance.escrows e
              JOIN projects.tickets tk ON tk.id = e.ticket_id
             WHERE e.project_stage_id = p_stage_id AND e.status = 'held' AND e.ticket_id IS NOT NULL
               AND (p_ticket_id IS NULL OR e.ticket_id = p_ticket_id)
               AND (NOT p_claimed_only OR tk.current_assignee_id IS NOT NULL)
               AND NOT projects.fn_ticket_has_live_fair_exit_window(e.ticket_id)
        ), floors AS (
            SELECT s.ticket_id, f.floor_tier, f.basis
              FROM settled s
             CROSS JOIN LATERAL projects.fn_fair_exit_floor(s.ticket_id, p_stage_id) f
        ), held AS (
            SELECT e.id, e.amount_cents::bigint + e.client_fee_cents AS amount,
                   -- A bonus still held goes back to the client whole on every Fair Exit (FBP DB13).
                   CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END::bigint AS bonus,
                   fl.basis = 'unclaimed_prepaid' AS prepaid,
                   GREATEST(p_tier, fl.floor_tier) AS settle_tier
              FROM finance.escrows e
              JOIN floors fl ON fl.ticket_id = e.ticket_id
             WHERE e.status = 'held'
        ), quoted AS (
            SELECT q.* FROM (
                SELECT pg_catalog.array_agg(h.id ORDER BY h.id) AS ids,
                       pg_catalog.array_agg(h.settle_tier * 100 ORDER BY h.id) AS bps
                  FROM held h WHERE NOT h.prepaid) s
             CROSS JOIN LATERAL finance.fn_escrow_split_quote(s.ids, s.bps) q
        ), split AS (
            SELECT h.amount, h.bonus, h.prepaid, x.fee_cents, x.payout_cents, x.refund_cents, x.client_fee_earned_cents
              FROM held h
              LEFT JOIN quoted x ON x.escrow_id = h.id
        )
        SELECT pg_catalog.jsonb_build_object(
            'tier', p_tier,
            'ticket_count', (SELECT count(*) FROM settled),
            'raised_count', (SELECT count(*) FROM floors fl
                              WHERE fl.basis <> 'unclaimed_prepaid' AND fl.floor_tier > p_tier),
            'held_cents', COALESCE(sum(amount + bonus), 0),
            'prepaid_cents', COALESCE(sum(amount + bonus) FILTER (WHERE prepaid), 0),
            'freelancer_paid_cents', COALESCE(sum(payout_cents) FILTER (WHERE NOT prepaid), 0),
            'fee_cents', COALESCE(sum(fee_cents) FILTER (WHERE NOT prepaid), 0),
            'service_fee_cents', COALESCE(sum(client_fee_earned_cents) FILTER (WHERE NOT prepaid), 0),
            'client_refunded_cents', COALESCE(sum(refund_cents + bonus) FILTER (WHERE NOT prepaid), 0)
                                   + COALESCE(sum(amount + bonus) FILTER (WHERE prepaid), 0)
        )
        FROM split
    );
END;
$$;

-- The stage-wide quote (Decision #198), kept for its callers. Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_quote(p_stage_id uuid, p_tier integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN projects.fn_fair_exit_quote_for(p_stage_id, NULL, p_tier, false);
END;
$$;

-- The quote over the claimed tickets alone, as the project cancel settles them (Decisions #456, #467).
-- Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_quote_scoped(p_stage_id uuid, p_tier integer, p_claimed_only boolean)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN projects.fn_fair_exit_quote_for(p_stage_id, NULL, p_tier, p_claimed_only);
END;
$$;

-- The floors a quote applies, for the confirmation to name the tickets a floor holds up: one row per
-- ticket the quote covers, with its title, in title order. Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_floors(p_stage_id uuid, p_ticket_id uuid, p_claimed_only boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'ticket_id', s.id, 'ticket_title', s.title, 'floor_tier', f.floor_tier, 'basis', f.basis)
             ORDER BY s.title, s.id), '[]'::jsonb)
      FROM (SELECT DISTINCT tk.id, COALESCE(NULLIF(pg_catalog.btrim(tk.title), ''), 'Untitled ticket') AS title
              FROM finance.escrows e
              JOIN projects.tickets tk ON tk.id = e.ticket_id
             WHERE e.project_stage_id = p_stage_id AND e.status = 'held'
               AND (p_ticket_id IS NULL OR e.ticket_id = p_ticket_id)
               AND (NOT p_claimed_only OR tk.current_assignee_id IS NOT NULL)
               AND NOT projects.fn_ticket_has_live_fair_exit_window(e.ticket_id)) s
     CROSS JOIN LATERAL projects.fn_fair_exit_floor(s.id, p_stage_id) f;
$$;

-- The lowest floor among the claimed tickets of a floors list (an unclaimed prepaid ticket pays nobody
-- at any tier, so it holds nothing up): the lowest tier a confirmation offers. 0 when nothing is
-- claimed. Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_lowest_floor(p_floors jsonb)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT COALESCE(min((f->>'floor_tier')::integer) FILTER (WHERE f->>'basis' <> 'unclaimed_prepaid'), 0)
      FROM pg_catalog.jsonb_array_elements(COALESCE(p_floors, '[]'::jsonb)) f;
$$;

-- Ends one ticket's work on a stage under Fair Exit, the money half every door shares. Its floor is read
-- first, before its caller closes anything. A prepaid escrow nobody claimed goes back whole at once
-- (finance.fn_refund_ticket_escrow). Otherwise every escrow still held on the ticket gets a contest
-- window: `tier` the higher of p_tier and the floor, `ends_at` now plus fair_exit_contest_hours. An open
-- dispute on any of them refuses the exit (PD409, finance.fn_assert_no_open_dispute), as the release
-- would. Returns what it did and the window's figures. The window settles the client's refund exactly; the
-- freelancer's share can differ by a little when the same pair releases other work first, since that moves
-- where their commission starts (Decision #764). Each window also records `past_due`, whether the work was
-- overdue with nothing sent when it ended (projects.fn_ticket_overdue, Decision #767): the Reliability
-- Index counts that as work dropped, and it moves no money. Internal: the caller holds the ticket's lock
-- and has checked who may end it.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_open_ticket(
    p_ticket_id uuid,
    p_stage_id uuid,
    p_tier integer,
    p_kind text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_floor integer;
    v_basis text;
    v_tier integer;
    v_ends timestamptz;
    v_quote jsonb;
    v_refunded bigint;
    v_count integer;
    v_past_due boolean := projects.fn_ticket_overdue(p_ticket_id);
    e record;
BEGIN
    SELECT f.floor_tier, f.basis INTO v_floor, v_basis FROM projects.fn_fair_exit_floor(p_ticket_id, p_stage_id) f;
    v_quote := projects.fn_fair_exit_quote_for(p_stage_id, p_ticket_id, p_tier, false);

    IF v_basis = 'unclaimed_prepaid' THEN
        SELECT COALESCE(sum(x.amount_cents + x.client_fee_cents
                            + CASE WHEN x.deadline_bonus_outcome IS NULL THEN x.deadline_bonus_cents ELSE 0 END), 0)::bigint
          INTO v_refunded
          FROM finance.escrows x WHERE x.ticket_id = p_ticket_id AND x.status = 'held';
        PERFORM finance.fn_refund_ticket_escrow(p_ticket_id);
        RETURN pg_catalog.jsonb_build_object(
            'ticket_id', p_ticket_id, 'mode', 'refunded', 'windows', 0,
            'chosen_tier', p_tier, 'floor_tier', 0, 'basis', v_basis, 'tier', p_tier,
            'freelancer_paid_cents', 0, 'fee_cents', 0, 'client_refunded_cents', v_refunded,
            'refunded_now_cents', v_refunded, 'escrow_ids', '[]'::jsonb, 'ends_at', NULL);
    END IF;

    v_tier := GREATEST(p_tier, v_floor);
    v_ends := pg_catalog.now() + pg_catalog.make_interval(hours => projects.fn_fair_exit_contest_hours());
    v_count := 0;
    FOR e IN
        SELECT x.id FROM finance.escrows x
         WHERE x.ticket_id = p_ticket_id AND x.status = 'held'
         ORDER BY x.id
           FOR UPDATE
    LOOP
        PERFORM finance.fn_assert_no_open_dispute(e.id);
        INSERT INTO projects.fair_exit_windows
            (escrow_id, ticket_id, stage_id, exit_kind, chosen_tier, floor_tier, basis, tier, opened_by, ends_at, past_due)
        VALUES (e.id, p_ticket_id, p_stage_id, p_kind, p_tier, v_floor, v_basis, v_tier, auth.uid(), v_ends, v_past_due);
        v_count := v_count + 1;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'ticket_id', p_ticket_id, 'mode', 'window', 'windows', v_count,
        'chosen_tier', p_tier, 'floor_tier', v_floor, 'basis', v_basis, 'tier', v_tier,
        'freelancer_paid_cents', (v_quote->>'freelancer_paid_cents')::bigint,
        'fee_cents', (v_quote->>'fee_cents')::bigint,
        'client_refunded_cents', (v_quote->>'client_refunded_cents')::bigint,
        'refunded_now_cents', 0,
        'escrow_ids', (SELECT COALESCE(pg_catalog.jsonb_agg(w.escrow_id ORDER BY w.escrow_id), '[]'::jsonb)
                         FROM projects.fair_exit_windows w WHERE w.ticket_id = p_ticket_id AND w.status = 'open'),
        'ends_at', v_ends);
END;
$$;

-- The confirmation's figures: what ending the stage under Fair Exit settles at each tier, floors applied,
-- read through the quote the door reports, so the island formats figures and does no money math. Review
-- authority, like the door it previews; read-only. `floors` names each ticket's floor and its basis,
-- `lowest_floor` is the lowest tier the dialog offers, and `contest_hours` how long the payee may contest.
-- exitable is false, with blocked saying why, for a settled stage or one with nothing held — both of
-- which cancel_stage_fair_exit refuses.
CREATE OR REPLACE FUNCTION projects.preview_stage_fair_exit(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_name text;
    v_status public.stage_status;
    v_currency text;
    v_held bigint;
    v_blocked text;
    v_floors jsonb;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to end a stage.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may end this stage.' USING ERRCODE = '42501';
    END IF;

    SELECT ps.name, ps.status, pg_catalog.upper(COALESCE(p.currency, 'USD'))
      INTO v_name, v_status, v_currency
      FROM projects.project_stages ps
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;
    IF v_name IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    v_currency := COALESCE(
        (SELECT pg_catalog.upper(e.currency) FROM finance.escrows e
          WHERE e.project_stage_id = p_stage_id AND e.status = 'held' ORDER BY e.id LIMIT 1),
        v_currency
    );
    v_held := (projects.fn_fair_exit_quote(p_stage_id, 50)->>'held_cents')::bigint;
    v_blocked := CASE
        WHEN v_status NOT IN ('open'::public.stage_status, 'assigned'::public.stage_status,
                              'in_progress'::public.stage_status, 'submitted'::public.stage_status,
                              'revisions'::public.stage_status) THEN 'settled'
        WHEN v_held = 0 THEN 'nothing_held'
    END;
    v_floors := projects.fn_fair_exit_floors(p_stage_id, NULL, false);

    RETURN pg_catalog.jsonb_build_object(
        'stage_id', p_stage_id,
        'stage_name', v_name,
        'stage_status', v_status,
        'currency', v_currency,
        'exitable', v_blocked IS NULL,
        'blocked', v_blocked,
        'held_cents', v_held,
        'tickets_to_cancel', (SELECT count(*) FROM projects.tickets tk
                               WHERE tk.current_stage_id = p_stage_id
                                 AND tk.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)),
        'floors', v_floors,
        'lowest_floor', projects.fn_fair_exit_lowest_floor(v_floors),
        'contest_hours', projects.fn_fair_exit_contest_hours(),
        'tiers', (SELECT pg_catalog.jsonb_agg(projects.fn_fair_exit_quote(p_stage_id, t.tier) ORDER BY t.tier)
                    FROM pg_catalog.unnest(ARRAY[0, 25, 50, 75, 100]) AS t(tier))
    );
END;
$$;

-- Ends a stage under Fair Exit: the body the stage door and the project cancel share. The stage row is
-- locked before anything moves and only an unsettled stage (open, assigned, in_progress, submitted,
-- revisions) may be ended, so two exits, or an exit racing approve_stage, end the stage once: the
-- second waits on the lock, then finds it cancelled or paid (Decision #188). The tickets holding escrow
-- on it are locked next, in id order; one a ticket exit already ended (a live window owns its money) is
-- skipped under the lock. The quote is read under those locks, then each ticket is ended at the higher
-- of p_tier and its floor (projects.fn_fair_exit_open_ticket: a window per held escrow, or a whole
-- refund of an escrow nobody claimed). Then the work left on the stage closes (Decision #198): each
-- ticket still standing on it lands cancelled, terminal, keeping its assignee for the record — no
-- escrow moves on that write — and a paid revision round still awaiting payment is moot. Both sides are
-- told, each payee with the tier their own ticket settles at and when its window closes, and the
-- project owner plus the reviewer who ended it. Internal.
CREATE OR REPLACE FUNCTION projects.fn_fair_exit_end_stage(
    p_project_id uuid,
    p_stage_id uuid,
    p_tier integer,
    p_kind text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, comms, org
AS $$
DECLARE
    v_stage_name text;
    v_stage_status stage_status;
    v_currency text;
    v_slug text;
    v_owner uuid;
    v_quote jsonb;
    v_floors jsonb;
    v_ended jsonb := '[]'::jsonb;
    v_result jsonb;
    v_ends timestamptz;
    v_windows int := 0;
    v_refunded_now bigint := 0;
    t record;
    a record;
    v_cnt int := 0;
    v_closed int := 0;
BEGIN
    IF p_tier IS NULL OR p_tier NOT IN (0, 25, 50, 75, 100) THEN
        RAISE EXCEPTION 'Fair-exit tier must be 0, 25, 50, 75 or 100 (got %).', p_tier
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT ps.name, ps.status, upper(COALESCE(p.currency, 'USD')), p.slug, COALESCE(p.client_user_id, p.owner_user_id)
      INTO v_stage_name, v_stage_status, v_currency, v_slug, v_owner
      FROM projects.project_stages ps
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE ps.id = p_stage_id AND ps.project_id = p_project_id
       FOR UPDATE OF ps;

    IF v_stage_name IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;
    IF v_stage_status NOT IN ('open'::stage_status, 'assigned'::stage_status, 'in_progress'::stage_status,
                              'submitted'::stage_status, 'revisions'::stage_status) THEN
        RAISE EXCEPTION 'This stage is already % — only an unsettled stage can be cancelled.', v_stage_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    PERFORM 1 FROM projects.tickets tk
     WHERE tk.id IN (SELECT e.ticket_id FROM finance.escrows e
                      WHERE e.project_stage_id = p_stage_id AND e.status = 'held')
     ORDER BY tk.id
       FOR UPDATE;

    v_quote := projects.fn_fair_exit_quote(p_stage_id, p_tier);
    v_floors := projects.fn_fair_exit_floors(p_stage_id, NULL, false);
    v_currency := COALESCE(
        (SELECT upper(e.currency) FROM finance.escrows e
          WHERE e.project_stage_id = p_stage_id AND e.status = 'held' ORDER BY e.id LIMIT 1),
        v_currency
    );

    FOR t IN
        SELECT DISTINCT e.ticket_id
          FROM finance.escrows e
         WHERE e.project_stage_id = p_stage_id AND e.status = 'held' AND e.ticket_id IS NOT NULL
         ORDER BY e.ticket_id
    LOOP
        CONTINUE WHEN projects.fn_ticket_has_live_fair_exit_window(t.ticket_id);
        v_result := projects.fn_fair_exit_open_ticket(t.ticket_id, p_stage_id, p_tier, p_kind);
        v_ended := v_ended || jsonb_build_array(v_result);
        v_windows := v_windows + (v_result->>'windows')::int;
        v_refunded_now := v_refunded_now + (v_result->>'refunded_now_cents')::bigint;
        v_ends := COALESCE(v_ends, (v_result->>'ends_at')::timestamptz);
        v_cnt := v_cnt + 1;
    END LOOP;

    IF v_cnt = 0 THEN
        RAISE EXCEPTION 'No funded (held) escrow to cancel for this stage.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    UPDATE projects.project_stages
    SET status = 'cancelled'::stage_status
    WHERE id = p_stage_id;

    FOR t IN
        SELECT tk.id, tk.status
          FROM projects.tickets tk
         WHERE tk.current_stage_id = p_stage_id
           AND tk.status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status)
         ORDER BY tk.id
           FOR UPDATE
    LOOP
        UPDATE projects.tickets SET status = 'cancelled'::ticket_status WHERE id = t.id;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (t.id, auth.uid(), 'status_changed', p_stage_id, p_stage_id, t.status, 'cancelled'::ticket_status,
             jsonb_build_object('from_status', t.status, 'to_status', 'cancelled', 'reason', 'fair_exit',
                                'tier', p_tier,
                                'settle_tier', (SELECT (x->>'tier')::int FROM jsonb_array_elements(v_ended) x
                                                 WHERE (x->>'ticket_id')::uuid = t.id),
                                'exit_kind', p_kind));
        v_closed := v_closed + 1;
    END LOOP;

    UPDATE projects.stage_revision_requests
       SET status = 'cancelled'
     WHERE project_stage_id = p_stage_id AND status = 'awaiting_payment';

    -- Each payee is told the tier THEIR ticket settles at (Decision #594 (d)), and when its window closes.
    FOR t IN
        SELECT (x->>'ticket_id')::uuid AS ticket_id, (x->>'tier')::int AS tier, (x->>'ends_at')::timestamptz AS ends_at,
               ARRAY(SELECT jsonb_array_elements_text(x->'escrow_ids')::uuid) AS escrows
          FROM jsonb_array_elements(v_ended) x
         WHERE x->>'mode' = 'window'
    LOOP
        -- A team's split rows are written only when the money is released, so the payee team's active
        -- members are named here: any of them may contest inside the window.
        PERFORM projects.fn_notify_payees(
            t.escrows,
            ARRAY(SELECT DISTINCT x.uid FROM (
                      SELECT tk.current_assignee_id AS uid FROM projects.tickets tk WHERE tk.id = t.ticket_id
                      UNION
                      SELECT tm.user_id FROM finance.escrows e
                        JOIN org.team_members tm ON tm.team_id = e.payee_id AND tm.status = 'active'
                       WHERE e.id = ANY (t.escrows) AND e.payee_type = 'team'::assignment_type
                  ) x WHERE x.uid IS NOT NULL),
            'stage_cancelled', 'Stage ended (Fair Exit)',
            format('"%s" was ended early under Fair Exit. You will be paid %s%% of its held escrow when the %s-hour contest window closes on %s; contest it before then if the work earned more.',
                   v_stage_name, t.tier, projects.fn_fair_exit_contest_hours(),
                   to_char(t.ends_at AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI "UTC"')),
            'project_stages', p_stage_id, p_project_id, '/projects/' || v_slug
        );
    END LOOP;

    FOR a IN
        SELECT DISTINCT u AS uid FROM unnest(ARRAY[v_owner, auth.uid()]) AS u WHERE u IS NOT NULL
    LOOP
        PERFORM comms.fn_notify(
            a.uid, 'stage_cancelled', 'Stage ended (Fair Exit)',
            format('"%s" was ended under Fair Exit. Each ticket settles at the higher of %s%% and the share its work has earned once its %s-hour contest window closes; the unearned remainder then returns to the paying wallet.',
                   v_stage_name, p_tier, projects.fn_fair_exit_contest_hours()),
            'project_stages', p_stage_id,
            v_quote || jsonb_build_object('currency', v_currency, 'tickets_cancelled', v_closed,
                                          'settles_at', v_ends, 'floors', v_floors),
            auth.uid(), 'project', p_project_id, NULL, '/projects/' || v_slug
        );
    END LOOP;

    RETURN jsonb_build_object(
        'tier', p_tier,
        'cancelled_count', v_cnt,
        'tickets_cancelled', v_closed,
        'freelancer_paid_cents', (v_quote->>'freelancer_paid_cents')::bigint,
        'fee_cents', (v_quote->>'fee_cents')::bigint,
        'client_refunded_cents', (v_quote->>'client_refunded_cents')::bigint,
        'refunded_now_cents', v_refunded_now,
        'windows_opened', v_windows,
        'settles_at', v_ends,
        'floors', v_floors,
        'currency', v_currency,
        'stage_status', 'cancelled'
    );
END;
$$;

-- The stage door (Decision #198): review authority, not `has_project_access` — the assignee has project
-- access and must not pick their own payout — holding `hire` on a business project. Then
-- projects.fn_fair_exit_end_stage. The tier is the client's floor-raising pick from {0, 25, 50, 75, 100}.
CREATE OR REPLACE FUNCTION projects.cancel_stage_fair_exit(p_project_id uuid, p_stage_id uuid, p_tier integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to cancel a stage.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may cancel this stage.' USING ERRCODE = '42501';
    END IF;
    PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
    RETURN projects.fn_fair_exit_end_stage(p_project_id, p_stage_id, p_tier, 'stage');
END;
$$;

-- The ticket-level Fair Exit (Decision #338, ruling P2 (a)): ends ONE ticket's work on its current stage
-- and leaves the stage open. Locks the ticket; refuses (55000) a ticket that is completed or cancelled,
-- stands on no stage, already has a live window, or holds no escrow; ends it through
-- projects.fn_fair_exit_open_ticket at the higher of p_tier and its floor; cancels a paid revision round
-- still awaiting payment; writes a `fair_exit` ticket_history row; then closes the ticket as p_then says:
-- `cancel` → cancelled, terminal, assignee kept (a multi-stage ticket's later stages never run, ruling
-- P1; its later reservations go back through the prepay sync); `repool` → back to the backlog,
-- unassigned, for a removal (PM-WP4b): the settle runs first, and a live window keeps the escrow sync from
-- paying it out (projects.fn_ticket_escrow_sync); `archive` → cancelled and archived (`archived_at`, an
-- `archived` history row, projects.fn_archive_ticket), for a deletion or a stage's archive (PM-WP4b), the
-- window still settling its money. Returns the window's figures with `paid_cents` and `refunded_cents`, what
-- the freelancer and the client receive when it settles. Internal: the caller has checked authority.
CREATE OR REPLACE FUNCTION projects.fn_ticket_fair_exit_settle(p_ticket uuid, p_tier integer, p_then text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, org
AS $$
DECLARE
    tk record;
    v_result jsonb;
    v_currency text;
    v_actor uuid;
BEGIN
    IF p_then IS NULL OR p_then NOT IN ('cancel', 'repool', 'archive') THEN
        RAISE EXCEPTION 'A ticket exit closes the ticket as cancel, repool or archive (got %).', p_then
            USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF p_tier IS NULL OR p_tier NOT IN (0, 25, 50, 75, 100) THEN
        RAISE EXCEPTION 'Fair-exit tier must be 0, 25, 50, 75 or 100 (got %).', p_tier
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT t.id, t.title, t.status, t.current_stage_id, t.current_assignee_id, t.project_id
      INTO tk
      FROM projects.tickets t WHERE t.id = p_ticket FOR UPDATE;
    IF tk.id IS NULL THEN
        RAISE EXCEPTION 'Ticket not found.' USING ERRCODE = 'no_data_found';
    END IF;
    IF tk.status IN ('completed'::ticket_status, 'cancelled'::ticket_status) THEN
        RAISE EXCEPTION 'This ticket is already % — only open work can be ended.', tk.status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF tk.current_stage_id IS NULL THEN
        RAISE EXCEPTION 'This ticket is not on a stage, so it holds no stage escrow to end.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF projects.fn_ticket_has_live_fair_exit_window(tk.id) THEN
        RAISE EXCEPTION 'This ticket''s Fair Exit is already waiting out its contest window.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = tk.id AND e.status = 'held') THEN
        RAISE EXCEPTION 'No funded (held) escrow to end for this ticket.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    v_currency := (SELECT upper(e.currency) FROM finance.escrows e
                    WHERE e.ticket_id = tk.id AND e.status = 'held' ORDER BY e.id LIMIT 1);
    -- The platform (a removal's sweep) has no auth.uid(); the client person stands in on the history row.
    v_actor := COALESCE(auth.uid(), (SELECT COALESCE(p.client_user_id, p.owner_user_id)
                                       FROM projects.projects p WHERE p.id = tk.project_id));
    v_result := projects.fn_fair_exit_open_ticket(tk.id, tk.current_stage_id, p_tier, 'ticket');

    UPDATE projects.stage_revision_requests r
       SET status = 'cancelled'
      FROM projects.stage_submissions ss
     WHERE ss.id = r.submission_id AND ss.ticket_id = tk.id AND r.status = 'awaiting_payment';

    INSERT INTO projects.ticket_history
        (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
    VALUES
        (tk.id, v_actor, 'fair_exit', tk.current_stage_id, tk.current_stage_id, tk.status,
         CASE p_then WHEN 'repool' THEN 'backlog'::ticket_status ELSE 'cancelled'::ticket_status END,
         jsonb_build_object('from_status', tk.status,
                            'to_status', CASE p_then WHEN 'repool' THEN 'backlog' ELSE 'cancelled' END,
                            'reason', 'fair_exit', 'then', p_then,
                            'tier', p_tier, 'settle_tier', (v_result->>'tier')::int,
                            'floor_tier', (v_result->>'floor_tier')::int, 'basis', v_result->>'basis',
                            'ends_at', v_result->'ends_at'));

    IF p_then = 'cancel' THEN
        UPDATE projects.tickets SET status = 'cancelled'::ticket_status WHERE id = tk.id;
    ELSIF p_then = 'archive' THEN
        -- A deletion or a stage's archive (PM-WP4b): cancelled, archived, its history kept; the window
        -- still settles its money when it closes.
        PERFORM projects.fn_archive_ticket(tk.id, v_actor,
            jsonb_build_object('reason', 'deleted', 'outcome', 'fair_exit', 'ends_at', v_result->'ends_at'));
    ELSE
        UPDATE projects.tickets SET current_assignee_id = NULL WHERE id = tk.id;
    END IF;

    RETURN v_result || jsonb_build_object(
        'then', p_then,
        'stage_id', tk.current_stage_id,
        'currency', v_currency,
        'paid_cents', (v_result->>'freelancer_paid_cents')::bigint,
        'refunded_cents', (v_result->>'client_refunded_cents')::bigint,
        'ticket_status', CASE p_then WHEN 'repool' THEN 'backlog' ELSE 'cancelled' END
    );
END;
$$;

-- The ticket exit's confirmation (read): its floor and basis, every tier's quote with the floor applied,
-- and what the contest window does — the same figures cancel_ticket_fair_exit reports. Review authority,
-- like the door. exitable is false, with blocked saying why: `settled` (completed or cancelled),
-- `window_open` (ended already, its window not closed), `no_stage`, `nothing_held`, `dispute`.
CREATE OR REPLACE FUNCTION projects.preview_ticket_fair_exit(p_ticket_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    tk projects.tickets;
    v_stage projects.project_stages;
    v_currency text;
    v_blocked text;
    v_floor integer;
    v_basis text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to end a ticket.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO tk FROM projects.tickets WHERE id = p_ticket_id;
    IF tk.id IS NULL OR NOT projects.can_review_project(tk.project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may end this ticket.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_stage FROM projects.project_stages WHERE id = tk.current_stage_id;

    v_currency := COALESCE(
        (SELECT pg_catalog.upper(e.currency) FROM finance.escrows e
          WHERE e.ticket_id = tk.id AND e.status = 'held' ORDER BY e.id LIMIT 1),
        (SELECT pg_catalog.upper(COALESCE(p.currency, 'USD')) FROM projects.projects p WHERE p.id = tk.project_id)
    );
    v_blocked := CASE
        WHEN tk.status IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status) THEN 'settled'
        WHEN projects.fn_ticket_has_live_fair_exit_window(tk.id) THEN 'window_open'
        WHEN v_stage.id IS NULL THEN 'no_stage'
        WHEN NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = tk.id AND e.status = 'held') THEN 'nothing_held'
        WHEN EXISTS (SELECT 1 FROM finance.escrows e
                      WHERE e.ticket_id = tk.id AND e.status = 'held' AND finance.fn_escrow_has_open_dispute(e.id)) THEN 'dispute'
    END;
    IF v_stage.id IS NOT NULL AND v_blocked IS DISTINCT FROM 'window_open' THEN
        SELECT f.floor_tier, f.basis INTO v_floor, v_basis FROM projects.fn_fair_exit_floor(tk.id, v_stage.id) f;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'ticket_id', tk.id,
        'ticket_title', COALESCE(NULLIF(pg_catalog.btrim(tk.title), ''), 'Untitled ticket'),
        'stage_id', v_stage.id,
        'stage_name', v_stage.name,
        'currency', v_currency,
        'exitable', v_blocked IS NULL,
        'blocked', v_blocked,
        'held_cents', CASE WHEN v_stage.id IS NULL THEN 0
                           ELSE (projects.fn_fair_exit_quote_for(v_stage.id, tk.id, 50, false)->>'held_cents')::bigint END,
        'floor_tier', COALESCE(v_floor, 0),
        'basis', v_basis,
        'lowest_floor', CASE WHEN v_basis = 'unclaimed_prepaid' THEN 0 ELSE COALESCE(v_floor, 0) END,
        'contest_hours', projects.fn_fair_exit_contest_hours(),
        'tiers', CASE WHEN v_stage.id IS NULL THEN '[]'::jsonb
                      ELSE (SELECT pg_catalog.jsonb_agg(projects.fn_fair_exit_quote_for(v_stage.id, tk.id, t.tier, false)
                                                        ORDER BY t.tier)
                              FROM pg_catalog.unnest(ARRAY[0, 25, 50, 75, 100]) AS t(tier)) END
    );
END;
$$;

-- The ticket exit door (user door): review authority holding `hire` on a business project, as the stage
-- door asks; then projects.fn_ticket_fair_exit_settle(…, 'cancel'). Tells the payee (and the ticket's
-- assignee) the tier their work settles at and when the window closes, and the project owner plus the
-- reviewer who ended it (ruling P1), with `ticket.fair_exit`.
CREATE OR REPLACE FUNCTION projects.cancel_ticket_fair_exit(p_ticket_id uuid, p_tier integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_slug text;
    v_owner uuid;
    v_title text;
    v_assignee uuid;
    v_result jsonb;
    v_body text;
    v_uid uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to end a ticket.' USING ERRCODE = '42501';
    END IF;
    SELECT t.project_id, p.slug, COALESCE(p.client_user_id, p.owner_user_id),
           COALESCE(NULLIF(pg_catalog.btrim(t.title), ''), 'Untitled ticket'), t.current_assignee_id
      INTO v_project, v_slug, v_owner, v_title, v_assignee
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id;
    IF v_project IS NULL OR NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'Only the client/owner may end this ticket.' USING ERRCODE = '42501';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire');

    v_result := projects.fn_ticket_fair_exit_settle(p_ticket_id, p_tier, 'cancel');

    IF v_result->>'mode' = 'window' THEN
        v_body := pg_catalog.format(
            '"%s" was ended early under Fair Exit. %s%% of its held escrow is paid when the %s-hour contest window closes on %s; the freelancer may contest it before then.',
            v_title, v_result->>'tier', projects.fn_fair_exit_contest_hours(),
            pg_catalog.to_char((v_result->>'ends_at')::timestamptz AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI "UTC"'));
        -- A team's split rows are written only at release: its active members are named here, since any
        -- of them may contest inside the window.
        PERFORM projects.fn_notify_payees(
            ARRAY(SELECT pg_catalog.jsonb_array_elements_text(v_result->'escrow_ids')::uuid),
            ARRAY(SELECT DISTINCT x.uid FROM (
                      SELECT v_assignee AS uid
                      UNION
                      SELECT tm.user_id FROM finance.escrows e
                        JOIN org.team_members tm ON tm.team_id = e.payee_id AND tm.status = 'active'
                       WHERE e.id IN (SELECT pg_catalog.jsonb_array_elements_text(v_result->'escrow_ids')::uuid)
                         AND e.payee_type::text = 'team'
                  ) x WHERE x.uid IS NOT NULL),
            'ticket.fair_exit', 'Ticket ended (Fair Exit)',
            v_body || ' Contest it if the work earned more.',
            'projects.tickets', p_ticket_id, v_project, '/projects/' || v_slug || '/board'
        );
    ELSE
        v_body := pg_catalog.format(
            '"%s" was ended under Fair Exit. Nobody had claimed it, so its prepaid escrow went back to the paying wallet.',
            v_title);
    END IF;

    FOR v_uid IN
        SELECT DISTINCT u FROM pg_catalog.unnest(ARRAY[v_owner, auth.uid()]) AS u WHERE u IS NOT NULL
    LOOP
        PERFORM comms.fn_notify(
            v_uid, 'ticket.fair_exit', 'Ticket ended (Fair Exit)', v_body,
            'projects.tickets', p_ticket_id, v_result, auth.uid(), 'project', v_project, NULL,
            '/projects/' || v_slug || '/board'
        );
    END LOOP;
    RETURN v_result;
END;
$$;

-- Settles one ticket's Fair Exit windows once they have closed uncontested: the money half of the sweep.
-- The ticket is locked, then its open windows. A window whose escrow left `held` on another path closes
-- by fact. The ticket's held escrows must be exactly the windows' (the ticket primitives settle a ticket
-- whole), else it refuses (55000) and the sweep logs it. Tier 0 refunds the escrow whole
-- (finance.fn_refund_ticket_escrow, so it ends `refunded`); any other tier splits it at the window's tier
-- (finance.fn_fair_exit_release), the fee on the earned share only, a held bonus back fee-free
-- (finance.tg_escrow_bonus_exit). Both sides are told. Returns what moved, or NULL when nothing was due.
-- Internal.
CREATE OR REPLACE FUNCTION projects.fn_settle_fair_exit_ticket(p_ticket_id uuid, p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, comms
AS $$
DECLARE
    v_tier integer;
    v_tiers integer;
    v_escrows uuid[];
    v_extra integer;
    v_quote jsonb;
    v_stage uuid;
    v_project uuid;
    v_slug text;
    v_owner uuid;
    v_title text;
    v_assignee uuid;
    v_currency text;
    v_body text;
BEGIN
    SELECT t.project_id, p.slug, COALESCE(p.client_user_id, p.owner_user_id),
           COALESCE(NULLIF(btrim(t.title), ''), 'Untitled ticket'), t.current_assignee_id
      INTO v_project, v_slug, v_owner, v_title, v_assignee
      FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id
       FOR UPDATE OF t;
    PERFORM 1 FROM projects.fair_exit_windows w
     WHERE w.ticket_id = p_ticket_id AND w.status = 'open' ORDER BY w.id FOR UPDATE;

    UPDATE projects.fair_exit_windows w
       SET status = 'settled', settled_at = now(), settled_by = 'fact'
     WHERE w.ticket_id = p_ticket_id AND w.status = 'open'
       AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = w.escrow_id AND e.status = 'held');

    IF NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                    WHERE w.ticket_id = p_ticket_id AND w.status = 'open' AND w.ends_at <= p_now)
       OR EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                   WHERE w.ticket_id = p_ticket_id AND w.status = 'open' AND w.ends_at > p_now) THEN
        RETURN NULL;
    END IF;

    SELECT min(w.tier), count(DISTINCT w.tier), array_agg(w.escrow_id ORDER BY w.escrow_id), min(w.stage_id::text)::uuid
      INTO v_tier, v_tiers, v_escrows, v_stage
      FROM projects.fair_exit_windows w WHERE w.ticket_id = p_ticket_id AND w.status = 'open';
    SELECT count(*) INTO v_extra FROM finance.escrows e
     WHERE e.ticket_id = p_ticket_id AND e.status = 'held' AND NOT (e.id = ANY (v_escrows));
    IF v_tiers <> 1 OR v_extra > 0 THEN
        RAISE EXCEPTION 'Ticket % holds escrow outside its Fair Exit windows, so they cannot settle as one.', p_ticket_id
            USING ERRCODE = 'object_not_in_prerequisite_state',
                  DETAIL = jsonb_build_object('reason', 'fair_exit_mixed', 'ticket_id', p_ticket_id)::text;
    END IF;

    SELECT jsonb_build_object(
               'freelancer_paid_cents', COALESCE(sum(s.payout_cents), 0),
               'fee_cents', COALESCE(sum(s.fee_cents), 0),
               'client_refunded_cents', COALESCE(sum(s.refund_cents
                   + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END), 0)),
           max(upper(e.currency))
      INTO v_quote, v_currency
      FROM finance.escrows e
      JOIN finance.fn_escrow_split_quote(v_escrows, ARRAY[v_tier * 100]) s ON s.escrow_id = e.id;

    IF v_tier = 0 THEN
        PERFORM finance.fn_refund_ticket_escrow(p_ticket_id);
    ELSE
        PERFORM finance.fn_fair_exit_release(p_ticket_id, v_tier * 100);
    END IF;

    UPDATE projects.fair_exit_windows
       SET status = 'settled', settled_at = now(), settled_by = 'window'
     WHERE ticket_id = p_ticket_id AND status = 'open';

    v_body := format('The Fair Exit contest window on "%s" closed uncontested: %s%% of its escrow was paid to the freelancer and the rest returned to the paying wallet.',
                     v_title, v_tier);
    IF v_tier > 0 THEN
        PERFORM projects.fn_notify_payees(
            v_escrows, ARRAY(SELECT x FROM unnest(ARRAY[v_assignee]) x WHERE x IS NOT NULL),
            'fair_exit.settled', 'Fair Exit settled', v_body,
            'projects.tickets', p_ticket_id, v_project, '/projects/' || v_slug || '/board'
        );
    END IF;
    IF v_owner IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v_owner, 'fair_exit.settled', 'Fair Exit settled', v_body,
            'projects.tickets', p_ticket_id, v_quote || jsonb_build_object('tier', v_tier, 'currency', v_currency),
            NULL, 'project', v_project, NULL, '/projects/' || v_slug || '/board'
        );
    END IF;

    RETURN v_quote || jsonb_build_object('ticket_id', p_ticket_id, 'stage_id', v_stage, 'tier', v_tier,
                                         'currency', v_currency, 'escrow_ids', to_jsonb(v_escrows));
END;
$$;

-- The window sweep (Decision #594): every ticket whose Fair Exit windows closed uncontested settles at
-- its tier (projects.fn_settle_fair_exit_ticket). A contested window is the dispute's and is never
-- touched here. Tickets are taken oldest window first, locked FOR UPDATE SKIP LOCKED, at most p_limit;
-- one that a door refuses has its work rolled back alone and is logged (ops.log_entries), and the sweep
-- never raises. Every argument has a default (the job calls it bare); p_now is injectable for probes.
-- Returns how many tickets it settled; a second run returns 0. Job `projects-settle-fair-exit-windows`
-- (00005060), every 15 minutes.
CREATE OR REPLACE FUNCTION projects.fn_settle_fair_exit_windows(
    p_now timestamptz DEFAULT pg_catalog.now(),
    p_limit integer DEFAULT 200
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    c_job constant text := 'projects-settle-fair-exit-windows';
    v_count integer := 0;
    r record;
    v_state text;
    v_msg text;
BEGIN
    FOR r IN
        SELECT t.id AS ticket_id
          FROM projects.tickets t
         WHERE t.id IN (SELECT w.ticket_id FROM projects.fair_exit_windows w
                         WHERE w.status = 'open' AND w.ends_at <= COALESCE(p_now, pg_catalog.now()))
         ORDER BY (SELECT min(w.ends_at) FROM projects.fair_exit_windows w
                    WHERE w.ticket_id = t.id AND w.status = 'open'), t.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF t SKIP LOCKED
    LOOP
        BEGIN
            IF projects.fn_settle_fair_exit_ticket(r.ticket_id, COALESCE(p_now, pg_catalog.now())) IS NOT NULL THEN
                v_count := v_count + 1;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                c_job,
                CASE v_state WHEN 'PD409' THEN 'open_dispute' WHEN '55000' THEN 'not_settleable' ELSE 'settle_failed' END,
                CASE WHEN v_state IN ('PD409', '55000') THEN 'warn' ELSE 'error' END,
                pg_catalog.format('the Fair Exit windows of ticket %s did not settle (%s): %s', r.ticket_id, v_state, v_msg),
                pg_catalog.jsonb_build_object('ticket_id', r.ticket_id, 'sqlstate', v_state)
            );
        END;
    END LOOP;
    RETURN v_count;
END;
$$;

-- Contest a Fair Exit (user door; Decision #338 ruling P1, Decision #594): the escrow's payee, or an active
-- member of the payee team (finance.fn_ticket_escrow_side), inside the window, gives their account
-- (1–4,000 characters) and up to ten of their own files. It opens a ticket dispute on the window's money
-- through PROJECTS EX2's own body (finance.fn_raise_ticket_dispute, `ticket_escrow`, the payee as
-- claimant, the client to respond within dispute_response_hours), which freezes the Evidence Vault, and
-- every open window of the ticket becomes `contested`: from then on only the ruling, or an offer the other
-- side accepts, settles it. Refused: anyone but the payee side (P0002, as if the window did not exist); a
-- window already contested or settled, or one whose time has run out (PS409).
CREATE OR REPLACE FUNCTION projects.contest_fair_exit(
    p_window_id uuid,
    p_statement text,
    p_file_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    w projects.fair_exit_windows;
    v_escrows uuid[];
    v_reason text;
    v_result jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to contest a Fair Exit' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO w FROM projects.fair_exit_windows WHERE id = p_window_id;
    IF w.id IS NULL OR finance.fn_ticket_escrow_side(w.escrow_id, v_uid) IS DISTINCT FROM 'payee' THEN
        RAISE EXCEPTION 'That Fair Exit doesn''t exist' USING ERRCODE = 'P0002';
    END IF;
    PERFORM 1 FROM projects.tickets t WHERE t.id = w.ticket_id FOR UPDATE;
    SELECT * INTO w FROM projects.fair_exit_windows WHERE id = p_window_id FOR UPDATE;
    IF w.status <> 'open' THEN
        RAISE EXCEPTION 'This Fair Exit is already %', CASE w.status WHEN 'contested' THEN 'contested' ELSE 'settled' END
            USING ERRCODE = 'PS409';
    END IF;
    IF pg_catalog.now() >= w.ends_at THEN
        RAISE EXCEPTION 'The contest window on this Fair Exit has closed' USING ERRCODE = 'PS409';
    END IF;

    v_reason := pg_catalog.format('Fair Exit contested: the work earned more than %s%%', w.tier);
    PERFORM finance.fn_assert_dispute_statement(v_reason, p_statement, p_file_ids, v_uid);
    SELECT pg_catalog.array_agg(x.escrow_id ORDER BY x.escrow_id) INTO v_escrows
      FROM projects.fair_exit_windows x
     WHERE x.ticket_id = w.ticket_id AND x.status = 'open';
    v_result := finance.fn_raise_ticket_dispute(
        w.ticket_id, w.stage_id, v_escrows, 'payee', 'held', v_reason, p_statement, p_file_ids
    );
    UPDATE projects.fair_exit_windows
       SET status = 'contested', dispute_id = (v_result->>'dispute_id')::uuid, contested_at = pg_catalog.now()
     WHERE ticket_id = w.ticket_id AND status = 'open';
    RETURN v_result || pg_catalog.jsonb_build_object('window_id', w.id);
END;
$$;

-- A ticket's Fair Exit for its reader (read): the newest window on it — its tier, the client's pick, the
-- floor and its basis, when it closes, its status and dispute — what it settles (once settled, what it
-- paid and returned), and whether the caller may contest it now. For the payee side (finance.fn_ticket_escrow_side) and the client side (review
-- authority); NULL for anyone else, or when the ticket was never ended under Fair Exit.
CREATE OR REPLACE FUNCTION projects.ticket_fair_exit_state(p_ticket_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    w projects.fair_exit_windows;
    v_side text;
    v_split record;
    v_currency text;
BEGIN
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT * INTO w FROM projects.fair_exit_windows
     WHERE ticket_id = p_ticket_id ORDER BY opened_at DESC, id LIMIT 1;
    IF w.id IS NULL THEN
        RETURN NULL;
    END IF;
    v_side := COALESCE(finance.fn_ticket_escrow_side(w.escrow_id, v_uid),
                       CASE WHEN projects.can_review_project((SELECT t.project_id FROM projects.tickets t
                                                               WHERE t.id = p_ticket_id)) THEN 'payer' END);
    IF v_side IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT COALESCE(pg_catalog.sum(s.payout_cents), 0)::bigint AS paid, COALESCE(pg_catalog.sum(s.fee_cents), 0)::bigint AS fee,
           COALESCE(pg_catalog.sum(s.refund_cents), 0)::bigint AS refund, pg_catalog.max(pg_catalog.upper(e.currency)) AS currency
      INTO v_split
      FROM (SELECT pg_catalog.array_agg(y.escrow_id ORDER BY y.escrow_id) AS ids,
                   pg_catalog.array_agg(y.tier * 100 ORDER BY y.escrow_id) AS bps
              FROM projects.fair_exit_windows y
             WHERE y.ticket_id = p_ticket_id AND y.opened_at = w.opened_at) x
     CROSS JOIN LATERAL finance.fn_escrow_split_quote(x.ids, x.bps) s
      JOIN finance.escrows e ON e.id = s.escrow_id;
    RETURN pg_catalog.jsonb_build_object(
        'window_id', w.id,
        'ticket_id', p_ticket_id,
        'stage_id', w.stage_id,
        'exit_kind', w.exit_kind,
        'status', w.status,
        'tier', w.tier,
        'chosen_tier', w.chosen_tier,
        'floor_tier', w.floor_tier,
        'basis', w.basis,
        'opened_at', w.opened_at,
        'ends_at', w.ends_at,
        'dispute_id', w.dispute_id,
        'side', v_side,
        'can_contest', v_side = 'payee' AND w.status = 'open' AND pg_catalog.now() < w.ends_at,
        'currency', v_split.currency,
        'freelancer_paid_cents', v_split.paid,
        'fee_cents', v_split.fee,
        'client_refunded_cents', v_split.refund
    );
END;
$$;

-- #endregion

-- #region Decisions #456, #467 — an engagement ends holding nothing: cancelling settles its money first.
-- Every project kind — a client's brief, a bought service (`client_user_id` set, Decision #427), a
-- One-Off or Task — is cancelled through ONE settle-first door (Decision #467, the owner's ruling A on
-- PRD-F22), and set_project_status refuses Cancelled or Archived while anything is still held or
-- reserved, so either state always means "settled". The tickets holding escrow, one row per (ticket,
-- stage), and whether the work was taken: CLAIMED means somebody holds the ticket (an assignee). The
-- escrow's payee is not the test: since #466 a payee binds only at the claim, on every kind (#428), so
-- the two agree, but the assignee is what the work gate reads. An unclaimed ticket earned nothing, so
-- it goes back whole. An escrow a Fair Exit window owns is already ended and settles on its own window
-- (Decision #594 ruling 2), so it is not listed. Internal.
CREATE OR REPLACE FUNCTION projects.fn_project_held_tickets(p_project_id uuid)
RETURNS TABLE (
    ticket_id uuid, stage_id uuid, stage_name text, sort_order integer, stage_status stage_status,
    claimed boolean, held_cents bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, projects, finance
AS $$
    SELECT tk.id, ps.id, COALESCE(NULLIF(btrim(ps.name), ''), 'Untitled stage'), ps.sort_order, ps.status,
           tk.current_assignee_id IS NOT NULL,
           SUM(e.amount_cents + e.client_fee_cents
               + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END)::bigint
      FROM finance.escrows e
      JOIN projects.tickets tk ON tk.id = e.ticket_id
      JOIN projects.project_stages ps ON ps.id = e.project_stage_id
     WHERE ps.project_id = p_project_id AND e.status = 'held'
       AND NOT projects.fn_escrow_in_fair_exit_window(e.id)
     GROUP BY tk.id, ps.id, ps.name, ps.sort_order, ps.status, tk.current_assignee_id
     ORDER BY ps.sort_order, tk.id;
$$;

-- Why an engagement cannot be cancelled right now, or NULL when it can. In the order the door checks:
--   `ended`    — it is completed, cancelled or archived;
--   `dispute`  — a dispute stands against money it holds: the ruling pays or refunds that money, never
--                this door (finance.fn_assert_no_open_dispute, PD409, FBP DB3);
--   `sittings` — it holds a session's per-sitting escrow, which settles through the sitting handshake
--                (Decision #211) and which no Fair Exit tier can split;
--   `settling` — a stage holding claimed work is approved and not yet paid, which
--                cancel_stage_fair_exit refuses.
-- Money a Fair Exit window owns (contested or not) is already ended and settles on its own window or its
-- dispute, so none of these reads it (Decision #594 ruling 2). Read by the preview and re-checked by the
-- door under the project lock. Internal.
CREATE OR REPLACE FUNCTION projects.fn_project_cancel_blocked(p_project_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, finance
AS $$
DECLARE
    v_status project_status;
BEGIN
    SELECT p.status INTO v_status FROM projects.projects p WHERE p.id = p_project_id;
    IF v_status IN ('completed'::project_status, 'cancelled'::project_status, 'archived'::project_status) THEN
        RETURN 'ended';
    END IF;
    IF EXISTS (
        SELECT 1 FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
           AND finance.fn_escrow_has_open_dispute(e.id)
           AND NOT projects.fn_escrow_in_fair_exit_window(e.id)
    ) THEN
        RETURN 'dispute';
    END IF;
    IF EXISTS (
        SELECT 1 FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved') AND e.ticket_id IS NULL
    ) THEN
        RETURN 'sittings';
    END IF;
    IF EXISTS (
        SELECT 1 FROM projects.fn_project_held_tickets(p_project_id) h
         WHERE h.claimed
           AND h.stage_status NOT IN ('open'::stage_status, 'assigned'::stage_status,
                                      'in_progress'::stage_status, 'submitted'::stage_status,
                                      'revisions'::stage_status)
    ) THEN
        RETURN 'settling';
    END IF;
    RETURN NULL;
END;
$$;

-- What cancelling an engagement settles, read without moving anything: each stage holding claimed
-- work with its five Fair Exit quotes over the claimed tickets alone, floors applied
-- (fn_fair_exit_quote_scoped — exactly what its window settles once the door has refunded the rest),
-- each ticket's floor and the stage's lowest one (the lowest tier the dialog offers), and what goes
-- back to the client at once whatever is chosen: every unclaimed ticket's held escrow and every
-- later-stage reservation (Decision #430). Review authority, like the door; the provider and anyone
-- else `42501`. `cancellable` is false, with `blocked` saying why (projects.fn_project_cancel_blocked).
-- `kind` is `service` for a bought service and `project` otherwise, so one dialog words both.
CREATE OR REPLACE FUNCTION projects.preview_project_cancel(p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, finance, auth
AS $$
DECLARE
    v_status project_status;
    v_client uuid;
    v_currency text;
    v_blocked text;
    v_returned bigint;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to cancel a project.' USING ERRCODE = '42501';
    END IF;
    SELECT p.status, p.client_user_id, upper(COALESCE(p.currency, 'USD'))
      INTO v_status, v_client, v_currency
      FROM projects.projects p
     WHERE p.id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may cancel this project.' USING ERRCODE = '42501';
    END IF;

    v_currency := COALESCE(
        (SELECT upper(e.currency) FROM finance.escrows e
           JOIN projects.project_stages ps ON ps.id = e.project_stage_id
          WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
          ORDER BY e.id LIMIT 1),
        v_currency
    );
    v_blocked := projects.fn_project_cancel_blocked(p_project_id);

    v_returned := COALESCE((
        SELECT SUM(h.held_cents)::bigint FROM projects.fn_project_held_tickets(p_project_id) h WHERE NOT h.claimed
    ), 0) + COALESCE((
        SELECT SUM(e.hold_total_cents)::bigint
          FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id AND e.status = 'reserved' AND e.ticket_id IS NOT NULL
    ), 0);

    RETURN jsonb_build_object(
        'project_id', p_project_id,
        'kind', CASE WHEN v_client IS NOT NULL THEN 'service' ELSE 'project' END,
        'status', v_status,
        'currency', v_currency,
        'cancellable', v_blocked IS NULL,
        'blocked', v_blocked,
        'returned_cents', v_returned,
        'tickets_to_cancel', (SELECT count(*) FROM projects.tickets tk
                               WHERE tk.project_id = p_project_id
                                 AND tk.status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status)),
        'contest_hours', projects.fn_fair_exit_contest_hours(),
        'stages', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'stage_id', s.stage_id,
                       'stage_name', s.stage_name,
                       'floors', s.floors,
                       'lowest_floor', projects.fn_fair_exit_lowest_floor(s.floors),
                       'tiers', (SELECT jsonb_agg(projects.fn_fair_exit_quote_scoped(s.stage_id, t.tier, true) ORDER BY t.tier)
                                   FROM unnest(ARRAY[0, 25, 50, 75, 100]) AS t(tier))
                   ) ORDER BY s.sort_order)
              FROM (SELECT d.stage_id, d.stage_name, d.sort_order,
                           projects.fn_fair_exit_floors(d.stage_id, NULL, true) AS floors
                      FROM (SELECT DISTINCT h.stage_id, h.stage_name, h.sort_order
                              FROM projects.fn_project_held_tickets(p_project_id) h
                             WHERE h.claimed) d) s
        ), '[]'::jsonb)
    );
END;
$$;

-- The bought-service read (Decision #456), kept for its callers: preview_project_cancel for a project
-- whose `client_user_id` is set, 22023 for anything else.
CREATE OR REPLACE FUNCTION projects.preview_service_cancel(p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, projects, auth
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to cancel a service.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.id = p_project_id) THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may cancel this service.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.id = p_project_id AND p.client_user_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Only a bought service is cancelled this way.' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    RETURN projects.preview_project_cancel(p_project_id);
END;
$$;

-- The settle-first helper (Decision #467): the money half of every cancellation, and the only place
-- it is written. Checked before anything moves: `p_tiers` is an object; the engagement is not blocked
-- (fn_project_cancel_blocked — an open dispute refuses through fn_assert_no_open_dispute, PD409, a
-- session's sitting escrow PF409, a stage mid-payment 55000); and every stage holding claimed work has
-- a tier of 0, 25, 50, 75 or 100 (22023 `tier_required`, naming the stages). Then: every unclaimed
-- ticket's held escrow goes back to its payer whole (finance.fn_refund_ticket_escrow); every stage
-- holding claimed work ends under Fair Exit through projects.fn_fair_exit_end_stage, the stage door's
-- own body, at the higher of that stage's tier and each ticket's floor (PM-WP4a; the client's pick
-- only raises it), each escrow held for its contest window and settling when it closes (Decision #594
-- ruling 2); every reservation still waiting on a later stage is refunded
-- (finance.fn_refund_ticket_reservations); the tickets and stages still open close as `cancelled`; and a
-- round awaiting payment is moot. Every ledger line is an existing reason (`escrow_refund`,
-- `fair_exit_release`, `fair_exit_refund`, `service_fee_refund`), so paid + fee + refunded, with the
-- service fee the released shares earned, equals what was held. Returns those figures
-- (the claimed work's as its windows will settle it); it does not change the project's status.
-- Internal: the caller has checked review authority and holds the project row's lock.
CREATE OR REPLACE FUNCTION projects.fn_settle_project_escrow(
    p_project_id uuid,
    p_tiers jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, auth
AS $$
DECLARE
    v_tiers jsonb := COALESCE(p_tiers, '{}'::jsonb);
    v_blocked text;
    v_missing jsonb;
    v_currency text;
    v_reason text;
    s record;
    t record;
    v_tier integer;
    v_result jsonb;
    v_stages jsonb := '[]'::jsonb;
    v_paid bigint := 0;
    v_fee bigint := 0;
    v_refunded bigint := 0;
    v_reserved bigint := 0;
    v_closed integer := 0;
    v_windows integer := 0;
    v_settles timestamptz;
BEGIN
    IF jsonb_typeof(v_tiers) <> 'object' THEN
        RAISE EXCEPTION 'Tiers are an object of stage id to 0, 25, 50, 75 or 100.' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    v_blocked := projects.fn_project_cancel_blocked(p_project_id);
    IF v_blocked = 'ended' THEN
        RAISE EXCEPTION 'This project has already ended and can no longer be cancelled.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    ELSIF v_blocked = 'dispute' THEN
        FOR t IN
            SELECT e.id FROM finance.escrows e
              JOIN projects.project_stages ps ON ps.id = e.project_stage_id
             WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
             ORDER BY e.id
        LOOP
            PERFORM finance.fn_assert_no_open_dispute(t.id);
        END LOOP;
    ELSIF v_blocked = 'sittings' THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF409',
            MESSAGE = 'This engagement holds escrow for booked sittings, which settle through each sitting. Settle or refund them first, then cancel.',
            DETAIL = jsonb_build_object('reason', 'sittings')::text,
            HINT = 'sittings';
    ELSIF v_blocked = 'settling' THEN
        RAISE EXCEPTION 'A stage is being paid out right now. Try again once that settles.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    SELECT jsonb_agg(jsonb_build_object('stage_id', m.stage_id, 'stage_name', m.stage_name) ORDER BY m.sort_order)
      INTO v_missing
      FROM (SELECT DISTINCT h.stage_id, h.stage_name, h.sort_order
              FROM projects.fn_project_held_tickets(p_project_id) h
             WHERE h.claimed AND COALESCE(v_tiers->>(h.stage_id::text), '') NOT IN ('0', '25', '50', '75', '100')) m;
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'Choose how much of the work was delivered on every stage with claimed work.'
            USING ERRCODE = 'invalid_parameter_value',
                  DETAIL = jsonb_build_object('reason', 'tier_required', 'stages', v_missing)::text;
    END IF;

    SELECT CASE WHEN p.client_user_id IS NOT NULL THEN 'service_cancelled' ELSE 'project_cancelled' END,
           upper(COALESCE(p.currency, 'USD'))
      INTO v_reason, v_currency
      FROM projects.projects p WHERE p.id = p_project_id;
    v_currency := COALESCE(
        (SELECT upper(e.currency) FROM finance.escrows e
           JOIN projects.project_stages ps ON ps.id = e.project_stage_id
          WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
          ORDER BY e.id LIMIT 1),
        v_currency
    );

    FOR t IN
        SELECT h.ticket_id, SUM(h.held_cents)::bigint AS held_cents
          FROM projects.fn_project_held_tickets(p_project_id) h
         WHERE NOT h.claimed
         GROUP BY h.ticket_id
         ORDER BY h.ticket_id
    LOOP
        PERFORM finance.fn_refund_ticket_escrow(t.ticket_id);
        v_refunded := v_refunded + t.held_cents;
    END LOOP;

    FOR s IN
        SELECT DISTINCT h.stage_id, h.stage_name, h.sort_order
          FROM projects.fn_project_held_tickets(p_project_id) h
         WHERE h.claimed
         ORDER BY h.sort_order
    LOOP
        v_tier := (v_tiers->>(s.stage_id::text))::integer;
        v_result := projects.fn_fair_exit_end_stage(p_project_id, s.stage_id, v_tier, 'project');
        v_windows := v_windows + COALESCE((v_result->>'windows_opened')::integer, 0);
        v_settles := COALESCE(v_settles, (v_result->>'settles_at')::timestamptz);
        v_paid := v_paid + COALESCE((v_result->>'freelancer_paid_cents')::bigint, 0);
        v_fee := v_fee + COALESCE((v_result->>'fee_cents')::bigint, 0);
        v_refunded := v_refunded + COALESCE((v_result->>'client_refunded_cents')::bigint, 0);
        v_closed := v_closed + COALESCE((v_result->>'tickets_cancelled')::integer, 0);
        v_stages := v_stages || jsonb_build_array(jsonb_build_object(
            'stage_id', s.stage_id,
            'stage_name', s.stage_name,
            'tier', v_tier,
            'freelancer_paid_cents', COALESCE((v_result->>'freelancer_paid_cents')::bigint, 0),
            'fee_cents', COALESCE((v_result->>'fee_cents')::bigint, 0),
            'client_refunded_cents', COALESCE((v_result->>'client_refunded_cents')::bigint, 0)
        ));
    END LOOP;

    SELECT COALESCE(SUM(e.hold_total_cents), 0)::bigint INTO v_reserved
      FROM finance.escrows e
      JOIN projects.project_stages ps ON ps.id = e.project_stage_id
     WHERE ps.project_id = p_project_id AND e.status = 'reserved';
    FOR t IN
        SELECT DISTINCT e.ticket_id
          FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id AND e.status = 'reserved' AND e.ticket_id IS NOT NULL
         ORDER BY e.ticket_id
    LOOP
        PERFORM finance.fn_refund_ticket_reservations(t.ticket_id, NULL, v_reason);
    END LOOP;

    FOR t IN
        SELECT tk.id, tk.status, tk.current_stage_id
          FROM projects.tickets tk
         WHERE tk.project_id = p_project_id
           AND tk.status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status)
         ORDER BY tk.id
           FOR UPDATE
    LOOP
        UPDATE projects.tickets SET status = 'cancelled'::ticket_status WHERE id = t.id;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (t.id, auth.uid(), 'status_changed', t.current_stage_id, t.current_stage_id, t.status,
             'cancelled'::ticket_status,
             jsonb_build_object('from_status', t.status, 'to_status', 'cancelled', 'reason', v_reason));
        v_closed := v_closed + 1;
    END LOOP;

    UPDATE projects.project_stages
       SET status = 'cancelled'::stage_status
     WHERE project_id = p_project_id
       AND status IN ('open'::stage_status, 'assigned'::stage_status, 'in_progress'::stage_status,
                      'submitted'::stage_status, 'revisions'::stage_status);

    UPDATE projects.stage_revision_requests r
       SET status = 'cancelled'
      FROM projects.project_stages ps
     WHERE ps.id = r.project_stage_id AND ps.project_id = p_project_id AND r.status = 'awaiting_payment';

    RETURN jsonb_build_object(
        'currency', v_currency,
        'stages', v_stages,
        'freelancer_paid_cents', v_paid,
        'fee_cents', v_fee,
        'client_refunded_cents', v_refunded + v_reserved,
        'tickets_cancelled', v_closed,
        'windows_opened', v_windows,
        'settles_at', v_settles
    );
END;
$$;

-- Cancel an engagement of any kind (Decision #467): settle, then Cancelled. Review authority only (the
-- client person, or a member of the paying client business with spend authority); a provider is
-- refused 42501, as is anyone else. The project row is locked first, so two cancellations settle once;
-- projects.fn_settle_project_escrow moves the money; set_project_status lands it `cancelled`, whose
-- guard re-checks that nothing is held or reserved but money a Fair Exit window owns (Decision #594
-- ruling 2), so a hold that slipped past the helper aborts the whole cancellation instead of being
-- stranded. Nothing is deleted; seats are kept, so both sides keep
-- the engagement's history. The other side is told: a bought service's seller, or every person holding
-- a live seat on a brief.
CREATE OR REPLACE FUNCTION projects.cancel_project(
    p_project_id uuid,
    p_tiers jsonb DEFAULT '{}'::jsonb,
    p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, comms, org, auth
AS $$
DECLARE
    v_project record;
    v_settled jsonb;
    v_service boolean;
    a record;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to cancel a project.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may cancel this project.' USING ERRCODE = '42501';
    END IF;

    SELECT p.id, p.status, p.client_user_id, p.owner_user_id, p.title, p.slug
      INTO v_project
      FROM projects.projects p
     WHERE p.id = p_project_id
       FOR UPDATE;
    IF v_project.id IS NULL THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    v_service := v_project.client_user_id IS NOT NULL;
    IF v_project.status IN ('completed'::project_status, 'cancelled'::project_status, 'archived'::project_status) THEN
        RAISE EXCEPTION 'This % is already % and can no longer be cancelled.',
            CASE WHEN v_service THEN 'service' ELSE 'project' END, v_project.status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    v_settled := projects.fn_settle_project_escrow(p_project_id, p_tiers);

    PERFORM projects.set_project_status(
        p_project_id, 'cancelled'::project_status,
        COALESCE(NULLIF(left(btrim(COALESCE(p_reason, '')), 400), ''), 'Cancelled by the client')
    );

    IF v_service THEN
        PERFORM comms.fn_notify(
            v_project.owner_user_id, 'project_cancelled', 'Service cancelled',
            format('"%s" was cancelled by its client. Claimed work ends under Fair Exit and settles when its %s-hour contest window closes; the rest of the escrow went back to the client.',
                   COALESCE(v_project.title, 'Your service'), projects.fn_fair_exit_contest_hours()),
            'projects', p_project_id,
            jsonb_build_object('currency', v_settled->>'currency',
                               'freelancer_paid_cents', (v_settled->>'freelancer_paid_cents')::bigint,
                               'stages', v_settled->'stages'),
            auth.uid(), 'project', p_project_id, NULL, '/projects/' || v_project.slug
        );
    ELSE
        FOR a IN
            SELECT DISTINCT u.uid
              FROM (
                  SELECT sa.freelancer_profile_id AS uid
                    FROM projects.stage_assignments sa
                    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                   WHERE ps.project_id = p_project_id AND sa.status IN ('assigned', 'accepted')
                     AND sa.assignee_type = 'freelancer'
                  UNION
                  SELECT tm.user_id
                    FROM projects.stage_assignments sa
                    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                    JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.status = 'active'
                   WHERE ps.project_id = p_project_id AND sa.status IN ('assigned', 'accepted')
                     AND sa.assignee_type = 'team'
              ) u
             WHERE u.uid IS NOT NULL AND u.uid IS DISTINCT FROM auth.uid()
             ORDER BY u.uid
        LOOP
            PERFORM comms.fn_notify(
                a.uid, 'project_cancelled', 'Project cancelled',
                format('"%s" was cancelled by its client. Claimed work ends under Fair Exit and settles when its %s-hour contest window closes; the rest of the escrow went back to the client.',
                       COALESCE(v_project.title, 'A project you work on'), projects.fn_fair_exit_contest_hours()),
                'projects', p_project_id,
                jsonb_build_object('currency', v_settled->>'currency', 'stages', v_settled->'stages'),
                auth.uid(), 'project', p_project_id, NULL, '/projects/' || v_project.slug
            );
        END LOOP;
    END IF;

    RETURN v_settled || jsonb_build_object(
        'project_id', p_project_id,
        'kind', CASE WHEN v_service THEN 'service' ELSE 'project' END,
        'status', 'cancelled'
    );
END;
$$;

-- Cancel a bought service (Decision #456), kept for its callers: projects.cancel_project for a project
-- whose `client_user_id` is set, 22023 for anything else.
CREATE OR REPLACE FUNCTION projects.cancel_service(
    p_project_id uuid,
    p_tiers jsonb DEFAULT '{}'::jsonb,
    p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, auth
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to cancel a service.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may cancel this service.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.id = p_project_id) THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.id = p_project_id AND p.client_user_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Only a bought service is cancelled this way.' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    RETURN projects.cancel_project(p_project_id, p_tiers, p_reason);
END;
$$;

-- A bought Pipeline service becomes `active` at its first held escrow (PRODUCT_MANAGEMENT "Service draft"):
-- with no Publish, the money is what starts it. A One-Off or Task bought at checkout activates itself
-- (marketplace.fn_buy_scoped_service), so only a Pipeline moves here. Written as the transition
-- set_project_status records — status history and activity, actor the funder or, for an automatic hold,
-- the client person. AFTER INSERT OR UPDATE OF status ON finance.escrows (00001830).
CREATE OR REPLACE FUNCTION projects.fn_activate_funded_service()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects
AS $$
DECLARE
    v_project uuid;
    v_actor uuid;
BEGIN
    SELECT p.id, COALESCE(auth.uid(), p.client_user_id)
      INTO v_project, v_actor
      FROM projects.project_stages ps
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE ps.id = NEW.project_stage_id
       AND p.client_user_id IS NOT NULL
       AND p.format = 'pipeline'::project_format
       AND p.status = 'draft'::project_status
       FOR UPDATE OF p;
    IF v_project IS NULL THEN
        RETURN NULL;
    END IF;

    UPDATE projects.projects SET status = 'active'::project_status WHERE id = v_project;
    INSERT INTO projects.project_status_history (project_id, actor_user_id, from_status, to_status, reason)
    VALUES (v_project, v_actor, 'draft'::project_status, 'active'::project_status, 'First stage funded');
    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v_project, v_actor, 'project_status_changed',
        jsonb_build_object('from', 'draft', 'to', 'active', 'reason', 'First stage funded'),
        'projects.projects', v_project
    );
    RETURN NULL;
END;
$$;

-- No escrow is held or reserved on an engagement that was cancelled or archived (Decisions #456,
-- #467, every project kind): the cancellation settled everything, and new money on an ended engagement
-- would have no way back but a dispute. A completed one is refused too, because `completed` is terminal
-- for money: a finished engagement is extended by reopening it first (projects.reopen_project, EX1,
-- Decision #546; PRODUCT_SPEC §Extension Logic). BEFORE INSERT ON finance.escrows (00001830).
CREATE OR REPLACE FUNCTION projects.fn_guard_escrow_on_ended_project()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects
AS $$
DECLARE
    v_client uuid;
    v_status project_status;
BEGIN
    SELECT p.client_user_id, p.status INTO v_client, v_status
      FROM projects.project_stages ps
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE ps.id = NEW.project_stage_id;
    IF v_status = 'completed'::project_status THEN
        RAISE EXCEPTION 'This % is complete. Reopen it to fund more work on it.',
            CASE WHEN v_client IS NOT NULL THEN 'service' ELSE 'project' END
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF v_status IN ('cancelled'::project_status, 'archived'::project_status) THEN
        RAISE EXCEPTION 'This % has ended, so nothing more can be funded on it.',
            CASE WHEN v_client IS NOT NULL THEN 'service' ELSE 'project' END
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region Stage finance read model (powers the Finance tab).
CREATE OR REPLACE FUNCTION projects.get_stage_finance(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb AS $$
DECLARE
    v_status stage_status;
    v_currency text;
    v_assignment jsonb;
    v_escrowed bigint;
    v_released bigint;
    v_fee bigint;
    v_tickets jsonb;
    v_splits jsonb;
    v_fundable_tickets int;
BEGIN
    IF NOT projects.has_project_access(p_project_id) THEN
        RAISE EXCEPTION 'Not authorized for this project.' USING ERRCODE = '42501';
    END IF;

    SELECT ps.status, p.currency INTO v_status, v_currency
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    SELECT jsonb_build_object(
        'type', sa.assignee_type,
        'name', COALESCE(tm.name, NULLIF(TRIM(COALESCE(up.first_name, '') || ' ' || COALESCE(up.last_name, '')), ''))
    )
    INTO v_assignment
    FROM projects.stage_assignments sa
    LEFT JOIN org.teams tm ON tm.id = sa.team_id
    LEFT JOIN org.users_public up ON up.user_id = sa.freelancer_profile_id
    WHERE sa.project_stage_id = p_stage_id AND sa.status = 'accepted'
    ORDER BY sa.created_at DESC
    LIMIT 1;

    SELECT
        -- A bonus counts while it is held with its escrow, and as paid only when a release found the
        -- deadline met (`deadline_bonus_outcome`, FBP DB13). The client's service fee is not the work's
        -- money, so it is in neither figure; a stage a Fair Exit split, or a ruling cut back, paid its
        -- released share less the commission kept on it.
        COALESCE(SUM(amount_cents + CASE WHEN deadline_bonus_outcome IS NULL THEN deadline_bonus_cents ELSE 0 END)
                     FILTER (WHERE status = 'held'), 0),
        COALESCE(SUM(COALESCE(released_cents, amount_cents)
                     + CASE WHEN deadline_bonus_outcome = 'paid' THEN deadline_bonus_cents ELSE 0 END
                     - platform_fee_cents + commission_returned_cents) FILTER (WHERE status = 'released'), 0),
        COALESCE(SUM(platform_fee_cents - commission_returned_cents) FILTER (WHERE status = 'released'), 0)
    INTO v_escrowed, v_released, v_fee
    FROM finance.escrows
    WHERE project_stage_id = p_stage_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'ticket_id', tk.id,
        'title', tk.title,
        'amount_cents', projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps2),
        'payment_status', tk.payment_status,
        'assignee_id', tk.current_assignee_id
    ) ORDER BY tk.sort_order NULLS LAST, tk.created_at), '[]'::jsonb)
    INTO v_tickets
    FROM projects.tickets tk
    LEFT JOIN projects.project_stages ps2 ON ps2.id = tk.current_stage_id
    WHERE tk.current_stage_id = p_stage_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'member_user_id', psp.member_user_id,
        'amount_cents', psp.amount_cents,
        'name', NULLIF(TRIM(COALESCE(up.first_name, '') || ' ' || COALESCE(up.last_name, '')), '')
    )), '[]'::jsonb)
    INTO v_splits
    FROM finance.payout_splits psp
    JOIN finance.escrows e ON e.id = psp.escrow_id
    LEFT JOIN org.users_public up ON up.user_id = psp.member_user_id
    WHERE e.project_stage_id = p_stage_id;

    SELECT count(*) INTO v_fundable_tickets
    FROM projects.tickets
    WHERE current_stage_id = p_stage_id
      AND current_assignee_id IS NOT NULL
      AND archived_at IS NULL
      AND projects.fn_payment_status_fundable(payment_status)
      AND NOT EXISTS (SELECT 1 FROM finance.escrows e
                       WHERE e.ticket_id = tickets.id AND e.status = 'held' AND e.revision_id IS NULL);

    RETURN jsonb_build_object(
        'stage_id', p_stage_id,
        'stage_status', v_status,
        'currency', COALESCE(v_currency, 'USD'),
        'assignment', v_assignment,
        'total_escrowed_cents', v_escrowed,
        'total_released_cents', v_released,
        'platform_fee_cents', v_fee,
        'tickets', v_tickets,
        'splits', v_splits,
        'fundable', (v_status = 'assigned'::stage_status AND v_fundable_tickets > 0)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org;

-- Belt-and-braces: a project completed by projects.fn_complete_project, from any door, also lifts the
-- protected phase, keeping is_protected_phase consistent with the project lifecycle. Its own empty
-- search_path, because a trigger runs on its caller's and the completing doors pin ''.
CREATE OR REPLACE FUNCTION projects.tg_project_handover_on_complete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.status = 'completed'::public.project_status AND NEW.handover_unlocked_at IS NULL THEN
        NEW.handover_unlocked_at := now();
    END IF;
    RETURN NEW;
END;
$$;

-- #endregion

-- #region 5c. Ticket settlement — one path for an acceptance and a stage approval (Decision #194)
-- Settle one ticket's work on a stage. A ticket standing on that stage goes through
-- projects.force_complete_stage: `completed` on its final required stage — so the settlement guard,
-- the escrow-sync release and payment_status `released` all happen on the status write — or on to its
-- next required stage. Whatever is still held afterwards (a ticket already completed, or one that has
-- moved past this stage) is released directly. Returns only the escrows THIS call released, read under
-- the ticket's row lock, which every release path takes first. Internal.
CREATE OR REPLACE FUNCTION projects.fn_settle_ticket_stage(p_ticket_id uuid, p_stage_id uuid, p_reason text)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, org, auth
AS $$
DECLARE
    v_project    uuid;
    v_status     ticket_status;
    v_stage      uuid;
    v_new_status ticket_status;
    v_new_stage  uuid;
    v_held       uuid[];
    v_released   uuid[];
    v_actor      uuid;
BEGIN
    SELECT project_id, status, current_stage_id INTO v_project, v_status, v_stage
      FROM projects.tickets WHERE id = p_ticket_id
       FOR UPDATE;
    IF v_project IS NULL THEN
        RETURN '{}'::uuid[];
    END IF;

    SELECT COALESCE(array_agg(e.id ORDER BY e.id), '{}'::uuid[]) INTO v_held
      FROM finance.escrows e WHERE e.ticket_id = p_ticket_id AND e.status = 'held';

    IF v_stage = p_stage_id AND v_status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status) THEN
        -- The platform (the ghosting auto-approve) has no auth.uid(); the client person stands in.
        v_actor := COALESCE(auth.uid(), (SELECT COALESCE(p.client_user_id, p.owner_user_id)
                                           FROM projects.projects p WHERE p.id = v_project));
        PERFORM projects.fn_complete_ticket_stage(p_ticket_id, v_actor);

        SELECT status, current_stage_id INTO v_new_status, v_new_stage
          FROM projects.tickets WHERE id = p_ticket_id;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (p_ticket_id, v_actor,
             CASE WHEN v_new_stage IS DISTINCT FROM v_stage THEN 'stage_moved' ELSE 'status_changed' END,
             v_stage, v_new_stage, v_status, v_new_status,
             jsonb_build_object('from_status', v_status, 'to_status', v_new_status, 'reason', p_reason));

        IF v_new_status = 'completed'::ticket_status THEN
            INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
            VALUES (
                v_project, v_actor, 'milestone_confirmed',
                jsonb_build_object('ticket_id', p_ticket_id, 'stage_id', p_stage_id, 'reason', p_reason),
                'projects.tickets', p_ticket_id
            );
        END IF;
    END IF;

    -- An ended ticket's money is its Fair Exit window's: only the window, or its dispute, settles it.
    IF EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = ANY (v_held) AND e.status = 'held')
       AND NOT projects.fn_ticket_has_live_fair_exit_window(p_ticket_id) THEN
        PERFORM finance.fn_release_ticket_escrow(p_ticket_id);
    END IF;

    SELECT COALESCE(array_agg(e.id ORDER BY e.id), '{}'::uuid[]) INTO v_released
      FROM finance.escrows e WHERE e.id = ANY (v_held) AND e.status = 'released';
    RETURN v_released;
END;
$$;

-- Tell everyone a set of just-released escrows paid (each individual payee, and every member and
-- finder a team split credited in finance.payout_splits) plus p_also, once each. Internal.
CREATE OR REPLACE FUNCTION projects.fn_notify_payees(
    p_escrow_ids   uuid[],
    p_also         uuid[],
    p_type         text,
    p_title        text,
    p_body         text,
    p_entity_table text,
    p_entity_id    uuid,
    p_project_id   uuid,
    p_action_url   text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, comms
AS $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT e.payee_id AS uid
          FROM finance.escrows e
         WHERE e.id = ANY (p_escrow_ids) AND e.payee_type = 'freelancer'::assignment_type
        UNION
        SELECT psp.member_user_id FROM finance.payout_splits psp WHERE psp.escrow_id = ANY (p_escrow_ids)
        UNION
        SELECT u FROM unnest(COALESCE(p_also, '{}'::uuid[])) AS u
    LOOP
        CONTINUE WHEN r.uid IS NULL;
        PERFORM comms.fn_notify(
            r.uid, p_type, p_title, p_body, p_entity_table, p_entity_id,
            jsonb_build_object('released_count', COALESCE(cardinality(p_escrow_ids), 0)),
            auth.uid(), 'project', p_project_id, NULL, p_action_url
        );
    END LOOP;
END;
$$;

-- #endregion

-- #region 6. Projective Unlock — fire the handover when the final escrow releases
-- Settles every ticket still holding escrow on the stage through projects.fn_settle_ticket_stage, so
-- the board and payment_status agree with the stage (Decision #194); reports only the escrows this call
-- released; tells the payees, every team-split recipient and the client. Once no stage of the project
-- remains unsettled, the last escrow has just been released, so the protected phase is lifted for the
-- whole project and every participant is notified of the Contact Handover.
-- The stage row is locked before anything is released and only an unsettled stage (open, assigned,
-- in_progress, submitted, revisions, approved) may be approved, so two approvals, or an approval racing
-- cancel_stage_fair_exit, pay out once: the second waits on the lock, then finds it paid or cancelled
-- (Decision #188).
-- A prepaid escrow nobody has claimed (payee unbound, Decision #197) is never settled as work: a stage
-- on which nobody was ever hired (no bound escrow, held or released) is refused, and on a stage that
-- did hire, a still-unclaimed ticket is refunded to its payer and left where it stands, not completed.
-- released_count and refunded_count report tickets this call paid and refunded (Decision #213).
--
-- The body is projects.fn_settle_stage(p_project_id, p_stage_id, p_actor, p_auto), shared by the door
-- and by the ghosting auto-approve (PM-GH1, Decision #599 flag (a)), which settles a stage once the
-- last open ticket on it was approved automatically and nothing on it is held or reserved
-- (projects.fn_settle_stage_if_finished). It checks no authority: the door has, or the caller is the
-- platform. `p_actor` is who settled it (NULL for the platform, the client person standing in where a
-- row needs an actor); `p_auto` words the client's notice as automatic and records a `stage_settled`
-- activity row. Internal.
CREATE OR REPLACE FUNCTION projects.fn_settle_stage(
    p_project_id uuid,
    p_stage_id uuid,
    p_actor uuid,
    p_auto boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_currency text;
    v_stage_name text;
    v_stage_status public.stage_status;
    t record;
    a record;
    v_released int := 0;
    v_refunded int := 0;
    v_refunded_cents bigint := 0;
    v_ids uuid[] := '{}'::uuid[];
    v_got uuid[];
    v_unbound uuid[];
    v_assignees uuid[];
    v_paid bigint := 0;
    v_fee bigint := 0;
    v_splits jsonb;
    v_unlocked boolean := false;
    v_slug text;
    v_owner uuid;
BEGIN
    SELECT ps.name, ps.status, p.currency INTO v_stage_name, v_stage_status, v_currency
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id AND ps.project_id = p_project_id
    FOR UPDATE OF ps;

    IF v_stage_name IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;
    IF v_stage_status NOT IN ('open'::public.stage_status, 'assigned'::public.stage_status, 'in_progress'::public.stage_status,
                              'submitted'::public.stage_status, 'revisions'::public.stage_status, 'approved'::public.stage_status) THEN
        RAISE EXCEPTION 'This stage is already % — only an unsettled stage can be approved.', v_stage_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- Approval pays whoever was hired. With no bound escrow on the stage — held or already released —
    -- nobody was hired, and completing its tickets would only hand the prepaid money back. Money a Fair
    -- Exit window owns was ended on its ticket (PM-WP4a) and settles on that window, not here.
    IF NOT EXISTS (
        SELECT 1 FROM finance.escrows
         WHERE project_stage_id = p_stage_id AND ticket_id IS NOT NULL AND payee_id IS NOT NULL
           AND status IN ('held', 'released')
           AND NOT projects.fn_escrow_in_fair_exit_window(id)
    ) THEN
        IF EXISTS (SELECT 1 FROM finance.escrows
                    WHERE project_stage_id = p_stage_id AND status = 'held' AND payee_id IS NULL) THEN
            RAISE EXCEPTION 'Nobody has been hired on this stage — its prepaid escrow waits for a freelancer to claim a ticket, so there is no one to pay yet.'
                USING ERRCODE = 'object_not_in_prerequisite_state';
        END IF;
        RAISE EXCEPTION 'No funded (held) escrow to release for this stage.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- Read before settlement: a Pipeline ticket advances to its next stage when this one completes, so
    -- its assignee would no longer be found on this stage afterwards.
    v_assignees := ARRAY(SELECT DISTINCT tk.current_assignee_id FROM projects.tickets tk
                          WHERE tk.current_stage_id = p_stage_id AND tk.current_assignee_id IS NOT NULL);

    -- Settle every hired ticket holding escrow on this stage through the guarded status path: each lands
    -- `completed` (or on its next required stage) with payment_status `released`. fn_release_ticket_escrow
    -- still applies the payer's platform fee and routes team payees through fn_split_team_payout.
    -- A ticket whose held escrow is still unbound goes back to its payer and keeps its status. A ticket
    -- a ticket-level Fair Exit ended is its window's, and is left alone. Every ticket is locked first, then
    -- every seller's fee position (finance.fn_lock_fee_positions), so two stages of one client paying the
    -- same sellers settle one after the other.
    PERFORM 1 FROM projects.tickets tk
      WHERE tk.id IN (SELECT x.ticket_id FROM finance.escrows x
                       WHERE x.project_stage_id = p_stage_id AND x.status = 'held')
      ORDER BY tk.id FOR UPDATE;
    PERFORM finance.fn_lock_fee_positions(ARRAY(
        SELECT x.id FROM finance.escrows x
         WHERE x.project_stage_id = p_stage_id AND x.status = 'held' AND x.payee_id IS NOT NULL));
    FOR t IN
        SELECT DISTINCT ticket_id
        FROM finance.escrows
        WHERE project_stage_id = p_stage_id AND status = 'held' AND ticket_id IS NOT NULL
          AND NOT projects.fn_ticket_has_live_fair_exit_window(ticket_id)
        ORDER BY ticket_id
    LOOP
        v_unbound := ARRAY(SELECT e.id FROM finance.escrows e
                            WHERE e.ticket_id = t.ticket_id AND e.project_stage_id = p_stage_id
                              AND e.status = 'held' AND e.payee_id IS NULL);
        IF cardinality(v_unbound) > 0 THEN
            PERFORM finance.fn_refund_ticket_escrow(t.ticket_id);
            v_refunded_cents := v_refunded_cents + COALESCE((
                SELECT SUM(e.hold_total_cents) FROM finance.escrows e
                 WHERE e.id = ANY (v_unbound) AND e.status = 'refunded'), 0);
            IF EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = ANY (v_unbound) AND e.status = 'refunded') THEN
                v_refunded := v_refunded + 1;
            END IF;
            CONTINUE;
        END IF;

        v_got := projects.fn_settle_ticket_stage(t.ticket_id, p_stage_id, 'stage_approved');
        v_ids := v_ids || v_got;
        IF cardinality(v_got) > 0 THEN
            v_released := v_released + 1;
        END IF;
    END LOOP;

    -- This call's releases only: an escrow an earlier acceptance released is not reported again.
    SELECT COALESCE(SUM(GREATEST(COALESCE(released_cents, amount_cents)
                                 + CASE WHEN deadline_bonus_outcome = 'paid' THEN deadline_bonus_cents ELSE 0 END
                                 - platform_fee_cents, 0)), 0),
           COALESCE(SUM(platform_fee_cents), 0)
    INTO v_paid, v_fee
    FROM finance.escrows
    WHERE id = ANY (v_ids) AND status = 'released';

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'member_user_id', psp.member_user_id,
        'amount_cents', psp.amount_cents,
        'currency', psp.currency)), '[]'::jsonb)
    INTO v_splits
    FROM finance.payout_splits psp
    WHERE psp.escrow_id = ANY (v_ids);

    UPDATE projects.project_stages
    SET status = 'paid'::public.stage_status, completed_at = now()
    WHERE id = p_stage_id;

    -- The stages that wait for this one and are due now open (PM-D7b, #608 (a)); a positive delay is
    -- the opening sweep's (projects.fn_open_due_stages).
    PERFORM projects.fn_open_due_dependants(p_stage_id, p_actor);

    SELECT p.slug, COALESCE(p.client_user_id, p.owner_user_id) INTO v_slug, v_owner FROM projects.projects p WHERE p.id = p_project_id;

    -- Everyone this approval paid (individual payees and every team-split recipient), plus the stage's
    -- assignees as they stood before settlement, whom an earlier acceptance may already have paid.
    PERFORM projects.fn_notify_payees(
        v_ids,
        v_assignees,
        'stage_approved', 'Stage approved & paid',
        CASE WHEN cardinality(v_ids) > 0
             THEN format('"%s" was approved — your payout has been released.', v_stage_name)
             ELSE format('"%s" was approved and closed — its payouts were released on acceptance.', v_stage_name) END,
        'project_stages', p_stage_id, p_project_id, '/projects/' || v_slug
    );

    -- The client side: the project owner and, when another client member approved, that approver.
    FOR a IN
        SELECT DISTINCT u AS uid FROM unnest(ARRAY[v_owner, p_actor]) AS u WHERE u IS NOT NULL
    LOOP
        PERFORM comms.fn_notify(
            a.uid, 'stage_approved', 'Stage settled',
            CASE WHEN p_auto
                 THEN pg_catalog.format('"%s" was settled automatically: every ticket on it was approved and nothing on it is held.', v_stage_name)
                 WHEN v_released > 0
                 THEN format('"%s" is settled — held escrow on %s ticket(s) was released to the freelancers.',
                             v_stage_name, v_released)
                 ELSE format('"%s" is settled — every ticket on it was already paid on acceptance.', v_stage_name) END
            || CASE WHEN v_refunded > 0
                    THEN format(' %s prepaid ticket(s) nobody claimed were refunded to your wallet.', v_refunded)
                    ELSE '' END,
            'project_stages', p_stage_id,
            jsonb_build_object('released_count', v_released, 'total_paid_cents', v_paid, 'fee_cents', v_fee,
                               'refunded_count', v_refunded, 'refunded_cents', v_refunded_cents,
                               'currency', upper(COALESCE(v_currency, 'USD'))),
            p_actor, 'project', p_project_id, NULL, '/projects/' || v_slug
        );
    END LOOP;

    IF p_auto THEN
        INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
        VALUES (
            p_project_id, COALESCE(p_actor, v_owner), 'stage_settled',
            pg_catalog.jsonb_build_object('stage_id', p_stage_id, 'automatic', true, 'reason', 'auto_approve',
                'released_count', v_released, 'refunded_count', v_refunded),
            'projects.project_stages', p_stage_id
        );
    END IF;

    -- ── Projective Unlock (E7 handover) ──────────────────────────────────────────────────────────
    -- If no stage remains unsettled, the final escrow has just been released: lift the protected phase
    -- for the whole project (disables the PII filter, unlocks the full file library — the "Contact
    -- Handover", brain.md §Messaging) and notify everyone who took part.
    -- A personal stage (Decision #779) pays nobody, so it never holds the handover back.
    IF NOT EXISTS (
        SELECT 1 FROM projects.project_stages
        WHERE project_id = p_project_id
            AND archived_at IS NULL
            AND NOT is_personal
            AND status NOT IN ('paid'::public.stage_status, 'cancelled'::public.stage_status)
    ) THEN
        UPDATE projects.projects
        SET handover_unlocked_at = now()
        WHERE id = p_project_id AND handover_unlocked_at IS NULL;

        IF FOUND THEN
            v_unlocked := true;
            FOR a IN
                SELECT DISTINCT pm.sender_user_id AS uid
                FROM comms.project_messages pm
                JOIN comms.project_channels pc ON pc.id = pm.channel_id
                WHERE pc.project_id = p_project_id
                UNION
                SELECT p.owner_user_id FROM projects.projects p WHERE p.id = p_project_id
                UNION
                SELECT p.client_user_id FROM projects.projects p
                 WHERE p.id = p_project_id AND p.client_user_id IS NOT NULL
                UNION
                SELECT sa.freelancer_profile_id
                  FROM projects.stage_assignments sa
                  JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                 WHERE ps.project_id = p_project_id AND sa.assignee_type = 'freelancer'
                   AND sa.status IN ('assigned', 'accepted', 'completed')
                UNION
                SELECT tm.user_id
                  FROM projects.stage_assignments sa
                  JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                  JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.status = 'active'
                 WHERE ps.project_id = p_project_id AND sa.assignee_type = 'team'
                   AND sa.status IN ('assigned', 'accepted', 'completed')
            LOOP
                CONTINUE WHEN a.uid IS NULL;
                PERFORM comms.fn_notify(
                    a.uid, 'project_handover', 'Projective Unlock',
                    'This project is complete — contact sharing is unlocked and every file is ready to download.',
                    'projects', p_project_id
                );
            END LOOP;
        END IF;

        -- The last money has settled, so the engagement completes when its tickets have all ended (EX1,
        -- Decision #546). Quiet when the handover notice above has just told everyone; a reopened one,
        -- whose handover was already lifted, says `project.completed` instead.
        PERFORM projects.fn_complete_project(p_project_id, p_actor,
            CASE WHEN p_auto THEN 'Every stage settled automatically' ELSE 'Every stage approved and paid' END,
            NOT v_unlocked);
    END IF;

    RETURN jsonb_build_object(
        'released_count', v_released,
        'total_paid_cents', v_paid,
        'fee_cents', v_fee,
        'refunded_count', v_refunded,
        'refunded_cents', v_refunded_cents,
        'splits', v_splits,
        'stage_status', 'paid',
        'handover_unlocked', v_unlocked
    );
END;
$$;

CREATE OR REPLACE FUNCTION projects.approve_stage(p_project_id uuid, p_stage_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_result jsonb;
BEGIN
    -- 🚨 Releases every held escrow on the stage, so the guard is review authority, not
    -- `has_project_access`: the assignee has project access and must not approve their own stage.
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to approve a stage.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may approve this stage.' USING ERRCODE = '42501';
    END IF;
    PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
    -- The client's own approval, so what it releases clears in each payee's Standing days.
    PERFORM finance.fn_open_client_approval();
    v_result := projects.fn_settle_stage(p_project_id, p_stage_id, auth.uid(), false);
    PERFORM finance.fn_close_client_approval();
    RETURN v_result;
END;
$$;

-- Settles a stage the ghosting auto-approve has just finished (Decision #599 flag (a)): once nobody's
-- work is left on it, as if its client had approved it. Finished means the stage is live and unsettled;
-- no open ticket stands on it or is routed through it (`required_stages`); nothing on it is held or
-- reserved; and someone was hired and paid on it (a bound escrow released), which approve_stage's body
-- demands anyway. Any work left, and it does nothing, so a client's decision is never pre-empted while
-- anything is still to come. The stage row is locked first. Returns whether it settled. Internal.
CREATE OR REPLACE FUNCTION projects.fn_settle_stage_if_finished(p_stage_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_status public.stage_status;
BEGIN
    SELECT ps.project_id, ps.status INTO v_project, v_status
      FROM projects.project_stages ps
     WHERE ps.id = p_stage_id AND ps.archived_at IS NULL
       FOR UPDATE;
    IF v_project IS NULL OR v_status IN ('paid'::public.stage_status, 'cancelled'::public.stage_status) THEN
        RETURN false;
    END IF;
    IF EXISTS (
        SELECT 1 FROM projects.tickets t
         WHERE t.project_id = v_project
           AND t.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status)
           AND (t.current_stage_id = p_stage_id
                OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(COALESCE(t.required_stages, '[]'::jsonb)) e
                            WHERE pg_catalog.lower(e ->> 'stage_id') = p_stage_id::text))
    ) OR EXISTS (
        SELECT 1 FROM finance.escrows e
         WHERE e.project_stage_id = p_stage_id AND e.status IN ('held', 'reserved')
    ) OR NOT EXISTS (
        SELECT 1 FROM finance.escrows e
         WHERE e.project_stage_id = p_stage_id AND e.ticket_id IS NOT NULL AND e.payee_id IS NOT NULL
           AND e.status = 'released'
    ) THEN
        RETURN false;
    END IF;
    PERFORM projects.fn_settle_stage(v_project, p_stage_id, NULL, true);
    RETURN true;
END;
$$;
