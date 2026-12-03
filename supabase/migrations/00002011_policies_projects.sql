-- =============================================================================
-- RLS POLICIES — projects & files schemas
-- Consolidated verbatim from the original numbered migrations (Category 2:
-- Security, RLS & Permissions). Source file noted before each statement group.
-- =============================================================================

-- --- from 0119_project_lifecycle.sql ---

CREATE POLICY "View project status history" ON projects.project_status_history FOR
SELECT TO public USING (
        actor_user_id = auth.uid ()
        OR projects.has_project_access (project_id)
        OR EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_status_history.project_id
                AND (
                    p.owner_user_id = auth.uid ()
                    OR (
                        p.client_business_id IS NOT NULL
                        AND org.is_active_business_member (p.client_business_id)
                    )
                )
        )
    );

-- --- from 0204_projects.sql ---

CREATE POLICY "Project owner can view activity" ON projects.project_activity FOR
SELECT TO public USING (
        EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_activity.project_id
                AND (p.owner_user_id = auth.uid () OR p.client_user_id = auth.uid ())
        )
    );

CREATE POLICY "Users can insert their own activity" ON projects.project_activity FOR
INSERT
    TO public
WITH
    CHECK (auth.uid () = actor_user_id);

-- A seat is read here and written only by its doors (assign_from_application,
-- fn_apply_invitation_decision, create_stage, set_project_status, remove_project_member and the
-- instantiation writer), every one SECURITY DEFINER: no client role may write the table (00002520),
-- so no owner seats a freelancer who never accepted (Decision #139).
CREATE POLICY "View assignments" ON projects.stage_assignments FOR
SELECT TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.project_stages s
        JOIN projects.projects p ON p.id = s.project_id
        WHERE s.id = stage_assignments.project_stage_id
        AND (
            p.owner_user_id = auth.uid()
            OR (p.status = 'active'::project_status AND p.visibility = 'public'::visibility)
            -- Review authority configures the project, so it must see the seats that freeze its
            -- prices (the setup write path's onboarding lock reads these rows).
            OR projects.can_review_project (p.id)
        )
    )
);

CREATE POLICY "Owner manage budget rules" ON projects.stage_budget_rules FOR ALL TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.project_stages s
            JOIN projects.projects p ON p.id = s.project_id
        WHERE
            s.id = stage_budget_rules.project_stage_id
            AND p.owner_user_id = auth.uid ()
    )
);

CREATE POLICY "View budget rules" ON projects.stage_budget_rules FOR
SELECT TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.project_stages s
        JOIN projects.projects p ON p.id = s.project_id
        WHERE s.id = stage_budget_rules.project_stage_id
        AND (
            p.owner_user_id = auth.uid() OR p.client_user_id = auth.uid()
            OR (p.status = 'active'::project_status AND p.visibility = 'public'::visibility)
        )
    )
);

CREATE POLICY "Users can view/manage own contracts" ON projects.maintenance_contracts FOR ALL TO public USING (
    freelancer_profile_id = auth.uid ()
    OR EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE
            p.id = maintenance_contracts.project_id
            AND p.owner_user_id = auth.uid ()
    )
);

CREATE POLICY "Manage seats own" ON projects.stage_open_seats FOR ALL TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.project_stages s
            JOIN projects.projects p ON p.id = s.project_id
        WHERE
            s.id = stage_open_seats.project_stage_id
            AND p.owner_user_id = auth.uid ()
    )
);

CREATE POLICY "View seats public or own" ON projects.stage_open_seats FOR
SELECT TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.project_stages s
        JOIN projects.projects p ON p.id = s.project_id
        WHERE s.id = stage_open_seats.project_stage_id
        AND (
            p.owner_user_id = auth.uid() 
            OR (p.status = 'active'::project_status AND p.visibility = 'public'::visibility)
        )
    )
);

-- The roster is read here and written only by its doors (create_project, assign_from_application,
-- fn_apply_invitation_decision, set_member_role, set_ticket_manager, remove_project_member), every one
-- SECURITY DEFINER: no client role may write the table (00002520), so project access is never granted
-- without the person's acceptance.
--
-- A participant always reads their OWN participant row (`profile_id` is the user id of an individual
-- participant; a business row carries a business id, which is never a user id). Without this arm a
-- freelancer hired onto an invite-only engagement could read the project but not their own seat on
-- it, so every "my projects" read keyed on project_participants (the projects feed, the /contact
-- dispute picker) silently left the engagement out. Other participants' rows stay as they were:
-- the owner's, or anyone's on an active public project.
CREATE POLICY "View participants" ON projects.project_participants FOR
SELECT TO public USING (
    project_participants.profile_id = auth.uid()
    OR EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE p.id = project_participants.project_id
        AND (
            p.owner_user_id = auth.uid()
            OR p.client_user_id = auth.uid()
            OR (p.status = 'active'::project_status AND p.visibility = 'public'::visibility)
        )
    )
);

CREATE POLICY "Public can view active published projects" ON projects.projects FOR
SELECT TO public USING (status = 'active'::project_status AND visibility = 'public'::visibility);

