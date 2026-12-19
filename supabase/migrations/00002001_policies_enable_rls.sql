-- =============================================================================
-- ENABLE / FORCE ROW LEVEL SECURITY (all tables) — must precede all policies
-- Consolidated verbatim from the original numbered migrations (Category 2:
-- Security, RLS & Permissions). Source file noted before each statement group.
-- =============================================================================


-- --- from 0119_project_lifecycle.sql ---

-- New table -> own RLS (no later migration re-defines it, so it is safe to declare inline here).
ALTER TABLE projects.project_status_history ENABLE ROW LEVEL SECURITY;


-- --- from 0201_rls.sql ---

ALTER TABLE comms.channel_files ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.device_tokens ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.dm_messages ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.dm_participants ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.dm_threads ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.message_attachments ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.notification_prefs ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.notifications ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.project_channel_participants ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.project_channel_reads ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.dm_thread_projects ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.project_channels ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.project_messages ENABLE ROW LEVEL SECURITY;

-- No policy, on purpose: revisions are evidence that only definers read (00000016, PROJECTS CH1).
ALTER TABLE comms.message_revisions ENABLE ROW LEVEL SECURITY;


-- --- the five tables 0201 never covered ---
--
-- comms.message_reactions, message_pins, message_favorites, auto_responses and
-- newsletter_subscriptions were defined in 00000016 and never enabled here, while
-- 00002500 grants `ALL ON ALL TABLES IN SCHEMA comms TO authenticated`. RLS off
-- plus a blanket grant is not a gap in depth — it is no protection at all: any
-- signed-in user could read and write every other user's reactions, pins,
-- favourites and auto-reply rules, and read the entire newsletter subscriber list
-- together with each row's unsubscribe token.
--
-- Their policies are in 00002012. newsletter_subscriptions has since moved to
-- the community schema (Decision #274); its RLS is enabled in this file's
-- editorial + community section and it still DELIBERATELY receives no policy
-- (00002021).

ALTER TABLE comms.message_reactions ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.message_reaction_changes ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.message_pins ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.message_favorites ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.auto_responses ENABLE ROW LEVEL SECURITY;

ALTER TABLE marketplace.service_blueprints ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.admin_users ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.log_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.scheduled_jobs ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.http_job_dispatches ENABLE ROW LEVEL SECURITY;

-- #region [contact] Contact requests (Decision #276)
ALTER TABLE ops.contact_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.contact_request_attachments ENABLE ROW LEVEL SECURITY;
-- #endregion

-- #region [alerts] Money and job alerts (MR4, Decision #461): no client policy; definers only
ALTER TABLE ops.alert_rules ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.alert_deliveries ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.alert_seen ENABLE ROW LEVEL SECURITY;
-- #endregion

-- #region [reports] The review sink (T&S R1): the reporter and operators read; no client writes
ALTER TABLE ops.reports ENABLE ROW LEVEL SECURITY;
-- #endregion

-- #region [refusals] Tier 1 refusal counts (T&S P1d): the person and operators read; no client writes
ALTER TABLE ops.refusal_counts ENABLE ROW LEVEL SECURITY;
-- #endregion

-- #region [tier3] The Tier 3 queue (T&S SN6): no policy; only its 00001665 definers touch it
ALTER TABLE ops.moderation_queue ENABLE ROW LEVEL SECURITY;
-- #endregion

ALTER TABLE org.business_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.freelancer_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.org_invitations ENABLE ROW LEVEL SECURITY;

-- Decision #318: no client policy on either — every read and write is a definer door, as for
-- org_invitations (the token is the capability to ask).
ALTER TABLE org.org_invite_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.org_join_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.portfolios ENABLE ROW LEVEL SECURITY;

-- Decision #688: definer-only like org.portfolios — no client policy, no grant.
ALTER TABLE org.portfolio_media ENABLE ROW LEVEL SECURITY;

-- Added with the ranked contact picker (which reads follows in both directions). The table had RLS
-- OFF under 00002500's blanket `GRANT ALL … TO anon, authenticated`, so any caller — signed in or
-- not — could read, forge (`follower_user_id` = anyone) or delete any follow row. See 00002010.
ALTER TABLE org.profile_follows ENABLE ROW LEVEL SECURITY;

-- Decision #749: the blocker reads their own blocks; nobody writes but the two doors. See 00002010.
ALTER TABLE org.person_blocks ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.profile_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.skills ENABLE ROW LEVEL SECURITY;

-- The profile directories (Decision #694): public reference data, read by everyone (00002010) and
-- written only by the seed and the service role.
ALTER TABLE org.directory_universities ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.directory_organizations ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.directory_cert_issuers ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.certification_catalog ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.directory_terms ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.team_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.team_roles ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.teams ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.user_bookmarks ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.user_bookmark_collections ENABLE ROW LEVEL SECURITY;

-- Read-own, definer-written (search.record_view, 00001400).
ALTER TABLE org.recent_views ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.user_emails ENABLE ROW LEVEL SECURITY;

-- Definer-only (00001050): RLS on with NO policy, so no client role reads or writes a row.
ALTER TABLE org.email_verification_tokens ENABLE ROW LEVEL SECURITY;

-- Read-own, definer-written (00001060).
ALTER TABLE org.handle_changes ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.deletion_requests ENABLE ROW LEVEL SECURITY;

-- Read-own, definer-written (00001061).
ALTER TABLE org.data_export_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.user_skills ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.users_public ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.cohort_memberships ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.cohorts ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.cohort_seat_holds ENABLE ROW LEVEL SECURITY;

-- A seat link's code is a capability (Decision #522): no client policy, the doors in 00001155 only.
ALTER TABLE projects.cohort_seat_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects.cohort_seat_mail ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.curriculum_modules ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.curriculum_lessons ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.lesson_progress ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.maintenance_contracts ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_activity ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_attachments ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_terms ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_participants ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_stages ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.projects ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.session_attendance ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.session_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.session_file_reveals ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.stage_assignments ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.stage_budget_rules ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.stage_open_seats ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.stage_revision_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.stage_staffing_roles ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.stage_submissions ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.submission_files ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.tickets ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.ticket_attachments ENABLE ROW LEVEL SECURITY;

-- A Fair Exit's contest windows (PM-WP4a, Decision #594): no client policy, so no client reads or writes
-- them; both sides read theirs through projects.ticket_fair_exit_state, and only the projects definers
-- write them (00001150).
ALTER TABLE projects.fair_exit_windows ENABLE ROW LEVEL SECURITY;

-- The signed transfer records (LEGAL LG4, Decision #643): the parties read issued ones under their
-- policy (00002011), and no client writes; only the projects definers do (00001180).
ALTER TABLE projects.ip_transfer_deeds ENABLE ROW LEVEL SECURITY;

-- Audit packs (LEGAL LG5, Decision #646): RLS on with NO policy. Every read and write is a 00001181
-- definer, so no client reads or writes the table by any path.
ALTER TABLE projects.audit_packs ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.waitlists ENABLE ROW LEVEL SECURITY;


-- --- the four `projects` tables 0201 never covered ---
--
-- projects.ticket_history, user_preferences, project_required_skills and
-- project_invitations were defined in 00000015 and never enabled here, while
-- 00002500 grants `ALL ON ALL TABLES IN SCHEMA projects TO authenticated`. The
-- combination is not weak protection, it is none, and each one costs something
-- different:
--
--   * ticket_history is the ticket AUDIT LOG — who moved what, when, and out of
--     which status. Every row is written by a SECURITY DEFINER RPC, so with RLS
--     off a client could forge entries into somebody else's timeline and delete
--     the ones recording what actually happened. An audit trail anyone can edit
--     is worse than none, because it is still believed.
--   * user_preferences is every user's starred / archived / last-viewed state,
--     world-readable and world-writable.
--   * project_required_skills is the staffing requirement list, editable by
--     anyone on any project.
--   * project_invitations exposes `token`, which that table's own comment calls
--     the capability: whoever holds it can accept. Reading this table was
--     therefore direct project-access escalation, not merely a disclosure.
--
-- Their policies are in 00002011. ticket_history DELIBERATELY receives no client
-- write policy: see the note there before adding one.

ALTER TABLE projects.ticket_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.user_preferences ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.view_reads ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_required_skills ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_invitations ENABLE ROW LEVEL SECURITY;

-- The invitation mail queue (PROJECTS NO1) has no policy: invite_by_email writes it and the service
-- role's claim and finish doors read it, all definers.
ALTER TABLE projects.invitation_mail ENABLE ROW LEVEL SECURITY;

-- The stage invite link's token is a capability like an invitation's; managers read it, nobody writes
-- it directly (the definer doors in 00001135 §4 do).
ALTER TABLE projects.stage_invite_links ENABLE ROW LEVEL SECURITY;

-- The request behind an instantiated draft ("Add to Projects"); written only by the definer
-- marketplace.instantiate_service_blueprint (00001175), read by its owner.
ALTER TABLE projects.service_instantiations ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.escrows ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.spending_limits ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.invoice_line_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.contribution_agreements ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.payout_splits ENABLE ROW LEVEL SECURITY;

ALTER TABLE security.penalties ENABLE ROW LEVEL SECURITY;

ALTER TABLE security.platform_params ENABLE ROW LEVEL SECURITY;

ALTER TABLE reviews.entity_reviews ENABLE ROW LEVEL SECURITY;

ALTER TABLE search.profiles_index ENABLE ROW LEVEL SECURITY;

ALTER TABLE search.projects_index ENABLE ROW LEVEL SECURITY;

ALTER TABLE search.services_index ENABLE ROW LEVEL SECURITY;

ALTER TABLE search.catalogue_index ENABLE ROW LEVEL SECURITY;

ALTER TABLE search.user_affinity ENABLE ROW LEVEL SECURITY;

ALTER TABLE search.query_logs ENABLE ROW LEVEL SECURITY;


-- --- from 0205_security.sql ---

ALTER TABLE security.session_context ENABLE ROW LEVEL SECURITY;

-- The rest of `security` (IDENTITY_AND_WORKSPACES_AUDIT IW-M6). `security` is exposed to PostgREST and
-- these two had RLS OFF, guarded only by holding no table grant: one stray GRANT would have published
-- every audit row's IP and user agent, or every flag. RLS on with NO policy is default-deny for every
-- client role whatever a later grant says; their writers and readers are definers owned by the table
-- owner, which RLS does not bind (no FORCE, as everywhere). The two dead tables IW-M6 also named are
-- dropped (Decision #336, ruling Q0.2 (b)).
ALTER TABLE security.audit_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE security.feature_flags ENABLE ROW LEVEL SECURITY;


-- --- from 0208_files.sql ---

ALTER TABLE files.items ENABLE ROW LEVEL SECURITY;

-- --- files: asset management ---
-- ⚠️ files.folders had NEVER had RLS enabled. It has existed since 0002 holding `owner_user_id`,
-- and because the schema-wide grant in 00002500 hands `authenticated` full DML on every table in
-- `files`, every signed-in user could read, rename, re-parent and delete every other user's folder
-- tree. This is a real, pre-existing hole being closed, not new hardening.
ALTER TABLE files.folders ENABLE ROW LEVEL SECURITY;

ALTER TABLE files.share_links ENABLE ROW LEVEL SECURITY;

-- Download audit + the metered rollup: read-own, write-NEVER from a client (the server writes
-- them, exactly like comms.notifications). RLS on + no INSERT/UPDATE policy is what makes the
-- blanket schema grant harmless.
ALTER TABLE files.download_events ENABLE ROW LEVEL SECURITY;

-- The publication gate's verdicts (T&S SN3): read-own, written only by the service role's door.
ALTER TABLE files.publication_screenings ENABLE ROW LEVEL SECURITY;

-- Files held for preservation (T&S H1, Decision #731): RLS on and no policy at all, so the schema's
-- blanket grant reaches no row. Only files.hold_known_image writes it and only definers read it.
ALTER TABLE files.item_holds ENABLE ROW LEVEL SECURITY;

ALTER TABLE files.storage_usage ENABLE ROW LEVEL SECURITY;

-- Who else may open a file (Decision #402): read by its owner and the named person, written only by
-- the definer files.set_item_access. RLS on + no write policy is what makes the schema grant harmless.
ALTER TABLE files.item_grants ENABLE ROW LEVEL SECURITY;


-- --- from 0211_business.sql ---

ALTER TABLE org.business_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.business_roles ENABLE ROW LEVEL SECURITY;


-- --- from 0213_user_preferences.sql ---

ALTER TABLE org.user_preferences ENABLE ROW LEVEL SECURITY;

-- A person's status (Decision #701): the owner reads their own row; everyone else only through
-- org.fn_profile_presence's visibility gate, and every write goes through org.set_my_presence.
ALTER TABLE org.user_presence ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.supported_locales ENABLE ROW LEVEL SECURITY;


-- --- from 0218_search_engine_signals.sql ---

-- -----------------------------------------------------------------------------
-- RLS + grants
-- -----------------------------------------------------------------------------
ALTER TABLE search.talent_signals  ENABLE ROW LEVEL SECURITY;

ALTER TABLE search.interest_events ENABLE ROW LEVEL SECURITY;


-- --- from 0219_search_engine_weights.sql ---

-- -----------------------------------------------------------------------------
-- RLS: only admins may read/write the raw config table directly. The ranking RPC
-- is SECURITY DEFINER and reads it regardless.
-- -----------------------------------------------------------------------------
ALTER TABLE search.search_weights ENABLE ROW LEVEL SECURITY;

-- The Discovery Score's cache and history (Decisions #670, #675): no policy, no client grant
-- (00002520). The owner reads through search.get_discovery_readiness; the catalogue with the service
-- role.
ALTER TABLE search.discovery_readiness ENABLE ROW LEVEL SECURITY;
ALTER TABLE search.discovery_score_history ENABLE ROW LEVEL SECURITY;


-- --- from 0307_stage_staffing.sql ---

ALTER TABLE projects.stage_open_seat_skills ENABLE ROW LEVEL SECURITY;

-- #endregion

-- #region 9. RLS — applications visible to their applicant and the project owner
ALTER TABLE projects.project_applications ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects.project_application_targets ENABLE ROW LEVEL SECURITY;


-- --- from 0314_enterprises.sql ---

-- #endregion

-- #region RLS
ALTER TABLE org.enterprises ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.enterprise_members ENABLE ROW LEVEL SECURITY;

-- Read-own evidence, definer-written and append-only (00001010, Decision #446); reference data.
ALTER TABLE org.legal_acceptances ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.legal_document_versions ENABLE ROW LEVEL SECURITY;


-- --- from 20260723090000_finance_currency_fx.sql ---

-- Reference data: readable by any authenticated caller (like security.platform_params); writes are
-- service-role / SECURITY DEFINER only (an ingestion job owns rate publication).
ALTER TABLE finance.fx_rates ENABLE ROW LEVEL SECURITY;


-- --- from 20260723091000_finance_verification_kyc.sql ---

ALTER TABLE finance.verification_cases ENABLE ROW LEVEL SECURITY;


-- --- from 20260723092000_finance_payment_methods_money_movement.sql ---

ALTER TABLE finance.payment_methods ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.deposit_rules ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.payout_schedules ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.income_smoothing ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.wallet_pots ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.pot_movements ENABLE ROW LEVEL SECURITY;


-- --- from 20260723093000_finance_vault_governance.sql ---

ALTER TABLE finance.vault_permissions ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.split_rules ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.spend_approvals ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.ledger_audit ENABLE ROW LEVEL SECURITY;


-- --- from 20260723094000_finance_statements_settlement.sql ---

ALTER TABLE finance.pending_releases ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.client_seller_totals ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.statements ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.chargebacks ENABLE ROW LEVEL SECURITY;

-- Card refunds (FBP MR3): no client policy; an operator reads them through finance.quote_card_refund.
ALTER TABLE finance.card_refunds ENABLE ROW LEVEL SECURITY;

-- Stripe reconciliation (FBP MR5, Decision #460): no client policy; the record door writes them and an
-- operator reads them through finance.read_stripe_reconciliation.
ALTER TABLE finance.stripe_reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.stripe_balance_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.stripe_reconciliation_items ENABLE ROW LEVEL SECURITY;

-- The shadow journal (FBP MR8a, Decision #463): no client policy; the money doors write it and an
-- operator reads its trial balance through finance.get_ledger_health.
ALTER TABLE finance.journal_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.journal_lines ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.idempotency_keys ENABLE ROW LEVEL SECURITY;


-- --- from 20260724094000_comms_notification_rls_jobs.sql ---

ALTER TABLE comms.notification_category_prefs ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.notification_type_mutes ENABLE ROW LEVEL SECURITY;

-- #endregion

-- #region 4. Catalog — readable by everyone signed in (the preference centre renders from it)
ALTER TABLE comms.notification_types ENABLE ROW LEVEL SECURITY;

-- #endregion

-- #region 6. Delivery, queue, digests, suppressions — read-own, write-never
ALTER TABLE comms.notification_deliveries ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.notification_queue ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.notification_digests ENABLE ROW LEVEL SECURITY;

ALTER TABLE comms.channel_suppressions ENABLE ROW LEVEL SECURITY;

-- Invitation-mail opt-outs (PJ-17, Decision #753): no policy; the definer doors alone.
ALTER TABLE comms.invite_mail_opt_outs ENABLE ROW LEVEL SECURITY;

-- Raw provider callbacks: no `authenticated` policy at all. Service role only.
ALTER TABLE comms.delivery_events ENABLE ROW LEVEL SECURITY;


-- --- from 20260724100000_scheduling_schema_availability.sql ---

-- #endregion

-- #region 7. RLS
ALTER TABLE scheduling.schedules ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.availability_rules ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.blackout_dates ENABLE ROW LEVEL SECURITY;

-- Availability presets & recurrence (Decision #217): the schedule's managers only; the compiled
-- occurrences are read by the schedule's own side and written by the service role alone.
ALTER TABLE scheduling.availability_presets ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.recurrence_rules ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.recurrence_rule_bands ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.availability_occurrences ENABLE ROW LEVEL SECURITY;

-- Routines (Decision #389): read and written by the schedule's own side, never by a visitor.
ALTER TABLE scheduling.routines ENABLE ROW LEVEL SECURITY;


-- --- integrations: connectors + plugin ecosystem ---
-- Every integrations table is RLS-on. The operational/secret tables (connection_secrets,
-- erased_grants, connection_sync_state, webhook_*, plugin_grants) get NO policy — default-deny,
-- service-role only.

ALTER TABLE integrations.providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.consent_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.user_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.connection_secrets ENABLE ROW LEVEL SECURITY;
-- An erasure's revocation outbox (PRD-C38): sealed tokens, like the vault. No policy.
ALTER TABLE integrations.erased_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.connection_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.webhook_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.connection_audit ENABLE ROW LEVEL SECURITY;

ALTER TABLE integrations.extension_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.plugin_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.plugins ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.plugin_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.plugin_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.plugin_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.plugin_audit ENABLE ROW LEVEL SECURITY;


-- --- from 20260724102000_scheduling_events.sql ---

-- #endregion

-- #region 3. RLS
-- Two reader classes: a project-anchored row follows the existing `projects.has_project_access`
-- gate; a schedule-anchored row is readable by the schedule's own side, and additionally by the
-- world when the schedule is published AND the row is a masked/free-busy overlay. A published
-- schedule therefore leaks its SHAPE (when someone is free) but never its CONTENT.
ALTER TABLE scheduling.events ENABLE ROW LEVEL SECURITY;

-- The event coordination tables (00000022). All six shipped with RLS off and no grant beyond the
-- owner, so nothing could read a roster or a ballot — they carry names, RSVPs and votes, and are read
-- by an event's parties only (scheduling.fn_can_see_event_coordination; policies in 00002015).
ALTER TABLE scheduling.event_attendees ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.event_reschedules ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.reschedule_proposals ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.proposal_votes ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.event_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.event_reminders ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.event_attachments ENABLE ROW LEVEL SECURITY;


-- --- from 20260724103000_scheduling_discovery_calls.sql ---

-- #endregion

-- #region 7. RLS
ALTER TABLE scheduling.call_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.call_platforms ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.discovery_calls ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.call_attendance ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.call_audit ENABLE ROW LEVEL SECURITY;

-- Definer-only: no policy and no client grant. A party reaches a room through its doors.
ALTER TABLE scheduling.rooms ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.room_registrants ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.presence_events ENABLE ROW LEVEL SECURITY;

-- Definer-only, like a room: a host who could reach these could answer for their own guests.
ALTER TABLE scheduling.guest_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.guest_mail ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.guest_mail_opt_outs ENABLE ROW LEVEL SECURITY;

ALTER TABLE scheduling.guest_mail_quota ENABLE ROW LEVEL SECURITY;

-- Definer-only as well: the service-role job is the only reader and writer.
ALTER TABLE scheduling.event_mirrors ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.connected_event_details ENABLE ROW LEVEL SECURITY;


-- --- from 20260724110000_analytics_event_substrate.sql ---

ALTER TABLE analytics.event_catalogue ENABLE ROW LEVEL SECURITY;

ALTER TABLE analytics.events ENABLE ROW LEVEL SECURITY;

ALTER TABLE analytics.daily_rollups ENABLE ROW LEVEL SECURITY;


-- --- from 20260724111000_standing_reputation.sql ---

ALTER TABLE org.standing_levels ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.entity_standing ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.standing_events ENABLE ROW LEVEL SECURITY;

-- The Standing sweep's marks (Decision #609): no policy, so only the definers and the service role reach it.
ALTER TABLE org.standing_refresh_queue ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.create_mastery ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.achievements ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.entity_achievements ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.quality_streaks ENABLE ROW LEVEL SECURITY;


-- --- from 20260724112000_billing_plans_entitlements.sql ---

ALTER TABLE finance.plans ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.plan_prices ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.plan_entitlements ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.subscriptions ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.subscription_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.entitlement_grants ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.standing_commission_tiers ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.negotiated_rates ENABLE ROW LEVEL SECURITY;


-- --- from 20260724113000_entitlements_allowances_enforcement.sql ---

ALTER TABLE finance.allowance_periods ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.allowance_ledger ENABLE ROW LEVEL SECURITY;


-- --- finance: basket, wishlist & saved cards ---
-- All three are user-facing (unlike most of the hidden ledger) and therefore ship with real
-- policies in 00002013 — RLS on with zero policies is default-deny and is a bug, not a lock
-- (root CLAUDE.md, Decision #57).

ALTER TABLE finance.baskets ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.basket_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.saved_cards ENABLE ROW LEVEL SECURITY;


-- --- finance: the ledger and commerce tables that shipped without RLS ---
-- Twelve tables — the wallets and their ledger, orders, invoices, payouts, buyer details, disputes,
-- promo codes and ratings — had RLS OFF. Nothing leaked, because `finance` granted no schema usage and
-- none of them carried a table privilege; but the schema is now exposed to PostgREST (00002500, the
-- move off fixtures, 2026-09-23), and RLS is what every table a client role can reach must have.
-- Ten get real SELECT policies in 00002013. `promo_codes` and `ratings` deliberately get none and no
-- client grant: a list of promo codes IS the leak, and nothing reads `ratings` — both are reachable
-- only through definer functions and the service role.

ALTER TABLE finance.wallets ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.transactions ENABLE ROW LEVEL SECURITY;

-- FX quotes and conversions (Decision #435): read by their account (00002013), written only by the
-- 00001240 doors.
ALTER TABLE finance.fx_quotes ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.fx_conversions ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.payouts ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.payout_accounts ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.orders ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.order_lines ENABLE ROW LEVEL SECURITY;

-- No client policy: written and read only by the service role's tax doors (Decision #490, CK4).
ALTER TABLE finance.tax_calculations ENABLE ROW LEVEL SECURITY;

-- No client policy: the tax inside the platform's own fees (LEGAL LG8, Decision #649) is written by
-- the 00001270 doors and read by an owner only through finance.get_fee_statement.
ALTER TABLE finance.fee_taxes ENABLE ROW LEVEL SECURITY;

-- No client policy: what promoted clicks cost (Decision #770) is written by finance.fn_settle_promotions;
-- a seller sees it as their own ledger line and on the listing's promotion.
ALTER TABLE finance.promotion_charges ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.invoices ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.buyer_details ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.disputes ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.dispute_messages ENABLE ROW LEVEL SECURITY;

-- The Evidence Vault's files (Decision #212): read by the dispute's readers, written only by
-- finance.respond_to_dispute (00001260).
ALTER TABLE finance.dispute_evidence ENABLE ROW LEVEL SECURITY;

-- A ticket dispute's offers (PROJECTS EX2): no client policy, so no client reads or writes them; the
-- parties read them through finance.get_dispute and write them through its offer doors (00001260).
ALTER TABLE finance.dispute_offers ENABLE ROW LEVEL SECURITY;

-- The Evidence Vault (PROJECTS EX3): no client policy; the parties and operators read it through
-- finance.get_dispute_vault, and only its definers write it.
ALTER TABLE finance.dispute_vaults ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.promo_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE finance.ratings ENABLE ROW LEVEL SECURITY;

-- The inbound card-payment log (Stripe Phase 1, Decision #125). Read-only to its wallet's readers
-- (00002013); every write is a finance.* definer function (00001230).
ALTER TABLE finance.inbound_payments ENABLE ROW LEVEL SECURITY;

-- The processor Customer each owner's saved cards attach to (Decision #126). RLS on with NO policy on
-- purpose: it is reached only through finance.card_owner_for / record_processor_customer /
-- claim_due_deposit_rules, which authorise the caller themselves. Not default-deny by accident.
ALTER TABLE finance.processor_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.subscription_invoices ENABLE ROW LEVEL SECURITY;

-- AML monitoring signals (Decision #529). RLS on with NO policy on purpose: the subject never sees a
-- signal, and an operator reads them only through finance.read_aml_signals. Not default-deny by accident.
ALTER TABLE finance.aml_signals ENABLE ROW LEVEL SECURITY;


-- --- marketplace: the two tables that shipped without RLS ---
-- Both carry `GRANT ALL ... TO anon, authenticated` (00002500, the schema-wide marketplace grant), so
-- with RLS off every row was readable AND writable by a signed-out caller the moment `marketplace`
-- was exposed to PostgREST — a paid-placement ledger anyone could extend, and every buyer's quote
-- request readable by every other buyer. Latent only because the schema was never exposed; exposing it
-- (2026-09-22, the move off fixtures) is what made closing it mandatory. Policies: 00002018.

ALTER TABLE marketplace.promoted_placements ENABLE ROW LEVEL SECURITY;

-- No client policy on any of these (Decision #770): the server writes and reads them through the 00001178
-- doors. A row says who saw or clicked what, or what a rival is paying.
ALTER TABLE marketplace.promotion_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace.promotion_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace.promotion_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace.promotion_rate_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace.promotion_mutes ENABLE ROW LEVEL SECURITY;

ALTER TABLE marketplace.quote_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE marketplace.quote_offers ENABLE ROW LEVEL SECURITY;

-- The quote record's append-only history (Decision #522). Policies: 00002018.
ALTER TABLE marketplace.quote_events ENABLE ROW LEVEL SECURITY;

-- The buyer questions a listing asked before an answered edit (Decision #780). No policies: only the
-- definers read it.
ALTER TABLE marketplace.intake_revisions ENABLE ROW LEVEL SECURITY;


-- --- catalogue: the seller publication layer ---
-- The schema shipped with its tables and nothing else — no RLS, no policies, no grants — so it was
-- unreadable rather than open. Its security layer lands with its first live reader. Policies:
-- 00002020_policies_catalogue.sql.

ALTER TABLE catalogue.products ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.articles ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.listings ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.listing_media ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.listing_skills ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.listing_tags ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.collections ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.collection_listings ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.product_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.session_plan_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.sale_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.entitlements ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.licence_tokens ENABLE ROW LEVEL SECURITY;

ALTER TABLE catalogue.sale_original_checks ENABLE ROW LEVEL SECURITY;


-- --- editorial + community (Decision #274) ---
-- RLS is enabled on every table of both schemas, in the region of the surface that owns it. Their
-- policies are in 00002021_policies_editorial_community.sql, under the same region names. A table
-- created in 00000024 / 00000025 without its line here is unprotected the moment a grant reaches it.

-- #region [editorial.help]
ALTER TABLE editorial.help_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE editorial.help_articles ENABLE ROW LEVEL SECURITY;
-- #endregion


-- #region [editorial.changelog]
ALTER TABLE editorial.changelog_releases ENABLE ROW LEVEL SECURITY;
-- #endregion


-- #region [editorial.articles]
ALTER TABLE editorial.article_authors ENABLE ROW LEVEL SECURITY;
ALTER TABLE editorial.articles ENABLE ROW LEVEL SECURITY;
-- #endregion


-- #region [community.newsletter]
ALTER TABLE community.newsletter_subscriptions ENABLE ROW LEVEL SECURITY;
-- #endregion


-- #region [community.help_feedback]
ALTER TABLE community.help_feedback ENABLE ROW LEVEL SECURITY;
-- #endregion


-- #region [community.feedback]
ALTER TABLE community.feedback_ideas ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.feedback_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.feedback_status_events ENABLE ROW LEVEL SECURITY;
-- #endregion


-- --- org: the three profile tables that shipped without RLS ---
-- All three carry the schema-wide `GRANT ALL ... TO anon, authenticated` (00002500) and `org` is
-- exposed to PostgREST, so with RLS off anyone — signed in or not — could insert, rewrite or delete
-- any person's education, experience and languages (Decision #102(a)). Enabled here as default-deny;
-- their read/write policies are the profile domain's (00002010), and the public profile reads them
-- through a definer RPC, so nothing that renders today depends on a client-role read.

ALTER TABLE org.education_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.experience_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE org.user_languages ENABLE ROW LEVEL SECURITY;

-- #region [erasure_hold] The legal hold and the erasure tombstone (IDENTITY ERA4, Decision #631): RLS on, no
-- policy, so no client role reads a row; the service role and the definers bypass it.
ALTER TABLE security.legal_hold_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.erasure_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.erasure_log_exports ENABLE ROW LEVEL SECURITY;
-- #endregion
