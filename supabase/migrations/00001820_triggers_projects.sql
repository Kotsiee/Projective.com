-- ============================================================================
-- 00001820 triggers projects
-- Consolidated verbatim from: 0121_kanban_sync.sql, 0311_e7_private_channels_pii_handover.sql, 20260724113000_entitlements_allowances_enforcement.sql
-- ============================================================================

CREATE TRIGGER trg_ticket_review_submission
    AFTER UPDATE OF status ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_review_submission();

-- The review clock (PM-GH1, Decision #599): a submission entering review arms its auto-approve
-- reminders, and one leaving review cancels them (projects.tg_submission_review_clock, 00001150).
CREATE TRIGGER trg_submission_review_clock
    AFTER INSERT OR UPDATE OF status ON projects.stage_submissions
    FOR EACH ROW
    EXECUTE FUNCTION projects.tg_submission_review_clock();

-- Every submission is numbered when it is inserted, drafts included (PM-WP9, Decision #338 ruling P7):
-- projects.fn_assign_submission_number (00001150) takes the stage's numbering lock and assigns MAX + 1.
CREATE TRIGGER trg_assign_submission_number
    BEFORE INSERT ON projects.stage_submissions
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_assign_submission_number();

CREATE TRIGGER trg_project_handover_on_complete
    BEFORE UPDATE OF status ON projects.projects
    FOR EACH ROW
    WHEN (NEW.status = 'completed'::project_status)
    EXECUTE FUNCTION projects.tg_project_handover_on_complete();

CREATE TRIGGER trg_project_shape_lock
    BEFORE UPDATE OF format, structure_variation ON projects.projects
    FOR EACH ROW
    WHEN (OLD.format IS DISTINCT FROM NEW.format
        OR OLD.structure_variation IS DISTINCT FROM NEW.structure_variation)
    EXECUTE FUNCTION projects.fn_project_shape_lock();

CREATE TRIGGER trg_project_price_lock
    BEFORE UPDATE OF budget_amount_cents ON projects.projects
    FOR EACH ROW
    WHEN (OLD.budget_amount_cents IS DISTINCT FROM NEW.budget_amount_cents)
    EXECUTE FUNCTION projects.fn_project_price_lock();

CREATE TRIGGER trg_guard_project_ownership
    BEFORE UPDATE OF owner_user_id, client_business_id ON projects.projects
    FOR EACH ROW
    WHEN (OLD.owner_user_id IS DISTINCT FROM NEW.owner_user_id
        OR OLD.client_business_id IS DISTINCT FROM NEW.client_business_id)
    EXECUTE FUNCTION projects.fn_guard_project_ownership();

CREATE TRIGGER trg_meter_application_allowance
    AFTER INSERT ON projects.project_applications
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_meter_application_allowance ();

CREATE TRIGGER trg_refund_withdrawn_application
    AFTER UPDATE OF status ON projects.project_applications
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_refund_withdrawn_application ();

CREATE TRIGGER trg_check_public_project_footprint
    BEFORE INSERT OR UPDATE OF status, visibility ON projects.projects
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_check_public_project_footprint ();

CREATE TRIGGER trg_projects_touch_updated_at
    BEFORE UPDATE ON projects.projects
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_touch_updated_at ();

-- A linked project's ticket pointer goes with its pipeline pointer (Decision #678;
-- projects.fn_projects_provenance, 00001100), so the source FK's SET NULL never trips
-- ck_projects_source_ticket_project.
CREATE TRIGGER trg_projects_provenance
    BEFORE UPDATE OF source_project_id ON projects.projects
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_projects_provenance ();

-- #region Personal projects and under-18 accounts (Decision #192)
CREATE TRIGGER trg_projects_personal_guard
    BEFORE INSERT OR UPDATE ON projects.projects
    FOR EACH ROW EXECUTE FUNCTION projects.trg_projects_personal_guard();

CREATE TRIGGER trg_stages_personal_money_guard
    BEFORE INSERT OR UPDATE ON projects.project_stages
    FOR EACH ROW EXECUTE FUNCTION projects.trg_stages_personal_money_guard();

CREATE TRIGGER trg_tickets_personal_guard
    BEFORE INSERT OR UPDATE ON projects.tickets
    FOR EACH ROW EXECUTE FUNCTION projects.trg_tickets_personal_guard();

-- A personal stage (Decision #779) settles once its last open ticket leaves it or closes on it. A
-- WHEN rather than UPDATE OF, so a status a BEFORE trigger wrote still counts.
CREATE TRIGGER trg_ticket_settles_personal_stage
    AFTER UPDATE ON projects.tickets
    FOR EACH ROW
    WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.current_stage_id IS DISTINCT FROM NEW.current_stage_id)
    EXECUTE FUNCTION projects.trg_ticket_settles_personal_stage();

CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.project_participants
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.stage_assignments
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.stage_open_seats
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.stage_staffing_roles
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.stage_budget_rules
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.maintenance_contracts
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.stage_invite_links
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.project_applications
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.project_invitations
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();
-- A buyer's seats that were given away follow the buyer's own seat (Decision #522).
CREATE TRIGGER trg_cohort_sponsored_seats
    AFTER UPDATE OF status ON projects.cohort_memberships
    FOR EACH ROW EXECUTE FUNCTION projects.tg_cohort_sponsored_seats();
-- A paid call follows its sitting: completed, cancelled or moved (projects.trg_call_follows_sitting,
-- Decision #343, ruling C1).
CREATE TRIGGER trg_call_follows_sitting
    AFTER UPDATE OF status, start_time, end_time ON projects.session_events
    FOR EACH ROW EXECUTE FUNCTION projects.trg_call_follows_sitting();
-- A group cohort's sitting mirrors are seated with its seat-holders (projects.fn_sync_sitting_mirrors).
CREATE TRIGGER trg_cohort_seat_mirrors
    AFTER INSERT OR UPDATE OF status, seats, user_id ON projects.cohort_memberships
    FOR EACH ROW EXECUTE FUNCTION projects.tg_cohort_seat_mirrors();

CREATE TRIGGER trg_personal_project_closed BEFORE INSERT ON projects.cohorts
    FOR EACH ROW EXECUTE FUNCTION projects.trg_personal_project_closed();

CREATE TRIGGER trg_project_joiner_adult BEFORE INSERT OR UPDATE OF target_user_id ON projects.project_invitations
    FOR EACH ROW EXECUTE FUNCTION projects.trg_project_joiner_adult('target_user_id');
CREATE TRIGGER trg_project_joiner_adult BEFORE INSERT ON projects.project_applications
    FOR EACH ROW EXECUTE FUNCTION projects.trg_project_joiner_adult('applicant_user_id');
CREATE TRIGGER trg_project_joiner_adult BEFORE INSERT ON projects.project_participants
    FOR EACH ROW EXECUTE FUNCTION projects.trg_project_joiner_adult('profile_id');
CREATE TRIGGER trg_project_joiner_adult BEFORE INSERT ON projects.stage_assignments
    FOR EACH ROW EXECUTE FUNCTION projects.trg_project_joiner_adult('freelancer_profile_id');
-- #endregion

-- An invitation's note and answers are masked as the protected surfaces are on every write path, not
-- only through invite_to_project (00001135, SEC L6; PRD-D21).
CREATE TRIGGER trg_project_invitations_mask_message
    BEFORE INSERT OR UPDATE OF message, answers ON projects.project_invitations
    FOR EACH ROW
    EXECUTE FUNCTION projects.tg_mask_invitation_message();

-- A stage's private rooms open in the transaction that makes them due (PROJECTS CH2): a team seat
-- going live, a stage added, a project re-pointed at a business client (comms.open_private_rooms).
CREATE TRIGGER trg_stage_assignments_open_rooms
    AFTER INSERT OR UPDATE OF status ON projects.stage_assignments
    FOR EACH ROW
    WHEN (NEW.assignee_type = 'team' AND NEW.status IN ('assigned', 'accepted'))
    EXECUTE FUNCTION comms.trg_open_private_rooms();

CREATE TRIGGER trg_project_stages_open_rooms
    AFTER INSERT ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION comms.trg_open_private_rooms();

CREATE TRIGGER trg_projects_open_business_rooms
    AFTER UPDATE OF client_business_id ON projects.projects
    FOR EACH ROW
    WHEN (NEW.client_business_id IS NOT NULL AND NEW.client_business_id IS DISTINCT FROM OLD.client_business_id)
    EXECUTE FUNCTION comms.trg_open_private_rooms();

-- The signed transfer record (LEGAL LG4, Decision #643): a request changes only while it is
-- `requested`, an issued or withdrawn record never changes, and nothing is deleted or truncated
-- (projects.trg_ip_transfer_deeds_guard, 00001180).
CREATE TRIGGER trg_ip_transfer_deeds_guard
    BEFORE UPDATE OR DELETE ON projects.ip_transfer_deeds
    FOR EACH ROW
    EXECUTE FUNCTION projects.trg_ip_transfer_deeds_guard();

CREATE TRIGGER trg_ip_transfer_deeds_no_truncate
    BEFORE TRUNCATE ON projects.ip_transfer_deeds
    FOR EACH STATEMENT
    EXECUTE FUNCTION projects.trg_ip_transfer_deeds_guard();

-- #region [protected-surfaces] A submission, a revision request and a sitting, masked inside the phase (T&S P2c; Decision #742)
-- What one side writes for the other to read while the project is protected is masked as its stage
-- rooms' messages are, and queued for Tier 3: a submission's title, notes, description and review
-- feedback, and a revision request's reason (comms.tg_mask_protected_surface, 00001300). Named to fire
-- after trg_assign_submission_number.
CREATE TRIGGER trg_submission_mask_protected
    BEFORE INSERT OR UPDATE OF title, notes, description, feedback ON projects.stage_submissions
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

CREATE TRIGGER trg_revision_request_mask_protected
    BEFORE INSERT OR UPDATE OF reason ON projects.stage_revision_requests
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

-- A file on a submission of a protected project joins Tier 3's queue for its name
-- (comms.tg_enqueue_tier3_file).
CREATE TRIGGER trg_submission_files_enqueue_tier3
    AFTER INSERT ON projects.submission_files
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_enqueue_tier3_file();

-- A cohort sitting's title, which its seat-holders read and its calendar entry mirrors (the entry is
-- masked and queued by trg_event_mask_protected, 00001860).
CREATE TRIGGER trg_session_event_mask_protected
    BEFORE INSERT OR UPDATE OF title ON projects.session_events
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

-- What the engagement around the board carries (PRD-D21), masked by the same scope and not queued: a
-- status change's reason, the terms' addendum, a service's brief and intake answers (the buyer's,
-- which the seller reads), an applicant's cover note on every path (projects.apply_to_seat stores it
-- as written), and a sale request's words, which the project's two sides write each other.
CREATE TRIGGER trg_status_history_mask_protected
    BEFORE INSERT OR UPDATE OF reason ON projects.project_status_history
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

CREATE TRIGGER trg_project_terms_mask_protected
    BEFORE INSERT OR UPDATE OF contract_addendum ON projects.project_terms
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

-- The custom-terms acknowledgment is the caller's own, made now (Decision #778;
-- projects.tg_project_terms_acknowledgment_guard, 00001130).
CREATE TRIGGER trg_project_terms_acknowledgment_guard
    BEFORE INSERT OR UPDATE OF contract_document_id, contract_acknowledged_at, contract_acknowledged_by
    ON projects.project_terms
    FOR EACH ROW
    EXECUTE FUNCTION projects.tg_project_terms_acknowledgment_guard();

CREATE TRIGGER trg_service_instantiation_mask_protected
    BEFORE INSERT OR UPDATE OF brief, intake_answers ON projects.service_instantiations
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

CREATE TRIGGER trg_application_mask_protected
    BEFORE INSERT OR UPDATE OF message ON projects.project_applications
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

CREATE TRIGGER trg_sale_request_mask_protected
    BEFORE INSERT OR UPDATE OF title, note, scope_note, decision_note ON catalogue.sale_requests
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();
-- #endregion