-- No INSERT policy: no client creates a project. projects.create_project, the project service's
-- definer, is the writer (T&S SN4; Decisions #621 (C), #650 (A)), and the client grant is gone (00002520).

-- No DELETE policy: a project is never deleted, it is archived (`status = 'archived'`, its soft delete;
-- Decision #338, ruling P2 (b); PM-WP4b). With no policy, a client DELETE through PostgREST matches no row.

-- The WITH CHECK arm is EXPLICIT, not corrective. Postgres already uses an UPDATE policy's `USING`
-- expression as its `WITH CHECK` when none is written, so `USING`-only did NOT let an owner reassign
-- `owner_user_id` — verified by reconstructing the previous policy and attempting exactly that:
--   ERROR:  new row violates row-level security policy for table "projects"
-- It is spelled out because a reader should not have to know that defaulting rule to see that the
-- post-image is constrained, and because the two arms genuinely diverge on other tables — but it
-- changes no behaviour here.
--
-- ⚠️ Do NOT read the twelve remaining `USING`-only `FOR ALL` policies in this schema as holes on the
-- strength of a missing `WITH CHECK` alone. They may each still deserve a narrower post-image
-- predicate; they are not open by default.
--
-- The configuring side (projects.can_edit_project_details: review authority — the owner, or an active
-- member of the paying client business — except on a seller-owned service, whose provider alone
-- configures it and whose client only reads it, Decision #427) may update the row. Reassigning
-- `owner_user_id` or `client_business_id` stays the owner's alone — projects.fn_guard_project_ownership
-- refuses it for anybody else, which a row policy cannot express (it sees the post-image, not who
-- changed what) — and `client_user_id` is derived (`trg_projects_derived`), written by no client.
CREATE POLICY "Reviewers can update their projects" ON projects.projects FOR
UPDATE TO public USING (projects.can_edit_project_details (id))
WITH
    CHECK (projects.can_edit_project_details (id));

-- A host's Consultations engagement (`session_kind = 'consultation'`, Decision #343, ruling C1) is no
-- one's project: none of the three arms below admits it, so it is in no list, count, search or detail
-- read made as a person. The doors and reads its money uses are definers (fn_book_consultation,
-- get_session_workspace, the payout sweep), which this does not touch.
CREATE POLICY "Users can view own projects" ON projects.projects FOR
SELECT TO public USING (auth.uid () = owner_user_id AND session_kind <> 'consultation');

-- A member of the paying business may be on no stage and hold no participant row, so
-- has_project_access does not admit them; they still configure the engagement and must read it.
CREATE POLICY "Reviewers can view their projects" ON projects.projects FOR
SELECT TO authenticated USING (projects.can_review_project (id) AND session_kind <> 'consultation');

-- The missing arm. Until this policy existed the only two SELECT paths on this
-- table were "I own it" and "it is active AND public", so a freelancer hired onto
-- a private project could not read the project row at all — the engagement they
-- were working on was invisible to them, while every stranger's public listing was
-- not. Every dependent read (detail, board, members, files, submissions) inherited
-- that hole, because each of them resolves the project first.
--
-- projects.has_project_access() is the predicate the rest of this schema already
-- uses for exactly this question — owner, freelancer participant, business
-- participant, stage assignee, or a member of an assigned team — so the definition
-- of "involved" stays in one place rather than being restated here. It is
-- SECURITY DEFINER, so reading projects.projects inside it does not re-enter this
-- policy.
CREATE POLICY "Participants can view their projects" ON projects.projects FOR
SELECT TO authenticated USING (
        projects.has_project_access (id) AND session_kind <> 'consultation'
    );

-- SELECT only. Every write goes through the definer RPCs (00001150): review_submission raises a free
-- round against the allotment, request_paid_revision a paid one at the stage's price. A client INSERT
-- door would let a reviewer raise a free round past the allotment, or a paid one at a price of their
-- own choosing that the basket then charges.
-- Readers (Decision #167): whoever may review the project (owner or a member of the paying client
-- business — any of them may pay for a round another raised), and the freelancer a round is raised
-- AGAINST: the ticket's assignee, or whoever submitted the work it was raised on. They are the one asked
-- to revise, and the paid round's "funded, you can start" state is theirs to see.
CREATE POLICY "View revisions" ON projects.stage_revision_requests FOR
SELECT TO public USING (
        requested_by = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.project_stages s
            WHERE
                s.id = stage_revision_requests.project_stage_id
                AND projects.can_review_project (s.project_id)
        )
        OR EXISTS (
            SELECT 1
            FROM projects.tickets t
            WHERE
                t.id = stage_revision_requests.ticket_id
                AND t.current_assignee_id = auth.uid ()
        )
        OR EXISTS (
            SELECT 1
            FROM projects.stage_submissions ss
            WHERE
                ss.id = stage_revision_requests.submission_id
                AND ss.submitted_by = auth.uid ()
        )
    );

CREATE POLICY "Manage roles own" ON projects.stage_staffing_roles FOR ALL TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.project_stages s
        WHERE
            s.id = stage_staffing_roles.project_stage_id
            AND projects.can_edit_project_details (s.project_id)
    )
);

CREATE POLICY "View roles public or own" ON projects.stage_staffing_roles FOR
SELECT TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.project_stages s
        JOIN projects.projects p ON p.id = s.project_id
        WHERE s.id = stage_staffing_roles.project_stage_id
        AND (
            p.owner_user_id = auth.uid() OR p.client_user_id = auth.uid()
            OR (p.status = 'active'::project_status AND p.visibility = 'public'::visibility)
        )
    )
);

-- The configuring side: a seller-owned service's client reads its stages and never writes them
-- (Decision #427); the money on a stage moves through the definer doors, not these policies. SELECT,
-- INSERT and UPDATE only (PM-WP4b): a stage leaves through projects.delete_stage, which deletes one nothing
-- happened to and archives every other after settling its tickets, so a direct DELETE matches no row.
CREATE POLICY "Users can view stages of own projects" ON projects.project_stages FOR
SELECT TO public USING (
    projects.can_edit_project_details (project_stages.project_id)
);

CREATE POLICY "Users can add stages to own projects" ON projects.project_stages FOR
INSERT
    TO public
WITH
    CHECK (
        projects.can_edit_project_details (project_stages.project_id)
    );

CREATE POLICY "Users can edit stages of own projects" ON projects.project_stages FOR
UPDATE TO public USING (
    projects.can_edit_project_details (project_stages.project_id)
);

CREATE POLICY "Users can view stages of visible projects" ON projects.project_stages FOR
SELECT TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE p.id = project_stages.project_id
        AND (
            p.owner_user_id = auth.uid()
            OR (p.status = 'active'::project_status AND p.visibility = 'public'::visibility)
        )
    )
);

-- Assigned freelancers / business members / team members can read stages of projects they work on.
CREATE POLICY "Participants can view stages" ON projects.project_stages FOR
SELECT TO public USING (
        projects.has_project_access (project_stages.project_id)
    );

