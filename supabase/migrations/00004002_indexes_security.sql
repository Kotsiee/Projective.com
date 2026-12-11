-- Indexes: security (from 0004)

CREATE INDEX idx_penalties_subject ON security.penalties (subject_type, subject_id, status);
CREATE INDEX idx_penalties_source ON security.penalties (source_type, source_id);
-- One penalty per actioned report (T&S R4): both report-sourced types point source_id at ops.reports.
CREATE UNIQUE INDEX uq_penalties_report ON security.penalties (source_id)
    WHERE source_type IN ('content_report', 'pii_violation');
-- The daily penalty-expiry job's scan: active penalties that can lapse, by when (T&S R5).
CREATE INDEX idx_penalties_active_expiry ON security.penalties (expires_at)
    WHERE status = 'active' AND expires_at IS NOT NULL;
-- One entity's trail by action — org.fn_workspace_restore_target reads a team's or a business's
-- `{kind}.status_changed` rows to decide where a restore lands.
CREATE INDEX idx_audit_logs_entity ON security.audit_logs (entity_id, action);
-- One person's trail by action, newest first — org.prepare_sign_in_change counts the
-- `user.sign_in_changed` rows of the last three days, and org.record_sign_in_change reads the newest.
CREATE INDEX idx_audit_logs_user_action ON security.audit_logs (user_id, action, created_at DESC);
-- security-log-retention blanks the network detail of rows past the security-log period, oldest
-- first (ERA2, Decision #620 flag (f); PRD-C41): only the rows still holding it are indexed.
CREATE INDEX idx_audit_logs_network_created ON security.audit_logs (created_at)
    WHERE ip IS NOT NULL OR user_agent IS NOT NULL;

-- Indexes: ops

CREATE INDEX idx_log_entries_created ON ops.log_entries (created_at DESC);
CREATE INDEX idx_log_entries_level_created ON ops.log_entries (level, created_at DESC);
CREATE INDEX idx_http_job_dispatches_unsettled ON ops.http_job_dispatches (dispatched_at) WHERE settled_at IS NULL;
CREATE INDEX idx_http_job_dispatches_job ON ops.http_job_dispatches (job_name, dispatched_at DESC);

-- #region [alerts] Money and job alerts (MR4, Decision #461)
-- The claim's scan and the dead-man's "newest row of this scope": server rows by scope, newest first.
CREATE INDEX idx_log_entries_server_scope_created ON ops.log_entries (scope, created_at DESC) WHERE source = 'server';
-- An open group's delivery, and the due queue.
CREATE INDEX idx_alert_deliveries_group ON ops.alert_deliveries (rule_id, group_key, window_ends_at DESC);
CREATE INDEX idx_alert_deliveries_due ON ops.alert_deliveries (next_attempt_at) WHERE status = 'pending';
CREATE INDEX idx_alert_seen_delivery ON ops.alert_seen (delivery_id);
-- #endregion

-- #region [contact] Contact requests (Decision #276)
-- The operator queue: one status, oldest first or newest first.
CREATE INDEX idx_contact_requests_status_created ON ops.contact_requests (status, created_at DESC);
-- The four durable ceilings ops.submit_contact_request counts per rolling hour.
CREATE INDEX idx_contact_requests_email_created ON ops.contact_requests (email, created_at DESC) WHERE email IS NOT NULL;
CREATE INDEX idx_contact_requests_user_created ON ops.contact_requests (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX idx_contact_requests_guest_created ON ops.contact_requests (created_at DESC) WHERE user_id IS NULL AND NOT anonymous;
CREATE INDEX idx_contact_requests_anonymous_created ON ops.contact_requests (created_at DESC) WHERE anonymous;
-- #region [reports] ops.reports (T&S R1)
-- The reviewer's queue, the reported person's history (R4, R3) and ops.file_report's two checks.
CREATE INDEX idx_reports_status_created ON ops.reports (status, created_at DESC);
CREATE INDEX idx_reports_reported_user ON ops.reports (reported_user_id) WHERE reported_user_id IS NOT NULL;
CREATE INDEX idx_reports_reporter_created ON ops.reports (reporter_user_id, created_at DESC) WHERE reporter_user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_reports_pending_per_reporter ON ops.reports (reporter_user_id, reported_subject_type, reported_subject_id)
    WHERE status = 'pending' AND reporter_user_id IS NOT NULL;
-- #endregion

-- #region [tier3] ops.moderation_queue (T&S SN6)
-- The lease reads the oldest leasable rows first.
CREATE INDEX idx_moderation_queue_enqueued ON ops.moderation_queue (enqueued_at, id);
-- #endregion
-- #endregion

-- #region [erasure_hold] The erasure tombstone (IDENTITY ERA4, Decision #631): the replay reads it from a restore
-- point onwards, and the sweep's copy oldest first.
CREATE INDEX idx_erasure_log_erased_at ON security.erasure_log USING btree (erased_at);
-- #endregion
