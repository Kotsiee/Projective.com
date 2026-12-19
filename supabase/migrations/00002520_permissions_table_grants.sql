-- =============================================================================
-- TABLE & SEQUENCE GRANTS / REVOKES
-- Consolidated verbatim from the original numbered migrations (Category 2:
-- Security, RLS & Permissions). Source file noted before each statement group.
-- =============================================================================


-- --- from 0200_permissions.sql ---

GRANT
INSERT
,
UPDATE,
DELETE ON search.user_affinity TO authenticated;

-- search.query_logs is written only by the search.fn_log_query definer, which attributes the row
-- to auth.uid() itself; no client role inserts directly (00002014 has no INSERT policy).
REVOKE INSERT ON search.query_logs FROM PUBLIC, anon, authenticated;


-- --- from 0205_security.sql ---

-- Read-only to the client: every write is a security.switch_* definer.
GRANT SELECT ON TABLE security.session_context TO authenticated;

GRANT ALL ON TABLE security.session_context TO service_role;

-- #region Penalties & platform params
GRANT SELECT ON TABLE security.penalties TO authenticated;

GRANT ALL ON TABLE security.penalties TO service_role;

GRANT SELECT ON TABLE security.platform_params TO authenticated;

GRANT ALL ON TABLE security.platform_params TO service_role;

-- #endregion