-- ⚠️ The stage-access arm is load-bearing. `submitted_by = auth.uid()` on its own proves only that
-- the row is not being attributed to somebody else; it says nothing about WHERE the row lands. Any
-- authenticated caller could therefore file a deliverable against any stage id they had ever seen —
-- and a submission is not inert: it appears in the client's review queue, and
-- projects.review_submission drives stage approval from there. Stage ids leak legitimately (a
-- freelancer released from a stage keeps every id they worked with), so unguessability was never the
-- protection.
--
-- projects.has_stage_access is the predicate the stage rooms already use for "does this person
-- belong to this stage" — the paying side, or live talent assigned to it — so the definition stays
-- in one place rather than being restated here.
--
-- 🚨 A direct INSERT is a DRAFT with no send time. Sending is submit_deliverable or
-- send_submission_draft, which stamp `sent_at` themselves; the ghosting auto-approve pays a submission
-- out 14 days after that stamp (PM-GH1, Decision #599), so a row inserted already `pending_review`, or
-- carrying its own `sent_at`, would let its sender backdate the clock and release the escrow early.
-- No review fields either: a verdict is review_submission's to write, and a draft carrying a reviewer,
-- a review time or feedback would be a forged note in the evidence.
--
-- And the row names a consistent ticket ↔ stage ↔ submitter (PM-WP9; audit backlog 8): the ticket is
-- on that stage now, and the submitter is its assignee or an active member of the team whose live seat
-- on the stage the work is done under (projects.fn_shares_submitter_team, asked about the submitter
-- themselves). So a freelancer seated on a stage cannot file on a colleague's ticket, and a ticket
-- cannot be filed against a stage it is not on — the rule projects.fn_assert_can_submit applies to a
-- send. The number is the trigger's (trg_assign_submission_number), whatever the row says.
CREATE POLICY "Insert own submissions" ON projects.stage_submissions FOR
INSERT
    TO public
WITH
    CHECK (
        submitted_by = auth.uid ()
        AND projects.has_stage_access (project_stage_id)
        AND status = 'draft'
        AND sent_at IS NULL
        AND reviewed_by IS NULL
        AND reviewed_at IS NULL
        AND feedback IS NULL
        AND revision_of IS NULL
        AND EXISTS (
            SELECT 1
            FROM projects.tickets t
            WHERE
                t.id = stage_submissions.ticket_id
                AND t.current_stage_id = stage_submissions.project_stage_id
                AND (
                    t.current_assignee_id = auth.uid ()
                    OR projects.fn_shares_submitter_team (stage_submissions.project_stage_id, auth.uid ())
                )
        )
    );

-- The assignee, the project owner and the client's review authority always see the ticket; other
-- participants / the public see it unless it is suspended inside an active workload-report
-- ("reported_hidden") window. Review authority (projects.can_review_project: the client person and the
-- paying business's active members) sees it so any of them can answer the report (DL §3 W5; PM-WP5a).
CREATE POLICY "View tickets" ON projects.tickets FOR
SELECT TO public USING (
        current_assignee_id = auth.uid ()
        OR EXISTS (
            SELECT 1 FROM projects.projects p
            WHERE p.id = project_id AND (p.owner_user_id = auth.uid () OR p.client_user_id = auth.uid ())
        )
        OR projects.can_review_project (project_id)
        OR (
            (
                projects.has_project_access (project_id)
                OR EXISTS (
                    SELECT 1 FROM projects.projects p
                    WHERE p.id = project_id
                        AND p.status = 'active'::project_status
                        AND p.visibility = 'public'::visibility
                )
            )
            AND NOT (
                status = 'reported_hidden'::ticket_status
                AND hidden_until IS NOT NULL
                AND hidden_until > now()
            )
        )
    );

-- The assignee manages their claimed ticket; the CLIENT PERSON manages otherwise — the owner, or on
-- a seller-owned service its buyer (`client_user_id`, Decision #427), never the seller, who works
-- tickets by claiming them. Column-level immutability once claimed — for the assignee as much as the
-- client — and the refusal of a self-assigned INSERT are enforced by
-- projects.fn_ticket_immutability_guard (Decision #291). SELECT, INSERT and UPDATE only (PM-WP4b): a
-- ticket leaves the board through projects.delete_ticket, which deletes one nothing happened to and
-- archives every other after settling its money, so a direct DELETE matches no row.
CREATE POLICY "Manage tickets" ON projects.tickets FOR
SELECT TO public USING (
    current_assignee_id = auth.uid ()
    OR EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE
            p.id = project_id
            AND COALESCE(p.client_user_id, p.owner_user_id) = auth.uid ()
    )
);

CREATE POLICY "Create tickets" ON projects.tickets FOR
INSERT
    TO public
WITH
    CHECK (
        current_assignee_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_id
                AND COALESCE(p.client_user_id, p.owner_user_id) = auth.uid ()
        )
    );

CREATE POLICY "Edit tickets" ON projects.tickets FOR
UPDATE TO public USING (
    current_assignee_id = auth.uid ()
    OR EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE
            p.id = project_id
            AND COALESCE(p.client_user_id, p.owner_user_id) = auth.uid ()
    )
)
WITH
    CHECK (
        current_assignee_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_id
                AND COALESCE(p.client_user_id, p.owner_user_id) = auth.uid ()
        )
    );

-- A delegated project manager the business client let manage tickets (projects.set_ticket_manager,
-- Decision #294) composes and edits them on its behalf. INSERT and UPDATE only — deleting a ticket can
-- settle its escrow and stays the client's. projects.fn_ticket_immutability_guard narrows the write to
-- the composer's columns on an unclaimed ticket: no assignee, status, payment bookkeeping or claimed
-- terms.
CREATE POLICY "Ticket managers compose tickets" ON projects.tickets FOR
INSERT
    TO authenticated
WITH
    CHECK (projects.is_ticket_manager (project_id));

CREATE POLICY "Ticket managers edit tickets" ON projects.tickets FOR
UPDATE TO authenticated USING (projects.is_ticket_manager (project_id))
WITH
    CHECK (projects.is_ticket_manager (project_id));

-- No client UPDATE on projects.stage_submissions. Sending a draft is projects.send_submission_draft,
-- which moves the ticket, resolves revision rounds and validates files in the same transaction; a bare
-- status UPDATE did none of that. Verdicts belong to projects.review_submission.

-- Only the ticket's current assignee (the working freelancer) may flag a workload mismatch.
CREATE POLICY "File workload report" ON projects.ticket_workload_reports FOR
INSERT
    TO public
WITH
    CHECK (
        reporter_user_id = auth.uid ()
        AND EXISTS (
            SELECT 1
            FROM projects.tickets t
            WHERE
                t.id = ticket_id
                AND t.current_assignee_id = auth.uid ()
        )
    );

CREATE POLICY "View workload reports" ON projects.ticket_workload_reports FOR
SELECT TO public USING (
        reporter_user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.tickets t
                JOIN projects.projects p ON p.id = t.project_id
            WHERE
                t.id = ticket_id
                AND (
                    p.owner_user_id = auth.uid ()
                    OR projects.has_project_access (p.id)
                )
        )
    );

-- Member arm via the definer helper: an inline EXISTS on cohort_memberships recurses through its
-- owner arm (which reads cohorts). The argument is qualified — a bare `id` bound to cm.id.
CREATE POLICY "View cohorts" ON projects.cohorts FOR
SELECT TO public USING (
        projects.is_cohort_member (cohorts.id)
        OR EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_id
                AND (
                    p.owner_user_id = auth.uid ()
                    OR p.visibility = 'public'
                )
        )
    );

CREATE POLICY "View cohort memberships" ON projects.cohort_memberships FOR
SELECT TO public USING (
        user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.cohorts c
                JOIN projects.projects p ON p.id = c.project_id
            WHERE
                c.id = cohort_id
                AND p.owner_user_id = auth.uid ()
        )
    );


-- Member arm qualified to this row's cohort: a bare `cohort_id` bound to cm.cohort_id, letting any
-- cohort member read every event (host_join_url included).
CREATE POLICY "View session events" ON projects.session_events FOR
SELECT TO public USING (
        projects.is_cohort_member (session_events.cohort_id)
        OR EXISTS (
            SELECT 1
            FROM projects.cohorts c
                JOIN projects.projects p ON p.id = c.project_id
            WHERE
                c.id = cohort_id
                AND p.owner_user_id = auth.uid ()
        )
    );

CREATE POLICY "View own attendance" ON projects.session_attendance FOR
SELECT TO public USING (
        user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.session_events se
                JOIN projects.cohorts c ON c.id = se.cohort_id
                JOIN projects.projects p ON p.id = c.project_id
            WHERE
                se.id = session_event_id
                AND p.owner_user_id = auth.uid ()
        )
    );

-- No client INSERT policy: attendance is evidence, written only by a SECURITY DEFINER door
-- (scheduling.record_presence) that checks who the room belongs to and the event window.

