-- Indexes: projects (from 0007, 0119, 0120, 0307)

CREATE INDEX IF NOT EXISTS idx_project_stages_project ON projects.project_stages (project_id);
CREATE INDEX IF NOT EXISTS idx_tickets_project ON projects.tickets (project_id);
CREATE INDEX IF NOT EXISTS idx_tickets_stage ON projects.tickets (current_stage_id);
CREATE INDEX IF NOT EXISTS idx_tickets_assignee ON projects.tickets (current_assignee_id);
CREATE INDEX IF NOT EXISTS idx_tickets_stage_sort ON projects.tickets (current_stage_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_tickets_stage_recent ON projects.tickets (current_stage_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ticket_history_ticket ON projects.ticket_history (ticket_id);
CREATE INDEX IF NOT EXISTS idx_ticket_history_timeline ON projects.ticket_history (ticket_id, created_at DESC);
CREATE INDEX idx_workload_reports_ticket ON projects.ticket_workload_reports (ticket_id);
CREATE INDEX idx_workload_reports_sweep ON projects.ticket_workload_reports (status, hidden_until);
-- One open workload report per ticket (DL §3 W10; PM-WP5a): projects.file_workload_report says so
-- first (55000), and this refuses a second open row on any path (23505).
CREATE UNIQUE INDEX uq_workload_reports_open ON projects.ticket_workload_reports (ticket_id)
    WHERE status = 'open'::projects.workload_report_status;

CREATE INDEX IF NOT EXISTS idx_project_status_history_project
    ON projects.project_status_history (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stage_submissions_stage   ON projects.stage_submissions (project_stage_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stage_submissions_ticket  ON projects.stage_submissions (ticket_id, created_at DESC);

-- The board's own two access shapes. Every column of a project's Kanban is a
-- (project_id, status) narrow, and the backlog lane is additionally ordered by
-- hand, so it reads (project_id, sort_order). The existing ticket indexes are all
-- led by current_stage_id or current_assignee_id, which serve a stage's tickets
-- and a person's tickets — neither answers "this project's board", the query the
-- board issues on every open. Both are partial: the board, the overview and the timeline read only live
-- tickets (`archived_at IS NULL`, PM-WP4b), and an archived ticket is never on a column again.
CREATE INDEX IF NOT EXISTS idx_tickets_project_status ON projects.tickets (project_id, status)
    WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_project_sort ON projects.tickets (project_id, sort_order)
    WHERE archived_at IS NULL;

-- The submission → files fan-out. Every submission render joins here, and without
-- it the join is a sequential scan of every attachment link on the platform.
-- (projects.stage_submissions is already covered for this by
-- idx_stage_submissions_stage, whose leading column is project_stage_id.)
CREATE INDEX IF NOT EXISTS idx_submission_files_submission ON projects.submission_files (submission_id);

-- Ticket attachments (Decision #679). The primary key (ticket_id, file_id) serves the board's per-ticket
-- read; files.fn_can_read asks the reverse for every file it judges ("is this file on a ticket the
-- caller is a party to?"), and a copy-back finds its rows by submission.
CREATE INDEX IF NOT EXISTS idx_ticket_attachments_file ON projects.ticket_attachments (file_id);
CREATE INDEX IF NOT EXISTS idx_ticket_attachments_submission ON projects.ticket_attachments (source_submission_id)
    WHERE source_submission_id IS NOT NULL;
-- The carried arm of files.fn_can_read looks a file up among the projects it was carried into; the
-- primary key leads with project_id.
CREATE INDEX IF NOT EXISTS idx_project_attachments_carried ON projects.project_attachments (attachment_id)
    WHERE carried_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stage_open_seat_skills_seat ON projects.stage_open_seat_skills (seat_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_assignment_active_assignee
    ON projects.stage_assignments (
        project_stage_id,
        assignee_type,
        COALESCE(freelancer_profile_id, team_id)
    )
    WHERE status NOT IN ('released', 'cancelled', 'declined', 'completed');


-- Service instantiation + the 30-day draft sweep.
--
-- The sweep scans for `(status = 'draft', source_blueprint_id NOT NULL, last_activity_at < cutoff)`
-- daily, and the app resolves "does this buyer already have a draft for this listing?" on every
-- listing-page render — which is the hot one, since it decides whether the primary CTA reads "Add to
-- projects" or "Open project".
--
-- PARTIAL on `source_blueprint_id IS NOT NULL`: a project created from scratch is never in either
-- query's scope, and the overwhelming majority of rows will be exactly that.
CREATE INDEX IF NOT EXISTS idx_projects_source_blueprint
    ON projects.projects (source_blueprint_id, owner_user_id, status)
    WHERE source_blueprint_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_projects_stale_drafts
    ON projects.projects (last_activity_at)
    WHERE status = 'draft' AND source_blueprint_id IS NOT NULL;

-- Linked projects (Decision #678): "which projects were spun off this pipeline / this ticket?" — the
-- board's card line and the ticket's Linked projects section read by the ticket, the FK's SET NULL
-- by either. PARTIAL: almost every project is linked to nothing.
CREATE INDEX IF NOT EXISTS idx_projects_source_project
    ON projects.projects (source_project_id)
    WHERE source_project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_projects_source_ticket
    ON projects.projects (source_ticket_id)
    WHERE source_ticket_id IS NOT NULL;

-- Identity-addressed invitations (Decision #108).
--
-- The invitee's own SELECT policy arm is `target_user_id = auth.uid()`, and "what am I invited to"
-- is a read every signed-in seller's inbox will make; PARTIAL on the column being set, because the
-- email-addressed rows are never in that query's scope.
CREATE INDEX IF NOT EXISTS idx_project_invitations_target_user
    ON projects.project_invitations (target_user_id, status)
    WHERE target_user_id IS NOT NULL;

-- One OPEN invitation per (project, stage, person). A hire from a profile writes one row per
-- selected stage, and a double-press or a retry must not stack a second pending offer for the same
-- seat under the first. NULLS NOT DISTINCT so two whole-project invitations (`project_stage_id`
-- NULL) collide too — without it Postgres would treat every NULL stage as unique and the guard would
-- hold for exactly the rows a task-priced engagement never writes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_invitations_open_seat
    ON projects.project_invitations (project_id, project_stage_id, target_user_id)
    NULLS NOT DISTINCT
    WHERE status = 'pending' AND target_user_id IS NOT NULL;

-- The email-addressed twin (`projects.invite_by_email`): one OPEN invitation per (project, stage,
-- address), compared case-insensitively because the RPC lowercases what it stores and an older row
-- may not have been. NULLS NOT DISTINCT for the whole-project row, for the reason given above.
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_invitations_open_email
    ON projects.project_invitations (project_id, project_stage_id, lower(target_email))
    NULLS NOT DISTINCT
    WHERE status = 'pending' AND target_email IS NOT NULL;

-- One ACTIVE invite link per stage (Decision #145): a reset revokes the old row in the same
-- transaction that mints the new one, and a concurrent first open loses the race here and re-reads.
CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_invite_links_active
    ON projects.stage_invite_links (project_stage_id)
    WHERE status = 'active';

-- "Which requests did this link bring in?" — partial, because almost every application has none.
CREATE INDEX IF NOT EXISTS idx_project_applications_invite_link
    ON projects.project_applications (invite_link_id)
    WHERE invite_link_id IS NOT NULL;

-- #region Sessions & cohorts (Decision #171)
CREATE INDEX IF NOT EXISTS idx_cohorts_project ON projects.cohorts (project_id);
CREATE INDEX IF NOT EXISTS idx_cohorts_stage ON projects.cohorts (project_stage_id);
-- One generated chain per listing engagement and session-1 start (SC11): the rolling generator's guard.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cohorts_chain_start ON projects.cohorts (project_stage_id, chain_start)
    WHERE chain_start IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cohort_memberships_user ON projects.cohort_memberships (user_id);
-- The seats a buyer gave away through their seat link (Decision #522).
CREATE INDEX IF NOT EXISTS idx_cohort_memberships_sponsor
    ON projects.cohort_memberships (sponsor_membership_id) WHERE sponsor_membership_id IS NOT NULL;
-- One open seat link per membership.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cohort_seat_invites_open
    ON projects.cohort_seat_invites (membership_id) WHERE status = 'open';

-- A seat link's mail (MK-61, Decision #752): the 14-day rule asks for one (cohort, address), the cap for
-- one link's count, and the sender's claim for what is still to go.
CREATE INDEX IF NOT EXISTS idx_cohort_seat_mail_address
    ON projects.cohort_seat_mail (cohort_id, email_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_cohort_seat_mail_invite
    ON projects.cohort_seat_mail (invite_id);
CREATE INDEX IF NOT EXISTS idx_cohort_seat_mail_due
    ON projects.cohort_seat_mail (created_at) WHERE channel = 'email' AND sent_at IS NULL AND failed_at IS NULL;
-- One live reservation per buyer per cohort: reserve_seat renews it instead of stacking a second, and
-- this is what makes that a rule rather than a habit.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cohort_seat_holds_live
    ON projects.cohort_seat_holds (cohort_id, user_id)
    WHERE status = 'held';
CREATE INDEX IF NOT EXISTS idx_session_events_cohort_start ON projects.session_events (cohort_id, start_time);
-- The sweep's "ended sittings" scan and the join-window reads.
CREATE INDEX IF NOT EXISTS idx_session_events_scheduled_end
    ON projects.session_events (end_time)
    WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_curriculum_modules_stage
    ON projects.curriculum_modules (project_stage_id, position) WHERE project_stage_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_curriculum_modules_cohort
    ON projects.curriculum_modules (cohort_id, position) WHERE cohort_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_curriculum_lessons_module ON projects.curriculum_lessons (module_id, position);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user ON projects.lesson_progress (user_id);
-- The waitlist queue in order (the invite job, the queue fence, a buyer's position), and the invites
-- the job checks for a lapsed hold (Decision #455).
CREATE INDEX IF NOT EXISTS idx_waitlists_queue
    ON projects.waitlists (service_blueprint_id, queued_at, id)
    WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_waitlists_invited
    ON projects.waitlists (invite_expires_at)
    WHERE status = 'invited';
-- #endregion

-- The request behind each instantiated draft: the blueprint FK is ON DELETE SET NULL, so a
-- blueprint delete scans this column. Partial — a request whose listing is gone has nothing to find.
CREATE INDEX IF NOT EXISTS idx_service_instantiations_blueprint
    ON projects.service_instantiations (blueprint_id)
    WHERE blueprint_id IS NOT NULL;

-- The client pipeline's "revision requested" reason (Decision #217): the open rounds on a stage.
CREATE INDEX IF NOT EXISTS idx_stage_revision_requests_open
    ON projects.stage_revision_requests (project_stage_id)
    WHERE status = 'open';

-- A business's projects — the console detail, the archive blockers and the bench all read by it.
CREATE INDEX IF NOT EXISTS idx_projects_client_business
    ON projects.projects (client_business_id)
    WHERE client_business_id IS NOT NULL;

-- The buyer of a seller-owned service (Decision #427): their project list, every client-side policy
-- arm, and "does this buyer already have a draft of this listing?" on each listing render.
CREATE INDEX IF NOT EXISTS idx_projects_client_user
    ON projects.projects (client_user_id, source_blueprint_id, status)
    WHERE client_user_id IS NOT NULL;

-- Every assignment of a stage, whatever its status (uq_stage_assignment_active_assignee covers
-- only the live ones); the bench reads completed seats too.
CREATE INDEX IF NOT EXISTS idx_stage_assignments_stage
    ON projects.stage_assignments (project_stage_id);

-- A Fair Exit's contest windows (PM-WP4a, Decision #594): the 15-minute sweep reads the open ones by
-- when they close; the claim, funding and escrow-sync guards and the ticket's reader ask "does this
-- ticket hold a live window?"; a ruling finds its window by its dispute.
CREATE INDEX IF NOT EXISTS idx_fair_exit_windows_open
    ON projects.fair_exit_windows (ends_at)
    WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_fair_exit_windows_ticket
    ON projects.fair_exit_windows (ticket_id)
    WHERE status <> 'settled';
CREATE INDEX IF NOT EXISTS idx_fair_exit_windows_dispute
    ON projects.fair_exit_windows (dispute_id)
    WHERE dispute_id IS NOT NULL;

-- The signed transfer records (LEGAL LG4): the issue job claims open requests oldest first, and each
-- party's list reads its issued records newest first.
CREATE INDEX IF NOT EXISTS idx_ip_transfer_deeds_requested
    ON projects.ip_transfer_deeds (requested_at)
    WHERE state = 'requested';
CREATE INDEX IF NOT EXISTS idx_ip_transfer_deeds_assignor_user
    ON projects.ip_transfer_deeds (assignor_user_id, issued_at DESC)
    WHERE state = 'issued' AND assignor_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ip_transfer_deeds_assignor_team
    ON projects.ip_transfer_deeds (assignor_team_id, issued_at DESC)
    WHERE state = 'issued' AND assignor_team_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ip_transfer_deeds_assignee_user
    ON projects.ip_transfer_deeds (assignee_user_id, issued_at DESC)
    WHERE state = 'issued' AND assignee_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ip_transfer_deeds_assignee_business
    ON projects.ip_transfer_deeds (assignee_business_id, issued_at DESC)
    WHERE state = 'issued' AND assignee_business_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ip_transfer_deeds_project
    ON projects.ip_transfer_deeds (project_id);

-- Audit packs (LEGAL LG5): one open per requester and project; the requester's list newest first; the
-- job claims open packs oldest first and expires ready ones by their date.
CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_packs_one_open
    ON projects.audit_packs (requested_by, project_id)
    WHERE status IN ('pending', 'building');
CREATE INDEX IF NOT EXISTS idx_audit_packs_requester
    ON projects.audit_packs (requested_by, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_packs_open
    ON projects.audit_packs (requested_at)
    WHERE status IN ('pending', 'building');
CREATE INDEX IF NOT EXISTS idx_audit_packs_expiry
    ON projects.audit_packs (expires_at)
    WHERE status = 'ready';
CREATE INDEX IF NOT EXISTS idx_audit_packs_project
    ON projects.audit_packs (project_id);
