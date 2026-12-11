-- Projects: ticket, stage, and workload-report triggers.
-- Trigger functions live in 00001110/00001130/00001140; tables in 00000015.

CREATE OR REPLACE TRIGGER trg_enforce_ticket_due_date
    BEFORE INSERT OR UPDATE OF due_date, required_stages ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_enforce_ticket_due_date();

CREATE OR REPLACE TRIGGER trg_ticket_touch_updated_at
    BEFORE UPDATE ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_touch_updated_at();

CREATE OR REPLACE TRIGGER trg_enforce_ticket_checkout_desc
    BEFORE UPDATE ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_enforce_ticket_checkout_desc();

CREATE OR REPLACE TRIGGER trg_ticket_ordering_guard
    BEFORE UPDATE OF sort_order ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_ordering_guard();

CREATE OR REPLACE TRIGGER trg_ticket_immutability_guard
    BEFORE INSERT OR UPDATE ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_immutability_guard();

-- Named to sort before trg_ticket_claim_before / trg_ticket_delete_protocol, so the authority check
-- sees the caller's own NEW.status and refuses before any escrow trigger runs.
CREATE OR REPLACE TRIGGER trg_ticket_authority_guard
    BEFORE UPDATE OF status OR DELETE ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_settlement_guard();

-- No ticket is born in work (FCA N6): the INSERT twin of trg_ticket_escrow_sync's entry gate. Named to
-- sort after trg_ticket_immutability_guard, so a client statement naming an assignee is still refused
-- there first (42501).
CREATE OR REPLACE TRIGGER trg_ticket_insert_work_gate
    BEFORE INSERT ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_insert_work_gate();

-- A ticket's title, description, checklist and due-date note are masked while its project is
-- protected, and queued for Tier 3 (T&S P2c; Decision #742; comms.tg_mask_protected_surface,
-- 00001300). Named to sort after trg_ticket_immutability_guard, so a locked ticket is refused first.
CREATE OR REPLACE TRIGGER trg_ticket_mask_protected
    BEFORE INSERT OR UPDATE OF title, description, text_description, tasks, due_date_proposed_note
    ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

CREATE OR REPLACE TRIGGER trg_ticket_claim_before
    BEFORE UPDATE OF current_assignee_id, status ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_claim_before();

CREATE OR REPLACE TRIGGER trg_ticket_escrow_sync
    AFTER UPDATE OF current_assignee_id, status ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_escrow_sync();