-- #region Seat holds, curriculum, lesson progress (Decision #171)
-- A buyer sees their own holds; the provider sees every hold on their cohorts (what is reserved but
-- unpaid). No write policy: holds are written only by projects.reserve_seat / fn_confirm_seat.
CREATE POLICY "View seat holds" ON projects.cohort_seat_holds FOR
SELECT TO public USING (
        cohort_seat_holds.user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.cohorts c
                JOIN projects.projects p ON p.id = c.project_id
            WHERE
                c.id = cohort_seat_holds.cohort_id
                AND p.owner_user_id = auth.uid ()
        )
    );

-- The curriculum is the engagement's content: its parties read it (the public listing reads its
-- module titles through the get_cohort_offer definer instead), its owner writes it.
CREATE POLICY "View curriculum modules" ON projects.curriculum_modules FOR
SELECT TO public USING (
        EXISTS (
            SELECT 1 FROM projects.project_stages ps
            WHERE ps.id = curriculum_modules.project_stage_id
                AND projects.has_project_access (ps.project_id)
        )
        OR EXISTS (
            SELECT 1 FROM projects.cohorts c
            WHERE c.id = curriculum_modules.cohort_id
                AND projects.has_project_access (c.project_id)
        )
    );

CREATE POLICY "Manage curriculum modules" ON projects.curriculum_modules FOR ALL TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE
            p.owner_user_id = auth.uid ()
            AND p.id IN (
                SELECT ps.project_id FROM projects.project_stages ps WHERE ps.id = curriculum_modules.project_stage_id
                UNION ALL
                SELECT c.project_id FROM projects.cohorts c WHERE c.id = curriculum_modules.cohort_id
            )
    )
);

CREATE POLICY "View curriculum lessons" ON projects.curriculum_lessons FOR
SELECT TO public USING (
        EXISTS (SELECT 1 FROM projects.curriculum_modules m WHERE m.id = curriculum_lessons.module_id)
    );

CREATE POLICY "Manage curriculum lessons" ON projects.curriculum_lessons FOR ALL TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.curriculum_modules m
            JOIN projects.projects p ON p.owner_user_id = auth.uid ()
        WHERE
            m.id = curriculum_lessons.module_id
            AND p.id IN (
                SELECT ps.project_id FROM projects.project_stages ps WHERE ps.id = m.project_stage_id
                UNION ALL
                SELECT c.project_id FROM projects.cohorts c WHERE c.id = m.cohort_id
            )
    )
);

-- Progress is the attendee's own; the provider reads it for their cohorts. Written only by
-- projects.complete_lesson.
CREATE POLICY "View lesson progress" ON projects.lesson_progress FOR
SELECT TO public USING (
        lesson_progress.user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM projects.curriculum_lessons l
                JOIN projects.curriculum_modules m ON m.id = l.module_id
                JOIN projects.projects p ON p.owner_user_id = auth.uid ()
            WHERE
                l.id = lesson_progress.lesson_id
                AND p.id IN (
                    SELECT ps.project_id FROM projects.project_stages ps WHERE ps.id = m.project_stage_id
                    UNION ALL
                    SELECT c.project_id FROM projects.cohorts c WHERE c.id = m.cohort_id
                )
        )
    );
-- #endregion

CREATE POLICY "View waitlists" ON projects.waitlists FOR
SELECT TO public USING (
        user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM marketplace.service_blueprints sb
            WHERE
                sb.id = service_blueprint_id
                AND sb.freelancer_profile_id = auth.uid ()
        )
    );

