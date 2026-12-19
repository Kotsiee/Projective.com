-- =============================================================================================
-- Probe: an account erasure reaches every personal row, and nothing else (IDENTITY ERA1, Decision
-- #616; Decision #336 rulings I1 (a), (d); finance-model.md §17 ⚖️; PRD-C19).
--
-- This probe is the contract for what org.fn_erase_account reaches. Its two lists, every foreign key
-- onto a person (org.users_public, auth.users and org.freelancer_profiles, outside GoTrue's own
-- schema) and every person column that has no foreign key, are the classification in
-- documentation/database/org/Functions.md § Account lifecycle. Keep the three in step.
--
--   1. Every foreign key onto a person is classified ERASE, HOLD or KEEP (KEEP-ANONYMISED), no
--      classified column is stale, and every ERASE class has an expectation in region 2. A new table
--      with a person foreign key fails here until it is classified, in this probe and in Functions.md.
--      CAPTURE marks a row the erasure itself writes, the legal hold and the tombstone (ERA4, Decision
--      #631): no class check here reads it, and legal_hold_vault.sql is its contract.
--   2. Fixtures: a fresh freelancer with a row in every ERASE class, a HOLD row in each of several
--      classes, a message, a revision and a file a dispute holds, and a newsletter row the mail
--      provider holds a contact for.
--   3. org.fn_erase_account: every ERASE class is empty or blanked, every HOLD class is unchanged to
--      the byte, every KEEP class keeps its rows, GoTrue keeps no credential, and the held message,
--      revision, attachment and file stay whole. The connection's sealed OAuth tokens are copied byte
--      for byte to integrations.erased_grants (PRD-C38), an API secret never is, and no connection is
--      left.
--   4. A second run changes nothing: no row the person is linked to is rewritten (its ctid stays).
--   5. The sweep: security.claim_erased_objects claims nothing until the erasure has completed
--      (org.fn_purge_due_deletions), then each unheld file with its variants, a file FL1 purged before
--      the erasure too (its stamp kept); files.release_purge hands one back for the next run, and a
--      stamped file is claimed again until security.scrub_erased_paths has made its path its id and each
--      tier's <id>/<tier> (PRD-C39), which touches no other file. The grant outbox
--      (security.claim_erased_grants / settle_erased_grants, PRD-C38) leases a row for 15 minutes and
--      counts each attempt, hands a retried one back, deletes a settled one, and drops one spent in five
--      attempts with a warn row that names no connection. Only the service role may call the doors, and
--      no client may read the outbox.
--   6. The revision exception is narrow: outside an erasure, or for anyone else's message, or for any
--      change but emptying the words, comms.message_revisions still refuses (42501).
--   7. The seller half (org.fn_erase_freelancer_profile) deletes the portfolio and forgets the seller
--      row in search, and leaves the person's other profile content alone.
--   8. A seeded persona with real history (marisdelacroix) erases cleanly, twice, to the same rules.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/account_erasure_scope.sql
-- A clean run prints only PASS notices; any failure raises `FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

-- #region 0. The classification (database/org/Functions.md § Account lifecycle)
-- Every foreign key column onto a person: (table, column, class).
CREATE TEMP TABLE era_fk (tbl text, col text, class text, PRIMARY KEY (tbl, col)) ON COMMIT DROP;
INSERT INTO era_fk (tbl, col, class) VALUES
    ('analytics.events', 'actor_user_id', 'KEEP'),
    ('catalogue.articles', 'owner_user_id', 'KEEP'),
    ('catalogue.collections', 'owner_user_id', 'KEEP'),
    ('catalogue.listings', 'owner_user_id', 'KEEP'),
    ('catalogue.listings', 'takedown_by', 'HOLD'),
    ('catalogue.products', 'owner_user_id', 'KEEP'),
    ('catalogue.sale_requests', 'client_user_id', 'KEEP'),
    ('catalogue.sale_requests', 'decided_by', 'KEEP'),
    ('catalogue.sale_requests', 'requested_by', 'KEEP'),
    ('comms.auto_responses', 'user_id', 'ERASE'),
    ('comms.channel_suppressions', 'user_id', 'ERASE'),
    ('comms.device_tokens', 'user_id', 'ERASE'),
    ('comms.dm_messages', 'sender_user_id', 'ERASE'),
    ('comms.dm_participants', 'user_id', 'KEEP'),
    ('comms.dm_thread_projects', 'brought_in_by', 'KEEP'),
    ('comms.dm_thread_projects', 'taken_out_by', 'KEEP'),
    ('comms.dm_threads', 'created_by_user_id', 'KEEP'),
    ('comms.message_favorites', 'user_id', 'ERASE'),
    ('comms.message_pins', 'pinned_by_user_id', 'ERASE'),
    ('comms.message_reactions', 'user_id', 'ERASE'),
    ('comms.message_revisions', 'revised_by', 'ERASE'),
    ('comms.notification_category_prefs', 'user_id', 'ERASE'),
    ('comms.notification_deliveries', 'user_id', 'ERASE'),
    ('comms.notification_digests', 'user_id', 'ERASE'),
    ('comms.notification_prefs', 'user_id', 'ERASE'),
    ('comms.notification_queue', 'user_id', 'ERASE'),
    ('comms.notification_type_mutes', 'user_id', 'ERASE'),
    ('comms.notifications', 'actor_user_id', 'KEEP'),
    ('comms.notifications', 'user_id', 'ERASE'),
    ('comms.project_channel_reads', 'user_id', 'ERASE'),
    ('comms.project_messages', 'sender_user_id', 'ERASE'),
    ('community.feedback_ideas', 'author_id', 'ERASE'),
    ('community.feedback_ideas', 'team_response_by', 'KEEP'),
    ('community.feedback_votes', 'user_id', 'KEEP'),
    ('community.help_feedback', 'user_id', 'ERASE'),
    ('community.newsletter_subscriptions', 'user_id', 'ERASE'),
    ('files.download_events', 'actor_user_id', 'KEEP'),
    ('files.publication_screenings', 'actor_user_id', 'KEEP'),
    ('files.folders', 'owner_user_id', 'ERASE'),
    ('files.item_grants', 'granted_by', 'KEEP'),
    ('files.item_grants', 'revoked_by', 'KEEP'),
    ('files.items', 'owner_user_id', 'ERASE'),
    ('files.share_links', 'created_by', 'ERASE'),
    ('finance.aml_signals', 'subject_user_id', 'HOLD'),
    ('finance.card_refunds', 'requested_by', 'HOLD'),
    ('finance.contribution_agreements', 'member_user_id', 'HOLD'),
    ('finance.deposit_rules', 'created_by', 'HOLD'),
    ('finance.dispute_evidence', 'submitted_by', 'HOLD'),
    ('finance.dispute_messages', 'sender_user_id', 'HOLD'),
    ('finance.dispute_offers', 'accepted_by', 'HOLD'),
    ('finance.dispute_offers', 'proposed_by', 'HOLD'),
    ('finance.disputes', 'resolved_by', 'HOLD'),
    ('finance.entitlement_grants', 'granted_by', 'HOLD'),
    ('finance.escrows', 'payer_user_id', 'HOLD'),
    ('finance.fx_quotes', 'created_by', 'HOLD'),
    ('finance.inbound_payments', 'created_by', 'HOLD'),
    ('finance.income_smoothing', 'user_id', 'HOLD'),
    ('finance.ledger_audit', 'actor_user_id', 'HOLD'),
    ('finance.negotiated_rates', 'approved_by', 'HOLD'),
    ('finance.payout_schedules', 'created_by', 'HOLD'),
    ('finance.payout_splits', 'member_user_id', 'HOLD'),
    ('finance.pot_movements', 'actor_user_id', 'HOLD'),
    ('finance.saved_cards', 'created_by_user_id', 'HOLD'),
    ('finance.spend_approvals', 'approver_user_id', 'HOLD'),
    ('finance.spend_approvals', 'requested_by', 'HOLD'),
    ('finance.spending_limits', 'member_user_id', 'HOLD'),
    ('finance.split_rules', 'finder_user_id', 'HOLD'),
    ('finance.stripe_reconciliation_items', 'resolved_by', 'HOLD'),
    ('finance.vault_permissions', 'granted_by', 'HOLD'),
    ('finance.vault_permissions', 'member_user_id', 'HOLD'),
    ('integrations.connection_audit', 'user_id', 'HOLD'),
    ('integrations.consent_states', 'user_id', 'ERASE'),
    ('integrations.plugin_audit', 'user_id', 'HOLD'),
    ('integrations.plugin_installations', 'installer_user_id', 'ERASE'),
    ('integrations.plugin_versions', 'reviewed_by', 'KEEP'),
    ('integrations.plugins', 'developer_user_id', 'KEEP'),
    ('integrations.user_connections', 'user_id', 'ERASE'),
    ('marketplace.promoted_placements', 'sponsor_user_id', 'HOLD'),
    ('marketplace.promotion_events', 'viewer_user_id', 'ERASE'),
    ('marketplace.promotion_mutes', 'viewer_user_id', 'ERASE'),
    ('marketplace.quote_events', 'actor_user_id', 'KEEP'),
    ('marketplace.quote_offers', 'author_user_id', 'KEEP'),
    ('marketplace.quote_requests', 'host_user_id', 'KEEP'),
    ('marketplace.quote_requests', 'requester_user_id', 'KEEP'),
    ('marketplace.service_blueprints', 'freelancer_profile_id', 'KEEP'),
    ('ops.admin_users', 'granted_by', 'KEEP'),
    ('ops.admin_users', 'user_id', 'KEEP'),
    ('ops.contact_requests', 'user_id', 'HOLD'),
    ('ops.log_entries', 'user_id', 'HOLD'),
    ('ops.refusal_counts', 'user_id', 'ERASE'),
    ('ops.reports', 'counter_notice_by', 'HOLD'),
    ('ops.reports', 'reported_user_id', 'HOLD'),
    ('ops.reports', 'reporter_user_id', 'HOLD'),
    ('ops.reports', 'resolved_by', 'HOLD'),
    ('org.business_members', 'invited_by', 'KEEP'),
    ('org.business_members', 'user_id', 'KEEP'),
    ('org.business_profiles', 'owner_user_id', 'KEEP'),
    ('org.certifications', 'user_id', 'ERASE'),
    ('org.data_export_requests', 'user_id', 'KEEP'),
    ('org.deletion_requests', 'user_id', 'KEEP'),
    ('org.education_entries', 'user_id', 'ERASE'),
    ('org.email_verification_tokens', 'user_id', 'ERASE'),
    ('org.enterprise_members', 'invited_by', 'KEEP'),
    ('org.enterprise_members', 'user_id', 'KEEP'),
    ('org.enterprises', 'owner_user_id', 'KEEP'),
    ('org.experience_entries', 'user_id', 'ERASE'),
    ('org.freelancer_profiles', 'user_id', 'ERASE'),
    ('org.handle_changes', 'user_id', 'ERASE'),
    ('org.legal_acceptances', 'user_id', 'HOLD'),
    ('org.org_invitations', 'inviter_user_id', 'KEEP'),
    ('org.org_invitations', 'revoked_by', 'KEEP'),
    ('org.org_invitations', 'target_user_id', 'KEEP'),
    ('org.org_invite_links', 'created_by', 'KEEP'),
    ('org.org_invite_links', 'revoked_by', 'KEEP'),
    ('org.org_join_requests', 'requester_user_id', 'KEEP'),
    ('org.org_join_requests', 'responded_by', 'KEEP'),
    ('org.person_blocks', 'blocked_user_id', 'ERASE'),
    ('org.person_blocks', 'blocker_user_id', 'ERASE'),
    ('org.portfolios', 'user_id', 'ERASE'),
    ('org.profile_follows', 'follower_user_id', 'ERASE'),
    ('org.profile_showcase_items', 'created_by', 'ERASE'),
    ('org.recent_views', 'user_id', 'ERASE'),
    ('org.team_members', 'invited_by', 'KEEP'),
    ('org.team_members', 'user_id', 'KEEP'),
    ('org.teams', 'owner_user_id', 'KEEP'),
    ('org.user_bookmark_collections', 'user_id', 'ERASE'),
    ('org.user_bookmarks', 'user_id', 'ERASE'),
    ('org.user_emails', 'user_id', 'ERASE'),
    ('org.user_languages', 'user_id', 'ERASE'),
    ('org.user_preferences', 'user_id', 'ERASE'),
    ('org.user_presence', 'user_id', 'ERASE'),
    ('org.user_skills', 'user_id', 'ERASE'),
    ('org.users_public', 'user_id', 'ERASE'),
    ('projects.cohort_memberships', 'user_id', 'KEEP'),
    ('projects.cohort_seat_holds', 'user_id', 'KEEP'),
    ('projects.cohorts', 'opened_by', 'KEEP'),
    ('projects.fair_exit_windows', 'opened_by', 'HOLD'),
    ('projects.audit_packs', 'requested_by', 'KEEP'),
    ('projects.audit_packs', 'subject_user_id', 'KEEP'),
    ('projects.ip_transfer_deeds', 'assignee_user_id', 'HOLD'),
    ('projects.ip_transfer_deeds', 'assignor_user_id', 'HOLD'),
    ('projects.lesson_progress', 'user_id', 'KEEP'),
    ('projects.maintenance_contracts', 'freelancer_profile_id', 'KEEP'),
    ('projects.project_activity', 'actor_user_id', 'KEEP'),
    ('projects.project_applications', 'applicant_user_id', 'KEEP'),
    ('projects.project_attachments', 'carried_by', 'KEEP'),
    ('projects.project_invitations', 'inviter_user_id', 'KEEP'),
    ('projects.project_invitations', 'target_user_id', 'KEEP'),
    ('projects.project_status_history', 'actor_user_id', 'KEEP'),
    ('projects.project_terms', 'contract_acknowledged_by', 'HOLD'),
    ('projects.projects', 'client_user_id', 'KEEP'),
    ('projects.projects', 'owner_user_id', 'KEEP'),
    ('projects.service_instantiations', 'owner_user_id', 'KEEP'),
    ('projects.session_attendance', 'user_id', 'HOLD'),
    ('projects.session_file_reveals', 'revealed_by', 'KEEP'),
    ('projects.stage_assignments', 'assigned_by', 'KEEP'),
    ('projects.stage_assignments', 'freelancer_profile_id', 'KEEP'),
    ('projects.stage_invite_links', 'created_by', 'KEEP'),
    ('projects.stage_invite_links', 'revoked_by', 'KEEP'),
    ('projects.stage_revision_requests', 'requested_by', 'KEEP'),
    ('projects.stage_submissions', 'reviewed_by', 'KEEP'),
    ('projects.stage_submissions', 'submitted_by', 'KEEP'),
    ('projects.ticket_attachments', 'added_by', 'KEEP'),
    ('projects.ticket_history', 'actor_id', 'KEEP'),
    ('projects.tickets', 'current_assignee_id', 'KEEP'),
    ('projects.tickets', 'due_date_proposed_by', 'KEEP'),
    ('projects.tickets', 'owner_user_id', 'KEEP'),
    ('projects.tickets', 'pinned_assignee_id', 'KEEP'),
    ('projects.user_preferences', 'user_id', 'ERASE'),
    ('projects.view_reads', 'user_id', 'ERASE'),
    ('projects.waitlists', 'user_id', 'KEEP'),
    ('reviews.client_trust_consents', 'user_id', 'HOLD'),
    ('reviews.entity_reviews', 'hidden_by', 'KEEP'),
    ('reviews.entity_reviews', 'reply_user_id', 'KEEP'),
    ('reviews.entity_reviews', 'reviewer_user_id', 'KEEP'),
    ('reviews.review_reminders', 'user_id', 'ERASE'),
    ('scheduling.call_attendance', 'user_id', 'HOLD'),
    ('scheduling.call_audit', 'actor_user_id', 'HOLD'),
    ('scheduling.discovery_calls', 'host_user_id', 'KEEP'),
    ('scheduling.discovery_calls', 'requester_user_id', 'KEEP'),
    ('scheduling.event_attachments', 'added_by', 'KEEP'),
    ('scheduling.event_attendees', 'user_id', 'KEEP'),
    ('scheduling.event_history', 'actor_user_id', 'KEEP'),
    ('scheduling.event_reminders', 'user_id', 'ERASE'),
    ('scheduling.event_reschedules', 'decided_by_user_id', 'KEEP'),
    ('scheduling.event_reschedules', 'opened_by_user_id', 'KEEP'),
    ('scheduling.events', 'created_by', 'KEEP'),
    ('scheduling.presence_events', 'user_id', 'HOLD'),
    ('scheduling.reschedule_proposals', 'proposed_by_user_id', 'KEEP'),
    ('scheduling.room_registrants', 'user_id', 'HOLD'),
    ('search.interest_events', 'user_id', 'ERASE'),
    ('search.query_logs', 'user_id', 'ERASE'),
    ('search.user_affinity', 'user_id', 'ERASE'),
    ('security.audit_logs', 'user_id', 'HOLD'),
    ('security.legal_hold_identities', 'subject_id', 'CAPTURE'),
    ('security.penalties', 'issued_by', 'HOLD'),
    ('security.session_context', 'user_id', 'ERASE');

-- Every person column with no foreign key (a polymorphic owner or subject).
CREATE TEMP TABLE era_poly (tbl text, col text, class text, PRIMARY KEY (tbl, col)) ON COMMIT DROP;
INSERT INTO era_poly (tbl, col, class) VALUES
    ('analytics.daily_rollups', 'subject_id', 'KEEP'),
    ('analytics.events', 'subject_id', 'KEEP'),
    ('catalogue.entitlements', 'holder_id', 'HOLD'),
    ('comms.dm_threads', 'owner_entity_id', 'KEEP'),
    ('comms.notification_queue', 'actor_user_id', 'KEEP'),
    ('comms.project_channel_participants', 'profile_id', 'KEEP'),
    ('files.folders', 'owner_entity_id', 'KEEP'),
    ('files.items', 'owner_entity_id', 'KEEP'),
    ('files.storage_usage', 'owner_id', 'KEEP'),
    ('finance.allowance_ledger', 'subject_id', 'HOLD'),
    ('finance.allowance_periods', 'subject_id', 'HOLD'),
    ('finance.baskets', 'owner_id', 'HOLD'),
    ('finance.buyer_details', 'owner_id', 'HOLD'),
    ('finance.disputes', 'opened_by_profile', 'HOLD'),
    ('finance.entitlement_grants', 'subject_id', 'HOLD'),
    ('finance.escrows', 'payee_id', 'HOLD'),
    ('finance.fx_conversions', 'owner_id', 'HOLD'),
    ('finance.fx_quotes', 'owner_id', 'HOLD'),
    ('finance.invoices', 'issue_from_profile', 'HOLD'),
    ('finance.negotiated_rates', 'subject_id', 'HOLD'),
    ('finance.orders', 'owner_id', 'HOLD'),
    ('finance.payment_methods', 'owner_id', 'HOLD'),
    ('finance.payout_accounts', 'owner_id', 'HOLD'),
    ('finance.payout_schedules', 'owner_id', 'HOLD'),
    ('finance.processor_customers', 'owner_id', 'HOLD'),
    ('finance.ratings', 'rater_profile', 'HOLD'),
    ('finance.saved_cards', 'owner_id', 'HOLD'),
    ('finance.statements', 'owner_id', 'HOLD'),
    ('finance.subscription_events', 'subject_id', 'HOLD'),
    ('finance.subscriptions', 'profile_id', 'HOLD'),
    ('finance.subscriptions', 'subject_id', 'HOLD'),
    ('finance.tax_calculations', 'owner_id', 'HOLD'),
    ('finance.verification_cases', 'subject_id', 'HOLD'),
    ('finance.wallets', 'owner_id', 'HOLD'),
    ('integrations.plugin_installations', 'owner_id', 'ERASE'),
    ('marketplace.promoted_placements', 'entity_id', 'HOLD'),
    ('ops.reports', 'reported_subject_id', 'HOLD'),
    ('org.create_mastery', 'subject_id', 'KEEP'),
    ('org.entity_achievements', 'subject_id', 'KEEP'),
    ('org.entity_standing', 'subject_id', 'KEEP'),
    ('org.profile_follows', 'target_entity_id', 'ERASE'),
    ('org.profile_links', 'profile_id', 'ERASE'),
    ('org.profile_settings', 'owner_id', 'ERASE'),
    ('org.profile_showcase_items', 'owner_id', 'ERASE'),
    ('org.quality_streaks', 'subject_id', 'KEEP'),
    ('org.recent_views', 'entity_id', 'KEEP'),
    ('org.standing_events', 'subject_id', 'KEEP'),
    ('org.standing_refresh_queue', 'subject_id', 'KEEP'),
    ('org.user_bookmarks', 'entity_id', 'KEEP'),
    ('projects.project_activity', 'entity_id', 'KEEP'),
    ('projects.project_applications', 'applicant_profile_id', 'KEEP'),
    ('projects.project_participants', 'profile_id', 'KEEP'),
    ('reviews.client_trust_consents', 'subject_id', 'HOLD'),
    ('reviews.client_trust_scores', 'subject_id', 'KEEP'),
    ('reviews.entity_reviews', 'target_entity_id', 'KEEP'),
    ('scheduling.schedules', 'owner_id', 'KEEP'),
    ('search.interest_events', 'entity_id', 'KEEP'),
    ('search.profiles_index', 'entity_id', 'ERASE'),
    ('search.talent_signals', 'entity_id', 'ERASE'),
    ('security.audit_logs', 'actor_profile_id', 'HOLD'),
    ('security.erasure_log', 'subject_id', 'CAPTURE'),
    ('security.erasure_log_exports', 'subject_id', 'CAPTURE'),
    ('security.audit_logs', 'entity_id', 'HOLD'),
    ('security.penalties', 'subject_id', 'HOLD'),
    ('security.session_context', 'active_profile_id', 'ERASE');

-- What an ERASE class may still hold for the person once erased: a condition over `t` (the row) and
-- `$1` (the person) that every remaining row must meet. `false` means the class is empty.
CREATE TEMP TABLE era_expect (tbl text, col text, ok text, PRIMARY KEY (tbl, col)) ON COMMIT DROP;
INSERT INTO era_expect (tbl, col, ok) VALUES
    ('comms.auto_responses', 'user_id', 'false'),
    ('comms.channel_suppressions', 'user_id', 'false'),
    ('comms.device_tokens', 'user_id', 'false'),
    ('comms.dm_messages', 'sender_user_id',
     't.body = '''' AND t.body_delta IS NULL AND NOT t.has_attachments AND NOT t.is_audio AND NOT t.pii_masked AND t.deleted_at IS NOT NULL'),
    ('comms.message_favorites', 'user_id', 'false'),
    ('comms.message_pins', 'pinned_by_user_id', 'false'),
    ('comms.message_reactions', 'user_id', 'false'),
    ('comms.message_revisions', 'revised_by',
     '(t.body = '''' AND t.body_delta IS NULL AND NOT t.pii_masked) OR org.fn_erasure_message_held(t.message_table, t.message_id)'),
    ('comms.notification_category_prefs', 'user_id', 'false'),
    ('comms.notification_deliveries', 'user_id', 'false'),
    ('comms.notification_digests', 'user_id', 'false'),
    ('comms.notification_prefs', 'user_id', 'false'),
    ('comms.notification_queue', 'user_id', 'false'),
    ('comms.notification_type_mutes', 'user_id', 'false'),
    ('comms.notifications', 'user_id', 'false'),
    ('comms.project_channel_reads', 'user_id', 'false'),
    ('comms.project_messages', 'sender_user_id',
     '(t.body = '''' AND t.body_delta IS NULL AND NOT t.has_attachments AND NOT t.is_audio AND NOT t.pii_masked AND t.deleted_at IS NOT NULL) OR org.fn_erasure_message_held(''comms.project_messages'', t.id)'),
    ('community.feedback_ideas', 'author_id', 't.title = ''An erased idea'' AND t.body IS NULL'),
    ('community.help_feedback', 'user_id', 't.comment IS NULL'),
    ('community.newsletter_subscriptions', 'user_id', 'false'),
    ('files.folders', 'owner_user_id', 't.owner_type <> ''user'' OR (t.deleted_at IS NOT NULL AND t.name = ''erased'')'),
    ('files.items', 'owner_user_id',
     't.owner_type <> ''user'' OR org.fn_erasure_file_held(t.id) OR (t.deleted_at IS NOT NULL AND t.display_name = ''erased'' AND t.original_name = ''erased'' AND t.metadata = ''{}''::jsonb)'),
    ('files.share_links', 'created_by', 't.revoked_at IS NOT NULL'),
    ('integrations.consent_states', 'user_id', 'false'),
    ('integrations.plugin_installations', 'installer_user_id', 't.install_scope <> ''user'' OR (t.status = ''revoked'' AND t.config = ''{}''::jsonb)'),
    ('integrations.plugin_installations', 'owner_id', 't.install_scope <> ''user'' OR (t.status = ''revoked'' AND t.config = ''{}''::jsonb)'),
    ('integrations.user_connections', 'user_id', 'false'),
    ('marketplace.promotion_events', 'viewer_user_id', 'false'),
    ('marketplace.promotion_mutes', 'viewer_user_id', 'false'),
    ('ops.refusal_counts', 'user_id', 'false'),
    ('org.certifications', 'user_id', 'false'),
    ('org.education_entries', 'user_id', 'false'),
    ('org.email_verification_tokens', 'user_id', 'false'),
    ('org.experience_entries', 'user_id', 'false'),
    ('org.freelancer_profiles', 'user_id',
     't.skills = ''{}''::text[] AND t.hire_intake = ''[]''::jsonb AND t.identity_provider_ref IS NULL AND t.availability_status = ''unavailable'''),
    ('org.handle_changes', 'user_id', 'false'),
    ('org.person_blocks', 'blocked_user_id', 'false'),
    ('org.person_blocks', 'blocker_user_id', 'false'),
    ('org.portfolios', 'user_id', 'false'),
    ('org.profile_follows', 'follower_user_id', 'false'),
    ('org.profile_follows', 'target_entity_id', 't.target_entity_type NOT IN (''user'', ''freelancer'')'),
    ('org.profile_links', 'profile_id', 't.profile_type NOT IN (''user'', ''freelancer'')'),
    ('org.profile_settings', 'owner_id', 't.owner_type <> ''user'''),
    ('org.profile_showcase_items', 'created_by', 't.owner_type <> ''user'' OR t.owner_id <> $1'),
    ('org.profile_showcase_items', 'owner_id', 't.owner_type <> ''user'''),
    ('org.recent_views', 'user_id', 'false'),
    ('org.user_bookmark_collections', 'user_id', 'false'),
    ('org.user_bookmarks', 'user_id', 'false'),
    ('org.user_emails', 'user_id', 't.email = ''erased-'' || t.id::text || ''@invalid.invalid'' AND t.verified_at IS NULL'),
    ('org.user_languages', 'user_id', 'false'),
    ('org.user_preferences', 'user_id', 'false'),
    ('org.user_presence', 'user_id', 'false'),
    ('org.user_skills', 'user_id', 'false'),
    ('org.users_public', 'user_id',
     't.username = ''deleted-'' || substr(replace($1::text, ''-'', ''''), 1, 12) AND t.first_name = '''' AND t.last_name = '''' AND t.headline = '''' AND t.bio = ''{}''::jsonb AND t.city IS NULL AND t.country IS NULL AND t.avatar_file_id IS NULL AND t.banner_file_id IS NULL AND t.visibility = ''private'' AND NOT t.is_freelancer AND t.dob = DATE ''1900-01-01'''),
    ('projects.user_preferences', 'user_id', 'false'),
    ('projects.view_reads', 'user_id', 'false'),
    ('reviews.review_reminders', 'user_id', 'false'),
    ('scheduling.event_reminders', 'user_id', 'false'),
    ('search.interest_events', 'user_id', 'false'),
    ('search.profiles_index', 'entity_id',
     't.entity_type::text NOT IN (''user'', ''freelancer'') OR (NOT t.is_active AND t.embedding IS NULL AND t.embedding_model IS NULL AND t.embedding_hash IS NULL AND t.embedded_at IS NULL AND t.headline IS NULL AND t.metadata = ''{}''::jsonb AND t.display_name IN ('''', ''Freelancer Profile''))'),
    ('search.query_logs', 'user_id', 'false'),
    ('search.talent_signals', 'entity_id', 't.entity_type::text NOT IN (''user'', ''freelancer'')'),
    ('search.user_affinity', 'user_id', 'false'),
    ('security.session_context', 'active_profile_id', 'false'),
    ('security.session_context', 'user_id', 'false');

-- Every row the person is linked to through any classified column, by ctid (region 4: a rewrite
-- changes the ctid, so an equal snapshot proves the second run touched nothing).
CREATE FUNCTION pg_temp.era_ctids(p_person uuid) RETURNS TABLE (tbl text, col text, ctids text)
LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
    FOR r IN SELECT f.tbl, f.col FROM era_fk f UNION SELECT p.tbl, p.col FROM era_poly p ORDER BY 1, 2 LOOP
        tbl := r.tbl; col := r.col;
        EXECUTE format('SELECT string_agg(t.ctid::text, '','' ORDER BY t.ctid) FROM %s t WHERE t.%I = $1', r.tbl, r.col)
           INTO ctids USING p_person;
        RETURN NEXT;
    END LOOP;
    tbl := 'auth.users'; col := 'id';
    SELECT u.ctid::text INTO ctids FROM auth.users u WHERE u.id = p_person;
    RETURN NEXT;
END;
$$;

-- The rows of each HOLD class, to the byte, and the row count of each KEEP class.
CREATE FUNCTION pg_temp.era_held(p_person uuid) RETURNS TABLE (tbl text, col text, class text, digest text)
LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
    FOR r IN SELECT f.tbl, f.col, f.class FROM era_fk f WHERE f.class IN ('HOLD', 'KEEP')
             UNION SELECT p.tbl, p.col, p.class FROM era_poly p WHERE p.class IN ('HOLD', 'KEEP') ORDER BY 1, 2 LOOP
        tbl := r.tbl; col := r.col; class := r.class;
        IF r.class = 'HOLD' THEN
            EXECUTE format('SELECT md5(COALESCE(string_agg(t::text, ''|'' ORDER BY t::text), '''')) FROM %s t WHERE t.%I = $1',
                           r.tbl, r.col) INTO digest USING p_person;
        ELSE
            EXECUTE format('SELECT count(*)::text FROM %s t WHERE t.%I = $1', r.tbl, r.col) INTO digest USING p_person;
        END IF;
        RETURN NEXT;
    END LOOP;
END;
$$;

-- The ERASE classes the person still breaks: each with its offending row count.
CREATE FUNCTION pg_temp.era_unerased(p_person uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; v_n bigint; v_out text := '';
BEGIN
    FOR r IN SELECT e.tbl, e.col, e.ok FROM era_expect e ORDER BY 1, 2 LOOP
        EXECUTE format('SELECT count(*) FROM %s t WHERE t.%I = $1 AND NOT (%s)', r.tbl, r.col, r.ok)
           INTO v_n USING p_person;
        IF v_n > 0 THEN
            v_out := v_out || format(' %s.%s (%s)', r.tbl, r.col, v_n);
        END IF;
    END LOOP;
    RETURN NULLIF(v_out, '');
END;
$$;

-- GoTrue's credential tables that still name the person.
CREATE FUNCTION pg_temp.era_credentials(p_person uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_t text; v_n bigint; v_out text := '';
BEGIN
    FOREACH v_t IN ARRAY ARRAY['auth.identities', 'auth.sessions', 'auth.mfa_factors', 'auth.one_time_tokens',
                               'auth.flow_state', 'auth.webauthn_credentials', 'auth.webauthn_challenges',
                               'auth.oauth_authorizations', 'auth.oauth_consents'] LOOP
        CONTINUE WHEN to_regclass(v_t) IS NULL;
        EXECUTE format('SELECT count(*) FROM %s WHERE user_id = $1', v_t) INTO v_n USING p_person;
        IF v_n > 0 THEN v_out := v_out || format(' %s (%s)', v_t, v_n); END IF;
    END LOOP;
    SELECT count(*) INTO v_n FROM auth.refresh_tokens WHERE user_id = p_person::text;
    IF v_n > 0 THEN v_out := v_out || format(' auth.refresh_tokens (%s)', v_n); END IF;
    IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_person
               AND (u.email NOT LIKE 'erased+%@invalid.invalid' OR u.encrypted_password <> '' OR u.phone IS NOT NULL
                    OR u.raw_user_meta_data <> '{}'::jsonb OR u.banned_until <> 'infinity'
                    OR COALESCE(u.recovery_token, '') <> '' OR COALESCE(u.confirmation_token, '') <> '')) THEN
        v_out := v_out || ' auth.users (not scrubbed)';
    END IF;
    RETURN NULLIF(v_out, '');
END;
$$;

CREATE FUNCTION pg_temp.slug(p_prefix text) RETURNS text LANGUAGE sql AS $$
    SELECT p_prefix || translate(substr(md5(gen_random_uuid()::text), 1, 10), '01', '23');
$$;
-- #endregion

-- #region 1. No foreign key onto a person escapes the classification
DO $$
DECLARE
    v_missing text;
    v_stale text;
    v_gone text;
    v_unexpected text;
BEGIN
    WITH fks AS (
        SELECT DISTINCT n.nspname || '.' || t.relname AS tbl,
               (SELECT string_agg(a.attname, ',' ORDER BY a.attnum) FROM pg_attribute a
                 WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) AS col
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE c.contype = 'f'
           AND c.confrelid IN ('org.users_public'::regclass, 'auth.users'::regclass, 'org.freelancer_profiles'::regclass)
           AND n.nspname <> 'auth'
    )
    SELECT string_agg(f.tbl || '.' || f.col, ', ' ORDER BY 1) INTO v_missing
      FROM fks f WHERE NOT EXISTS (SELECT 1 FROM era_fk e WHERE e.tbl = f.tbl AND e.col = f.col);
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 1a: a foreign key onto a person that erasure does not classify: %. Classify each column ERASE, HOLD or KEEP here and in database/org/Functions.md § Account lifecycle, and make org.fn_erase_account reach every ERASE one', v_missing;
    END IF;

    SELECT string_agg(e.tbl || '.' || e.col, ', ' ORDER BY 1) INTO v_stale
      FROM era_fk e
     WHERE NOT EXISTS (
         SELECT 1 FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE c.contype = 'f' AND n.nspname || '.' || t.relname = e.tbl
           AND c.confrelid IN ('org.users_public'::regclass, 'auth.users'::regclass, 'org.freelancer_profiles'::regclass)
           AND (SELECT string_agg(a.attname, ',' ORDER BY a.attnum) FROM pg_attribute a
                 WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) = e.col);
    IF v_stale IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 1b: classified as a foreign key onto a person, but no longer one: %', v_stale;
    END IF;

    SELECT string_agg(p.tbl || '.' || p.col, ', ' ORDER BY 1) INTO v_gone
      FROM era_poly p
     WHERE NOT EXISTS (
         SELECT 1 FROM information_schema.columns ic
          WHERE ic.table_schema || '.' || ic.table_name = p.tbl AND ic.column_name = p.col AND ic.udt_name = 'uuid');
    IF v_gone IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 1c: a classified person column without a foreign key no longer exists as a uuid: %', v_gone;
    END IF;

    SELECT string_agg(x.tbl || '.' || x.col, ', ' ORDER BY 1) INTO v_unexpected FROM (
        SELECT tbl, col FROM era_fk WHERE class = 'ERASE' UNION SELECT tbl, col FROM era_poly WHERE class = 'ERASE'
        EXCEPT SELECT tbl, col FROM era_expect
    ) x;
    IF v_unexpected IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 1d: an ERASE class with no expectation in region 0: %', v_unexpected;
    END IF;
    SELECT string_agg(x.tbl || '.' || x.col, ', ' ORDER BY 1) INTO v_unexpected FROM (
        SELECT tbl, col FROM era_expect
        EXCEPT (SELECT tbl, col FROM era_fk WHERE class = 'ERASE' UNION SELECT tbl, col FROM era_poly WHERE class = 'ERASE')
    ) x;
    IF v_unexpected IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 1e: an expectation for a column that is not classified ERASE: %', v_unexpected;
    END IF;

    RAISE NOTICE 'PASS 1: % person foreign keys and % person columns without one are classified (% ERASE, % HOLD, % KEEP), none stale, every ERASE class expected',
        (SELECT count(*) FROM era_fk), (SELECT count(*) FROM era_poly),
        (SELECT count(*) FROM era_fk WHERE class = 'ERASE') + (SELECT count(*) FROM era_poly WHERE class = 'ERASE'),
        (SELECT count(*) FROM era_fk WHERE class = 'HOLD') + (SELECT count(*) FROM era_poly WHERE class = 'HOLD'),
        (SELECT count(*) FROM era_fk WHERE class = 'KEEP') + (SELECT count(*) FROM era_poly WHERE class = 'KEEP');
END $$;
-- #endregion

-- #region 2. Fixtures (as postgres): a fresh freelancer with a row in every ERASE class
DO $$
DECLARE
    v_p uuid := gen_random_uuid();
    v_c uuid;
    v_tag text;
    v_email text;
    v_email_id uuid;
    v_thread uuid;
    v_dm_mine uuid;
    v_dm_mine2 uuid;
    v_dm_theirs uuid;
    v_free_room uuid;
    v_held_room uuid;
    v_escrow finance.escrows;
    v_pm_free uuid;
    v_pm_held uuid;
    v_f_free uuid;
    v_f_attached uuid;
    v_f_project uuid;
    v_f_held_msg uuid;
    v_f_show uuid;
    v_folder uuid;
    v_note uuid;
    v_project uuid;
    v_plugin uuid;
    v_version uuid;
    v_conn uuid;
    v_conn_key uuid;
    v_team uuid;
    v_role uuid;
    v_vec text;
    v_missing text := '';
    v_rec record;
    v_n bigint;
BEGIN
    v_tag := substr(replace(v_p::text, '-', ''), 1, 12);
    v_email := 'era1-probe-' || v_tag || '@projective.invalid';
    SELECT u.user_id INTO v_c FROM org.users_public u WHERE u.username = 'juno';
    SELECT p.id INTO v_project FROM projects.projects p ORDER BY p.created_at LIMIT 1;

    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, email_confirmed_at, encrypted_password,
                            recovery_token, phone)
    VALUES (v_p, v_email, 'authenticated', 'authenticated', '{"first_name": "Probe"}'::jsonb, now(),
            '$2a$10$probeprobeprobeprobeprobeprobeprobeprobeprobeprobepro', 'probe-recovery', '+447700900123');
    INSERT INTO org.users_public (user_id, username, dob, first_name, last_name, headline, visibility, city, country)
    VALUES (v_p, 'era1probe_' || v_tag, DATE '1990-01-01', 'Probe', 'Person', 'Probe headline', 'public',
            'Leeds', 'GB');
    INSERT INTO org.freelancer_profiles (user_id, skills, hire_intake, identity_provider_ref)
    VALUES (v_p, '{design}'::text[], '[{"q": "probe"}]'::jsonb, 'idv-probe');
    UPDATE org.users_public SET is_freelancer = true WHERE user_id = v_p;
    INSERT INTO org.user_emails (user_id, email, verified_at)
    SELECT v_p, v_email, now() WHERE NOT EXISTS (SELECT 1 FROM org.user_emails e WHERE e.user_id = v_p);
    SELECT e.id INTO v_email_id FROM org.user_emails e WHERE e.user_id = v_p LIMIT 1;
    INSERT INTO org.user_preferences (user_id) VALUES (v_p) ON CONFLICT DO NOTHING;
    INSERT INTO org.user_presence (user_id, availability_status, availability_note) VALUES (v_p, 'busy', 'Probe note')
    ON CONFLICT (user_id) DO UPDATE SET availability_status = EXCLUDED.availability_status, availability_note = EXCLUDED.availability_note;
    INSERT INTO comms.notification_prefs (user_id) VALUES (v_p) ON CONFLICT DO NOTHING;

    -- GoTrue credentials.
    INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
    VALUES (gen_random_uuid(), v_p::text, v_p, jsonb_build_object('sub', v_p::text, 'email', v_email), 'email', now(), now());
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (gen_random_uuid(), v_p, now(), now());
    INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
    VALUES (gen_random_uuid(), v_p, 'probe', 'totp', 'verified', now(), now(), 'PROBESECRET');
    INSERT INTO auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to, created_at, updated_at)
    VALUES (gen_random_uuid(), v_p, 'recovery_token', md5(v_p::text), v_email, now(), now());
    INSERT INTO auth.flow_state (id, user_id, auth_code, code_challenge_method, code_challenge, provider_type,
                                 created_at, updated_at, authentication_method)
    VALUES (gen_random_uuid(), v_p, 'probe-code', 's256', 'probe-challenge', 'google', now(), now(), 'oauth');

    -- Profile content, preferences and saved lists.
    INSERT INTO org.education_entries (user_id, school, credential, field, start_year)
    VALUES (v_p, 'Probe School', 'BA', 'Design', '2010');
    INSERT INTO org.experience_entries (user_id, org_name, role, start_year) VALUES (v_p, 'Probe Ltd', 'Designer', '2015');
    INSERT INTO org.certifications (user_id, name, issuer, issued_year) VALUES (v_p, 'Probe Cert', 'Probe Board', '2020');
    INSERT INTO org.user_languages (user_id, code, level) VALUES (v_p, 'en', 'native');
    INSERT INTO org.user_skills (user_id, skill_id) SELECT v_p, s.id FROM org.skills s LIMIT 1;
    INSERT INTO org.portfolios (user_id, title, description) VALUES (v_p, 'Probe portfolio', 'Probe work');
    INSERT INTO org.profile_links (profile_type, profile_id, kind, url) VALUES ('user', v_p, 'website', 'https://probe.example');
    INSERT INTO org.profile_settings (owner_type, owner_id) VALUES ('user', v_p);
    INSERT INTO org.handle_changes (user_id, old_handle, new_handle) VALUES (v_p, 'era1old_' || v_tag, 'era1probe_' || v_tag);
    INSERT INTO org.email_verification_tokens (email_id, user_id, token_hash, expires_at)
    VALUES (v_email_id, v_p, encode(sha256(convert_to(v_p::text, 'UTF8')), 'hex'), now() + interval '1 day');
    INSERT INTO org.user_bookmark_collections (user_id, name) VALUES (v_p, 'Probe list');
    INSERT INTO org.user_bookmarks (user_id, entity_type, entity_id) VALUES (v_p, 'user', v_c);
    INSERT INTO org.recent_views (user_id, entity_type, entity_id) VALUES (v_p, 'user', v_c);
    INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id) VALUES (v_p, 'user', v_c);
    INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id) VALUES (v_c, 'user', v_p);
    INSERT INTO projects.user_preferences (user_id, project_id) VALUES (v_p, v_project);
    INSERT INTO projects.view_reads (user_id, project_id, lane_view) VALUES (v_p, v_project, 'board');
    INSERT INTO reviews.review_reminders (user_id, project_id) VALUES (v_p, v_project);
    INSERT INTO scheduling.event_reminders (event_id, user_id, reminders)
    SELECT e.id, v_p, '[]'::jsonb FROM scheduling.events e LIMIT 1;
    INSERT INTO security.session_context (user_id, active_profile_id, active_profile_type)
    VALUES (v_p, v_p, 'freelancer');

    -- A team seat with a title (KEEP: the seat stays, the title goes).
    SELECT t.id, tr.id INTO v_team, v_role
      FROM org.teams t JOIN org.team_roles tr ON tr.team_id = t.id
     WHERE t.status = 'active' ORDER BY t.created_at, tr.id LIMIT 1;
    INSERT INTO org.team_members (team_id, user_id, role_id, role, status, title)
    VALUES (v_team, v_p, v_role, 'member', 'active', 'Probe Lead');

    -- Files: a free one (with a WebP tier), one on a message, one in a project, one on a held message,
    -- a showcase image, a folder and a share link.
    INSERT INTO files.folders (owner_user_id, name) VALUES (v_p, 'Probe folder') RETURNING id INTO v_folder;
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type,
                             size_bytes, status, metadata, starred)
    VALUES (pg_temp.slug('fil-'), v_p, 'personal', v_p || '/free/passport.png', 'passport.png', 'passport.png',
            'image/png', 10, 'uploaded', '{"exif": "probe"}'::jsonb, true)
    RETURNING id INTO v_f_free;
    INSERT INTO files.item_variants (item_id, tier, bucket_id, storage_path, width, height, size_bytes)
    VALUES (v_f_free, 'sm', 'personal', v_p || '/free/passport.sm.webp', 10, 10, 5);
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type, size_bytes, status)
    VALUES (pg_temp.slug('fil-'), v_p, 'messages', v_p || '/dm/note.pdf', 'note.pdf', 'note.pdf', 'application/pdf', 10, 'uploaded')
    RETURNING id INTO v_f_attached;
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type, size_bytes, status)
    VALUES (pg_temp.slug('fil-'), v_p, 'project', v_p || '/project/brief.pdf', 'brief.pdf', 'brief.pdf', 'application/pdf', 10, 'uploaded')
    RETURNING id INTO v_f_project;
    INSERT INTO projects.project_attachments (project_id, attachment_id) VALUES (v_project, v_f_project);
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type, size_bytes, status)
    VALUES (pg_temp.slug('fil-'), v_p, 'messages', v_p || '/room/evidence.pdf', 'evidence.pdf', 'evidence.pdf', 'application/pdf', 10, 'uploaded')
    RETURNING id INTO v_f_held_msg;
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type, size_bytes, status, purpose)
    VALUES (pg_temp.slug('fil-'), v_p, 'showcase', v_p || '/showcase/me.png', 'me.png', 'me.png', 'image/png', 10, 'uploaded', 'showcase')
    RETURNING id INTO v_f_show;
    INSERT INTO org.profile_showcase_items (owner_type, owner_id, position, file_id, created_by) VALUES ('user', v_p, 1, v_f_show, v_p);
    UPDATE org.users_public SET avatar_file_id = v_f_show WHERE user_id = v_p;
    INSERT INTO files.share_links (slug, created_by, item_id) VALUES ('probe-share-' || v_tag, v_p, v_f_free);

    -- Words: a DM thread with the counterparty, a free stage room and a stage room under dispute.
    INSERT INTO comms.dm_threads (ref, created_by_user_id) VALUES (pg_temp.slug('cht-'), v_p) RETURNING id INTO v_thread;
    INSERT INTO comms.dm_participants (thread_id, user_id) VALUES (v_thread, v_p), (v_thread, v_c);
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body, body_delta)
    VALUES (v_thread, v_p, 'my words', '{"ops": [{"insert": "my words\n"}]}'::jsonb) RETURNING id INTO v_dm_mine;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body, has_attachments)
    VALUES (v_thread, v_p, 'see attached', true) RETURNING id INTO v_dm_mine2;
    INSERT INTO comms.message_attachments (message_table, message_id, attachment_id)
    VALUES ('comms.dm_messages', v_dm_mine2, v_f_attached);
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (v_thread, v_c, 'their words') RETURNING id INTO v_dm_theirs;
    INSERT INTO comms.message_revisions (message_table, message_id, action, body, authored_at, revised_by)
    VALUES ('comms.dm_messages', v_dm_mine, 'edit', 'my earlier words', now() - interval '1 minute', v_p);
    INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES ('comms.dm_messages', v_dm_theirs, v_p, '👍');
    INSERT INTO comms.message_pins (message_table, message_id, pinned_by_user_id) VALUES ('comms.dm_messages', v_dm_theirs, v_p);
    INSERT INTO comms.message_pins (message_table, message_id, pinned_by_user_id) VALUES ('comms.dm_messages', v_dm_mine, v_c);
    INSERT INTO comms.message_favorites (user_id, message_table, message_id) VALUES (v_p, 'comms.dm_messages', v_dm_theirs);

    SELECT e.* INTO v_escrow FROM finance.escrows e
     WHERE e.ticket_id IS NOT NULL AND EXISTS (SELECT 1 FROM comms.project_channels c WHERE c.stage_id = e.project_stage_id)
     ORDER BY e.created_at, e.id LIMIT 1;
    SELECT c.id INTO v_held_room FROM comms.project_channels c WHERE c.stage_id = v_escrow.project_stage_id ORDER BY c.id LIMIT 1;
    SELECT c.id INTO v_free_room FROM comms.project_channels c
     WHERE c.stage_id IS DISTINCT FROM v_escrow.project_stage_id
       AND NOT EXISTS (SELECT 1 FROM finance.disputes d WHERE d.stage_id = c.stage_id)
     ORDER BY c.id LIMIT 1;
    INSERT INTO finance.disputes (subject_kind, escrow_id, ticket_id, stage_id, claimant_side, opened_by_profile, reason)
    VALUES ('ticket_escrow', v_escrow.id, v_escrow.ticket_id, v_escrow.project_stage_id, 'payer', v_c, 'probe hold');
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body) VALUES (v_free_room, v_p, 'room words')
    RETURNING id INTO v_pm_free;
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body, has_attachments)
    VALUES (v_held_room, v_p, 'held words', true) RETURNING id INTO v_pm_held;
    INSERT INTO comms.message_attachments (message_table, message_id, attachment_id)
    VALUES ('comms.project_messages', v_pm_held, v_f_held_msg);
    INSERT INTO comms.message_revisions (message_table, message_id, action, body, authored_at, revised_by)
    VALUES ('comms.project_messages', v_pm_held, 'edit', 'held earlier words', now() - interval '1 minute', v_p),
           ('comms.project_messages', v_pm_free, 'edit', 'room earlier words', now() - interval '1 minute', v_p);
    INSERT INTO comms.project_channel_reads (channel_id, user_id, last_read_at) VALUES (v_free_room, v_p, now());
    INSERT INTO comms.auto_responses (user_id, name, trigger, message) VALUES (v_p, 'Away', 'any', 'I am away');

    -- Notifications, devices and their settings.
    INSERT INTO comms.device_tokens (user_id, provider, token) VALUES (v_p, 'webpush', 'probe-token-' || v_tag);
    INSERT INTO comms.notifications (user_id, type, title, body)
    SELECT v_p, nt.key, 'Probe', 'Probe body' FROM comms.notification_types nt ORDER BY nt.key LIMIT 1
    RETURNING id INTO v_note;
    INSERT INTO comms.notification_deliveries (notification_id, user_id, channel) VALUES (v_note, v_p, 'email');
    INSERT INTO comms.notification_queue (user_id, type, scheduled_for, title, body)
    SELECT v_p, nt.key, now(), 'Probe', 'Probe body' FROM comms.notification_types nt ORDER BY nt.key LIMIT 1;
    INSERT INTO comms.notification_digests (user_id, period, window_start, window_end)
    VALUES (v_p, 'daily', now() - interval '1 day', now());
    INSERT INTO comms.notification_type_mutes (user_id, type_key)
    SELECT v_p, nt.key FROM comms.notification_types nt ORDER BY nt.key LIMIT 1;
    INSERT INTO comms.notification_category_prefs (user_id, category) VALUES (v_p, 'marketing');
    INSERT INTO comms.channel_suppressions (channel, destination, reason, user_id) VALUES ('email', v_email, 'bounce', v_p);

    -- Community: an idea, a help comment, and two newsletter rows (one the provider never received,
    -- one it holds a contact for, found by the person's address).
    INSERT INTO community.feedback_ideas (slug, title, impact, body, category, author_id)
    VALUES (pg_temp.slug('fbk-'), 'Probe idea title', 'Probe impact statement', 'Probe body words', 'other', v_p);
    INSERT INTO community.help_feedback (article_slug, helpful, comment, user_id)
    SELECT h.slug, false, 'Probe comment', v_p FROM editorial.help_articles h ORDER BY h.slug LIMIT 1;
    INSERT INTO community.newsletter_subscriptions (email, user_id, topics, confirmed_at)
    VALUES ('era1-news-' || v_tag || '@projective.invalid', v_p, '{general}', now());
    INSERT INTO community.newsletter_subscriptions (email, topics, confirmed_at, provider_contact_ref, provider_synced_at)
    VALUES (v_email, '{general}', now(), 'ct-probe-' || v_tag, now());

    -- Connections and plugins.
    INSERT INTO integrations.user_connections (user_id, provider_slug)
    SELECT v_p, pr.slug FROM integrations.providers pr ORDER BY pr.slug LIMIT 1 RETURNING id INTO v_conn;
    INSERT INTO integrations.connection_secrets (connection_id, key_id, wrapped_dek, wrapped_dek_nonce, access_token_cipher, nonce,
                                                 refresh_token_cipher, refresh_token_nonce)
    VALUES (v_conn, 'probe-key', '\x00'::bytea, '\x00'::bytea, '\x01'::bytea, '\x02'::bytea, '\x05'::bytea, '\x06'::bytea);
    -- A second connection that holds only an API secret: the erasure never copies one out.
    INSERT INTO integrations.user_connections (user_id, provider_slug)
    SELECT v_p, pr.slug FROM integrations.providers pr ORDER BY pr.slug OFFSET 1 LIMIT 1 RETURNING id INTO v_conn_key;
    INSERT INTO integrations.connection_secrets (connection_id, key_id, wrapped_dek, wrapped_dek_nonce, api_secret_cipher, api_secret_nonce)
    VALUES (v_conn_key, 'probe-key', '\x00'::bytea, '\x00'::bytea, '\x03'::bytea, '\x04'::bytea);
    INSERT INTO integrations.consent_states (state, user_id, provider_slug, expires_at)
    SELECT 'probe-state-' || v_tag || '-abcdef', v_p, pr.slug, now() + interval '1 hour'
      FROM integrations.providers pr ORDER BY pr.slug LIMIT 1;
    INSERT INTO integrations.plugins (slug, name) VALUES ('era1-probe-' || v_tag, 'Probe plugin') RETURNING id INTO v_plugin;
    INSERT INTO integrations.plugin_versions (plugin_id, semver) VALUES (v_plugin, '1.0.0') RETURNING id INTO v_version;
    INSERT INTO integrations.plugin_installations (plugin_id, version_id, installer_user_id, install_scope, owner_id, config)
    VALUES (v_plugin, v_version, v_p, 'user', v_p, '{"token": "probe"}'::jsonb);

    -- Search: vectors on both directory rows, history, affinity and a talent signal.
    SELECT '[' || array_to_string(array_fill(0::real, ARRAY[1023]), ',') || ',1]' INTO v_vec;
    UPDATE search.profiles_index pi
       SET embedding = v_vec::public.vector, embedding_model = 'probe', embedding_hash = 'probe', embedded_at = now()
     WHERE pi.entity_id = v_p AND pi.entity_type IN ('user', 'freelancer');
    INSERT INTO search.query_logs (user_id, search_query) VALUES (v_p, 'probe person search');
    INSERT INTO ops.refusal_counts (user_id, day, surface, category, refusals)
    VALUES (v_p, current_date, 'message', 'phone', 1);
    INSERT INTO search.user_affinity (user_id, category_slug) VALUES (v_p, 'design');
    INSERT INTO search.interest_events (user_id, session_id, event_type, query, entity_id, entity_type)
    VALUES (v_p, 'probe-session', 'search', 'probe query words', v_c, 'user');
    INSERT INTO search.talent_signals (entity_id, entity_type) VALUES (v_p, 'freelancer');
    INSERT INTO marketplace.promotion_events (placement_id, kind, viewer_user_id, session_id, tier, surface, niche, nonce, counted)
    SELECT pp.id, 'click', v_p, 'probe-session', 'match', pp.surface, pp.niche, 'probe-nonce', 1
      FROM marketplace.promoted_placements pp ORDER BY pp.id LIMIT 1;
    INSERT INTO marketplace.promotion_mutes (viewer_user_id, entity_type, entity_id, reason, muted_until)
    VALUES (v_p, 'service', gen_random_uuid(), 'hide', now() + interval '90 days');
    -- A block each way (Decision #749), last: a live block would refuse the DMs above.
    INSERT INTO org.person_blocks (blocker_user_id, blocked_user_id) VALUES (v_p, v_c), (v_c, v_p);

    -- HOLD rows: an acceptance, an audit row, a report about the person.
    INSERT INTO org.legal_acceptances (user_id, document_slug, version, kind, surface)
    SELECT v_p, l.document_slug, l.version, l.kind, l.surface FROM org.legal_acceptances l ORDER BY l.accepted_at LIMIT 1;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_p, 'probe.action', 'org.users_public', v_p, '{"probe": true}'::jsonb);
    INSERT INTO ops.reports (source, reporter_user_id, reported_subject_type, reported_subject_id, reported_user_id, reason, evidence_snapshot)
    SELECT 'user', v_c, 'user', v_p, v_p, r.reason, '{"probe": "snapshot"}'::jsonb FROM ops.reports r ORDER BY r.created_at LIMIT 1;

    -- Every ERASE class has a row of the person's.
    FOR v_rec IN SELECT tbl, col FROM era_expect ORDER BY 1, 2 LOOP
        EXECUTE format('SELECT count(*) FROM %s t WHERE t.%I = $1', v_rec.tbl, v_rec.col) INTO v_n USING v_p;
        IF v_n = 0 THEN v_missing := v_missing || ' ' || v_rec.tbl || '.' || v_rec.col; END IF;
    END LOOP;
    IF v_missing <> '' THEN
        RAISE EXCEPTION 'FAIL 2: the fixture has no row in ERASE class(es):%', v_missing;
    END IF;

    PERFORM set_config('probe.p', v_p::text, true);
    PERFORM set_config('probe.c', v_c::text, true);
    PERFORM set_config('probe.email', v_email, true);
    PERFORM set_config('probe.dm_mine', v_dm_mine::text, true);
    PERFORM set_config('probe.dm_theirs', v_dm_theirs::text, true);
    PERFORM set_config('probe.pm_held', v_pm_held::text, true);
    PERFORM set_config('probe.pm_free', v_pm_free::text, true);
    PERFORM set_config('probe.f_free', v_f_free::text, true);
    PERFORM set_config('probe.f_attached', v_f_attached::text, true);
    PERFORM set_config('probe.f_project', v_f_project::text, true);
    PERFORM set_config('probe.f_held_msg', v_f_held_msg::text, true);
    PERFORM set_config('probe.f_show', v_f_show::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.conn', v_conn::text, true);
    PERFORM set_config('probe.conn_key', v_conn_key::text, true);
    RAISE NOTICE 'PASS 2: a fresh freelancer with a row in each of % ERASE classes, plus HOLD and KEEP rows and a dispute hold',
        (SELECT count(*) FROM era_expect);
END $$;
-- #endregion

-- #region 3. The erasure: ERASE empty or blanked, HOLD unchanged, KEEP kept, holds whole
CREATE TEMP TABLE era_before ON COMMIT DROP AS SELECT * FROM pg_temp.era_held(current_setting('probe.p')::uuid);
DO $$
DECLARE
    v_p uuid := current_setting('probe.p')::uuid;
    v_bad text;
BEGIN
    PERFORM org.fn_erase_account(v_p);

    v_bad := pg_temp.era_unerased(v_p);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 3a: ERASE classes still holding the person after the erasure:%', v_bad;
    END IF;

    SELECT string_agg(b.tbl || '.' || b.col, ', ' ORDER BY 1) INTO v_bad
      FROM era_before b JOIN pg_temp.era_held(v_p) a USING (tbl, col)
     WHERE a.digest IS DISTINCT FROM b.digest;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 3b: HOLD rows changed or KEEP rows lost by the erasure: %', v_bad;
    END IF;

    v_bad := pg_temp.era_credentials(v_p);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 3c: GoTrue still keeps a credential of the erased person:%', v_bad;
    END IF;

    IF (SELECT m.body FROM comms.project_messages m WHERE m.id = current_setting('probe.pm_held')::uuid) <> 'held words'
       OR NOT EXISTS (SELECT 1 FROM comms.message_attachments a WHERE a.message_id = current_setting('probe.pm_held')::uuid)
       OR (SELECT r.body FROM comms.message_revisions r WHERE r.message_id = current_setting('probe.pm_held')::uuid) <> 'held earlier words'
       OR (SELECT i.deleted_at FROM files.items i WHERE i.id = current_setting('probe.f_held_msg')::uuid) IS NOT NULL
       OR (SELECT i.deleted_at FROM files.items i WHERE i.id = current_setting('probe.f_project')::uuid) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 3d: a message, revision, attachment or file a dispute or a project holds was erased';
    END IF;

    IF (SELECT r.body FROM comms.message_revisions r WHERE r.message_id = current_setting('probe.dm_mine')::uuid) <> ''
       OR (SELECT r.body FROM comms.message_revisions r WHERE r.message_id = current_setting('probe.pm_free')::uuid) <> ''
       OR EXISTS (SELECT 1 FROM comms.message_attachments a
                   WHERE a.attachment_id = current_setting('probe.f_attached')::uuid)
       OR EXISTS (SELECT 1 FROM comms.message_pins p WHERE p.message_id = current_setting('probe.dm_mine')::uuid)
       OR (SELECT m.body FROM comms.dm_messages m WHERE m.id = current_setting('probe.dm_theirs')::uuid) <> 'their words' THEN
        RAISE EXCEPTION 'FAIL 3e: an erased message kept its earlier words, its attachment link or its pin, or someone else''s message changed';
    END IF;

    IF EXISTS (SELECT 1 FROM community.newsletter_subscriptions s WHERE s.email = current_setting('probe.email'))
       OR NOT EXISTS (SELECT 1 FROM community.newsletter_subscriptions s
                       WHERE s.provider_contact_ref = 'ct-probe-' || substr(replace(v_p::text, '-', ''), 1, 12)
                         AND s.email = 'erased-' || s.id::text || '@invalid.invalid'
                         AND s.user_id IS NULL AND s.confirmed_at IS NULL) THEN
        RAISE EXCEPTION 'FAIL 3f: the newsletter row the provider holds is not blanked and ineligible (or its address survived)';
    END IF;
    IF (SELECT b.action FROM community.newsletter_sync_batch(500) x, jsonb_to_recordset(x -> 'rows') AS b(action text, contact_ref text)
         WHERE b.contact_ref = 'ct-probe-' || substr(replace(v_p::text, '-', ''), 1, 12)) IS DISTINCT FROM 'remove'
       AND community.fn_newsletter_provider_sync_enabled() THEN
        RAISE EXCEPTION 'FAIL 3g: the provider sync does not see the erased address''s contact as one to remove';
    END IF;

    IF EXISTS (SELECT 1 FROM search.interest_events e WHERE e.session_id = 'probe-session' OR e.query = 'probe query words')
       OR NOT EXISTS (SELECT 1 FROM search.interest_events e WHERE e.entity_id = current_setting('probe.c')::uuid
                                                               AND e.user_id IS NULL AND e.event_type = 'search') THEN
        RAISE EXCEPTION 'FAIL 3h: an engagement event kept the person or their words, or was lost from the aggregate';
    END IF;
    IF (SELECT count(*) FROM marketplace.promotion_events e WHERE e.nonce = 'probe-nonce' AND e.viewer_user_id IS NULL
           AND e.session_id IS NULL AND e.counted = 1) <> 1 THEN
        RAISE EXCEPTION 'FAIL 3h2: a promoted click kept the person, or was lost from the seller''s count';
    END IF;
    IF (SELECT m.title FROM org.team_members m WHERE m.user_id = v_p AND m.team_id = current_setting('probe.team')::uuid) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 3i: a seat kept the person''s title';
    END IF;
    IF EXISTS (SELECT 1 FROM integrations.connection_secrets s
                WHERE NOT EXISTS (SELECT 1 FROM integrations.user_connections c WHERE c.id = s.connection_id)) THEN
        RAISE EXCEPTION 'FAIL 3j: a connection''s stored secret outlived its connection';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM integrations.erased_grants g
                    WHERE g.connection_id = current_setting('probe.conn')::uuid
                      AND g.provider_slug = (SELECT pr.slug FROM integrations.providers pr ORDER BY pr.slug LIMIT 1)
                      AND g.key_id = 'probe-key' AND g.encryption_alg = 'aes-256-gcm'
                      AND g.wrapped_dek = '\x00'::bytea AND g.wrapped_dek_nonce = '\x00'::bytea
                      AND g.access_token_cipher = '\x01'::bytea AND g.nonce = '\x02'::bytea
                      AND g.refresh_token_cipher = '\x05'::bytea AND g.refresh_token_nonce = '\x06'::bytea
                      AND g.attempts = 0 AND g.claimed_at IS NULL) THEN
        RAISE EXCEPTION 'FAIL 3k: the erased connection''s sealed tokens were not copied, byte for byte, to integrations.erased_grants';
    END IF;
    IF EXISTS (SELECT 1 FROM integrations.erased_grants g WHERE g.connection_id = current_setting('probe.conn_key')::uuid)
       OR EXISTS (SELECT 1 FROM integrations.user_connections c
                   WHERE c.id IN (current_setting('probe.conn')::uuid, current_setting('probe.conn_key')::uuid)) THEN
        RAISE EXCEPTION 'FAIL 3l: an API secret was copied to the outbox, or a connection outlived the erasure';
    END IF;

    RAISE NOTICE 'PASS 3: every ERASE class empty or blanked; % HOLD and % KEEP classes unchanged; no credential left; the dispute and project holds stay whole; the provider''s contact is queued for removal; the sealed grant waits in the outbox',
        (SELECT count(*) FROM era_before WHERE class = 'HOLD'), (SELECT count(*) FROM era_before WHERE class = 'KEEP');
END $$;
-- #endregion

-- #region 4. A second run changes nothing
CREATE TEMP TABLE era_ctids_before ON COMMIT DROP AS SELECT * FROM pg_temp.era_ctids(current_setting('probe.p')::uuid);
DO $$
DECLARE
    v_p uuid := current_setting('probe.p')::uuid;
    v_bad text;
BEGIN
    PERFORM org.fn_erase_account(v_p);
    SELECT string_agg(b.tbl || '.' || b.col, ', ' ORDER BY 1) INTO v_bad
      FROM era_ctids_before b JOIN pg_temp.era_ctids(v_p) a USING (tbl, col)
     WHERE a.ctids IS DISTINCT FROM b.ctids;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 4: a second erasure rewrote rows it had already erased: %', v_bad;
    END IF;
    RAISE NOTICE 'PASS 4: a second erasure rewrites none of the % classified columns'' rows, nor the GoTrue user',
        (SELECT count(*) FROM era_ctids_before);
END $$;
-- #endregion

-- #region 5. The sweep: the claim of the stored files an erasure let go
DO $$
DECLARE
    v_p uuid := current_setting('probe.p')::uuid;
    v_claimed uuid[];
    v_objects text[];
    v_n integer;
    v_old uuid;
    v_other uuid;
    v_other_path text;
BEGIN
    -- A file the person deleted that FL1 purged before the erasure: its row keeps the name in its path.
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type,
                             size_bytes, status, deleted_at, purged_at)
    VALUES (pg_temp.slug('fil-'), v_p, 'personal', v_p || '/old/cv.pdf', 'cv.pdf', 'cv.pdf', 'application/pdf', 10,
            'uploaded', now() - interval '40 days', now() - interval '10 days')
    RETURNING id INTO v_old;
    PERFORM set_config('probe.f_old', v_old::text, true);
    SELECT i.id, i.storage_path INTO v_other, v_other_path
      FROM files.items i WHERE i.owner_user_id IS DISTINCT FROM v_p AND i.deleted_at IS NULL AND i.storage_path <> i.id::text ORDER BY i.id LIMIT 1;

    SELECT array_agg(c.item_id) INTO v_claimed FROM security.claim_erased_objects(1000) c
     WHERE c.item_id IN (SELECT i.id FROM files.items i WHERE i.owner_user_id = v_p);
    IF v_claimed IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 5a: files were claimed before any erasure of the person completed';
    END IF;

    INSERT INTO org.deletion_requests (user_id, scope, requested_at, scheduled_for)
    VALUES (v_p, 'account', now() - interval '31 days', now() - interval '1 day');
    v_n := org.fn_purge_due_deletions(1000);
    IF NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = v_p AND d.status = 'completed') THEN
        RAISE EXCEPTION 'FAIL 5b: the due erasure did not complete (deferred by %)',
            (SELECT d.metadata -> 'deferred_by' FROM org.deletion_requests d WHERE d.user_id = v_p);
    END IF;

    SELECT array_agg(DISTINCT c.item_id ORDER BY c.item_id), array_agg(c.storage_path ORDER BY c.storage_path)
      INTO v_claimed, v_objects
      FROM security.claim_erased_objects(1000) c
     WHERE c.item_id IN (SELECT i.id FROM files.items i WHERE i.owner_user_id = v_p);
    IF v_claimed IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[
            current_setting('probe.f_free')::uuid, current_setting('probe.f_attached')::uuid,
            current_setting('probe.f_show')::uuid, v_old]) x) THEN
        RAISE EXCEPTION 'FAIL 5c: the claim answered % rather than the three unheld files and the one FL1 purged', v_claimed;
    END IF;
    IF NOT v_objects @> ARRAY[v_p || '/free/passport.png', v_p || '/free/passport.sm.webp', v_p || '/old/cv.pdf'] THEN
        RAISE EXCEPTION 'FAIL 5d: the claim did not answer a file''s original and its WebP tier: %', v_objects;
    END IF;
    IF EXISTS (SELECT 1 FROM files.items i WHERE i.id = ANY (v_claimed) AND i.purged_at IS NULL)
       OR (SELECT i.purged_at FROM files.items i WHERE i.id = v_old) <> now() - interval '10 days' THEN
        RAISE EXCEPTION 'FAIL 5e: a claimed file was not stamped purged_at, or FL1''s earlier stamp was overwritten';
    END IF;
    IF (SELECT array_agg(DISTINCT c.item_id ORDER BY c.item_id) FROM security.claim_erased_objects(1000) c
         WHERE c.item_id = ANY (v_claimed)) IS DISTINCT FROM v_claimed THEN
        RAISE EXCEPTION 'FAIL 5f: a stamped file whose path still names it was not claimed again before its scrub';
    END IF;
    IF EXISTS (SELECT 1 FROM files.claim_purge(1000, now() + interval '60 days') c WHERE c.item_id = ANY (v_claimed)) THEN
        RAISE EXCEPTION 'FAIL 5g: the 30-day purge would take an erased file a second time';
    END IF;

    PERFORM files.release_purge(ARRAY[current_setting('probe.f_free')::uuid]);
    IF NOT EXISTS (SELECT 1 FROM security.claim_erased_objects(1000) c WHERE c.item_id = current_setting('probe.f_free')::uuid) THEN
        RAISE EXCEPTION 'FAIL 5h: a file handed back by files.release_purge was not claimed again on the next run';
    END IF;

    -- PRD-C39: the confirmed files lose the name in their paths; nothing else does.
    v_n := security.scrub_erased_paths(v_claimed || ARRAY[current_setting('probe.f_held_msg')::uuid,
        current_setting('probe.f_project')::uuid, v_other, gen_random_uuid()]);
    IF v_n <> 4 THEN
        RAISE EXCEPTION 'FAIL 5j: the scrub changed % file rows, not the four confirmed ones', v_n;
    END IF;
    IF EXISTS (SELECT 1 FROM files.items i WHERE i.id = ANY (v_claimed) AND i.storage_path <> i.id::text)
       OR (SELECT v.storage_path FROM files.item_variants v
            WHERE v.item_id = current_setting('probe.f_free')::uuid AND v.tier = 'sm') <> current_setting('probe.f_free') || '/sm' THEN
        RAISE EXCEPTION 'FAIL 5k: a scrubbed file''s path is not its id, or its WebP tier''s is not <id>/<tier>';
    END IF;
    IF (SELECT i.storage_path FROM files.items i WHERE i.id = current_setting('probe.f_held_msg')::uuid) <> v_p || '/room/evidence.pdf'
       OR (SELECT i.storage_path FROM files.items i WHERE i.id = current_setting('probe.f_project')::uuid) <> v_p || '/project/brief.pdf'
       OR (SELECT i.storage_path FROM files.items i WHERE i.id = v_other) IS DISTINCT FROM v_other_path THEN
        RAISE EXCEPTION 'FAIL 5l: the scrub changed a held file''s path or another person''s';
    END IF;
    IF EXISTS (SELECT 1 FROM security.claim_erased_objects(1000) c WHERE c.item_id = ANY (v_claimed))
       OR security.scrub_erased_paths(v_claimed) <> 0 THEN
        RAISE EXCEPTION 'FAIL 5m: a scrubbed file was claimed again, or a second scrub changed a row';
    END IF;

    IF EXISTS (SELECT 1 FROM unnest(ARRAY['security.claim_erased_objects(integer)', 'security.scrub_erased_paths(uuid[])',
                                           'security.claim_erased_grants(integer)',
                                           'security.settle_erased_grants(uuid[],uuid[])']::regprocedure[]) d(oid)
                 JOIN pg_proc p ON p.oid = d.oid
                WHERE has_function_privilege('authenticated', d.oid, 'EXECUTE')
                   OR has_function_privilege('anon', d.oid, 'EXECUTE')
                   OR NOT has_function_privilege('service_role', d.oid, 'EXECUTE')
                   OR NOT p.prosecdef
                   OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""'])
       OR has_function_privilege('authenticated', 'files.fn_item_bytes_held(uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'org.fn_erase_account(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 5i: a sweep door is not the service role''s alone, a definer with a pinned search_path, or an erasure helper is reachable by a client';
    END IF;
    RAISE NOTICE 'PASS 5: the claim waits for the completed erasure, answers each unheld file with its tier (one FL1 purged too, its stamp kept), never the held ones, takes back a released one and a stamped unscrubbed one; the scrub makes each confirmed path its id and touches nothing else; the doors are the service role''s alone';
END $$;

-- The grant outbox (PRD-C38): lease, attempts, hand-back, settle, and the five-attempt drop.
DO $$
DECLARE
    v_conn uuid := current_setting('probe.conn')::uuid;
    v_spent uuid := gen_random_uuid();
    v_leased uuid := gen_random_uuid();
    v_g record;
    v_log ops.log_entries;
    v_n integer;
BEGIN
    SELECT * INTO v_g FROM security.claim_erased_grants(500) g WHERE g.connection_id = v_conn;
    IF NOT FOUND OR v_g.attempts <> 1 OR v_g.access_token_cipher <> '\x01'::bytea OR v_g.refresh_token_cipher <> '\x05'::bytea
       OR v_g.key_id <> 'probe-key'
       OR v_g.auth_config IS DISTINCT FROM (SELECT pr.auth_config FROM integrations.providers pr WHERE pr.slug = v_g.provider_slug)
       OR (SELECT g.claimed_at FROM integrations.erased_grants g WHERE g.connection_id = v_conn) IS DISTINCT FROM now() THEN
        RAISE EXCEPTION 'FAIL 5n: the claim did not answer the sealed grant with its provider''s auth_config, one attempt and a lease';
    END IF;
    IF EXISTS (SELECT 1 FROM security.claim_erased_grants(500) g WHERE g.connection_id = v_conn) THEN
        RAISE EXCEPTION 'FAIL 5o: a leased grant was claimed a second time';
    END IF;
    v_n := security.settle_erased_grants('{}'::uuid[], ARRAY[v_conn]);
    IF v_n <> 0 OR (SELECT g.claimed_at FROM integrations.erased_grants g WHERE g.connection_id = v_conn) IS NOT NULL
       OR (SELECT g.attempts FROM security.claim_erased_grants(500) g WHERE g.connection_id = v_conn) IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'FAIL 5p: a grant handed back for a retry was not claimable again, with its second attempt';
    END IF;
    UPDATE integrations.erased_grants SET claimed_at = now() - interval '16 minutes' WHERE connection_id = v_conn;
    IF (SELECT g.attempts FROM security.claim_erased_grants(500) g WHERE g.connection_id = v_conn) IS DISTINCT FROM 3 THEN
        RAISE EXCEPTION 'FAIL 5q: a lease past 15 minutes did not lapse';
    END IF;

    INSERT INTO integrations.erased_grants (connection_id, provider_slug, key_id, encryption_alg, wrapped_dek, wrapped_dek_nonce,
                                            access_token_cipher, nonce, attempts, claimed_at)
    VALUES (v_spent, v_g.provider_slug, 'probe-key', 'aes-256-gcm', '\x00', '\x00', '\x01', '\x02', 5, now() - interval '1 day'),
           (v_leased, v_g.provider_slug, 'probe-key', 'aes-256-gcm', '\x00', '\x00', '\x01', '\x02', 5, now());
    IF EXISTS (SELECT 1 FROM security.claim_erased_grants(500) g WHERE g.connection_id IN (v_spent, v_leased)) THEN
        RAISE EXCEPTION 'FAIL 5r: a grant spent in five attempts was claimed a sixth time';
    END IF;
    SELECT * INTO v_log FROM ops.log_entries l
     WHERE l.client_id = 'scheduler:account-erasures:grant_abandoned' AND l.created_at = now()
     ORDER BY l.id DESC LIMIT 1;
    IF EXISTS (SELECT 1 FROM integrations.erased_grants g WHERE g.connection_id = v_spent)
       OR NOT EXISTS (SELECT 1 FROM integrations.erased_grants g WHERE g.connection_id = v_leased)
       OR v_log.id IS NULL OR v_log.level <> 'warn' OR v_log.scope <> 'security.erasure'
       OR (v_log.data ->> 'grants')::integer <> 1
       OR v_log.data::text || v_log.message LIKE '%' || v_spent::text || '%' THEN
        RAISE EXCEPTION 'FAIL 5s: the spent grant was not dropped with one warn row naming no connection, or a leased one was';
    END IF;

    v_n := security.settle_erased_grants(ARRAY[v_conn], '{}'::uuid[]);
    IF v_n <> 1 OR EXISTS (SELECT 1 FROM integrations.erased_grants g WHERE g.connection_id = v_conn) THEN
        RAISE EXCEPTION 'FAIL 5t: a settled grant was not deleted';
    END IF;

    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'integrations.erased_grants'::regclass)
       OR EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'integrations' AND p.tablename = 'erased_grants')
       OR has_table_privilege('authenticated', 'integrations.erased_grants', 'SELECT')
       OR has_table_privilege('anon', 'integrations.erased_grants', 'SELECT')
       OR NOT has_table_privilege('service_role', 'integrations.erased_grants', 'SELECT') THEN
        RAISE EXCEPTION 'FAIL 5u: the outbox is readable by a client, has a policy, or has RLS off';
    END IF;
    RAISE NOTICE 'PASS 5b: the grant outbox leases a row and counts each attempt, takes back a retried one, deletes a settled one, drops one spent in five attempts (logged, nameless), and no client can read it';
END $$;
-- #endregion

-- #region 6. The revision exception is narrow
DO $$
DECLARE
    v_p uuid := current_setting('probe.p')::uuid;
    v_c uuid := current_setting('probe.c')::uuid;
    v_rev uuid;
    v_their_rev uuid;
BEGIN
    INSERT INTO comms.message_revisions (message_table, message_id, action, body, authored_at, revised_by)
    VALUES ('comms.dm_messages', current_setting('probe.dm_theirs')::uuid, 'edit', 'their earlier words', now(), v_c)
    RETURNING id INTO v_their_rev;
    SELECT r.id INTO v_rev FROM comms.message_revisions r WHERE r.message_id = current_setting('probe.pm_held')::uuid;

    BEGIN
        UPDATE comms.message_revisions SET body = '' WHERE id = v_their_rev;
        RAISE EXCEPTION 'FAIL 6a: a revision was emptied outside an erasure';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('org.erasure_subject', v_p::text, true);
    BEGIN
        UPDATE comms.message_revisions SET body = '', body_delta = NULL WHERE id = v_their_rev;
        RAISE EXCEPTION 'FAIL 6b: an erasure emptied a revision of someone else''s message';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        UPDATE comms.message_revisions SET body = '', body_delta = NULL, pii_masked = false WHERE id = v_rev;
        RAISE EXCEPTION 'FAIL 6c: an erasure emptied the revision of a message a dispute holds';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        UPDATE comms.message_revisions SET revised_at = now() - interval '1 day'
         WHERE message_id = current_setting('probe.dm_mine')::uuid;
        RAISE EXCEPTION 'FAIL 6d: an erasure changed a revision''s time';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        DELETE FROM comms.message_revisions WHERE message_id = current_setting('probe.dm_mine')::uuid;
        RAISE EXCEPTION 'FAIL 6e: an erasure deleted a revision';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('org.erasure_subject', '', true);
    RAISE NOTICE 'PASS 6: outside an erasure, on someone else''s message, under a dispute hold, or for any change but emptying the words, a revision still refuses';
END $$;
-- #endregion

-- #region 7. The seller half leaves the rest of the profile alone
SAVEPOINT s7;
DO $$
DECLARE
    v_m uuid;
    v_exp bigint;
    v_name text;
BEGIN
    SELECT u.user_id, u.first_name INTO v_m, v_name FROM org.users_public u WHERE u.username = 'marisdelacroix';
    SELECT count(*) INTO v_exp FROM org.experience_entries e WHERE e.user_id = v_m;
    IF NOT EXISTS (SELECT 1 FROM org.portfolios p WHERE p.user_id = v_m) THEN
        RAISE EXCEPTION 'FAIL 7a: the seeded seller has no portfolio to erase';
    END IF;
    PERFORM org.fn_erase_freelancer_profile(v_m);
    IF EXISTS (SELECT 1 FROM org.portfolios p WHERE p.user_id = v_m)
       OR EXISTS (SELECT 1 FROM search.profiles_index pi WHERE pi.entity_id = v_m AND pi.entity_type = 'freelancer'
                    AND (pi.is_active OR pi.embedding IS NOT NULL))
       OR EXISTS (SELECT 1 FROM catalogue.listings l WHERE l.owner_user_id = v_m AND l.owner_team_id IS NULL AND l.status <> 'archived') THEN
        RAISE EXCEPTION 'FAIL 7b: the seller half left a portfolio, a listed seller row or a live personal listing';
    END IF;
    IF (SELECT count(*) FROM org.experience_entries e WHERE e.user_id = v_m) <> v_exp
       OR (SELECT u.first_name FROM org.users_public u WHERE u.user_id = v_m) IS DISTINCT FROM v_name THEN
        RAISE EXCEPTION 'FAIL 7c: the seller half reached the person''s own profile';
    END IF;
    RAISE NOTICE 'PASS 7: giving up the seller profile deletes the portfolio and forgets the seller row, and leaves the person''s profile';
END $$;
ROLLBACK TO SAVEPOINT s7;
-- #endregion

-- #region 8. A seeded persona with real history erases to the same rules, twice
SAVEPOINT s8;
CREATE TEMP TABLE era_m_before ON COMMIT DROP AS
    SELECT * FROM pg_temp.era_held((SELECT u.user_id FROM org.users_public u WHERE u.username = 'marisdelacroix'));
DO $$
DECLARE
    v_m uuid := (SELECT u.user_id FROM org.users_public u WHERE u.username = 'marisdelacroix');
    v_bad text;
BEGIN
    PERFORM org.fn_erase_account(v_m);
    v_bad := pg_temp.era_unerased(v_m);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 8a: a seeded persona''s ERASE classes still hold them:%', v_bad;
    END IF;
    SELECT string_agg(b.tbl || '.' || b.col, ', ' ORDER BY 1) INTO v_bad
      FROM era_m_before b JOIN pg_temp.era_held(v_m) a USING (tbl, col)
     WHERE a.digest IS DISTINCT FROM b.digest;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 8b: a seeded persona''s HOLD rows changed or KEEP rows were lost: %', v_bad;
    END IF;
    v_bad := pg_temp.era_credentials(v_m);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 8c: GoTrue still keeps a credential of the seeded persona:%', v_bad;
    END IF;
    CREATE TEMP TABLE era_m_ctids ON COMMIT DROP AS SELECT * FROM pg_temp.era_ctids(v_m);
    PERFORM org.fn_erase_account(v_m);
    SELECT string_agg(b.tbl || '.' || b.col, ', ' ORDER BY 1) INTO v_bad
      FROM era_m_ctids b JOIN pg_temp.era_ctids(v_m) a USING (tbl, col)
     WHERE a.ctids IS DISTINCT FROM b.ctids;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 8d: a second erasure of the seeded persona rewrote: %', v_bad;
    END IF;
    RAISE NOTICE 'PASS 8: marisdelacroix erases to the same rules, and a second run changes nothing';
END $$;
ROLLBACK TO SAVEPOINT s8;
-- #endregion

ROLLBACK;
