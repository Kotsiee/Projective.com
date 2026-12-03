-- =============================================================================================
-- 00001125_functions_projects_ticket_attachments.sql — ticket attachments and the two linked-project
-- file flows (Category 1; Decision #679, building what #678 (E)(a) deferred).
--
-- A ticket's reference files are `projects.ticket_attachments` rows (00000015): a ticket and a
-- `files.items` row, carried BY REFERENCE like every engagement attachment table (one asset, one owner,
-- one privacy scope). Who reads them is one predicate, projects.fn_can_read_ticket_files: the link rows'
-- SELECT policy (00002011) and the ticket arm of files.fn_can_read (00001160) both call it, so a reader
-- who sees the row can open the file and nobody else can.
--
-- Writes go through two doors only, both SECURITY DEFINER, with no client write policy behind them:
--   projects.change_ticket_attachments    the client side attaches and detaches its reference files;
--   projects.copy_deliverables_to_source  the client copies a linked project's APPROVED deliverables back
--                                         onto the ticket it was spun off from.
-- The third flow, carrying a ticket's files into a new linked project, is step 10b of
-- projects.fn_create_project (00001100).
--
-- None of this moves money. No door here reads or writes an escrow, a stage's opening
-- (projects.fn_open_due_stages) or a release; a copy-back is an explicit press, never a side effect of
-- an approval.
--
-- Functions are created after 00001100 because projects.fn_can_read_ticket_files is LANGUAGE sql and
-- calls projects.can_review_project and projects.has_project_access, which a sql body resolves at CREATE.
-- =============================================================================================

-- #region 1. The read predicate
-- ---------------------------------------------------------------------------------------------
-- projects.fn_can_read_ticket_files(ticket) -> boolean
--
-- Whether the caller is a party to this ticket, and so may read the files hung on it: its assignee, its
-- client side (the client person or an active member of the paying business, projects.can_review_project,
-- or the project's owner), or anyone with access to its project while the ticket is not suspended inside
-- a workload-report window. This is the "View tickets" policy (00002011) WITHOUT its public-listing arm:
-- a stranger may read the tickets of an active public listing, but a ticket's files are engagement
-- material, like a project's reference files (projects.project_attachments reads has_project_access or
-- can_review_project), and never travel to a reader who is not on the engagement.
--
-- SECURITY DEFINER + STABLE: it reads projects.tickets and projects.projects, which the caller may not.
-- It answers only about auth.uid(). Granted to `authenticated` (00002510): the SELECT policy on
-- projects.ticket_attachments runs it as the reader.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_can_read_ticket_files(p_ticket_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS (
        SELECT 1
          FROM projects.tickets t
          JOIN projects.projects p ON p.id = t.project_id
         WHERE t.id = p_ticket_id
           AND (
               t.current_assignee_id = auth.uid()
               OR p.owner_user_id = auth.uid()
               OR p.client_user_id = auth.uid()
               OR projects.can_review_project(t.project_id)
               OR (
                   projects.has_project_access(t.project_id)
                   AND NOT (
                       t.status = 'reported_hidden'::public.ticket_status
                       AND t.hidden_until IS NOT NULL
                       AND t.hidden_until > pg_catalog.now()
                   )
               )
           )
    );
$$;

COMMENT ON FUNCTION projects.fn_can_read_ticket_files (uuid) IS
'Decision #679: whether auth.uid() is a party to the ticket (its assignee, its client side or owner, or anyone with project access while it is not suspended in a workload-report window) and so reads the files attached to it. The SELECT policy on projects.ticket_attachments and the ticket arm of files.fn_can_read both call it. No public-listing arm.';
-- #endregion

-- #region 2. The stored count
-- ---------------------------------------------------------------------------------------------
-- projects.fn_ticket_attachment_count() — AFTER INSERT OR DELETE ON projects.ticket_attachments
--
-- `projects.tickets.attachment_count` is the number of link rows, recounted on every change rather than
-- incremented, so a lost write or a cascade from a purged file can never leave it drifting. The board's
-- card shows it without reading the rows. DEFINER, because the writer of a link row (a door, or a file's
-- hard delete cascading here) need not be able to update the ticket; the guard on derived columns
-- (00001895) keeps every client statement off the column. A ticket being deleted takes its rows with it
-- and the recount then matches no ticket, which is fine. Internal: no client role executes it (00002510).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_ticket_attachment_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ticket uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.ticket_id ELSE NEW.ticket_id END;
BEGIN
    UPDATE projects.tickets t
       SET attachment_count = LEAST(
               (SELECT count(*) FROM projects.ticket_attachments ta WHERE ta.ticket_id = v_ticket),
               32767
           )::smallint
     WHERE t.id = v_ticket;
    RETURN NULL;
END;
$$;
-- #endregion

-- #region 3. The client's door — attach and detach reference files
-- ---------------------------------------------------------------------------------------------
-- projects.change_ticket_attachments(ticket, attach[], detach[]) -> integer (the ticket's file count)
--
-- The one writer of a ticket's own reference files. The ticket modal saves them with the rest of the
-- ticket, through projects.apply_write_batch (00001130), so a new ticket and its files are one
-- transaction; the service sends only what the client added and removed since the modal opened, never
-- the whole set, so a read that came back short can never detach what it did not show.
--
-- An empty change is a no-op that checks nothing, so a save by the ticket's assignee (its tasks, say)
-- passes untouched. Anything else:
--  * the caller is the ticket's CLIENT SIDE — projects.can_review_project, or a ticket manager the client
--    delegated composing to (projects.is_ticket_manager, Decision #294). A freelancer's files are
--    deliverables and go through Submissions, where they are versioned, reviewed and tied to a release;
--  * the ticket is not archived (its soft delete, PM-WP4b), and neither is its project;
--  * each attached file exists, is not deleted, is settled (`uploaded`, never a pending, scanning or
--    quarantined object), and the caller can already read it (files.fn_can_read). Attaching widens a
--    file to the ticket's parties, exactly as sending it in a message widens it to the room's readers,
--    so a caller may only attach what they can open themselves;
--  * a ticket holds at most 50 files (CommitTicketSchema's ceiling).
-- A file already attached, or a detach of one that is not, is skipped. Each side that changed writes
-- one ticket_history row (`attachment_added` / `attachment_removed`) carrying the count and the file
-- ids, never a name: the history is read by the whole project, and the ids open nothing on their own.
-- Detaching removes only the LINK; the file stays in its owner's library (root CLAUDE.md §5).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.change_ticket_attachments(
    p_ticket_id uuid,
    p_attach uuid[] DEFAULT '{}'::uuid[],
    p_detach uuid[] DEFAULT '{}'::uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_project uuid;
    v_archived timestamptz;
    v_project_archived timestamptz;
    v_attach uuid[];
    v_detach uuid[];
    v_item record;
    v_id uuid;
    v_count integer;
    v_added integer := 0;
    v_removed integer := 0;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to change a ticket''s files.' USING ERRCODE = '28000';
    END IF;

    SELECT t.project_id, t.archived_at INTO v_project, v_archived
      FROM projects.tickets t
     WHERE t.id = p_ticket_id
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That ticket no longer exists.' USING ERRCODE = 'no_data_found';
    END IF;

    -- What would actually change: new links, and links that exist. Nothing else is examined.
    SELECT COALESCE(array_agg(DISTINCT a.id), '{}'::uuid[]) INTO v_attach
      FROM unnest(COALESCE(p_attach, '{}'::uuid[])) AS a(id)
     WHERE a.id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1 FROM projects.ticket_attachments ta WHERE ta.ticket_id = p_ticket_id AND ta.file_id = a.id
       );
    SELECT COALESCE(array_agg(DISTINCT d.id), '{}'::uuid[]) INTO v_detach
      FROM unnest(COALESCE(p_detach, '{}'::uuid[])) AS d(id)
     WHERE d.id IS NOT NULL
       AND NOT (d.id = ANY (v_attach))
       AND EXISTS (
           SELECT 1 FROM projects.ticket_attachments ta WHERE ta.ticket_id = p_ticket_id AND ta.file_id = d.id
       );

    IF cardinality(v_attach) = 0 AND cardinality(v_detach) = 0 THEN
        SELECT count(*) INTO v_count FROM projects.ticket_attachments ta WHERE ta.ticket_id = p_ticket_id;
        RETURN v_count;
    END IF;

    IF NOT (projects.can_review_project(v_project) OR projects.is_ticket_manager(v_project)) THEN
        RAISE EXCEPTION 'Only the client can attach files to this ticket. Deliverables go through Submissions.'
            USING ERRCODE = '42501', DETAIL = 'ticket_files';
    END IF;

    SELECT p.archived_at INTO v_project_archived FROM projects.projects p WHERE p.id = v_project;
    IF v_archived IS NOT NULL OR v_project_archived IS NOT NULL THEN
        RAISE EXCEPTION 'This ticket is archived; its files are kept as they were.'
            USING ERRCODE = '55000', DETAIL = 'ticket_files';
    END IF;

    FOREACH v_id IN ARRAY v_attach LOOP
        SELECT i.display_name, i.status, i.deleted_at INTO v_item FROM files.items i WHERE i.id = v_id;
        IF NOT FOUND OR v_item.deleted_at IS NOT NULL OR NOT files.fn_can_read(v_id) THEN
            RAISE EXCEPTION 'One of those files is not yours to attach, or no longer exists.'
                USING ERRCODE = '23514',
                      DETAIL = jsonb_build_object('code', 'file_unknown', 'file_id', v_id)::text;
        END IF;
        IF v_item.status IS DISTINCT FROM 'uploaded'::files.file_status THEN
            RAISE EXCEPTION '"%" is still being checked. Try again in a moment.', v_item.display_name
                USING ERRCODE = '23514',
                      DETAIL = jsonb_build_object('code', 'file_unsettled', 'file_id', v_id)::text;
        END IF;
    END LOOP;

    SELECT count(*) INTO v_count FROM projects.ticket_attachments ta WHERE ta.ticket_id = p_ticket_id;
    IF v_count - cardinality(v_detach) + cardinality(v_attach) > 50 THEN
        RAISE EXCEPTION 'A ticket holds up to 50 files.' USING ERRCODE = '23514', DETAIL = 'ticket_files';
    END IF;

    IF cardinality(v_detach) > 0 THEN
        DELETE FROM projects.ticket_attachments ta
         WHERE ta.ticket_id = p_ticket_id AND ta.file_id = ANY (v_detach);
        GET DIAGNOSTICS v_removed = ROW_COUNT;
        INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
        VALUES (p_ticket_id, v_actor, 'attachment_removed',
                jsonb_build_object('count', v_removed, 'file_ids', to_jsonb(v_detach)));
    END IF;

    IF cardinality(v_attach) > 0 THEN
        INSERT INTO projects.ticket_attachments (ticket_id, file_id, added_by, origin)
        SELECT p_ticket_id, a.id, v_actor, 'attached'
          FROM unnest(v_attach) AS a(id)
        ON CONFLICT (ticket_id, file_id) DO NOTHING;
        GET DIAGNOSTICS v_added = ROW_COUNT;
        INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
        VALUES (p_ticket_id, v_actor, 'attachment_added',
                jsonb_build_object('count', v_added, 'file_ids', to_jsonb(v_attach)));
    END IF;

    SELECT count(*) INTO v_count FROM projects.ticket_attachments ta WHERE ta.ticket_id = p_ticket_id;
    RETURN v_count;
END;
$$;

COMMENT ON FUNCTION projects.change_ticket_attachments (uuid, uuid[], uuid[]) IS
'Decision #679: the client side (projects.can_review_project or a ticket manager) attaches and detaches a ticket''s reference files. Attached files must exist, be settled (uploaded) and be readable by the caller (files.fn_can_read); at most 50 per ticket; an archived ticket or project refuses (55000). An empty change is a no-op that checks nothing. Writes attachment_added / attachment_removed history rows by count and id. Batchable through projects.apply_write_batch. Returns the ticket''s file count.';
-- #endregion

-- #region 4. Copy approved deliverables back onto the source ticket
-- ---------------------------------------------------------------------------------------------
-- projects.copy_deliverables_to_source(submission) -> integer (files newly copied)
--
-- A linked project (Decision #678) born from a ticket delivers work its client may want on that ticket:
-- this copies one APPROVED submission's files onto the source ticket as `deliverable` attachments, so
-- the pipeline's team works from them. It is an explicit action, pressed by the client, never a side
-- effect of the approval, and it touches no escrow: approving, releasing and opening stages
-- (projects.fn_open_due_stages) never call it, and it calls none of them.
--
-- The rules:
--  * the submission was approved (`accepted`); a draft, a pending or a revised one is not a deliverable;
--  * the caller reviews the linked project (projects.can_review_project): its client approved the work.
--    Not found and not reviewed share one answer, so the refusal confirms nothing;
--  * the project was born from a ticket (`source_ticket_id`), not linked to the pipeline alone;
--  * the caller ALSO reviews the pipeline (its client side), because the files land on its ticket and
--    widen to its team. A client who reviews only one side of the pair cannot bridge it;
--  * the ticket and its pipeline are not archived, and the ticket keeps at most 50 files.
-- The approved deliverable is the client's by then (the IP transfer runs at approval), so the caller's
-- authority over it is the approval itself, not their own read of the file: a deliverable kept in its
-- freelancer's private library is copied too, and the source ticket's parties read it through the ticket.
-- Files already on the ticket are skipped, so a second press copies nothing. One ticket_history row
-- (`deliverables_copied`) records the linked project and the submission by id and the count, never a
-- name or a title: the pipeline's team reads that history, and roster isolation (#678 (C)) keeps the
-- linked project's name and people from them.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.copy_deliverables_to_source(p_submission_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_status text;
    v_project uuid;
    v_source_project uuid;
    v_source_ticket uuid;
    v_ticket_archived timestamptz;
    v_pipeline_archived timestamptz;
    v_have integer;
    v_new integer;
    v_copied integer;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to copy deliverables.' USING ERRCODE = '28000';
    END IF;

    SELECT ss.status, t.project_id INTO v_status, v_project
      FROM projects.stage_submissions ss
      JOIN projects.tickets t ON t.id = ss.ticket_id
     WHERE ss.id = p_submission_id;
    IF NOT FOUND OR NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'You can only copy deliverables you reviewed.'
            USING ERRCODE = '42501', DETAIL = 'copy_back';
    END IF;
    IF v_status IS DISTINCT FROM 'accepted' THEN
        RAISE EXCEPTION 'Only approved deliverables can be copied to the ticket.'
            USING ERRCODE = '23514', DETAIL = 'copy_back';
    END IF;

    SELECT p.source_project_id, p.source_ticket_id INTO v_source_project, v_source_ticket
      FROM projects.projects p
     WHERE p.id = v_project;
    IF v_source_ticket IS NULL THEN
        RAISE EXCEPTION 'This project was not spun off from a ticket, so there is no ticket to copy to.'
            USING ERRCODE = '23514', DETAIL = 'copy_back';
    END IF;
    IF NOT projects.can_review_project(v_source_project) THEN
        RAISE EXCEPTION 'Only the pipeline''s client can add files to its ticket.'
            USING ERRCODE = '42501', DETAIL = 'copy_back';
    END IF;

    SELECT t.archived_at INTO v_ticket_archived
      FROM projects.tickets t
     WHERE t.id = v_source_ticket
       FOR UPDATE;
    SELECT p.archived_at INTO v_pipeline_archived FROM projects.projects p WHERE p.id = v_source_project;
    IF v_ticket_archived IS NOT NULL OR v_pipeline_archived IS NOT NULL THEN
        RAISE EXCEPTION 'That ticket was archived, so nothing can be added to it.'
            USING ERRCODE = '55000', DETAIL = 'copy_back';
    END IF;

    SELECT count(*) INTO v_have FROM projects.ticket_attachments ta WHERE ta.ticket_id = v_source_ticket;
    SELECT count(DISTINCT sf.file_id) INTO v_new
      FROM projects.submission_files sf
      JOIN files.items i ON i.id = sf.file_id
     WHERE sf.submission_id = p_submission_id
       AND i.deleted_at IS NULL
       AND NOT EXISTS (
           SELECT 1 FROM projects.ticket_attachments ta
            WHERE ta.ticket_id = v_source_ticket AND ta.file_id = sf.file_id
       );
    IF v_new = 0 THEN
        RETURN 0;
    END IF;
    IF v_have + v_new > 50 THEN
        RAISE EXCEPTION 'The ticket would hold more than 50 files. Remove some from it first.'
            USING ERRCODE = '23514', DETAIL = 'copy_back';
    END IF;

    INSERT INTO projects.ticket_attachments (ticket_id, file_id, added_by, origin, source_submission_id)
    SELECT DISTINCT v_source_ticket, sf.file_id, v_actor, 'deliverable', p_submission_id
      FROM projects.submission_files sf
      JOIN files.items i ON i.id = sf.file_id
     WHERE sf.submission_id = p_submission_id
       AND i.deleted_at IS NULL
    ON CONFLICT (ticket_id, file_id) DO NOTHING;
    GET DIAGNOSTICS v_copied = ROW_COUNT;

    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
    VALUES (v_source_ticket, v_actor, 'deliverables_copied',
            jsonb_build_object('project_id', v_project, 'submission_id', p_submission_id, 'count', v_copied));

    RETURN v_copied;
END;
$$;

COMMENT ON FUNCTION projects.copy_deliverables_to_source (uuid) IS
'Decision #679: copies one approved (accepted) submission''s files from a linked project onto the ticket it was spun off from (projects.projects.source_ticket_id), as deliverable attachments. The caller reviews both the linked project and the pipeline; the ticket and pipeline are not archived; at most 50 files per ticket. Explicit and idempotent (files already there are skipped); never reads or moves an escrow. Writes one deliverables_copied history row by id and count. Returns the number newly copied.';
-- #endregion