-- No client INSERT or UPDATE (Decision #455): the queue is first in, first out by `queued_at`, so a
-- place is written only by projects.join_waitlist, the invite job and fn_confirm_seat. A buyer may
-- still leave a place that holds no seat.
CREATE POLICY "Leave waitlist" ON projects.waitlists FOR DELETE TO public USING (
    user_id = auth.uid ()
    AND status IN ('waiting'::projects.waitlist_status, 'expired'::projects.waitlist_status)
);

-- --- from 0208_files.sql ---

-- =============================================================================================
-- ⚠️ BEHAVIOUR CHANGE TO A SHIPPED POLICY — READ THIS BEFORE TOUCHING THE FILES POLICIES.
--
-- The SELECT policy below REPLACES `"Authenticated users can view files" USING (true)`, which has
-- been live since 0208. That predicate meant literally what it said: ANY signed-in account could
-- read EVERY row of files.items — every other tenant's filename, MIME type, size, storage path and
-- bucket, across every project, DM and private drive on the platform. It was not a scoping bug in
-- one branch; there was no scoping at all.
--
-- It is now delegated to files.fn_can_read(id) — the SINGLE read predicate the share route also
-- calls, so the two cannot drift (00001160). Consequences that are intended, not oversights:
--   * A cross-tenant `SELECT * FROM files.items` now returns only rows the caller owns, is an
--     active member of the owning entity for, has project access to, or that are `public`.
--   * `link` visibility deliberately does NOT satisfy this predicate. The opaque slug is the
--     credential; honouring `link` here would let any signed-in user enumerate every shared asset.
--     The share route resolves slug -> item through files.fn_resolve_share(slug) instead.
--   * Any existing caller that relied on reading a foreign row will now get zero rows rather than
--     an error. Nothing raises; a leak just stops.
-- =============================================================================================
CREATE POLICY "Users can view permitted files" ON files.items FOR
SELECT TO authenticated USING (files.fn_can_read (id));

-- Public assets are readable without an account (the world-readable tier of files.file_visibility).
CREATE POLICY "Public files are viewable by everyone" ON files.items FOR
SELECT TO anon USING (
    visibility = 'public'::files.file_visibility
    AND deleted_at IS NULL
);

-- Who created the row is not enough: the creator must also belong to the library the row names.
-- Without the second arm any signed-in user could plant a link ("Invoice.pdf" → anywhere) into another
-- team's library, where every member would see it as their own team's file — verified by execution
-- before it was closed. files.fn_owns_library is the write-side twin of fn_can_read's ownership arms.
CREATE POLICY "Users can insert own files" ON files.items FOR
INSERT
    TO authenticated
WITH
    CHECK (
        owner_user_id = auth.uid ()
        AND files.fn_owns_library (owner_type, owner_entity_id)
    );

-- The WITH CHECK arm is EXPLICIT, not corrective. Postgres substitutes an UPDATE policy's `USING`
-- expression for its `WITH CHECK` when none is written, so the shipped USING-only policy DID already
-- constrain the post-image — verified by reconstructing it and attempting exactly the escape:
--   ERROR:  new row violates row-level security policy for table "items"
-- What it stops is therefore real and was never open: donating a row into another tenancy by setting
-- `owner_user_id`, or repointing `bucket_id`/`storage_path` at another tenant's stored object and
-- reading it back through a row that is legitimately yours. Written out because a reader should not
-- have to know the substitution rule to see that the post-image is constrained.
CREATE POLICY "Users can update own files" ON files.items FOR
UPDATE TO authenticated USING (owner_user_id = auth.uid ())
WITH
    CHECK (
        owner_user_id = auth.uid ()
        AND files.fn_owns_library (owner_type, owner_entity_id)
    );

CREATE POLICY "Users can delete own files" ON files.items FOR DELETE TO authenticated USING (owner_user_id = auth.uid ());

-- --- files.folders — the hierarchy (RLS newly ENABLED in 00002001; see the note there) ---

-- Read: the creator, or an active member of the owning entity. Mirrors fn_can_read's ownership
-- arms; folders carry no project-mount case (a mounted connector directory is reached through its
-- connection, and a project's tree is the channel tree, not a folder).
CREATE POLICY "Users can view permitted folders" ON files.folders FOR
SELECT TO authenticated USING (
    owner_user_id = auth.uid ()
    OR visibility = 'public'::files.file_visibility
    OR (owner_type = 'team'::files.owner_kind AND org.is_active_team_member (owner_entity_id))
    OR (owner_type = 'business'::files.owner_kind AND org.is_active_business_member (owner_entity_id))
    OR (owner_type = 'enterprise'::files.owner_kind AND org.is_enterprise_member (owner_entity_id))
);

CREATE POLICY "Users can insert own folders" ON files.folders FOR
INSERT
    TO authenticated
WITH
    CHECK (
        owner_user_id = auth.uid ()
        AND files.fn_owns_library (owner_type, owner_entity_id)
    );

-- Same WITH CHECK discipline as files.items: the post-image must still belong to the caller, so a
-- folder cannot be re-parented INTO another tenant's tree or donated out of this one.
CREATE POLICY "Users can update own folders" ON files.folders FOR
UPDATE TO authenticated USING (owner_user_id = auth.uid ())
WITH
    CHECK (
        owner_user_id = auth.uid ()
        AND files.fn_owns_library (owner_type, owner_entity_id)
    );

CREATE POLICY "Users can delete own folders" ON files.folders FOR DELETE TO authenticated USING (owner_user_id = auth.uid ());

-- --- files.share_links — READ-ONLY, revocable grants ---

-- The creator manages their own links; there is no "any member" arm, because revocation authority
-- must sit with the person who took the decision to publish.
--
-- The WITH CHECK arm asserts TWO independent things, and the second is load-bearing. `created_by =
-- auth.uid()` only proves the row is not being attributed to someone else; on its own it lets any
-- signed-in user INSERT (slug, item_id => an asset they do NOT own, created_by => self) — and
-- because `authenticated` holds a direct INSERT grant on this table (00002500) and
-- files.fn_resolve_share is SECURITY DEFINER and checks only liveness, that forged link would
-- resolve and serve the bytes. It needs a known id, which uuid4 makes unguessable in general, but
-- ids leak legitimately: a member removed from a team, or a user removed from a project, keeps
-- every id they ever saw and could otherwise mint themselves permanent access on the way out.
--
-- The same predicate governs UPDATE, so an existing link cannot be re-pointed at another tenant's
-- asset after the fact.
--
-- Deliberately STRICT: authority is `owner_user_id = auth.uid()`, so an ENTITY-owned (team /
-- business / enterprise) asset cannot currently be shared by a member who is not its owner. That
-- fails CLOSED, which is the correct direction to be wrong in while the entity share-capability
-- question is still open (see the connections owner-axis flag, Decision #59). Widening it is a
-- deliberate decision that belongs with whoever settles that, not a side effect of this pass.
CREATE POLICY "Creators manage their share links" ON files.share_links FOR ALL TO authenticated USING (created_by = auth.uid ())
WITH
    CHECK (
        created_by = auth.uid ()
        AND (
            item_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM files.items i
                WHERE
                    i.id = share_links.item_id
                    AND i.owner_user_id = auth.uid ()
                    AND i.deleted_at IS NULL
            )
        )
        AND (
            folder_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM files.folders f
                WHERE
                    f.id = share_links.folder_id
                    AND f.owner_user_id = auth.uid ()
                    AND f.deleted_at IS NULL
            )
        )
    );

-- ⚠️ DEVIATION FROM THE BRIEF — FLAGGED, NOT SILENTLY RESOLVED. READ BEFORE "FIXING" THIS.
--
-- The brief specified a visitor-facing policy: `anon SELECT ... USING (revoked_at IS NULL AND
-- (expires_at IS NULL OR expires_at > now()))`. Taken literally that is a credential leak, because
-- RLS filters ROWS — it cannot require that the caller already knew the slug. Granting anon SELECT
-- on this table plus that predicate lets any anonymous visitor run
--
--     SELECT slug FROM files.share_links
--
-- through PostgREST and harvest EVERY live share slug on the platform. The slug is the credential;
-- an enumerable credential is not a credential, and revocation would become meaningless.
--
-- Resolved structurally, the way the codebase already handles a secret it must expose an operation
-- on but never the value of (integrations.connection_secrets: RLS on, no policy, definer only;
-- "column safety is structural, not a policy" — Decision #56 §(c)):
--   * NO anon or authenticated table grant, and therefore no enumerable SELECT policy.
--   * A SECURITY DEFINER resolver, files.fn_resolve_share(slug), which REQUIRES the slug as input
--     and carries the exact revoked/expired predicate the brief asked for — so the rule still lives
--     in one place and a forgotten check in one route still cannot resurrect a revoked link.
--
-- The predicate is unchanged. Only the reachability model is: you must present the slug, rather
-- than being handed the list.

-- --- files.item_grants — who else may open a file (Decision #402) ---

-- The file's owner reads every grant on it, and a person reads the grant that names them. A team-,
-- business- or project-wide grant names nobody, so its members learn of it only through the file they
-- can now open; editors read the list through files.get_item_access, which decides they may. NO
-- client write policy anywhere: files.set_item_access is the only writer, because who may grant to
-- which workspace is a rule a row-level check cannot express.
CREATE POLICY "Owners and named people can read file grants" ON files.item_grants FOR
SELECT TO authenticated USING (
        (grantee_kind = 'user'::files.grantee_kind AND grantee_id = auth.uid ())
        OR EXISTS (
            SELECT 1
            FROM files.items i
            WHERE
                i.id = item_grants.item_id
                AND i.owner_user_id = auth.uid ()
        )
    );

-- --- files.download_events — the audit trail ---

-- Read-own only, and NO client INSERT policy anywhere in this file. That absence is the point:
-- "this asset was downloaded" is a server observation, not a claim a browser gets to make (the
-- same discipline as comms.notifications, Decision #57). The schema-wide INSERT grant in 00002500
-- is harmless precisely because RLS is on and no INSERT policy exists.
CREATE POLICY "Actors and owners can read download events" ON files.download_events FOR
SELECT TO authenticated USING (
        actor_user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM files.items i
            WHERE
                i.id = download_events.item_id
                AND i.owner_user_id = auth.uid ()
        )
    );

-- --- files.publication_screenings — the publication gate's verdicts (T&S SN3) ---

-- Read-own for the person who asked to publish, like the download audit, and NO client write policy:
-- a verdict is the safety node's observation, kept by files.record_publication_screening as the
-- service role (00001160). Operators read the queue's evidence, not this table.
CREATE POLICY "Publishers can read their own screenings" ON files.publication_screenings FOR
SELECT TO authenticated USING (actor_user_id = auth.uid ());

-- --- files.storage_usage — the metered rollup ---

-- Read-own so the hub can render "12.4 GB of 25 GB used" without a round trip through a service.
-- No write policy at all: the rollup is maintained exclusively by files.fn_usage_trigger (a
-- SECURITY DEFINER trigger) and by the service role — a client that could write it could write
-- itself unlimited storage.
CREATE POLICY "Owners can read their storage usage" ON files.storage_usage FOR
SELECT TO authenticated USING (
    (owner_type = 'user'::files.owner_kind AND owner_id = auth.uid ())
    OR (owner_type = 'team'::files.owner_kind AND org.is_active_team_member (owner_id))
    OR (owner_type = 'business'::files.owner_kind AND org.is_active_business_member (owner_id))
    OR (owner_type = 'enterprise'::files.owner_kind AND org.is_enterprise_member (owner_id))
);

-- --- from 0303_projects_lifecycle_rls.sql ---

-- A draft is its submitter's until it is sent (Decision #338, ruling P5 (d); audit D10): only the
-- submitter and the active members of the team whose seat on the stage they work under read it
-- (projects.fn_shares_submitter_team). Every other reader (the client, a client-business member,
-- another freelancer on the project) sees only sent rows. Realtime applies this same policy to the
-- publication's change feed (00002600), and "View submission files" reads its parent through it, so a
-- draft's files stay private with it.
CREATE POLICY "View submissions" ON projects.stage_submissions FOR
SELECT TO public USING (
        submitted_by = auth.uid ()
        OR (
            status = 'draft'
            AND projects.fn_shares_submitter_team (project_stage_id, submitted_by)
        )
        OR (
            status <> 'draft'
            AND (
                projects.has_project_access (
                    (
                        SELECT ps.project_id
                        FROM projects.project_stages ps
                        WHERE
                            ps.id = stage_submissions.project_stage_id
                    )
                )
                OR EXISTS (
                    SELECT 1
                    FROM projects.project_stages s
                        JOIN projects.projects p ON p.id = s.project_id
                    WHERE
                        s.id = stage_submissions.project_stage_id
                        AND (
                            p.owner_user_id = auth.uid ()
                            OR (
                                p.client_business_id IS NOT NULL
                                AND org.is_active_business_member (p.client_business_id)
                            )
                        )
                )
            )
        )
    );

CREATE POLICY "View submission files" ON projects.submission_files FOR
SELECT TO public USING (
        EXISTS (
            SELECT 1
            FROM projects.stage_submissions ss
                JOIN projects.project_stages s ON s.id = ss.project_stage_id
                JOIN projects.projects p ON p.id = s.project_id
            WHERE
                ss.id = submission_files.submission_id
                AND (
                    ss.submitted_by = auth.uid ()
                    OR projects.has_project_access (p.id)
                    OR p.owner_user_id = auth.uid ()
                    OR (
                        p.client_business_id IS NOT NULL
                        AND org.is_active_business_member (p.client_business_id)
                    )
                )
        )
    );

-- This table had SELECT and nothing else, so a submission could be read with its files and never
-- created with them: the link row is what turns a deliverable into a deliverable, and without an
-- INSERT path the whole submit flow was reachable only through projects.submit_deliverable's
-- definer context. The write path the API needs is a client one.
--
-- Authority is the PARENT submission's author, not project access. A deliverable is a claim about
-- what one person delivered, so attaching a file to somebody else's submission would let a third
-- party alter the evidence a client reviews and a dispute is settled against.
--
-- Drafts only. Once sent, the file set is the evidence under review: later files ride in through the
-- review door (send_submission_draft / submit_deliverable), which validates each one.
CREATE POLICY "Attach files to own submissions" ON projects.submission_files FOR
INSERT
    TO authenticated
WITH
    CHECK (
        EXISTS (
            SELECT 1
            FROM projects.stage_submissions ss
            WHERE
                ss.id = submission_files.submission_id
                AND ss.submitted_by = auth.uid ()
                AND ss.status = 'draft'
        )
    );

-- Detaching a mistaken attachment is the same authority as making one. It removes only the LINK —
-- the files.items row is untouched and remains in the submitter's library — so this is not the hard
-- deletion root CLAUDE.md §7 forbids.
CREATE POLICY "Detach files from own submissions" ON projects.submission_files FOR DELETE TO authenticated USING (
    EXISTS (
        SELECT 1
        FROM projects.stage_submissions ss
        WHERE
            ss.id = submission_files.submission_id
            AND ss.submitted_by = auth.uid ()
            AND ss.status = 'draft'
    )
);

-- --- from 0307_stage_staffing.sql ---

CREATE POLICY "View seat skills" ON projects.stage_open_seat_skills FOR SELECT TO public USING (
    EXISTS (
        SELECT 1
        FROM projects.stage_open_seats s
        JOIN projects.project_stages ps ON ps.id = s.project_stage_id
        WHERE s.id = stage_open_seat_skills.seat_id
            AND (projects.has_project_access (ps.project_id) OR EXISTS (
                SELECT 1 FROM projects.projects p
                WHERE p.id = ps.project_id AND p.status = 'active'::project_status
            ))
    )
);

CREATE POLICY "View own or owned applications" ON projects.project_applications FOR
SELECT TO public USING (
        applicant_user_id = auth.uid ()
        OR projects.can_manage_project_members (project_id)
    );

CREATE POLICY "View application targets" ON projects.project_application_targets FOR
SELECT TO public USING (
        EXISTS (
            SELECT 1
            FROM projects.project_applications pa
            WHERE
                pa.id = project_application_targets.application_id
                AND (
                    pa.applicant_user_id = auth.uid ()
                    OR projects.can_manage_project_members (pa.project_id)
                )
        )
    );

-- =============================================================================
-- AUDIT LOG, PREFERENCES, REQUIRED SKILLS, INVITATIONS
--
-- These four tables had RLS switched OFF entirely (00002001 never named them)
-- while 00002500 grants `ALL ON ALL TABLES IN SCHEMA projects TO authenticated`.
-- RLS is enabled on all four in 00002001; these are their policies. The
-- consequences that combination carried are recorded there, table by table.
-- =============================================================================

-- --- ticket_history: readable by the project, WRITTEN BY NOBODY ---
--
-- There is deliberately no INSERT, UPDATE or DELETE policy, and that absence is
-- the point rather than an omission. Every row here is written by a
-- SECURITY DEFINER RPC — projects.move_ticket, projects.fn_assign_ticket_core and
-- their siblings — which bypasses RLS entirely, so the table stays fully writable
-- by the paths that are supposed to write it. A client write path could only ever
-- be a forgery route: "this ticket was moved to Done by X" is a server
-- observation, not a claim a browser gets to make, and being able to delete the
-- entry that records what really happened is worse still, because the timeline is
-- read as evidence. Same discipline as comms.notifications (Decision #57) and
-- files.download_events.
--
-- Scoped to the ticket's PROJECT rather than to the actor: a timeline that showed
-- a reader only their own moves would misrepresent the history it is drawn as.
CREATE POLICY "View ticket history" ON projects.ticket_history FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1
            FROM projects.tickets t
            WHERE
                t.id = ticket_history.ticket_id
                AND projects.has_project_access (t.project_id)
        )
    );

-- --- user_preferences: one person's own view state ---
--
-- Starred, archived and last-viewed are per-viewer facts about somebody's own
-- workspace; nothing renders another user's. BOTH arms are written out even though
-- `FOR ALL ... USING (x)` with no WITH CHECK already applies `x` to the post-image
-- too — the arm is explicit, not corrective. What it constrains is real: without a
-- post-image predicate a caller could take their own row and rewrite `user_id` to
-- somebody else's in the same statement, silently starring a project on another
-- account. Spelled out so that is visible without knowing the substitution rule.
CREATE POLICY "Manage own project preferences" ON projects.user_preferences FOR ALL TO authenticated USING (user_id = auth.uid ())
WITH
    CHECK (user_id = auth.uid ());

-- --- view_reads: one person's own lane read marks ---
--
-- Same shape and reasoning as user_preferences: a read mark is a fact about the
-- caller's own attention, never another user's. Writing one also requires access to
-- the engagement, so a mark cannot be planted on a project the caller cannot open.
CREATE POLICY "Manage own lane read marks" ON projects.view_reads FOR ALL TO authenticated USING (user_id = auth.uid ())
WITH
    CHECK (
        user_id = auth.uid ()
        AND projects.has_project_access (project_id)
    );

-- --- project_required_skills: the staffing requirement list ---
--
-- Readable by anyone who can reach the project, because the requirement is part
-- of what a participant is working against. Writable by the OWNER only: the skill
-- list is what proposals are matched and filtered on, so an outside edit changes
-- who the project appears to want.
CREATE POLICY "View required skills" ON projects.project_required_skills FOR
SELECT TO authenticated USING (
        projects.has_project_access (project_id)
    );

CREATE POLICY "Owner manages required skills" ON projects.project_required_skills FOR ALL TO authenticated USING (
    EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE
            p.id = project_required_skills.project_id
            AND p.owner_user_id = auth.uid ()
    )
)
WITH
    CHECK (
        EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_required_skills.project_id
                AND p.owner_user_id = auth.uid ()
        )
    );