-- Prepaid later stages (Decision #430): held on arrival, refunded when the ticket ends or drops the
-- stage. Named to fire after trg_ticket_escrow_sync, so a completion's release runs first.
CREATE OR REPLACE TRIGGER trg_ticket_prepay_sync
    AFTER UPDATE OF current_stage_id, required_stages, status ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_prepay_sync();

CREATE OR REPLACE TRIGGER trg_ticket_delete_protocol
    BEFORE DELETE ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_delete_protocol();

CREATE OR REPLACE TRIGGER trg_stage_reorder_lock
    BEFORE UPDATE OF sort_order ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_stage_reorder_lock();

CREATE OR REPLACE TRIGGER trg_stage_price_lock
    BEFORE UPDATE OF unit_price_cents ON projects.project_stages
    FOR EACH ROW
    WHEN (OLD.unit_price_cents IS DISTINCT FROM NEW.unit_price_cents)
    EXECUTE FUNCTION projects.fn_stage_price_lock();

-- A stage's stored status is written only by the money doors (PM-S3); its display status derives from
-- its work (projects.fn_stage_display_status). Function in 00001130.
CREATE OR REPLACE TRIGGER trg_guard_stage_status
    BEFORE INSERT OR UPDATE OF status ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_guard_stage_status();

CREATE OR REPLACE TRIGGER trg_stage_delete_cascade
    BEFORE DELETE ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_stage_delete_cascade();

CREATE OR REPLACE TRIGGER trg_enforce_structure_variation_tickets
    BEFORE INSERT ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_enforce_structure_variation();

CREATE OR REPLACE TRIGGER trg_enforce_structure_variation_stages
    BEFORE INSERT ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_enforce_structure_variation();

-- The same caps when the shape itself changes (DL S6), judged at commit so a setup save may switch the
-- shape and retire the extra stages in one transaction. A constraint trigger is never OR REPLACEd, so
-- it is dropped first to keep this file re-runnable.
DROP TRIGGER IF EXISTS trg_enforce_structure_variation_switch ON projects.projects;
CREATE CONSTRAINT TRIGGER trg_enforce_structure_variation_switch
    AFTER UPDATE OF structure_variation ON projects.projects
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (OLD.structure_variation IS DISTINCT FROM NEW.structure_variation)
    EXECUTE FUNCTION projects.fn_enforce_structure_variation_switch();

-- A taken seat is never un-taken, so the shape and price locks that read it cannot be lifted (X8).
CREATE OR REPLACE TRIGGER trg_stage_assignment_lock_guard
    BEFORE UPDATE OR DELETE ON projects.stage_assignments
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_stage_assignment_lock_guard();

CREATE OR REPLACE TRIGGER trg_stage_revision_terms
    BEFORE INSERT OR UPDATE OF file_revisions_allowed, extra_revision_price_cents ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_stage_revision_terms();

CREATE OR REPLACE TRIGGER trg_stage_intensity_terms
    BEFORE INSERT OR UPDATE OF default_intensity, intensity_locked, low_price_cents, high_price_cents
    ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_stage_intensity_terms();

-- A settled ticket marks its providers for the Standing sweep (Decision #609): no money door runs Standing
-- math (#489), and the org-refresh-standing job refreshes them within 15 minutes. A plain AFTER UPDATE
-- with a WHEN, since a removal's status move is a BEFORE trigger's write. Function in 00001030.
CREATE OR REPLACE TRIGGER trg_ticket_mark_standing
    AFTER UPDATE ON projects.tickets
    FOR EACH ROW
    WHEN (NEW.status IS DISTINCT FROM OLD.status
        OR NEW.current_assignee_id IS DISTINCT FROM OLD.current_assignee_id
        OR NEW.archived_at IS DISTINCT FROM OLD.archived_at)
    EXECUTE FUNCTION org.fn_mark_ticket_standing();

-- A completed stage marks its seat holders, whose stage count and CREATE mastery move with it (Decision
-- #609). Function in 00001030.
CREATE OR REPLACE TRIGGER trg_stage_mark_standing
    AFTER UPDATE ON projects.project_stages
    FOR EACH ROW
    WHEN (OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL)
    EXECUTE FUNCTION org.fn_mark_stage_standing();

CREATE OR REPLACE TRIGGER trg_open_workload_report
    AFTER INSERT ON projects.ticket_workload_reports
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_open_workload_report();

-- A workload report's reason, which the ticket's other side reads, masked by its project's scope
-- (PRD-D21; comms.tg_mask_protected_surface, 00001300).
CREATE OR REPLACE TRIGGER trg_workload_report_mask_protected
    BEFORE INSERT OR UPDATE OF reason ON projects.ticket_workload_reports
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

-- The client raising a suspended ticket's W_i answers its workload report and resumes the work.
CREATE OR REPLACE TRIGGER trg_adjust_workload_report
    AFTER UPDATE OF workload_intensity ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_adjust_workload_report();

CREATE OR REPLACE TRIGGER trg_sync_workload_intensity
    AFTER INSERT OR DELETE OR UPDATE OF current_assignee_id, status, workload_intensity ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_sync_workload_intensity();

-- A settlement closes the open workload report of a ticket that leaves Hidden (DL §3 W4; PM-WP5a). A
-- plain AFTER UPDATE with a WHEN, not `UPDATE OF status`: a removal clears the assignee and
-- projects.fn_ticket_claim_before moves the status, which a column-list trigger would not see.
-- Function in 00001140.
CREATE OR REPLACE TRIGGER trg_close_settled_workload_report
    AFTER UPDATE ON projects.tickets
    FOR EACH ROW
    WHEN (OLD.status = 'reported_hidden'::public.ticket_status AND NEW.status IS DISTINCT FROM OLD.status)
    EXECUTE FUNCTION projects.fn_close_settled_report();


-- A seat's end is stamped on the move into an ended status (Decision #487): the clock a review of a
-- provider who left mid-engagement counts 30 days from. Function in 00001670.
CREATE OR REPLACE TRIGGER trg_stage_assignment_ended_at
    BEFORE INSERT OR UPDATE ON projects.stage_assignments
    FOR EACH ROW
    EXECUTE FUNCTION projects.trg_stage_assignment_ended_at();

-- A stage's dependency stays in its project and never loops (Decision #593; audit C1, C2). Function in
-- 00001130.
CREATE OR REPLACE TRIGGER trg_guard_stage_dependency
    BEFORE INSERT OR UPDATE OF start_dependency_stage_id, project_id ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_guard_stage_dependency();

-- A ticket's route and current stage are live stages of its own project (Decision #593; audit C5, S11).
-- Named to sort after trg_ticket_immutability_guard, so a claimed ticket is refused for its lock first.
-- Function in 00001110.
CREATE OR REPLACE TRIGGER trg_ticket_route_guard
    BEFORE INSERT OR UPDATE OF required_stages, current_stage_id, project_id ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_guard_ticket_route();

-- The stage clock (PM-WP4a): the first ticket on a stage to enter work stamps its started_at, once. Function
-- in 00001130.
CREATE OR REPLACE TRIGGER trg_ticket_stamp_stage_started
    AFTER UPDATE OF status ON projects.tickets
    FOR EACH ROW
    WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION projects.fn_stamp_stage_started();

-- A ticket enters work only on an open stage (PM-D7b, #608): one still waiting for its predecessor refuses a
-- claim, an assignment and any move into work (55000, DETAIL `stage_waiting`). Named to sort after
-- trg_ticket_route_guard. Function in 00001130.
CREATE OR REPLACE TRIGGER trg_ticket_stage_open_gate
    BEFORE INSERT OR UPDATE OF status, current_stage_id ON projects.tickets
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_guard_stage_open_work();

-- A ticket's stored file count follows its link rows (Decision #679), whichever door or cascade moved
-- them. Function in 00001125.
CREATE OR REPLACE TRIGGER trg_ticket_attachment_count
    AFTER INSERT OR DELETE ON projects.ticket_attachments
    FOR EACH ROW
    EXECUTE FUNCTION projects.fn_ticket_attachment_count();

-- A file on a ticket of a protected project joins Tier 3's queue for its name (T&S P2c; Decision
-- #742; comms.tg_enqueue_tier3_file, 00001300).
CREATE OR REPLACE TRIGGER trg_ticket_attachments_enqueue_tier3
    AFTER INSERT ON projects.ticket_attachments
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_enqueue_tier3_file();