-- #region org — deny by default, granted by name (IDENTITY_AND_WORKSPACES_AUDIT IW-H7)
-- 00002500 gives the client roles USAGE on `org` and nothing else: no schema-wide table grant and no
-- default privileges. A client role reaches exactly the tables named below, with exactly the verbs the
-- table's policies (00002010; the Standing tables in 00002016) give a meaning to, and only the roles
-- those policies admit. RLS still decides WHICH rows; the grant decides which VERBS and which roles.
-- Never `ALL`: it carries TRUNCATE, REFERENCES and TRIGGER, none of which RLS bounds. The probe
-- rls_exposed_tables.sql fails on any table a client role holds a privilege on without RLS and a
-- policy, and on any org privilege outside SELECT · INSERT · UPDATE · DELETE.
--
-- No client grant at all, deliberately: these are definer-only, read and written through the RPCs
-- that guard them, so a direct PostgREST read is refused rather than answered `[]`.
--   * org.business_profiles — no client policy (Decision #150): a row carries the tax id and the
--     address, so members read it through org.get_workspace_detail and the other definers.
--   * org.org_invitations · org.org_invite_links · org.org_join_requests — the token IS the accept
--     capability (00001020 §12), so every read and write is a definer.
--   * org.portfolios · org.profile_links · org.user_skills — read through org.get_profile_view and
--     org.get_profile_portfolio, and written through org.save_profile (skills) and
--     org.save_portfolio_piece · org.archive_portfolio_piece (portfolio pieces), which validate what
--     a policy cannot.
--   * org.portfolio_media (Decision #688) — a piece's items, read through org.get_profile_portfolio
--     and written only by org.save_portfolio_piece, which checks every rendition it is handed.
--   * org.email_verification_tokens — not even a policy mistake can expose a token hash.

-- Read by a guest as well as a signed-in reader: reference data, the public follow graph, and the
-- profile detail whose policies follow the profile (org.fn_profile_visible).
GRANT SELECT ON org.skills, org.supported_locales, org.profile_follows, org.education_entries,
    org.experience_entries, org.user_languages, org.certifications, org.profile_showcase_items,
    org.profile_settings, org.legal_document_versions
    TO anon, authenticated;

-- The profile directories (Decision #694): read by everyone, written by the seed and the service
-- role's logo resolver only, so no client role holds a write verb on them.
GRANT SELECT ON org.directory_universities, org.directory_organizations, org.directory_cert_issuers,
    org.certification_catalog, org.directory_terms
    TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON org.directory_universities, org.directory_organizations,
    org.directory_cert_issuers, org.certification_catalog, org.directory_terms
    TO service_role;

-- A follow is the caller's own edge ("Users follow as themselves" / "unfollow their own"); there is
-- no UPDATE, because a follow has no mutable column.
GRANT INSERT, DELETE ON org.profile_follows TO authenticated;

-- A person reads their own blocks ("People read the blocks they made"); the doors write (Decision #749).
REVOKE ALL ON org.person_blocks FROM anon, authenticated;
GRANT SELECT ON org.person_blocks TO authenticated;

-- Signed-in reads only. Several of these policies are `TO public` but key on auth.uid() or a
-- membership predicate, which a guest never satisfies, so `anon` is granted nothing it could use.
-- Every write is a definer (the workspace RPCs, provisioning, 00001050 / 00001060 / 00001061).
GRANT SELECT ON org.teams, org.team_members, org.team_roles, org.business_members, org.business_roles,
    org.enterprises, org.enterprise_members, org.freelancer_profiles, org.user_emails,
    org.handle_changes, org.deletion_requests, org.legal_acceptances, org.data_export_requests
    TO authenticated;

-- The caller's own settings and lists. Discovery history is read and cleared, never written by a
-- client (search.record_view stamps `viewed_at` itself); preferences are never deleted (the seed
-- trigger writes the row, the settings screen updates it); bookmarks and their collections are the
-- caller's to manage wholesale.
GRANT SELECT, DELETE ON org.recent_views TO authenticated;

GRANT SELECT, INSERT, UPDATE ON org.user_preferences TO authenticated;

-- A person's status (Decision #701): read-only to its owner under RLS; org.set_my_presence writes it.
GRANT SELECT ON org.user_presence TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON org.user_bookmarks, org.user_bookmark_collections TO authenticated;

-- users_public private columns (IW-C1). Its SELECT policy (00002010) admits every signed-in reader to
-- every row, and a policy is row-level, so the grant is per column WITHOUT dob · city · country ·
-- timezone. A PostgREST select of any of them — or of * — is refused; others see a person's location
-- and local time only through get_profile_view / profiles_index, which mask a minor's, and the owner
-- reads their own through org.get_own_private_profile (00001040). A guest reads no row through the
-- policy, so it holds no column either. No write verb: org.save_profile names every column it touches.
GRANT SELECT (user_id, username, first_name, last_name, avatar_file_id, banner_file_id, headline,
    languages, visibility, bio, interests, rating_average, rating_count, active_project_count,
    total_project_count, service_count, product_count, created_at, updated_at, is_freelancer,
    has_business, has_team, is_operator)
    ON org.users_public TO authenticated;

-- Signing in by username happens before there is a session, so the service role resolves it: the
-- username to its account (AuthBackendService.resolveUsernameEmail, Decision #104), and an unconfirmed
-- address to its account for the pending-verification cookie (resolveSignInUserId). Per column for
-- the same reason as above, and more so: this role bypasses RLS, so a grant is its only limit.
GRANT SELECT (user_id, username) ON org.users_public TO service_role;

GRANT SELECT (user_id, email) ON org.user_emails TO service_role;

-- The Standing tables are granted with the rest of their surface, under
-- "from 20260724111000_standing_reputation.sql" below (SELECT to authenticated).
-- #endregion

-- #region Finance: escrow visibility (writes are SECURITY DEFINER only)
GRANT SELECT ON TABLE finance.escrows TO authenticated;

GRANT ALL ON TABLE finance.escrows TO service_role;


-- --- from 0218_search_engine_signals.sql ---

GRANT SELECT ON search.talent_signals TO anon, authenticated;

GRANT INSERT, UPDATE, DELETE ON search.talent_signals TO service_role;

-- search.interest_events is written only through search.fn_record_interest_events, which the events
-- route's service calls as service_role after its rate limit; no client role inserts directly
-- (00002014 has no INSERT policy; PRD-C36). A direct PostgREST INSERT is 42501 for a guest and a
-- signed-in user alike, so nobody can write impressions, clicks or page views around the route.
REVOKE INSERT ON search.interest_events FROM PUBLIC, anon, authenticated;

GRANT SELECT ON search.interest_events TO authenticated;

GRANT ALL ON search.interest_events TO service_role;


-- --- ops.log_entries (production log + web-vitals ingestion) ---

GRANT INSERT ON ops.log_entries TO anon, authenticated;

GRANT SELECT ON ops.log_entries TO authenticated;

GRANT ALL ON ops.log_entries TO service_role;


-- --- ops.scheduled_jobs / ops.http_job_dispatches (the job registry, Decision #203) ---

GRANT SELECT ON ops.scheduled_jobs TO authenticated;

-- UPDATE is how a cadence changes or a job pauses; new jobs arrive with a migration.
GRANT SELECT, UPDATE ON ops.scheduled_jobs TO service_role;

GRANT SELECT ON ops.http_job_dispatches TO authenticated, service_role;


-- #region [contact] ops.contact_requests / ops.contact_request_attachments (Decision #276)
-- SELECT only, and only operators pass the policy (00002019). No client role holds INSERT, UPDATE or
-- DELETE: requests arrive through ops.submit_contact_request and move through
-- ops.set_contact_request_status, both definers; nothing is ever deleted.
GRANT SELECT ON ops.contact_requests TO authenticated, service_role;

GRANT SELECT ON ops.contact_request_attachments TO authenticated, service_role;
-- #endregion


-- #region [alerts] ops.alert_rules / ops.alert_deliveries / ops.alert_seen (MR4, Decision #461)
-- No client role reads or writes them: the claim and the record are service-role definers, and
-- operators read through ops.read_alert_deliveries. The service role may read them by hand; a rule is
-- added or paused by a migration or by hand as the service role.
REVOKE ALL ON ops.alert_rules, ops.alert_deliveries, ops.alert_seen FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON ops.alert_rules TO service_role;

GRANT SELECT ON ops.alert_deliveries, ops.alert_seen TO service_role;
-- #endregion


-- #region [reports] ops.reports (T&S R1)
-- SELECT only: the reporter and operators pass the policy (00002019). No role holds INSERT, UPDATE or
-- DELETE: reports arrive through the 00001665 definers, R3's door resolves them, and only the erasure
-- chain (a definer) removes one.
REVOKE ALL ON ops.reports FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON ops.reports TO authenticated, service_role;
-- #endregion

-- #region [tier3] ops.moderation_queue (T&S SN6)
-- No role reads or writes the queue: comms.tg_enqueue_tier3 fills it and the 00001665 definers lease,
-- finish and back it off for the drain.
REVOKE ALL ON ops.moderation_queue FROM PUBLIC, anon, authenticated, service_role;
-- #endregion


-- #region [refusals] ops.refusal_counts (T&S P1d)
-- SELECT only: the person and operators pass the policy (00002019). No role holds INSERT, UPDATE or
-- DELETE: refusals arrive through the 00001665 definer, and only the erasure chain removes a row.
REVOKE ALL ON ops.refusal_counts FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON ops.refusal_counts TO authenticated, service_role;
-- #endregion


-- --- from 0219_search_engine_weights.sql ---

GRANT SELECT ON search.search_weights TO authenticated;

GRANT ALL ON search.search_weights TO service_role;


-- #region search: embedding columns (Decision #179)
-- The index rows are public reads; their vectors are not. 00002500 granted SELECT on every search
-- table, so the table-level grant is taken back and re-issued per column without embedding ·
-- embedding_model · embedding_hash · embedded_at (query_embedding on query_logs). A PostgREST select
-- of any of them — or of * — is then refused for anon and authenticated; vectors leave the database
-- only as ids + scores (search.fn_nearest). service_role keeps ALL for the backfill.
REVOKE SELECT ON search.profiles_index, search.projects_index, search.services_index,
    search.catalogue_index, search.query_logs FROM anon, authenticated;

-- discovery_penalty is not granted (G15, #340 (i), T&S R5): only the platform's own ranking reads it,
-- with the service role inside services/explore/live-catalog.ts, never a guest or another user.
GRANT SELECT (entity_id, entity_type, display_name, headline, fts, metadata, rating_average,
    rating_count, available_since, is_active, updated_at)
    ON search.profiles_index TO anon, authenticated;

GRANT SELECT (project_id, title, fts, industry_category_id, status, target_start_date, is_active,
    updated_at)
    ON search.projects_index TO anon, authenticated;

GRANT SELECT (service_id, title, tags, fts, is_public, rating_average, rating_count, updated_at)
    ON search.services_index TO anon, authenticated;

GRANT SELECT (entity_type, entity_id, title, tags, fts, is_public, updated_at)
    ON search.catalogue_index TO anon, authenticated;

GRANT SELECT (id, user_id, search_query, filters_applied, created_at, entity_type, duration_ms,
    result_count, matched_density)
    ON search.query_logs TO anon, authenticated;
-- #endregion


-- NOTE: grants on views live in 00003005_permissions_view_grants.sql (they must run after the views
-- are created in Category 3): comms.message_file_details, org.view_business_staff, and others below.


-- --- from 20260723090000_finance_currency_fx.sql ---

-- `anon` too: the FX floor is public reference data that SSR reads to convert a price for a
-- signed-out visitor (Decision #69). The only `finance` table `anon` holds a privilege on.
GRANT SELECT ON TABLE finance.fx_rates TO anon, authenticated;

GRANT ALL ON TABLE finance.fx_rates TO service_role;


-- --- from 20260723091000_finance_verification_kyc.sql ---

GRANT SELECT ON TABLE finance.verification_cases TO authenticated;

GRANT ALL ON TABLE finance.verification_cases TO service_role;


-- --- from 20260723092000_finance_payment_methods_money_movement.sql ---

-- No INSERT: a payment method is created by the processor's setup handshake (service role), the only
-- party that can say an instrument exists. The owner may relabel one or change the default.
GRANT SELECT, UPDATE ON TABLE finance.payment_methods TO authenticated;

GRANT ALL ON TABLE finance.payment_methods TO service_role;

-- Read only: a rule is written through finance.create_deposit_rule and the scheduler (00002013).
GRANT SELECT ON TABLE finance.deposit_rules TO authenticated;

GRANT ALL ON TABLE finance.deposit_rules TO service_role;

-- Read only: a schedule is written through finance.save_payout_schedule and the scheduler (00002013).
GRANT SELECT ON TABLE finance.payout_schedules TO authenticated;

GRANT ALL ON TABLE finance.payout_schedules TO service_role;

-- SELECT only: enrolment is an eligibility decision made server-side (see the policy in 00002013).
GRANT SELECT ON TABLE finance.income_smoothing TO authenticated;

GRANT ALL ON TABLE finance.income_smoothing TO service_role;

-- Read only: pots are written by definer doors (00002013).
GRANT SELECT ON TABLE finance.wallet_pots TO authenticated;

GRANT ALL ON TABLE finance.wallet_pots TO service_role;

-- Read only, append-only for every role (00001830): written by the pot doors.
GRANT SELECT ON TABLE finance.pot_movements TO authenticated;

GRANT ALL ON TABLE finance.pot_movements TO service_role;


-- --- from 20260723093000_finance_vault_governance.sql ---

GRANT SELECT ON TABLE finance.vault_permissions TO authenticated;

GRANT ALL ON TABLE finance.vault_permissions TO service_role;

GRANT SELECT ON TABLE finance.split_rules TO authenticated;

GRANT ALL ON TABLE finance.split_rules TO service_role;

-- Read-only to the client: filing is finance.request_spend_approval, deciding decide_spend_approval.
GRANT SELECT ON TABLE finance.spend_approvals TO authenticated;

GRANT ALL ON TABLE finance.spend_approvals TO service_role;

GRANT SELECT ON TABLE finance.ledger_audit TO authenticated;

GRANT ALL ON TABLE finance.ledger_audit TO service_role;


-- --- from 20260723094000_finance_statements_settlement.sql ---

GRANT SELECT ON TABLE finance.pending_releases TO authenticated;

GRANT ALL ON TABLE finance.pending_releases TO service_role;

GRANT SELECT ON TABLE finance.client_seller_totals TO authenticated;

GRANT ALL ON TABLE finance.client_seller_totals TO service_role;

GRANT SELECT ON TABLE finance.statements TO authenticated;

GRANT ALL ON TABLE finance.statements TO service_role;

GRANT SELECT ON TABLE finance.chargebacks TO authenticated;

GRANT ALL ON TABLE finance.chargebacks TO service_role;

-- Card refunds (FBP MR3): definers write and read them; no client role holds the table.
REVOKE ALL ON TABLE finance.card_refunds FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE finance.card_refunds TO service_role;

-- Stripe reconciliation (FBP MR5): definers write and read them; no client role holds the tables.
REVOKE ALL ON TABLE finance.stripe_reconciliation_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE finance.stripe_reconciliation_runs TO service_role;
REVOKE ALL ON TABLE finance.stripe_balance_snapshots FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE finance.stripe_balance_snapshots TO service_role;
REVOKE ALL ON TABLE finance.stripe_reconciliation_items FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE finance.stripe_reconciliation_items TO service_role;

-- The shadow journal (FBP MR8a): definers write it; no client role holds it. The service role reads.
REVOKE ALL ON TABLE finance.journal_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE finance.journal_accounts TO service_role;
REVOKE ALL ON TABLE finance.journal_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE finance.journal_entries TO service_role;
REVOKE ALL ON TABLE finance.journal_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE finance.journal_lines TO service_role;

GRANT ALL ON TABLE finance.idempotency_keys TO service_role;

-- finance.v_wallet_reconciliation grant → 00003005_permissions_view_grants.sql (view, Category 3).


-- --- from 20260724094000_comms_notification_rls_jobs.sql ---

-- =============================================================================================
-- 20260724094000_comms_notification_rls_jobs.sql
-- Notification engine foundation (5/5) — RLS policies, grants, realtime, the scheduled jobs and
-- the outbound dispatch webhook.
--
-- ADDITIVE ONLY. New policies, grants, functions and (guarded) cron schedules. Nothing existing is
-- dropped or altered. Authored, NOT applied to any live database.
--
-- ⚠️ THE BUG THIS FIXES FIRST. `comms.notifications`, `comms.notification_prefs` and
-- `comms.device_tokens` have had ROW LEVEL SECURITY ENABLED since migration 0201 and ZERO POLICIES
-- ever since. RLS with no policy is default-deny, so `authenticated` could not read a single
-- notification — and because Supabase Realtime enforces the same SELECT policy before it will emit
-- a row, the in-app channel could never have delivered anything even though the table has been in
-- the `supabase_realtime` publication since migration 0206. The policies in §2 are what make the
-- in-app channel actually work.
--
-- The write side stays closed on purpose: no INSERT policy exists on `comms.notifications`. Rows
-- are created ONLY by `comms.fn_notify` (SECURITY DEFINER) or the service role. A client cannot
-- forge a notification for itself or anyone else.
-- =============================================================================================

-- #region 1. Grants — the new tables (0200's blanket comms grant predates them)
GRANT SELECT ON TABLE comms.notification_types TO authenticated;

GRANT ALL ON TABLE comms.notification_types TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE comms.notification_category_prefs TO authenticated;

GRANT ALL ON TABLE comms.notification_category_prefs TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE comms.notification_type_mutes TO authenticated;

GRANT ALL ON TABLE comms.notification_type_mutes TO service_role;

GRANT SELECT ON TABLE comms.notification_deliveries TO authenticated;

GRANT ALL ON TABLE comms.notification_deliveries TO service_role;

GRANT SELECT ON TABLE comms.notification_queue TO authenticated;

GRANT ALL ON TABLE comms.notification_queue TO service_role;

GRANT SELECT ON TABLE comms.notification_digests TO authenticated;

GRANT ALL ON TABLE comms.notification_digests TO service_role;

-- Provider callbacks and suppressions are operational data. `authenticated` gets a read on its own
-- suppressions only (so the settings screen can explain "we stopped emailing you because…"), and
-- no access at all to raw gateway events.
GRANT SELECT ON TABLE comms.channel_suppressions TO authenticated;

GRANT ALL ON TABLE comms.channel_suppressions TO service_role;

-- The invitation-mail opt-out list (PJ-17, Decision #753) holds hashed addresses of people with no
-- account; only the definer doors read or write it, and operators count reports as the service role.
-- No client role reads it, so the schema's default grant is taken back.
REVOKE ALL ON TABLE comms.invite_mail_opt_outs FROM anon, authenticated;

GRANT ALL ON TABLE comms.invite_mail_opt_outs TO service_role;

GRANT ALL ON TABLE comms.delivery_events TO service_role;

-- "No access at all to raw gateway events", made true: 00002500's `GRANT ALL ON ALL TABLES IN SCHEMA
-- comms TO authenticated` reached this table too, and only its policy-less RLS stood in the way.
REVOKE ALL ON TABLE comms.delivery_events FROM authenticated;
-- #endregion

-- #region 2. Column-scoped UPDATE and INSERT — what a row policy cannot say
-- 00002500 grants `ALL ON ALL TABLES IN SCHEMA comms` to `authenticated`. An UPDATE policy answers
-- WHOSE row may change, never WHICH columns, so on the two comms tables carrying an own-row UPDATE
-- policy over server-authored content the blanket grant made that content writable:
--
--  · comms.notifications ("Users update own notification state", 00002012) — a recipient could
--    rewrite their own title, body, action_url, category or payload, i.e. forge a platform message
--    (a fake "Payout failed — re-enter your bank details at <url>") inside the trusted inbox. The
--    recipient's genuine state is three timestamps; everything else is written by comms.fn_notify
--    (SECURITY DEFINER), which runs as its owner and is unaffected. The inbox RPCs in 00001310 §8 are
--    SECURITY INVOKER and touch only these three columns.
--  · comms.project_messages ("edit_own_messages", 00002012) — a sender could clear pii_masked /
--    pii_categories (unmasking during the protected phase), backdate created_at, flip
--    has_attachments / is_audio, or re-home the message to another channel they belong to. Editing is
--    body + Delta + the two soft-state stamps.
--
-- Audited and left as they are: notification_prefs, notification_category_prefs,
-- notification_type_mutes, auto_responses and device_tokens are the caller's own settings with no
-- server-authored column a rewrite could forge (device_tokens.failure_count is also reset by
-- comms.register_device, so writing it grants nothing new). Every other comms table has no UPDATE
-- policy, which RLS reads as deny.
--
-- Order matters: revoking the table-level privilege also drops column-level ones, so REVOKE first.
REVOKE UPDATE ON TABLE comms.notifications FROM authenticated;

GRANT UPDATE (read_at, seen_at, archived_at) ON TABLE comms.notifications TO authenticated;

-- No client UPDATE on either message table (PROJECTS CH1). The edit this section once column-scoped
-- (body, body_delta, edited_at, deleted_at) moved to comms.edit_message and comms.delete_message
-- (00001300), definers that keep the replaced words first; with no UPDATE privilege left, a direct
-- write is refused 42501 instead of passing the policy (project_messages) or silently matching no
-- row (dm_messages, which never had an UPDATE policy).
REVOKE UPDATE ON TABLE comms.project_messages FROM authenticated;

REVOKE UPDATE ON TABLE comms.dm_messages FROM authenticated;

-- Message revisions are evidence (00000016): no client reads or writes one. The doors write them
-- and the vault and operators read them through definers.
REVOKE ALL ON TABLE comms.message_revisions FROM anon, authenticated;

-- INSERT is column-scoped on both message tables for the same reason (SEC L5). An INSERT policy
-- answers whether the sender may post into this room, never which columns a post may set, so the
-- blanket grant let a client insert `created_at` (backdating dispute evidence), `edited_at`,
-- `deleted_at`, or `pii_masked` / `pii_categories` (the mask triggers own those). A post names its
-- room, its author (the policies pin it to the caller), its words, its reply and its two media flags;
-- a DM may also name the project or service it is about, which comms.fn_dm_protected_project can only
-- turn into MORE masking. Everything else is a default or a trigger's. The definer doors
-- (send_request_message, the auto-reply) run as their owner and are unaffected.
REVOKE INSERT ON TABLE comms.project_messages FROM authenticated;

GRANT INSERT (channel_id, sender_user_id, body, body_delta, reply_to_id, has_attachments, is_audio)
    ON TABLE comms.project_messages TO authenticated;

REVOKE INSERT ON TABLE comms.dm_messages FROM authenticated;

GRANT INSERT (thread_id, sender_user_id, project_id, service_id, body, body_delta, reply_to_id, has_attachments, is_audio)
    ON TABLE comms.dm_messages TO authenticated;

-- comms.dm_threads takes no client write at all: every thread is opened, renamed, photographed and
-- archived by a definer door (00001300), and no INSERT or UPDATE policy exists. Its address (`ref`)
-- and its derived summary (`last_message_at`, `last_message_id`) are the triggers' alone, so the
-- write privilege goes too, and no column is granted back: a client write that names any column is
-- refused outright (42501) instead of an UPDATE RLS quietly matches to no row.
REVOKE INSERT, UPDATE ON TABLE comms.dm_threads FROM authenticated;

-- comms.project_channel_reads takes no client write either: comms.mark_room_read (00001300) is its one
-- writer and the table has no INSERT, UPDATE or DELETE policy. The privilege goes too, so a direct
-- write is refused outright (42501) rather than matched by RLS to no row.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE comms.project_channel_reads FROM authenticated;

-- comms.dm_thread_projects likewise: comms.bring_dm_into_project and comms.take_dm_out_of_project are
-- its only writers (Decision #560).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE comms.dm_thread_projects FROM authenticated;

-- comms.message_reaction_changes likewise: comms.tg_stamp_reaction_change is its one writer (PRD-E20).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE comms.message_reaction_changes FROM authenticated;
-- #endregion

-- comms notification view grants → 00003005_permissions_view_grants.sql (views, Category 3).


-- --- from 20260724100000_scheduling_schema_availability.sql ---

GRANT SELECT ON TABLE scheduling.schedules TO anon,
authenticated;

GRANT SELECT ON TABLE scheduling.availability_rules TO anon,
authenticated;

GRANT SELECT ON TABLE scheduling.blackout_dates TO anon,
authenticated;

GRANT
INSERT,
UPDATE,
DELETE ON TABLE scheduling.schedules TO authenticated;

GRANT
INSERT,
UPDATE,
DELETE ON TABLE scheduling.availability_rules TO authenticated;

GRANT
INSERT,
UPDATE,
DELETE ON TABLE scheduling.blackout_dates TO authenticated;

GRANT ALL ON TABLE scheduling.schedules TO service_role;

GRANT ALL ON TABLE scheduling.availability_rules TO service_role;

GRANT ALL ON TABLE scheduling.blackout_dates TO service_role;

-- Availability presets (Decision #217). Column-level on the preset: a client names, describes and
-- defaults a preset, but never stamps its compiled window (replace_preset_occurrences does) nor
-- archives it outside archive_availability_preset (which unbinds the services first). No DELETE —
-- presets are archived. Rules and bands are replaced wholesale by save_availability_preset (an
-- invoker), hence DELETE on those. Occurrences are read-only to the client.
GRANT SELECT ON TABLE scheduling.availability_presets TO authenticated;

GRANT INSERT (schedule_id, scope, blueprint_id, name, description, is_default)
ON TABLE scheduling.availability_presets TO authenticated;

GRANT UPDATE (name, description, is_default) ON TABLE scheduling.availability_presets TO authenticated;

GRANT
SELECT,
INSERT,
UPDATE,
DELETE ON TABLE scheduling.recurrence_rules TO authenticated;

GRANT
SELECT,
INSERT,
UPDATE,
DELETE ON TABLE scheduling.recurrence_rule_bands TO authenticated;

GRANT SELECT ON TABLE scheduling.availability_occurrences TO authenticated;

GRANT ALL ON TABLE scheduling.availability_presets TO service_role;

-- Routines (Decision #389). Column-level: a client names, cadences and archives a routine, but never
-- moves it to another schedule, nor writes `metadata`, which nothing authors yet. No DELETE: archived.
GRANT SELECT ON TABLE scheduling.routines TO authenticated;

GRANT INSERT (schedule_id, name, color_token, behavior, recurrence_rule)
ON TABLE scheduling.routines TO authenticated;

GRANT UPDATE (name, color_token, behavior, recurrence_rule, is_active)
ON TABLE scheduling.routines TO authenticated;

GRANT ALL ON TABLE scheduling.routines TO service_role;

GRANT ALL ON TABLE scheduling.recurrence_rules TO service_role;

GRANT ALL ON TABLE scheduling.recurrence_rule_bands TO service_role;

GRANT ALL ON TABLE scheduling.availability_occurrences TO service_role;


-- --- integrations: connectors ---

GRANT SELECT ON TABLE integrations.providers TO anon,
authenticated;

GRANT ALL ON TABLE integrations.providers TO service_role;

-- Deliberately NO grant to `authenticated` and NO policy: the connection + token store is
-- definer-only. Clients read integrations.v_my_connections (Category 3).
GRANT ALL ON TABLE integrations.user_connections TO service_role;

-- The token VAULT and every operational table are service-role only — no anon/authenticated grant.
GRANT ALL ON TABLE integrations.connection_secrets TO service_role;
-- The erasure's revocation outbox (PRD-C38) holds the same sealed tokens: service role only.
GRANT ALL ON TABLE integrations.erased_grants TO service_role;
GRANT ALL ON TABLE integrations.consent_states TO service_role;
GRANT ALL ON TABLE integrations.connection_sync_state TO service_role;
GRANT ALL ON TABLE integrations.webhook_subscriptions TO service_role;
GRANT ALL ON TABLE integrations.webhook_deliveries TO service_role;

GRANT SELECT ON TABLE integrations.connection_audit TO authenticated;

GRANT ALL ON TABLE integrations.connection_audit TO service_role;

-- --- integrations: plugin ecosystem ---
-- Catalogues are public-readable reference data.
GRANT SELECT ON TABLE integrations.extension_points TO anon,
authenticated;

GRANT SELECT ON TABLE integrations.plugin_scopes TO anon,
authenticated;

-- Publishers (authenticated) create/update their own plugins + versions; RLS scopes to own rows.
GRANT SELECT, INSERT, UPDATE ON TABLE integrations.plugins TO authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE integrations.plugin_versions TO authenticated;

-- Installers create/update their own installations; uninstall is a soft UPDATE.
GRANT SELECT, INSERT, UPDATE ON TABLE integrations.plugin_installations TO authenticated;

GRANT SELECT ON TABLE integrations.plugin_audit TO authenticated;

-- plugin_grants holds hashed client secrets → service-role only, no anon/authenticated grant.
GRANT ALL ON TABLE integrations.extension_points TO service_role;
GRANT ALL ON TABLE integrations.plugin_scopes TO service_role;
GRANT ALL ON TABLE integrations.plugins TO service_role;
GRANT ALL ON TABLE integrations.plugin_versions TO service_role;
GRANT ALL ON TABLE integrations.plugin_installations TO service_role;
GRANT ALL ON TABLE integrations.plugin_grants TO service_role;
GRANT ALL ON TABLE integrations.plugin_audit TO service_role;


-- --- from 20260724102000_scheduling_events.sql ---

-- Column-level: the meeting ROOM (meeting_url, meeting_passcode, meeting_details) is withheld from
-- every client role. RLS is row-level, and the rows a member may see (a project's meetings) are not
-- the rows whose room they may hold; a party reads the room through scheduling.get_event_rooms. anon
-- reads no event row at all (no policy): a visitor's free/busy is scheduling.get_free_busy.
GRANT SELECT (
    id, schedule_id, project_id, channel_id, kind, status, title, starts_at, ends_at, all_day,
    is_masked, accent, location, description, meeting_provider, meeting_provider_label,
    meeting_pending, meta, attendee_count, capacity, href, source_connection_id, external_event_id,
    external_sync, source_session_event_id, recurrence_rule, recurrence_parent_id, recurrence_exdates,
    routine_id, availability_behavior, created_by, created_at, updated_at, archived_at
) ON TABLE scheduling.events TO authenticated;

GRANT
INSERT,
UPDATE,
DELETE ON TABLE scheduling.events TO authenticated;

GRANT ALL ON TABLE scheduling.events TO service_role;

-- Event coordination: read by the event's parties under RLS, written only by the service role (see
-- the policies in 00002015 for why there is no client write path).
GRANT SELECT ON TABLE scheduling.event_reschedules,
scheduling.reschedule_proposals,
scheduling.proposal_votes,
scheduling.event_history,
scheduling.event_attachments TO authenticated;

-- Every column but `email`: RLS admits every party to a seat row, and one guest's address is not
-- another guest's to read.
GRANT SELECT (
    id, event_id, user_id, role, response, responded_at, note, archived_at, created_at, updated_at
) ON TABLE scheduling.event_attendees TO authenticated;

GRANT ALL ON TABLE scheduling.event_attendees,
scheduling.event_reschedules,
scheduling.reschedule_proposals,
scheduling.proposal_votes,
scheduling.event_history,
scheduling.event_attachments TO service_role;

-- A person's own alerts: written by them under RLS (Decision #388).
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE scheduling.event_reminders TO authenticated;

GRANT ALL ON TABLE scheduling.event_reminders TO service_role;


-- --- from 20260724103000_scheduling_discovery_calls.sql ---

-- Column-level for a visitor: what a call offer shows and the guards the slot grid is drawn under
-- (both read with the anonymous client), and NOT the anti-abuse settings — the weekly cap, the
-- cooldown, whether the host auto-confirms — which tell a requester exactly how to game them, nor the
-- host's preferred provider. The definer gate (fn_call_request_refusal) reads every column regardless.
GRANT SELECT (
    schedule_id, accepts_calls, courtesy_enabled, courtesy_duration_minutes, paid_enabled,
    paid_duration_minutes, fee_amount_minor, fee_currency, buffer_before_minutes, buffer_after_minutes,
    min_notice_minutes, max_advance_days, agenda_required
) ON TABLE scheduling.call_settings TO anon, authenticated;

-- The owner's Availability editor reads the whole row through scheduling.get_own_call_settings
-- (audit S-16) and writes it under the "Manage call settings" policy, so a signed-in stranger reads
-- no more of it than a visitor does.

GRANT
INSERT,
UPDATE,
DELETE ON TABLE scheduling.call_settings TO authenticated;

-- Read-only to the client: a call is requested by scheduling.request_discovery_call; there is no
-- client INSERT or UPDATE policy (00002015).
-- Column-level, like scheduling.events: a call's room is withheld, and a party joins through /meet.
GRANT SELECT (
    id, host_schedule_id, host_user_id, requester_user_id, call_type, status, proposed_start,
    proposed_end, proposed_by, confirmed_start, confirmed_end, requester_timezone, agenda,
    service_blueprint_id, provider_slug, connection_id, event_id, fee_amount_minor, fee_currency,
    payment_ref, escrow_id, refund_amount_minor, penalty_amount_minor, proposed_at, responded_at,
    confirmed_at, cancelled_at, cancelled_by, cancellation_reason, is_late_cancel, completed_at,
    no_show_party, reschedule_count, created_at, updated_at
) ON TABLE scheduling.discovery_calls TO authenticated;

GRANT SELECT ON TABLE scheduling.call_attendance TO authenticated;

GRANT SELECT ON TABLE scheduling.call_audit TO authenticated;

GRANT ALL ON TABLE scheduling.call_settings TO service_role;

GRANT SELECT ON TABLE scheduling.call_platforms TO anon,
authenticated;

GRANT
INSERT,
UPDATE,
DELETE ON TABLE scheduling.call_platforms TO authenticated;

GRANT ALL ON TABLE scheduling.call_platforms TO service_role;

GRANT ALL ON TABLE scheduling.discovery_calls TO service_role;

GRANT ALL ON TABLE scheduling.call_attendance TO service_role;

GRANT ALL ON TABLE scheduling.call_audit TO service_role;

GRANT ALL ON TABLE scheduling.rooms TO service_role;

GRANT ALL ON TABLE scheduling.room_registrants TO service_role;

GRANT ALL ON TABLE scheduling.presence_events TO service_role;

GRANT ALL ON TABLE scheduling.guest_links TO service_role;

GRANT ALL ON TABLE scheduling.guest_mail TO service_role;

GRANT ALL ON TABLE scheduling.guest_mail_opt_outs TO service_role;

GRANT ALL ON TABLE scheduling.guest_mail_quota TO service_role;

GRANT ALL ON TABLE scheduling.event_mirrors TO service_role;
GRANT ALL ON TABLE scheduling.connected_event_details TO service_role;


-- --- from 20260724110000_analytics_event_substrate.sql ---

GRANT SELECT ON TABLE analytics.event_catalogue TO authenticated;

GRANT ALL ON TABLE analytics.event_catalogue TO service_role;

GRANT SELECT ON TABLE analytics.events TO authenticated;

GRANT ALL ON TABLE analytics.events TO service_role;

GRANT SELECT ON TABLE analytics.daily_rollups TO authenticated;

GRANT ALL ON TABLE analytics.daily_rollups TO service_role;

-- analytics.v_unregistered_events grant → 00003005_permissions_view_grants.sql (view, Category 3).


-- --- from 20260724111000_standing_reputation.sql ---

GRANT SELECT ON TABLE org.standing_levels TO authenticated;

GRANT ALL ON TABLE org.standing_levels TO service_role;

GRANT SELECT ON TABLE org.entity_standing TO authenticated;

GRANT ALL ON TABLE org.entity_standing TO service_role;

GRANT SELECT ON TABLE org.standing_events TO authenticated;

GRANT ALL ON TABLE org.standing_events TO service_role;

-- The Standing sweep's marks (Decision #609): written by trigger definers, drained by the sweep.
GRANT ALL ON TABLE org.standing_refresh_queue TO service_role;

GRANT SELECT ON TABLE org.create_mastery TO authenticated;

GRANT ALL ON TABLE org.create_mastery TO service_role;

GRANT SELECT ON TABLE org.achievements TO authenticated;

GRANT ALL ON TABLE org.achievements TO service_role;

GRANT SELECT ON TABLE org.entity_achievements TO authenticated;

GRANT ALL ON TABLE org.entity_achievements TO service_role;

GRANT SELECT ON TABLE org.quality_streaks TO authenticated;

GRANT ALL ON TABLE org.quality_streaks TO service_role;


-- --- from 20260724112000_billing_plans_entitlements.sql ---

GRANT SELECT ON TABLE finance.plans TO authenticated;

GRANT ALL ON TABLE finance.plans TO service_role;

GRANT SELECT ON TABLE finance.plan_prices TO authenticated;

GRANT ALL ON TABLE finance.plan_prices TO service_role;

GRANT SELECT ON TABLE finance.plan_entitlements TO authenticated;

GRANT ALL ON TABLE finance.plan_entitlements TO service_role;

GRANT SELECT ON TABLE finance.subscriptions TO authenticated;

GRANT ALL ON TABLE finance.subscriptions TO service_role;

GRANT SELECT ON TABLE finance.subscription_events TO authenticated;

GRANT ALL ON TABLE finance.subscription_events TO service_role;

GRANT SELECT ON TABLE finance.entitlement_grants TO authenticated;

GRANT ALL ON TABLE finance.entitlement_grants TO service_role;

GRANT SELECT ON TABLE finance.standing_commission_tiers TO authenticated;

GRANT ALL ON TABLE finance.standing_commission_tiers TO service_role;

GRANT SELECT ON TABLE finance.negotiated_rates TO authenticated;

GRANT ALL ON TABLE finance.negotiated_rates TO service_role;


-- --- from 20260724113000_entitlements_allowances_enforcement.sql ---

GRANT SELECT ON TABLE finance.allowance_periods TO authenticated;

GRANT ALL ON TABLE finance.allowance_periods TO service_role;

GRANT SELECT ON TABLE finance.allowance_ledger TO authenticated;

GRANT ALL ON TABLE finance.allowance_ledger TO service_role;


-- --- finance: basket, wishlist & saved cards ---
-- DELETE is granted here, unlike every sibling finance table, and the reason is that these three
-- hold PRE-transaction state. Root CLAUDE.md §5 ("nothing is hard-deleted, use Archived") governs
-- lifecycle entities and financial records; a basket line is neither — it is an intent that has
-- never moved money, and removing an item from a cart is genuinely a delete, not an archive. The
-- soft path still exists where it means something: `saved_for_later` keeps a line without buying it.
-- Nothing downstream of checkout is deletable: escrows, transactions and invoices keep their
-- append-only posture untouched.

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE finance.baskets TO authenticated;

GRANT ALL ON TABLE finance.baskets TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE finance.basket_items TO authenticated;

GRANT ALL ON TABLE finance.basket_items TO service_role;

-- No INSERT: a card is saved by the processor's handshake. DELETE stays — removing a saved card is
-- the owner's call, and a saved card has never moved money.
GRANT SELECT, UPDATE, DELETE ON TABLE finance.saved_cards TO authenticated;

GRANT ALL ON TABLE finance.saved_cards TO service_role;


-- --- finance: the ledger and commerce tables (the move off fixtures, 2026-09-23) ---
-- The schema is exposed to PostgREST (00002500). Every client grant here is SELECT: money moves only
-- through SECURITY DEFINER functions, so no client role holds a write on the ledger, an order, an
-- invoice or a payout. `buyer_details` is the one exception, the buyer's own form. `promo_codes` and
-- `ratings` get no client grant at all (see 00002001) — only the service role and definer functions.

GRANT SELECT ON TABLE finance.wallets TO authenticated;

GRANT SELECT ON TABLE finance.transactions TO authenticated;

GRANT SELECT ON TABLE finance.payouts TO authenticated;

GRANT SELECT ON TABLE finance.payout_accounts TO authenticated;

GRANT SELECT ON TABLE finance.orders TO authenticated;

GRANT SELECT ON TABLE finance.order_lines TO authenticated;

GRANT SELECT ON TABLE finance.invoices TO authenticated;

GRANT SELECT ON TABLE finance.invoice_line_items TO authenticated;

GRANT SELECT ON TABLE finance.disputes TO authenticated;

GRANT SELECT ON TABLE finance.dispute_messages TO authenticated;

GRANT SELECT ON TABLE finance.dispute_evidence TO authenticated;

GRANT SELECT ON TABLE finance.contribution_agreements TO authenticated;

GRANT SELECT ON TABLE finance.payout_splits TO authenticated;

GRANT SELECT ON TABLE finance.spending_limits TO authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE finance.buyer_details TO authenticated;

GRANT ALL ON TABLE finance.wallets, finance.payouts, finance.payout_accounts,
    finance.orders, finance.order_lines, finance.invoices, finance.invoice_line_items,
    finance.disputes, finance.dispute_messages, finance.dispute_evidence, finance.contribution_agreements,
    finance.payout_splits, finance.spending_limits, finance.buyer_details, finance.promo_codes,
    finance.ratings
TO service_role;

-- A tax calculation is the server's record of what Stripe Tax answered (Decision #490): no client
-- reads or writes it; finance.place_wallet_order reads it as its definer.
GRANT ALL ON TABLE finance.tax_calculations TO service_role;

-- The tax inside the platform's own fees (LEGAL LG8, Decision #649): written and read only by the 00001270
-- definers, so no client role holds any grant on it.
REVOKE ALL ON TABLE finance.fee_taxes FROM anon, authenticated;
GRANT ALL ON TABLE finance.fee_taxes TO service_role;

-- What promoted clicks cost (Decision #770): written only by finance.fn_settle_promotions.
REVOKE ALL ON TABLE finance.promotion_charges FROM anon, authenticated;
GRANT ALL ON TABLE finance.promotion_charges TO service_role;

-- The ledger is append-only (Decision #186): the service role reads and appends, never rewrites. The
-- trigger in 00001830 is the guarantee; this keeps the grant from claiming otherwise.
GRANT SELECT, INSERT ON TABLE finance.transactions TO service_role;

-- The inbound card-payment log (Stripe Phase 1, Decision #125): SELECT only, filtered by its policy
-- in 00002013. Started, bound, settled and failed exclusively through the 00001230 definers.
GRANT SELECT ON TABLE finance.inbound_payments TO authenticated;

GRANT ALL ON TABLE finance.inbound_payments TO service_role;

-- FX quotes and conversions (Decision #435): SELECT under their policies in 00002013; written only by the
-- 00001240 doors. A conversion is append-only (00001830), so the service role reads and appends.
GRANT SELECT ON TABLE finance.fx_quotes, finance.fx_conversions TO authenticated;

GRANT ALL ON TABLE finance.fx_quotes TO service_role;

GRANT SELECT, INSERT ON TABLE finance.fx_conversions TO service_role;

-- Processor customers (Decision #126): definer-only, so no client grant at all.
REVOKE ALL ON TABLE finance.processor_customers FROM anon, authenticated;
GRANT ALL ON TABLE finance.processor_customers TO service_role;
REVOKE ALL ON TABLE finance.subscription_invoices FROM anon, authenticated;
GRANT ALL ON TABLE finance.subscription_invoices TO service_role;

-- AML monitoring signals (Decision #529): written only by the money-path definers and read only through
-- finance.read_aml_signals, so no role but the owner holds the table, the service role included.
REVOKE ALL ON TABLE finance.aml_signals FROM PUBLIC, anon, authenticated, service_role;


-- --- files: asset management (anon reach for the public tier) ---
-- `anon` already holds USAGE on the `files` schema (00002500) but no table grant, so the anon
-- policy in 00002011 would have been unreachable. This is the schema's ONLY anon table grant and it
-- is SELECT-only; row-level exposure is still governed entirely by the policy, which admits nothing
-- but `visibility = 'public'` and not-soft-deleted.
GRANT SELECT ON TABLE files.items TO anon;

-- ⚠️ files.share_links deliberately gets NO anon or authenticated table grant. A share SLUG is a
-- credential, and RLS filters rows without being able to require that the caller already knew one —
-- so a visitor grant here would permit `SELECT slug FROM files.share_links`, i.e. harvesting every
-- live share credential on the platform. The one sanctioned visitor operation is the definer
-- resolver files.fn_resolve_share(slug), which takes the slug as INPUT (00001160 / 00002510). Same
-- structural discipline as integrations.connection_secrets. DO NOT add a grant here.

-- `authenticated` and `service_role` already hold their grants on every files table through the
-- schema-wide GRANT in 00002500 — deliberately not restated here. What keeps the audit and rollup
-- tables safe is not a narrower grant, it is that RLS is on and no INSERT/UPDATE policy exists for
-- them (00002011): the write path is the SECURITY DEFINER trigger and the fat backend, full stop.

-- files.item_holds (T&S H1, #731) is the one exception: a server-only table with no policy at all,
-- written by files.hold_known_image and read only by the purge, erasure and /contact guards. No client
-- role keeps the schema-wide grant on it: a client read or write is refused outright (42501).
REVOKE ALL ON TABLE files.item_holds FROM PUBLIC, anon, authenticated;


-- --- reviews: read by anyone, written through the doors only (Decision #487) ---
--
-- SELECT on the reviews themselves; the policy (00002018) shows visible rows only. No client role
-- writes: every write is a definer in 00001670. The reminder ledger is the reminder job's alone.
GRANT SELECT ON TABLE reviews.entity_reviews TO anon, authenticated;
-- A client party's Client Trust Score, read as its policy allows (from 3 reviews, Decision #486); its
-- one writer is reviews.fn_recompute_client_trust. reviews.client_trust_consents takes no client grant.
GRANT SELECT ON TABLE reviews.client_trust_scores TO anon, authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA reviews TO service_role;


-- --- catalogue: the seller publication layer (discovery reads it live, 2026-09-22) ---
--
-- SELECT to both client roles on every table; row-level visibility is 00002020's job ("published is
-- public, everything else is its owner's"). The three subject tables carry public copy, so no client
-- writes them (T&S SN4; Decisions #621 (C), #650 (A)): the catalogue service screens the text and its
-- definer doors write it. A listing keeps one client column, `updated_at`, which the INVOKER
-- catalogue.apply_listing_media touches (and locks the row for). A listing's tags and its seller's
-- collection names are public words too (PRD-D18, under the same ruling; #737): catalogue.save_listing is
-- their one writer, after the service has screened them, so no client role writes either table. The
-- other child and junction tables keep the full set, where removing a skill or reordering a gallery IS
-- a delete and no word is written.
GRANT SELECT ON ALL TABLES IN SCHEMA catalogue TO anon, authenticated;

GRANT UPDATE (updated_at) ON catalogue.listings TO authenticated;

GRANT INSERT, UPDATE, DELETE ON catalogue.listing_media,
catalogue.listing_skills,
catalogue.collection_listings TO authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA catalogue TO service_role;

-- A bought product (Decision #488) is never a signed-out read: the schema-wide SELECT above reaches
-- `anon` too, so it is taken back here. `authenticated` keeps SELECT only (00002020: the holder and
-- the seller); every write is a definer.
REVOKE ALL ON catalogue.product_versions, catalogue.entitlements FROM anon;
-- A session plan version (MARKETPLACE SC12, Decision #638) likewise: the seller's SELECT only, every
-- write the freeze's.
REVOKE ALL ON catalogue.session_plan_versions FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON catalogue.session_plan_versions FROM authenticated;
-- A request to sell (MARKETPLACE SC7) is never a signed-out read, and its writes are definers.
REVOKE ALL ON catalogue.sale_requests FROM anon;
-- A registry token (MARKETPLACE SC9 phase 6, Decision #656) is never a signed-out read; its holder reads
-- every column but the hash, and every write is one of the two doors (00001170).
REVOKE ALL ON catalogue.licence_tokens FROM anon, authenticated;
GRANT SELECT (id, entitlement_id, label, last_used_at, revoked_at, created_at) ON catalogue.licence_tokens TO authenticated;
-- A sale-original check (MARKETPLACE SC9 phase 2, Decision #658) is the catalogue service's record and the
-- publish freeze's input: no client role reads or writes it, so a seller never writes their own verdict.
REVOKE ALL ON catalogue.sale_original_checks FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON catalogue.sale_requests FROM authenticated;


-- --- editorial + community (Decision #274) ---
--
-- No schema-wide grant to a client role, on purpose: a table in either schema is reachable by
-- `anon` / `authenticated` only once its surface's region below names it, with the narrowest verbs it
-- needs — SELECT on an editorial table (its rows are written by the generated seed migrations and
-- the service role, never a client); for community, SELECT where the surface reads directly and
-- nothing at all where a definer door writes. Never `GRANT ALL` to a client role here: ALL carries
-- TRUNCATE, which RLS does not bound (Decision #83). The service role holds every table of both
-- schemas, including the ones a region adds later, because this runs after every table exists.
GRANT ALL ON ALL TABLES IN SCHEMA editorial, community TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA editorial, community TO service_role;

-- #region [editorial.help]
-- Read-only for both client roles; the help_articles_select_published policy decides which rows.
GRANT SELECT ON editorial.help_categories, editorial.help_articles TO anon, authenticated;
-- #endregion


-- #region [editorial.changelog]
-- Read-only for the client roles; the SELECT policy (00002021) decides which releases they see.
GRANT SELECT ON editorial.changelog_releases TO anon, authenticated;
-- #endregion


-- #region [editorial.articles]
GRANT SELECT ON editorial.article_authors, editorial.articles TO anon, authenticated;
-- #endregion


-- #region [community.newsletter]
-- ⚠️ community.newsletter_subscriptions gets NO anon or authenticated grant, and must never get one:
-- every row is an address paired with its unsubscribe token (00002021). The service role's grant
-- above is the only privilege on it; community.subscribe_newsletter is its one writer.
-- #endregion


-- #region [community.help_feedback]
-- community.help_feedback gets NO anon or authenticated grant: votes are written only through
-- community.submit_help_feedback (00002510) and read only by the service role.
-- #endregion


-- #region [community.feedback]
-- Reads only, column by column; no client role holds INSERT, UPDATE or DELETE on any board table —
-- every write is a definer door. Withheld from clients: an idea's `pii_categories` (screening
-- evidence) and `team_response_by`, and a history row's `actor_id` and `note` (operator-side).
GRANT SELECT (
    id, slug, title, impact, body, category, status, author_id, vote_count, team_response,
    team_response_at, created_at, updated_at, status_changed_at, archived_at
) ON community.feedback_ideas TO anon, authenticated;
GRANT SELECT (idea_id, user_id, created_at) ON community.feedback_votes TO authenticated;
GRANT SELECT (id, idea_id, from_status, to_status, created_at)
    ON community.feedback_status_events TO anon, authenticated;
-- #endregion


-- --- projects: what a signed-out visitor may read about a PUBLIC project ---
--
-- Exactly the tables the public project page and the discovery card read, and SELECT only. Each is
-- already governed by a `TO public` policy scoped to `status = 'active' AND visibility = 'public'`
-- (00002011), except `project_required_skills`, whose public policy lands beside this grant. Nothing
-- about a project's tickets, money, members or messages is reachable from here.
GRANT SELECT ON projects.projects,
projects.project_stages,
projects.stage_staffing_roles,
projects.stage_open_seats,
projects.stage_open_seat_skills,
projects.project_required_skills TO anon;

-- --- projects: a project's brief is public copy (T&S SN4; Decisions #621 (C), #650 (B)) ---
--
-- No client inserts a project (projects.create_project is the service's definer) or writes its brief
-- (title, description, description_text, screening_questions): the project service screens the brief
-- and writes it through projects.save_project_brief. Every other column stays writable by the setup
-- save (projects.apply_write_batch, INVOKER), under the "Reviewers can update their projects" policy.
-- A column added later is not in this list until it is named here: closed by default.
REVOKE INSERT, UPDATE ON projects.projects FROM authenticated;
GRANT UPDATE (
    client_business_id, owner_user_id, owner_team_id, owner_enterprise_id, client_user_id, slug, format,
    structure_variation, session_kind, status, industry_category_id, visibility, publish_visibility,
    currency, auto_fund_override, budget_type, budget_amount_cents, timeline_preset,
    target_project_start_date, ip_ownership_mode, nda_required, nda_source, nda_document_id,
    portfolio_display_rights, location_restriction, language_requirement, allow_deadline_bonuses,
    is_personal, updated_at, handover_unlocked_at, source_blueprint_id, last_activity_at, archived_at
) ON projects.projects TO authenticated;

-- --- projects: an engagement's terms are the parties' (Decision #671) ---
--
-- The schema-wide grant (00002500) is narrowed to what projects.save_project_terms (INVOKER) writes:
-- the contract choice, its document, the addendum and the custom-terms acknowledgment (Decision
-- #778). The key is set on insert and never re-pointed, and nothing deletes a terms row. Never
-- granted to anon: the table exists to keep this off the public listing read.
REVOKE ALL ON projects.project_terms FROM anon, authenticated;
GRANT SELECT ON projects.project_terms TO authenticated;
GRANT INSERT (project_id, contract_source, contract_document_id, contract_addendum,
    contract_acknowledged_at, contract_acknowledged_by)
    ON projects.project_terms TO authenticated;
GRANT UPDATE (contract_source, contract_document_id, contract_addendum,
    contract_acknowledged_at, contract_acknowledged_by, updated_at)
    ON projects.project_terms TO authenticated;

-- --- projects: a ticket's files (Decision #679) ---
--
-- Read under RLS by the ticket's parties; written only by projects.change_ticket_attachments and
-- projects.copy_deliverables_to_source (definers), so the schema-wide grant (00002500) is taken back to
-- SELECT. Never granted to anon.
REVOKE ALL ON projects.ticket_attachments FROM anon, authenticated;
GRANT SELECT ON projects.ticket_attachments TO authenticated;

-- A project's reference files: a client inserts the link and nothing else. The two carried marks open
-- the file to the project's team (files.fn_can_read), so only projects.create_project writes them. No
-- UPDATE: every other column is part of the key, so re-pointing is a DELETE and an INSERT.
REVOKE INSERT, UPDATE ON projects.project_attachments FROM anon, authenticated;
GRANT INSERT (project_id, attachment_id) ON projects.project_attachments TO authenticated;

-- --- marketplace: a service card's copy is public copy (T&S SN4, #621 (C)) ---
--
-- The schema-wide grant (00002500) is taken back for the blueprint: its copy is written by the
-- catalogue doors alone. Two client paths still write it as the seller: catalogue.apply_listing_media
-- (INVOKER) sets the cover, and the availability console binds a preset; the UPDATE policy still
-- holds them to the seller's own blueprint.
REVOKE INSERT, UPDATE ON marketplace.service_blueprints FROM anon, authenticated;
GRANT UPDATE (cover_file_id, availability_preset_id, updated_at) ON marketplace.service_blueprints TO authenticated;

-- --- marketplace: promotions (Decision #770) ---
--
-- Every write is a door's. A signed-in sponsor reads their own flights (00002018); who saw or clicked one,
-- and what a niche's clicks cost and deliver, is the server's alone.
REVOKE ALL ON marketplace.promoted_placements FROM anon, authenticated;
GRANT SELECT ON marketplace.promoted_placements TO authenticated;
REVOKE ALL ON marketplace.promotion_events, marketplace.promotion_daily, marketplace.promotion_slots,
marketplace.promotion_rate_cards, marketplace.promotion_mutes FROM anon, authenticated;
GRANT ALL ON marketplace.promotion_events, marketplace.promotion_daily, marketplace.promotion_slots,
marketplace.promotion_rate_cards, marketplace.promotion_mutes TO service_role;

-- --- marketplace: the buyer questions' answered versions (Decision #780) ---
-- Written by a trigger and read by definers; no client touches it.
REVOKE ALL ON marketplace.intake_revisions FROM anon, authenticated;
GRANT ALL ON marketplace.intake_revisions TO service_role;


-- --- projects: seats and the roster are door-written (PROJECTS ST5, Decision #139) ---
--
-- A stage is never assigned, and a project never opened to someone, without that person's
-- acceptance. A seat is written by assign_from_application, fn_apply_invitation_decision, create_stage,
-- set_project_status, remove_project_member and the instantiation writer; a participant row by
-- create_project, those same hiring doors, set_member_role and set_ticket_manager. Every one is
-- SECURITY DEFINER. With 00002500's blanket grant an owner could INSERT any freelancer's seat at any
-- status, or a participant row, straight through PostgREST; both tables go back to SELECT for the
-- client roles, read under their "View …" policies (00002011).
REVOKE INSERT, UPDATE, DELETE ON projects.stage_assignments,
projects.project_participants FROM anon, authenticated;


-- --- projects: sessions & cohorts (00001155, Decision #171) ---
--
-- Evidence and money-adjacent state is definer-written only: a seat hold is placed by
-- projects.reserve_seat (under a row lock) and converted by fn_confirm_seat, attendance by
-- scheduling.record_presence / record_host_attendance, progress by complete_lesson. Cohorts, seats and sittings
-- are written by fn_book_session_slot, fn_confirm_seat, cancel_cohort_membership and the payout sweep:
-- the sweep releases a held escrow on a sitting's `status` and `end_time`, so an owner able to write a
-- sitting could mark a future one completed and be paid for it, and one able to write a seat could
-- strand the buyer's escrow. 00002500's blanket grant is narrowed back to SELECT for the client roles.
REVOKE INSERT, UPDATE, DELETE ON projects.cohort_seat_holds,
projects.cohort_seat_invites,
projects.session_attendance,
projects.lesson_progress,
projects.cohorts,
projects.cohort_memberships,
projects.session_events FROM anon, authenticated;

-- A seat link's code is a capability (Decision #522): it is written and read only through the 00001155
-- doors (share_cohort_seats, get_my_cohort_seats, get_cohort_seat_invite, claim_cohort_seat), so the
-- table has no client policy and no client role holds any privilege on it.
REVOKE ALL ON TABLE projects.cohort_seat_invites FROM anon, authenticated;

-- The addresses a seat link was sent to (MK-61, Decision #752) are written and read only by the 00001155
-- doors (mail_cohort_seat_link, claim_seat_link_mail, finish_seat_link_mail), so no client role holds
-- any privilege on them.
REVOKE ALL ON TABLE projects.cohort_seat_mail FROM anon, authenticated;

-- A reveal (MARKETPLACE SC12, Decision #638 (2)) is written by projects.reveal_session_files and read
-- through projects.session_files and the file door, so no client role holds any privilege on it.
REVOKE ALL ON TABLE projects.session_file_reveals FROM anon, authenticated;

-- A waitlist place is written by projects.join_waitlist, the invite job and fn_confirm_seat only: the
-- queue is first in, first out by `queued_at`, and a client able to write it could jump the queue or
-- invite itself (Decision #455). Leaving a place that holds no seat stays a client DELETE.
REVOKE INSERT, UPDATE ON projects.waitlists FROM anon, authenticated;

-- The two join URLs are handed out only by projects.session_join_link — to the right party, once the
-- seat is funded and the join window is open — so no client role may SELECT them; every other column
-- of a sitting stays readable under its policy.
REVOKE SELECT ON projects.session_events FROM anon, authenticated;

-- The invitation mail queue (PROJECTS NO1, Decision #566) is the definer doors' alone:
-- projects.invite_by_email writes it, the service role's claim and finish read and settle it. No
-- client reads or writes it, so the schema's default grant is taken back.
REVOKE ALL ON projects.invitation_mail FROM anon, authenticated;

-- A Fair Exit's contest windows (PM-WP4a, Decision #594) are the projects definers' alone: both sides
-- read theirs through projects.ticket_fair_exit_state, so the schema's default grant is taken back.
REVOKE ALL ON projects.fair_exit_windows FROM anon, authenticated;

-- The signed transfer records (LEGAL LG4, Decision #643): the parties read issued ones under the policy
-- (00002011) and only the projects definers write (00001180), so the default grant is taken back and
-- the issue job's bookkeeping (attempts, lease, last error) stays unread.
REVOKE ALL ON projects.ip_transfer_deeds FROM anon, authenticated;
GRANT SELECT (
    id, slug, state, escrow_id, ticket_id, stage_id, project_id,
    assignor_user_id, assignor_team_id, assignee_user_id, assignee_business_id,
    ip_mode, portfolio_rights, document_slug, document_version, acceptance_ids, manifest,
    payload_canonical, payload_sha256, signature, key_id, public_key, issued_at
) ON projects.ip_transfer_deeds TO authenticated;

-- Audit packs (LEGAL LG5, Decision #646): read and written only by the 00001181 definers, so the
-- default grant is taken back from every client role.
REVOKE ALL ON projects.audit_packs FROM anon, authenticated;

GRANT SELECT (
    id,
    cohort_id,
    title,
    slug,
    start_time,
    end_time,
    meeting_provider,
    provider_meeting_id,
    status,
    created_at,
    updated_at
) ON projects.session_events TO authenticated;

-- #region [erasure_hold] The legal hold and the erasure tombstone (IDENTITY ERA4, Decision #631)
-- No client grant: every write is a security definer (00001060 §8), and only the service role reads,
-- for the restore runbook and operator checks. The identity set itself is a Vault secret, readable
-- through vault.decrypted_secrets by the service role alone.
REVOKE ALL ON TABLE security.legal_hold_identities FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE security.erasure_log FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE security.erasure_log_exports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE security.legal_hold_identities TO service_role;
GRANT SELECT ON TABLE security.erasure_log TO service_role;
GRANT SELECT ON TABLE security.erasure_log_exports TO service_role;
-- #endregion

-- #region search.discovery_readiness + search.discovery_score_history (Decisions #670, #675)
-- Private to its owner, and read by the catalogue with the service role. The schema-wide SELECT
-- (00002500) is taken back, so no guest and no other user reads anybody's score or its history; the
-- owner reads a fresh computation through search.get_discovery_readiness. RLS (00002001) with no
-- policy is the second wall.
REVOKE ALL ON search.discovery_readiness FROM PUBLIC, anon, authenticated;
GRANT ALL ON search.discovery_readiness TO service_role;
REVOKE ALL ON search.discovery_score_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON search.discovery_score_history TO service_role;
-- #endregion