-- --- project_invitations: the token IS the access ---
--
-- 🚨 Never a blanket read. This table's own comment calls `token` the capability:
-- whoever holds the value can accept the invitation and be granted the role it
-- names. RLS is row-level, so a policy that admits a row admits its token, and
-- there is no column-level fallback while 00002500 grants the whole table to
-- `authenticated`. A permissive SELECT here is not a disclosure of who was
-- invited, it is a grant of project access to everyone with an account.
--
-- Two readers, and only two: the project's staffing authority
-- (`can_manage_project_members` — the owner, the client business, a delegated
-- admin or manager), who issue the invitations and have to manage them, and the
-- invited identity, resolved by matching
-- `target_email` against the caller's own verified addresses. The invitee is
-- addressed by email precisely because at invite time they may have no account,
-- so the identity join has to go through org.user_emails — which carries its own
-- own-rows-only policy, making the `user_id = auth.uid()` filter belt and braces
-- rather than the only guard. Compared case-insensitively because an email
-- address is, and an invitation that silently fails to match its own recipient is
-- indistinguishable from one that was never sent.
--
-- Direct writes are the owner's alone: issuing, revoking and expiring an
-- invitation are acts of granting or withdrawing access to their project. A
-- delegate reaches the same acts only through the definer doors
-- (`invite_to_project`, `invite_by_email`, `act_on_invitation`), which can
-- refuse what a raw UPDATE could not — rewriting a row's role or token.
CREATE POLICY "View invitations as owner or invitee" ON projects.project_invitations FOR
SELECT TO authenticated USING (
        projects.can_manage_project_members (project_id)
        -- An identity-addressed invitation (a hire from a profile, Decision #108) names its invitee
        -- directly, so the invitee reads their own row with no email join at all — and only their
        -- own: `target_user_id` is a FK the owner wrote, not a value the reader can assert.
        OR target_user_id = auth.uid ()
        OR EXISTS (
            SELECT 1
            FROM org.user_emails ue
            WHERE
                ue.user_id = auth.uid ()
                AND lower(ue.email) = lower(
                    project_invitations.target_email
                )
                -- 🚨 `verified_at` is not optional here, and the reason is the direction of the threat.
                -- Any signed-in caller can add an ARBITRARY address to their OWN account
                -- (org.add_user_email — unverified). Without this arm, ASSERTING the invited address is
                -- enough to become an "invitee" and read `token` — which this table's own comment calls
                -- the capability: whoever holds it can accept and be granted the role it names. That is
                -- project-access escalation, not a disclosure. `verified_at` is trustworthy because
                -- no client role can write it (2026-10-06, 00002010 / 00001050): it is stamped only by
                -- the GoTrue mirror or by redeeming a token mailed to the address.
                --
                -- The own-rows-only policy on `org.user_emails` does not help: it stops you reading
                -- someone else's address, and this attack writes your own.
                AND ue.verified_at IS NOT NULL
        )
    );

-- --- stage_invite_links: the staffing authority reads its stages' links ---
--
-- The token is the capability to ASK to join (redeeming files a request, never a
-- seat), so it is still never a blanket read. No write policy: every write is a
-- definer door in 00001135 §4.
CREATE POLICY "Managers view stage invite links" ON projects.stage_invite_links FOR
SELECT TO authenticated USING (
        projects.can_manage_project_members (project_id)
    );

CREATE POLICY "Owner manages invitations" ON projects.project_invitations FOR ALL TO authenticated USING (
    EXISTS (
        SELECT 1
        FROM projects.projects p
        WHERE
            p.id = project_invitations.project_id
            AND p.owner_user_id = auth.uid ()
    )
)
WITH
    CHECK (
        EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_invitations.project_id
                AND p.owner_user_id = auth.uid ()
        )
        AND inviter_user_id = auth.uid ()
    );

-- =============================================================================
-- REFERENCE ATTACHMENTS — projects.project_attachments
--
-- 00002001 has enabled RLS on this table since it was written, and it has never
-- carried a single policy. That combination is DEFAULT DENY, and default deny on
-- a SELECT is silent: as `authenticated` it returns `200 []`, never an error and
-- never a hint. The reference brief, the brand sheet and the spec a client hangs
-- off their project have therefore been unreadable by everybody including the
-- owner, and the attachments list rendered as an EMPTY LIST rather than as a
-- failure — the one shape nobody investigates, because it is indistinguishable
-- from a project that has no attachments.
--
-- Only the LINK row is governed here. The bytes are a separate question answered
-- by files.fn_can_read(id) on files.items (00001160), which has its own
-- project-bucket arm; admitting a link never admits a file, and the two gates are
-- deliberately not merged.
-- =============================================================================

-- Readable by anyone who can reach the project, not by the owner alone. A
-- reference attachment IS the brief — it is the material a participant works
-- against — so an owner-only read would recreate exactly the hole
-- "Participants can view their projects" was added to close: the engagement
-- somebody is delivering, invisible to them. projects.has_project_access is the
-- predicate the rest of this schema already uses for "is this person involved",
-- so the definition of involvement stays in one place; it is SECURITY DEFINER,
-- so reading projects.projects inside it does not re-enter that table's policies.
CREATE POLICY "View project attachments" ON projects.project_attachments FOR
SELECT TO authenticated USING (
        projects.has_project_access (project_id)
        OR projects.can_review_project (project_id)
    );

-- Writes are the configuring side's alone — projects.can_edit_project_details: review
-- authority (the owner, or an active member of the paying business), or on a seller-owned
-- service its provider, whose brief it is (Decision #427) — and narrower than the read
-- on purpose. These files are the terms the work is judged against; a participant who
-- could attach to the project — rather than submit through projects.stage_submissions,
-- where a deliverable is versioned, reviewed and tied to an escrow release — would be
-- adding to the client's own brief with none of that ledger behind it.
--
-- Split into INSERT and DELETE rather than written as FOR ALL, because there is
-- no UPDATE to grant: every column of this table is part of its primary key, so
-- re-pointing a link is a DELETE and an INSERT, and a FOR ALL policy would
-- advertise an UPDATE path that can never do anything.
CREATE POLICY "Owner attaches project references" ON projects.project_attachments FOR
INSERT
    TO authenticated
WITH
    CHECK (
        projects.can_edit_project_details (project_attachments.project_id)
    );

-- Detaching removes only the LINK. The files.items row is untouched and stays in
-- the owner's library, so this is not the hard deletion root CLAUDE.md §5 forbids
-- — the same reasoning as "Detach files from own submissions" above.
CREATE POLICY "Owner detaches project references" ON projects.project_attachments FOR DELETE TO authenticated USING (
    projects.can_edit_project_details (project_attachments.project_id)
);

-- =============================================================================
-- TICKET ATTACHMENTS — projects.ticket_attachments (Decision #679)
--
-- Read by the ticket's parties: its assignee, its client side, and anyone on the
-- project while the ticket is not suspended in a workload-report window. One
-- predicate, projects.fn_can_read_ticket_files, decides this row AND the file
-- behind it (the ticket arm of files.fn_can_read), so a reader who sees the link
-- can open the file. No public-listing arm: a stranger may read a public listing's
-- tickets but never its files.
--
-- No INSERT, UPDATE or DELETE policy, and no client write grant (00002520): the
-- rows are written by projects.change_ticket_attachments and
-- projects.copy_deliverables_to_source alone, which check the file, the caller's
-- read of it and the ticket's state before they link anything.
-- =============================================================================
CREATE POLICY "Ticket parties view ticket files" ON projects.ticket_attachments FOR
SELECT TO authenticated USING (
        projects.fn_can_read_ticket_files (ticket_id)
    );

-- =============================================================================
-- ENGAGEMENT TERMS — projects.project_terms (Decision #671)
--
-- Which agreement governs the work, and any additional terms the client wrote. Kept off
-- projects.projects because that row is readable by anyone for an active public listing; these
-- policies are the reason the table exists. No `TO public` policy, and no anon grant (00002520).
-- =============================================================================

-- The parties, and the people deciding whether to become one. Anyone involved in the engagement
-- (projects.has_project_access) or with review authority over it, the configuring side, and a person
-- with a pending application: someone applying is agreeing to work under these terms, so they read
-- them before they are accepted. A withdrawn or rejected applicant no longer can.
CREATE POLICY "Parties and applicants view engagement terms" ON projects.project_terms FOR
SELECT TO authenticated USING (
        projects.has_project_access (project_id)
        OR projects.can_review_project (project_id)
        OR projects.can_edit_project_details (project_id)
        OR EXISTS (
            SELECT 1
              FROM projects.project_applications a
             WHERE a.project_id = project_terms.project_id
               AND a.applicant_user_id = auth.uid ()
               AND a.status = 'pending'::projects.application_status
        )
    );

-- Written by the configuring side only, through projects.save_project_terms (an INVOKER upsert, so it
-- needs both arms). No DELETE policy: a project's terms are never removed, only changed.
CREATE POLICY "Owner sets engagement terms" ON projects.project_terms FOR
INSERT
    TO authenticated
WITH
    CHECK (
        projects.can_edit_project_details (project_terms.project_id)
    );

CREATE POLICY "Owner changes engagement terms" ON projects.project_terms FOR
UPDATE TO authenticated USING (
    projects.can_edit_project_details (project_terms.project_id)
)
WITH
    CHECK (
        projects.can_edit_project_details (project_terms.project_id)
    );

-- --- project_required_skills: the public half ---
--
-- A PUBLIC, ACTIVE project advertises the skills it is recruiting for — that list is the whole point
-- of publishing it. The participant policy above answers "may I see the project I work on"; this one
-- answers "may a visitor see what an open project is asking for", with the same predicate every other
-- public project table uses, so a draft's requirements stay as private as the draft.
CREATE POLICY "Public projects advertise their required skills" ON projects.project_required_skills FOR
SELECT TO anon, authenticated USING (
        EXISTS (
            SELECT 1
            FROM projects.projects p
            WHERE
                p.id = project_required_skills.project_id
                AND p.status = 'active'::project_status
                AND p.visibility = 'public'::visibility
        )
    );

-- --- service_instantiations: the buyer reads their own requests ---
--
-- The idempotency key and the intake answers are the buyer's. No write policy: the only writer is
-- the definer `marketplace.instantiate_service_blueprint` (00001175), and the row is never edited.
CREATE POLICY "Owners view their service instantiations" ON projects.service_instantiations FOR
SELECT TO authenticated USING (owner_user_id = auth.uid ());

-- The seller owns the engagement the request made (Decision #427), and the intake answers are their
-- brief: the project's owner reads them too (closes #209 flag (c)).
CREATE POLICY "Engagement owners view their service requests" ON projects.service_instantiations FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1 FROM projects.projects p
            WHERE p.id = service_instantiations.project_id AND p.owner_user_id = auth.uid ()
        )
    );

-- The signed transfer records (LEGAL LG4, Decision #643): an issued record is read by its parties,
-- the person paid or paying, or a member of the paid team or the paying business who holds
-- `manage_projects`, and never by a 13–17 account (projects.fn_ip_deed_reader). A request still being
-- issued, or a withdrawn one, is read by nobody. No write policy.
CREATE POLICY "Parties read their issued transfer records" ON projects.ip_transfer_deeds FOR
SELECT TO authenticated USING (
        state = 'issued'
        AND projects.fn_ip_deed_reader (assignor_user_id, assignor_team_id, assignee_user_id, assignee_business_id)
    );

