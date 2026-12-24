-- =============================================================================
-- FUNCTION EXECUTE GRANTS / REVOKES
-- Consolidated verbatim from the original numbered migrations (Category 2:
-- Security, RLS & Permissions). Source file noted before each statement group.
-- =============================================================================

-- #region Deny by default — every app schema (SAC1, PRD-C7)
-- Postgres hands EXECUTE on every new function to PUBLIC, and 16 app schemas are exposed to
-- PostgREST, so a function nobody granted was still an RPC that anyone, `anon` included, could call.
-- This region runs after every function exists, on every reset. It takes EXECUTE from PUBLIC and both
-- client roles on every routine the migration role owns, in every schema, and gives it to the service
-- role. Extension members (pgvector, pg_trgm, …) are owned by supabase_admin and are left alone.
-- Every grant below is therefore a named client door with its reason beside it. A function nobody
-- names is reachable only by the service role and the definers that call it. Future functions start
-- closed as well: 00002500 revokes PUBLIC from the migration role's global default privileges.
-- A grant written beside its function in a category-1 file runs before this region and is reset by
-- it, so each one is restated by name below.
DO $$
DECLARE
    v_fn regprocedure;
BEGIN
    FOR v_fn IN
        SELECT p.oid::regprocedure
        FROM pg_proc p
        WHERE p.proowner = current_user::regrole
            AND p.pronamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
            AND NOT EXISTS (
                SELECT 1 FROM pg_depend d
                WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
            )
    LOOP
        EXECUTE format('REVOKE EXECUTE ON ROUTINE %s FROM PUBLIC, anon, authenticated', v_fn);
        EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO service_role', v_fn);
    END LOOP;
END $$;
-- #endregion

-- #region org (2026-09-28)
-- Every org function, predicate and internal helper was once an RPC anybody could call, `anon`
-- included. Two of them were holes on their own: org.create_team trusted a caller-supplied owner and
-- ran for a signed-out caller, and org.get_dashboard_teams answered for any user id it was handed.
-- The region above closes the schema, and every org function that SHOULD be reachable is granted
-- back by name here, further down, or in the region at the end.

-- The membership predicates ARE the SELECT policies of the org, projects, comms and files tables, and
-- a policy expression runs as the invoking role — so they stay executable by both client roles.
GRANT EXECUTE ON FUNCTION org.is_active_team_member (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION org.is_active_business_member (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION org.is_enterprise_member (uuid, org.enterprise_role) TO anon, authenticated;

-- org.profiles_index masks a minor's location with these, and a view's function calls run as the
-- reader. They compute only on their arguments and read no table, so granting them exposes nothing;
-- org.fn_is_minor, which reads a stored date of birth, stays service-role only.
GRANT EXECUTE ON FUNCTION org.fn_valid_time_zone (text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION org.fn_today_in (text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION org.fn_age_years (date, text) TO anon, authenticated;
-- #endregion

-- #region projects
-- `projects` is exposed to PostgREST and `anon` holds USAGE on it (00002500), so the PUBLIC EXECUTE
-- every new function once received made each definer here an RPC a signed-out caller could reach.
-- The grants in this file are the complete list of client doors; a new projects function is
-- unreachable until it is granted by name.

-- The brief's two writers are the project service's alone (T&S SN4; Decisions #621 (C), #650 (B)):
-- it screens the brief, then calls them as `service_role` with the acting user. No client role
-- executes them, nor projects.fn_create_project.
REVOKE ALL ON FUNCTION projects.create_project (uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.create_project (uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION projects.save_project_brief (uuid, uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.save_project_brief (uuid, uuid, jsonb, timestamptz) TO service_role;

-- Linked projects (Decision #678). The link is checked inside the create door's body, never by a
-- client: projects.fn_assert_link_source and the provenance trigger stay internal. The create modal's
-- pipeline list is the caller's own, read with their JWT.
REVOKE ALL ON FUNCTION projects.fn_assert_link_source (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_projects_provenance () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.get_linkable_pipelines () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_linkable_pipelines () TO authenticated;

-- Ticket attachments (Decision #679). The read predicate is the SELECT policy on
-- projects.ticket_attachments, which runs as the reader; it answers only about auth.uid(). The two
-- doors resolve the caller from auth.uid() and check their own authority. The count trigger is internal.
-- Not `anon`: a signed-out caller is no ticket's party.
REVOKE ALL ON FUNCTION projects.fn_can_read_ticket_files (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fn_can_read_ticket_files (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.change_ticket_attachments (uuid, uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.change_ticket_attachments (uuid, uuid[], uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION projects.copy_deliverables_to_source (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.copy_deliverables_to_source (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_ticket_attachment_count () FROM PUBLIC, anon, authenticated;

-- Granted beside their functions in 00001130 too, but those run before the region at the top of this
-- file resets every grant, so they are restated here. Each is a door the app calls with the user's
-- JWT, and each resolves the caller from auth.uid().
GRANT EXECUTE ON FUNCTION projects.apply_to_project (text, text, uuid, text, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.invite_to_project (uuid, uuid, uuid, text, text, bigint, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.respond_to_project_invitation (uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.remove_project_member (uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.get_engagement_context (uuid) TO authenticated;

-- The RLS predicates: policies on the projects tables, storage.objects and scheduling.events call
-- them, and a policy expression runs as the invoking role. Each answers only about auth.uid().
GRANT EXECUTE ON FUNCTION projects.has_project_access (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.has_stage_access (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.can_review_project (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.can_edit_project_details (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.can_manage_project_members (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.is_ticket_manager (uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.is_cohort_member (uuid) TO anon, authenticated;
-- Who reads a draft, and who may file one on a stage (PM-WP9): "View submissions" and "Insert own
-- submissions" ask it. Not `anon`, which holds no privilege on projects.stage_submissions.
GRANT EXECUTE ON FUNCTION projects.fn_shares_submitter_team (uuid, uuid) TO authenticated;

-- Who may move a claimed ticket (Decision #293). trg_ticket_immutability_guard is INVOKER and calls
-- it for a statement PostgREST runs as `authenticated`, so that role must be able to execute it. It
-- writes nothing and answers only about auth.uid(); called directly it raises or returns, no more.
GRANT EXECUTE ON FUNCTION projects.fn_assert_ticket_move (uuid, uuid, public.ticket_status, public.ticket_status, uuid, uuid) TO authenticated;

-- The business-authority predicates (BB2): each answers only about auth.uid(), so a signed-in caller
-- may ask them of a project (the app reads them to decide which commit to offer). Not `anon`: a
-- signed-out caller holds no capability. The asserting twin is internal to the doors that call it.
GRANT EXECUTE ON FUNCTION projects.fn_business_actor_can (uuid, org.workspace_capability) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_can_fund_project (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_assert_business_actor (uuid, org.workspace_capability, boolean)
FROM PUBLIC, anon, authenticated;

-- The claimable read (O·WP6): which tickets on a project the caller may claim now, and the stages their
-- own late work pauses (Decision #769), each answered for auth.uid() alone. Whether somebody is late on a
-- stage answers for any user it is handed, so no client role may call it. Not `anon`: a signed-out caller
-- claims nothing.
REVOKE ALL ON FUNCTION projects.fn_has_overdue_on_stage (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.get_my_overdue_stage_ids (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_my_overdue_stage_ids (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_claimable_ticket_ids (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_claimable_ticket_ids (uuid) TO authenticated;

-- The doors the app calls with the user's JWT that are not granted elsewhere. Each resolves the caller
-- from auth.uid() and checks its own authority (review, staffing or project access).
GRANT EXECUTE ON FUNCTION projects.create_stage (uuid, text, jsonb, text, bigint, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.delete_stage (uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.reorder_stages (uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.set_project_status (uuid, public.project_status, text) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.sanitize_single_room_topology (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.save_project_terms (uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.move_ticket (uuid, public.ticket_status, uuid, integer, timestamptz, boolean) TO authenticated;
-- The transactional write batch (DL S7) is SECURITY INVOKER: every statement it runs meets the
-- caller's own RLS and grants, and every RPC it calls is one of the doors above. Its reference
-- resolver is pure and is called by it as the caller, so the caller needs it too.
GRANT EXECUTE ON FUNCTION projects.apply_write_batch (jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_batch_resolve (jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.submit_deliverable (uuid, uuid, text, jsonb, jsonb, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.send_submission_draft (uuid, jsonb, uuid[]) TO authenticated;
-- The review door's steps: called directly they would link any file or flip any ticket into Review.
REVOKE ALL ON FUNCTION projects.fn_assert_can_submit (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_link_submission_files (uuid, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_accept_tokens_of (files.file_category, text, files.file_source) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_enter_review (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.review_submission (uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.assign_from_application (uuid) TO authenticated;
-- A client funds a stage through the door that asks for the Escrow Terms first (LG3, #534), carrying the
-- figure they confirmed (FCA N8); the three-argument fund_stage (no Escrow Terms) is the internal door
-- card settlement and conversion call.
GRANT EXECUTE ON FUNCTION projects.fund_stage (uuid, uuid, bigint, jsonb) TO authenticated;
-- The team apply gate is a step of apply_to_seat / apply_to_project, never a door of its own.
REVOKE ALL ON FUNCTION projects.fn_assert_team_can_apply (uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The assignment doors: a self-claim, which is also a pinned freelancer's acceptance (00001120); the
-- reviewer's routing switch, its pin and the pinned freelancer's decline (00001140, Decision #547). The
-- claim core they share, projects.fn_assign_ticket_core, takes any assignee and checks nothing, and
-- fn_assert_ticket_assignable is one of its steps, so neither is granted.
GRANT EXECUTE ON FUNCTION projects.claim_ticket (uuid, uuid, jsonb, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.set_stage_assignment_mode (uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.assign_ticket_manual (uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION projects.decline_ticket_pin (uuid) TO authenticated;
-- #endregion

-- #region public
-- PostgREST always exposes `public`, and Supabase's default privileges grant EXECUTE on every function
-- postgres creates there to `anon` and `authenticated` on top of PUBLIC, so the provisioning definer
-- public.provision_user_profile (a profile for any uid it is handed) was callable signed-out. The
-- region at the top of this file revokes all three; its extension members (pgvector, pg_trgm) are
-- owned by supabase_admin and keep their grants, so their operators and the search doors keep working.

-- Stated per function too, so a later broad grant cannot hand them out. provision_user_profile runs
-- only inside its two definer callers (handle_new_user, complete_onboarding), as their owner; the two
-- auth.users trigger functions are checked once, at CREATE TRIGGER.
REVOKE ALL ON FUNCTION public.provision_user_profile (uuid, text, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_email_confirmed () FROM PUBLIC, anon, authenticated;
-- #endregion

-- #region editorial + community (Decision #274)
-- Both schemas are exposed to PostgREST with USAGE for `anon` (00002500). The per-surface regions
-- below are the complete list of client doors: a new editorial or community function is unreachable
-- until its surface grants it by name. A predicate an RLS policy calls runs as the invoking role and
-- must be granted back to the roles that policy names.
-- #endregion

-- #region comms (SECURITY_MODERATION_AND_AI_GAPS E3)
-- Each comms definer was once an RPC any signed-in user could reach: comms.fn_notify wrote a forged
-- "payout failed" notice, with any link, into anybody's inbox, and the queue / digest / escalation
-- runners could be forced. The grants here and further down are the complete list of client doors.
-- A trigger function needs no EXECUTE to fire, and the service role keeps everything.

-- The DM read predicates (policies run as the invoking role) and the DM doors the messaging service
-- calls under the user's JWT; each answers only for auth.uid().
GRANT EXECUTE ON FUNCTION comms.is_dm_participant (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION comms.can_read_message (text, uuid) TO authenticated;
-- Where the caller's history in a thread begins (PRD-C33): the dm_messages, message_attachments,
-- channel_files and `messages`-bucket read policies call it as the invoking role.
GRANT EXECUTE ON FUNCTION comms.dm_readable_from (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION comms.get_or_create_dm_thread (uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION comms.dm_thread_roster (uuid[]) TO authenticated;
-- The inbox's previews (Decision #339, ruling N1). SECURITY INVOKER: RLS answers for the caller.
GRANT EXECUTE ON FUNCTION comms.inbox_tails (uuid[], integer) TO authenticated;
-- #endregion

-- #region [pii] The contact filter and Tier 1's two doors (T&S P1d; SEC L9; Decision #628)
-- The masker (comms.mask_pii), the categoriser (comms.fn_pii_categories) and their helpers are no
-- client's: the triggers and definers that mask run them as their owner (the feedback board's screen,
-- community.fn_feedback_idea_screen, is a definer too), and a client that could call them would hold an
-- oracle to test evasions against. The region at the top of this file already closes them; nothing
-- here grants them back. The send door asks the phase and counts a refusal under the sender's JWT;
-- each door answers or counts for auth.uid() only. The same holds for Decision #683's additions: the
-- profanity mask, the financial-only mask, the Delta respeller and the pre-engagement predicate and
-- its helpers stay closed; only the door's own question is granted.
REVOKE ALL ON FUNCTION comms.fn_send_is_protected (text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.fn_send_is_protected (text, uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION comms.fn_send_is_pre_engagement (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.fn_send_is_pre_engagement (text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION comms.fn_send_reaches_minor (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.fn_send_reaches_minor (text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION ops.fn_count_refusal (text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.fn_count_refusal (text, text[]) TO authenticated;
-- #endregion

-- #region [protected-surfaces] Tier 1's surface question and the names a reader sees (T&S P2c; Decision #742)
-- The masks (comms.fn_mask_scoped, fn_mask_protected, fn_mask_markup, fn_mask_jsonb, fn_mask_file_name),
-- the predicate and the scopes (comms.fn_surface_is_protected, fn_surface_mask_scope, fn_file_shared_scope)
-- and the Tier 3 enqueue stay closed, as the masker does. Three doors: a surface's write service asks
-- what Tier 2 masks there under the writer's JWT (comms.fn_write_mask_scope, Decision #742 (a)); the
-- chat reads its files' names as the reader may see them (comms.attachment_names), and so does
-- comms.message_file_details, a security_invoker view (comms.fn_attachment_display_name). Each answers
-- for auth.uid() only.
REVOKE ALL ON FUNCTION comms.fn_write_mask_scope (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.fn_write_mask_scope (text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION comms.attachment_names (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.attachment_names (uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION comms.fn_attachment_display_name (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.fn_attachment_display_name (uuid) TO authenticated;
-- #endregion


-- #region [editorial.help]
-- #endregion


-- #region [editorial.changelog]
-- Nothing to grant back: editorial.fn_guard_release_version_immutable() is a trigger function, which
-- needs no EXECUTE for the writer that fires it, and the changelog is read straight from its table.
-- #endregion


-- #region [editorial.articles]
-- #endregion


-- #region [community.newsletter]
-- The double opt-in's doors (00001320), every one service role only: the public form reaches them
-- through /api/newsletter/subscribe, and the mailed link through /api/newsletter/{confirm,unsubscribe}
-- and the two /newsletter pages, each via NewsletterBackendService, never as a browser RPC (00002021).
-- The region at the top already closes them; they are named here so the list is complete.
-- fn_newsletter_suppressed is a definer over comms.fn_is_suppressed, so a client must never hold it.
REVOKE ALL ON FUNCTION community.subscribe_newsletter (text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION community.subscribe_newsletter (text, text, text) TO service_role;
REVOKE ALL ON FUNCTION community.read_newsletter_link (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION community.read_newsletter_link (uuid) TO service_role;
REVOKE ALL ON FUNCTION community.confirm_newsletter (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION community.confirm_newsletter (uuid) TO service_role;
REVOKE ALL ON FUNCTION community.unsubscribe_newsletter (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION community.unsubscribe_newsletter (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION community.fn_newsletter_pending_topics (community.newsletter_subscriptions) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION community.fn_newsletter_pending_topics (community.newsletter_subscriptions) TO service_role;
REVOKE ALL ON FUNCTION community.fn_newsletter_suppressed (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION community.fn_newsletter_suppressed (text) TO service_role;
REVOKE ALL ON FUNCTION community.fn_newsletter_age_barred (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION community.fn_newsletter_age_barred (text) TO service_role;
-- #endregion


-- #region [community.help_feedback]
-- The vote's one writer, open to guests and members alike: it stamps the voter from auth.uid() itself
-- and rate-limits, so reaching it as a browser RPC grants nothing the help route does not.
REVOKE ALL ON FUNCTION community.submit_help_feedback (text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION community.submit_help_feedback (text, boolean, text) TO anon, authenticated, service_role;
-- #endregion


-- #region [community.feedback]
-- The board's doors (00001320): each stamps auth.uid() itself, so a guest is refused by the grant and
-- a signed-in caller by the body. The trigger functions and internal helpers stay revoked (above).
REVOKE ALL ON FUNCTION community.submit_feedback_idea (text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION community.submit_feedback_idea (text, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION community.vote_feedback_idea (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION community.vote_feedback_idea (text) TO authenticated;
REVOKE ALL ON FUNCTION community.unvote_feedback_idea (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION community.unvote_feedback_idea (text) TO authenticated;
REVOKE ALL ON FUNCTION community.set_feedback_idea_status (text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION community.set_feedback_idea_status (text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION community.respond_to_feedback_idea (text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION community.respond_to_feedback_idea (text, text) TO authenticated;
REVOKE ALL ON FUNCTION community.moderate_feedback_idea (text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION community.moderate_feedback_idea (text, text, text, text) TO authenticated;
-- The tab counts are an INVOKER read under the caller's own policies, so guests may run it too.
REVOKE ALL ON FUNCTION community.feedback_status_counts () FROM PUBLIC;
GRANT EXECUTE ON FUNCTION community.feedback_status_counts () TO anon, authenticated;
-- #endregion

-- #region search — named doors only (SAC1)
-- `search` once granted EXECUTE on every function to `anon` and `authenticated`, so its index-sync
-- definers and search.is_admin(uuid) were RPCs any guest could call. The region at the top of this
-- file closes the schema; each grant below is one door the catalogue, the explorer or the operator
-- console calls. The index-sync functions are triggers, which fire without EXECUTE.

-- search.is_admin(uuid) answers for any user id it is handed, so no client role calls it (PRD-C6).
-- Its callers are the three weight and analytics definers, which run it as their owner. The weights
-- policy asks security.is_admin(), which reads only auth.uid().

-- Query-log retention (00001060 §7, OPS4): only the scheduler and the service role run the prune.
REVOKE ALL ON FUNCTION search.fn_prune_query_logs (integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION search.fn_prune_query_logs (integer, timestamptz) TO service_role;

-- Discovery telemetry (PRD-C36): search.interest_events' one writer. InterestBackendService calls it
-- as the service role after the events route's rate limit, with the viewer it proved from their token;
-- a client calling it could name any viewer and any listing, so no client role may.
REVOKE ALL ON FUNCTION search.fn_record_interest_events (uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION search.fn_record_interest_events (uuid, jsonb) TO service_role;
-- #endregion

-- --- from 0220_search_engine_rpc.sql ---

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
-- Search telemetry: a guest's /explore search logs as `anon`. Named without its argument list (the
-- name is unique in `search`), so the grant follows the function through a signature change.
GRANT EXECUTE ON FUNCTION search.fn_log_query TO anon, authenticated, service_role;

GRANT
EXECUTE ON FUNCTION search.fn_search_analytics (integer) TO authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION search.fn_get_weights () TO authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION search.fn_set_weight (text, numeric) TO authenticated,
service_role;

-- #region search: discovery signals (00001400)
-- Coefficients and k-anonymous aggregates: the guest catalogue reads both as `anon`.
GRANT EXECUTE ON FUNCTION search.ranking_weights () TO anon, authenticated, service_role;

-- Whose portfolio counts as verified is the server's to rank by, not a client's to list (Decision #772).
REVOKE ALL ON FUNCTION search.fn_starter_boost_inputs () FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION search.fn_starter_boost_inputs () TO service_role;

GRANT EXECUTE ON FUNCTION search.trending_entities (integer, integer) TO anon, authenticated, service_role;

-- A viewing history belongs to a signed-in person. The schema-wide grant above reached `anon` and
-- PUBLIC too; the definer also refuses a NULL auth.uid(), but no guest should reach it at all.
REVOKE EXECUTE ON FUNCTION search.record_view (text, uuid, text[]) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION search.record_view (text, uuid, text[]) TO authenticated, service_role;
-- #endregion

-- #region search: embeddings (00001400, Decision #179)
-- Read doors over public index rows: ids and scores only, never a vector. The discovery service
-- calls them as `anon`, like the rest of the shared catalogue.
GRANT EXECUTE ON FUNCTION search.fn_nearest (public.vector, text[], uuid[], integer) TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION search.fn_nearest_to_entity (text, uuid, text[], uuid[], integer) TO anon, authenticated, service_role;

-- Context-aware ranking (00001400, Decision #585): the caller's own context, as ids and scores only.
-- No guest has a context, so anon never reaches it; the service role has no auth.uid() to rank for.
REVOKE ALL ON FUNCTION search.fn_nearest_for_viewer (text[], uuid[], integer) FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION search.fn_nearest_for_viewer (text[], uuid[], integer) TO authenticated;

-- The only writer of the embedding columns: the backfill script and the post-commit re-embed, both
-- with the service-role key. The schema-wide grant above reached PUBLIC, anon and authenticated.
REVOKE EXECUTE ON FUNCTION search.fn_set_embedding (text, uuid, public.vector, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION search.fn_set_embedding (text, uuid, public.vector, text, text) TO service_role;
-- #endregion

-- --- from 0304_onboarding_session_and_audit.sql ---

GRANT
EXECUTE ON FUNCTION public.complete_onboarding (jsonb) TO authenticated;

-- The caller's own profile-less identity, under 13 only (Decision #208).
REVOKE ALL ON FUNCTION public.discard_underage_signup (date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.discard_underage_signup (date, text) TO authenticated, service_role;

-- The re-accept door: the caller's own acceptance of today's versions (Decision #446). The recorder
-- it calls trusts the user it is handed, so it stays internal to its definer callers.
REVOKE ALL ON FUNCTION public.accept_current_terms (jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_current_terms (jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION org.fn_record_legal_acceptance (uuid, jsonb, org.legal_acceptance_surface, uuid)
FROM PUBLIC, anon, authenticated;
-- The first-commit gate (LG3, #534) records for auth.uid() inside a claim or funding door; called
-- directly it would record an acceptance outside any commit, so it is no client's.
REVOKE ALL ON FUNCTION org.fn_require_legal_acceptance (text, jsonb) FROM PUBLIC, anon, authenticated;
-- Entity currency (FBP DB9, ruling M5 (b)): the map and the settlement trigger are internal to the
-- definers and triggers that call them; the owner's-currency default is the INVOKER listing door's too.
REVOKE ALL ON FUNCTION org.fn_currency_for_country (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.trg_settlement_currency () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_entity_currency (uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION org.fn_entity_currency (uuid, uuid, uuid) TO authenticated;

-- --- from 0309_business_finance_overview.sql ---

-- #endregion

-- (The business finance / members / admin-profile / update RPCs of 0309 were retired 2026-09-28 in
-- favour of org.get_workspace_detail and org.update_workspace — see the workspace region at the end.)

-- --- from 0311_e7_private_channels_pii_handover.sql ---

GRANT
EXECUTE ON FUNCTION comms.can_access_scope (uuid, uuid, text, uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.has_channel_access (uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.get_stage_channels (uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION projects.is_protected_phase (uuid) TO authenticated;

-- --- from 0313_freelancer_conversion.sql ---

-- Stated per function, not left to the schema-wide revoke at the top of this file, so a later
-- `GRANT … ON ALL FUNCTIONS IN SCHEMA org` cannot silently hand a definer write to `anon`.
REVOKE EXECUTE ON FUNCTION org.enable_freelancer_profile (jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION org.enable_freelancer_profile (jsonb) TO authenticated;

-- The acting entity's name (00001020 §5b): answers only for an entity the caller holds a seat in.
REVOKE EXECUTE ON FUNCTION org.get_acting_context_details (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION org.get_acting_context_details (text, uuid) TO authenticated;

-- The one write door on org.enterprises (00001020 §5c); the client UPDATE policy is gone. Its names are
-- public copy: the enterprise service screens them and calls the door as `service_role` (PRD-D23,
-- Decision #748); no client role executes it or org.fn_update_enterprise.
REVOKE ALL ON FUNCTION org.update_enterprise (uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION org.update_enterprise (uuid, uuid, jsonb) TO service_role;

-- --- from 0315_create_enterprise_rpc.sql ---

-- Only the service-role backend provisions enterprises (after admin-creating the owner identity).
-- It trusts the `p_owner` it is handed, and Postgres grants a new `public` function to PUBLIC — so
-- until 2026-10-06 any signed-out caller could mint an enterprise owned by anybody. Revoked.
REVOKE EXECUTE ON FUNCTION public.create_enterprise (uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT
EXECUTE ON FUNCTION public.create_enterprise (uuid, jsonb) TO service_role;

-- The sign-up service asks whether a name may be shown before the account exists (PRD-D24, Decision
-- #748); it reads nothing, and no client needs it.
REVOKE ALL ON FUNCTION org.check_public_name (text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION org.check_public_name (text, text) TO service_role;

-- --- from 20260709120000_business_teams_overhaul.sql ---

GRANT
EXECUTE ON FUNCTION org.set_operator_mode (boolean) TO authenticated;

-- --- from 20260715120000_access_token_context_hook.sql ---

GRANT
EXECUTE ON FUNCTION security.switch_enterprise_context (uuid) TO authenticated;

-- Only the GoTrue admin role may run the hook; no client role may.
GRANT
EXECUTE ON FUNCTION public.custom_access_token_hook (jsonb) TO supabase_auth_admin;

REVOKE
EXECUTE ON FUNCTION public.custom_access_token_hook (jsonb)
FROM authenticated, anon, public;

-- --- from 20260723091000_finance_verification_kyc.sql ---

-- Service role only. Both take ANY subject id, and once `finance` is exposed to PostgREST (00002500)
-- a client grant would let any signed-in account ask whether any other person has cleared KYC or any
-- business KYB. Nothing in the database calls them as a client: every caller is SECURITY DEFINER.
GRANT
EXECUTE ON FUNCTION finance.fn_freelancer_payout_ready (uuid) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_business_kyb_verified (uuid) TO service_role;

-- The earning gate's parts (Decision #196) answer about ANY person, team or wallet; they run only
-- inside the guarded doors, so no client role may call them.
REVOKE ALL ON FUNCTION finance.fn_team_shareholders (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_assert_payout_ready (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_assert_seller_payout_ready (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_wallet_holds_earnings (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_ticket_assignee_payout_ready (uuid, uuid) FROM PUBLIC, anon, authenticated;

-- --- from 20260723092000_finance_payment_methods_money_movement.sql ---

GRANT
EXECUTE ON FUNCTION finance.fn_owner_visible (text, uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION finance.fn_can_view_wallet (uuid) TO authenticated;

-- Asked by the spending_limits / spend_approvals SELECT policies; it answers for the caller only.
GRANT
EXECUTE ON FUNCTION finance.fn_reads_wallet_envelopes (uuid) TO authenticated;

-- --- from 20260723093000_finance_vault_governance.sql ---

-- finance.fn_has_vault_capability is NOT granted to any client role (2026-09-28): it answers for an
-- arbitrary user id, so exposing it was a capability oracle, and no policy calls it — its callers are
-- the definer predicates and money RPCs, which run it as its owner.

-- --- from 20260724094000_comms_notification_rls_jobs.sql ---

-- #endregion

-- #region 7. Function grants
GRANT EXECUTE ON FUNCTION comms.mark_notifications_read(uuid[]) TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.mark_all_notifications_read (comms.notification_category) TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.mark_notifications_seen () TO authenticated;

GRANT EXECUTE ON FUNCTION comms.archive_notifications(uuid[]) TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.get_notification_summary () TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.register_device (
    text,
    comms.device_platform,
    text,
    text,
    text,
    text,
    text,
    text
) TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.revoke_device (uuid, text) TO authenticated;

GRANT
EXECUTE ON FUNCTION comms.fn_resolve_type_key (text) TO authenticated;

-- The writer, the router and the schedulers are NOT granted to `authenticated`. A client that could
-- call fn_notify could spoof any notification to any user; a client that could call fn_process_queue
-- could force-send every pending reminder.
GRANT
EXECUTE ON FUNCTION comms.fn_notify (
    uuid,
    text,
    text,
    text,
    text,
    uuid,
    jsonb,
    uuid,
    text,
    uuid,
    text,
    text,
    comms.notification_urgency,
    timestamptz
) TO service_role;

GRANT EXECUTE ON FUNCTION comms.fn_notify_many(uuid[], text, text, text, text, uuid, jsonb, uuid, text, uuid, text) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_enqueue (
    uuid,
    text,
    text,
    text,
    timestamptz,
    text,
    text,
    uuid,
    jsonb,
    text,
    uuid,
    uuid,
    text,
    text
) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_cancel_queued (text, text, uuid) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_process_queue (integer) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_is_quiet_hours (uuid, timestamptz) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_resolve_channels (uuid, text) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_is_suppressed (
    comms.notification_channel,
    text,
    comms.notification_category
) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_escalate_unread (integer) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_build_digests (comms.digest_frequency) TO service_role;

GRANT EXECUTE ON FUNCTION comms.fn_sweep_expired () TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_reap_dead_devices (smallint) TO service_role;

GRANT
EXECUTE ON FUNCTION comms.fn_compact_delivery_events (interval) TO service_role;

-- The opt-in rule (read inside the router, the escalation and the digests, which run as their owner)
-- and the daily abandoned-basket finder (CK5, Decision #492): the service role and the pg_cron owner only.
GRANT EXECUTE ON FUNCTION comms.fn_category_channel_on (comms.notification_category, boolean, boolean) TO service_role;

GRANT EXECUTE ON FUNCTION comms.fn_enqueue_basket_nudges (integer) TO service_role;

-- --- from 20260724100000_scheduling_schema_availability.sql ---

-- The scheduling read predicates are the SELECT policies of schedules, availability_rules and
-- call_platforms for `anon` as well as `authenticated`, so both roles keep them. Each answers only
-- whether auth.uid() owns or shares the schedule, so a guest always gets false.
GRANT
EXECUTE ON FUNCTION scheduling.fn_owner_visible (scheduling.owner_type, uuid) TO anon, authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_owner_manages (scheduling.owner_type, uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_can_view_schedule (uuid) TO anon, authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_can_manage_schedule (uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_schedule_is_public (uuid) TO anon,
authenticated;

-- --- integrations: connector + plugin predicates ---
-- fn_has_capability and fn_conferencing_provider answer for any user id, so a signed-in stranger
-- could list anyone's connected providers (PRD-C9). No client calls them; their one caller is the
-- definer trigger scheduling.fn_sitting_provider, which runs them as its owner. Service role only.

GRANT
EXECUTE ON FUNCTION integrations.fn_plugin_installed (uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION integrations.fn_plugin_has_scope (uuid, text) TO authenticated;

GRANT
EXECUTE ON FUNCTION integrations.fn_is_plugin_publisher (uuid) TO authenticated;

-- --- integrations: the connector runtime's doors (00001500, SCH-WP4a) ---
-- The app reaches these as the service role, after a provider's proof or the cron bearer. They hand
-- out sealed rows and rewrite connections for any user, so nobody else may. fn_open_consent alone runs
-- as the signed-in caller, and binds a consent to auth.uid(). The two internals serve the doors only,
-- like finance.fn_claim_stripe_event. The sweep is pg_cron's, and the service role's by hand.
REVOKE ALL ON FUNCTION integrations.fn_open_consent (text, text, text, integrations.provider_kind[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION integrations.fn_open_consent (text, text, text, integrations.provider_kind[], text) TO authenticated;
REVOKE ALL ON FUNCTION integrations.fn_write_secret (uuid, jsonb, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION integrations.fn_claim_webhook_delivery (text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION integrations.fn_sweep_consent_states () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_sweep_consent_states () TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_store_connection (uuid, uuid, text, text, text, integrations.provider_kind[], text[], timestamptz, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_store_connection (uuid, uuid, text, text, text, integrations.provider_kind[], text[], timestamptz, timestamptz, jsonb) TO service_role;
-- The S3 form's two doors (Decision #314): the caller opens their own pending row; the service role
-- stores it once the bucket has answered.
REVOKE ALL ON FUNCTION integrations.fn_open_s3_connection () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION integrations.fn_open_s3_connection () TO authenticated;
REVOKE ALL ON FUNCTION integrations.fn_store_s3_connection (uuid, uuid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_store_s3_connection (uuid, uuid, text, text, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_claim_connections_for_refresh (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_claim_connections_for_refresh (integer) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_commit_refresh (uuid, bytea, jsonb, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_commit_refresh (uuid, bytea, jsonb, timestamptz, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_record_refresh_failure (uuid, bytea, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_record_refresh_failure (uuid, bytea, boolean, text) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_claim_channels_for_renewal (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_claim_channels_for_renewal (integer) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_record_channel_renewal (uuid, boolean, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_record_channel_renewal (uuid, boolean, timestamptz, text, text) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_record_presence_delivery (text, text, text, timestamptz, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_record_presence_delivery (text, text, text, timestamptz, text, text, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_claim_connection_token (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_claim_connection_token (uuid) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_revoke_connection (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_revoke_connection (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_deauthorize_connection (text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_deauthorize_connection (text, text, text) TO service_role;
-- Calendar sync (00001500): every door is the job's or the webhook's.
REVOKE ALL ON FUNCTION integrations.fn_claim_calendar_syncs (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_claim_calendar_syncs (integer) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_apply_busy_sync (uuid, text, timestamptz, boolean, jsonb, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_apply_busy_sync (uuid, text, timestamptz, boolean, jsonb, text[], text) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_release_calendar_sync (uuid, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_release_calendar_sync (uuid, text, timestamptz, text) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_register_channel (uuid, text, text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_register_channel (uuid, text, text, text, text, text, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_mark_calendar_due (text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_mark_calendar_due (text, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_set_sync_direction (uuid, integrations.sync_direction) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_set_sync_direction (uuid, integrations.sync_direction) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_set_outbound_calendar (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_set_outbound_calendar (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_reset_outbound_calendar (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_reset_outbound_calendar (uuid) TO service_role;
-- The vault key's rotation (CFG2, PRD-H2): the re-seal sweep's claim and commit, and the census.
REVOKE ALL ON FUNCTION integrations.fn_claim_secrets_for_rewrap (text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_claim_secrets_for_rewrap (text, integer) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_commit_rewrap (uuid, timestamptz, text, bytea, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_commit_rewrap (uuid, timestamptz, text, bytea, jsonb) TO service_role;
REVOKE ALL ON FUNCTION integrations.fn_vault_key_census () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integrations.fn_vault_key_census () TO service_role;

-- --- from 20260724102000_scheduling_events.sql ---

-- The free/busy helpers are granted to NO client role (PRD-C29, Decision #481):
-- fn_has_conflicting_event, fn_is_blacked_out, fn_band_covers, fn_call_window_covers and
-- fn_slot_is_free take any schedule id and ask no published check, so a guest could read whether an
-- unpublished schedule is busy, blacked out or working at any minute. Every caller is a definer that
-- runs them as its owner (fn_call_request_refusal, comms.fn_auto_reply_status, the 1-1 session
-- doors in 00001155), and a guest reads free/busy only through get_free_busy / get_public_blackouts,
-- which ask fn_schedule_is_public or fn_can_view_schedule first. Pinned by definer_visibility.sql.

-- --- from 20260724103000_scheduling_discovery_calls.sql ---

GRANT
EXECUTE ON FUNCTION scheduling.fn_is_call_party (uuid) TO authenticated;

-- The coordination policies' predicate: a policy expression runs as the invoking role, so
-- `authenticated` must hold it. Not granted to anon — coordination has no anonymous reader.
REVOKE ALL ON FUNCTION scheduling.fn_can_see_event_coordination (uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION scheduling.fn_can_see_event_coordination (uuid) TO authenticated,
service_role;

-- The history probes behind projects.sanitize_single_room_topology are SECURITY DEFINER and answer
-- for any id, so a direct caller could learn what lies behind a stage or room it cannot read. Only
-- the sanitizer (which re-asks review authority) calls them, as their owner.
REVOKE ALL ON FUNCTION projects.fn_room_has_history (uuid) FROM public, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_stage_has_history (uuid) FROM public, anon, authenticated, service_role;

-- The stage probe's one public face (PROJECTS ST2): it re-asks can_edit_project_details and answers
-- only for the caller's own project, so the setup form can draw Remove from the database's answer.
REVOKE ALL ON FUNCTION projects.stage_removability (uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION projects.stage_removability (uuid) TO authenticated;

-- --- from 20260724104000_scheduling_booking_engine.sql ---

GRANT
EXECUTE ON FUNCTION scheduling.fn_local_minute_of_day (timestamptz, text) TO anon,
authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_local_weekday (timestamptz, text) TO anon,
authenticated;

-- scheduling.fn_call_request_refusal and its boolean twin fn_can_request_call answer for any
-- requester id, unpublished schedules included, so a caller could read whether a stranger is in a
-- host's cooldown and the host's weekly courtesy count, both withheld from readers (00002520). No
-- client calls either. Their callers are the definer trigger fn_enforce_call_request (which a
-- booking's insert fires) and the definer propose_call_time, both running as the owner. Service role
-- only (SAC1).

-- --- from 20260724110000_analytics_event_substrate.sql ---

-- The SELECT policy of analytics.events and daily_rollups; it answers only about auth.uid().
GRANT
EXECUTE ON FUNCTION analytics.fn_subject_visible (analytics.subject_kind, uuid) TO authenticated;

-- analytics.fn_emit pins the actor to the caller but writes any subject and project it is handed, so
-- a caller could forge events into another subject's analytics. No client calls it: its callers are
-- the Standing and billing definers, which run it as their owner. Service role only (SAC1).

-- --- from 20260724111000_standing_reputation.sql ---

GRANT
EXECUTE ON FUNCTION org.fn_level_for_score (numeric, integer) TO authenticated;

GRANT
EXECUTE ON FUNCTION org.fn_standing_level (org.standing_subject, uuid) TO authenticated;

-- Mutating functions stay service-role/definer-callable only: Standing is EARNED, never client-written.
REVOKE ALL ON FUNCTION org.fn_recompute_standing (org.standing_subject, uuid)
FROM public;

REVOKE ALL ON FUNCTION org.fn_award_achievement (
    org.standing_subject,
    uuid,
    text,
    uuid
)
FROM public;

REVOKE ALL ON FUNCTION org.fn_touch_streak (
    org.standing_subject,
    uuid,
    org.streak_kind,
    boolean
)
FROM public;

REVOKE ALL ON FUNCTION org.fn_record_mastery (
    org.standing_subject,
    uuid,
    org.create_category,
    integer,
    boolean
)
FROM public;

GRANT
EXECUTE ON FUNCTION org.fn_recompute_standing (org.standing_subject, uuid) TO service_role;

GRANT
EXECUTE ON FUNCTION org.fn_award_achievement (
    org.standing_subject,
    uuid,
    text,
    uuid
) TO service_role;

GRANT
EXECUTE ON FUNCTION org.fn_touch_streak (
    org.standing_subject,
    uuid,
    org.streak_kind,
    boolean
) TO service_role;

GRANT
EXECUTE ON FUNCTION org.fn_record_mastery (
    org.standing_subject,
    uuid,
    org.create_category,
    integer,
    boolean
) TO service_role;

-- The delivery record, the efficiency terms and the Standing sweep (PM-WP5b, Decision #609): platform
-- only. The two mark functions are trigger bodies; the sweep runs from pg_cron as postgres.
REVOKE ALL ON FUNCTION org.fn_standing_dial (text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_efficiency_baseline (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_refresh_delivery_inputs (org.standing_subject, uuid)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_record_settled_mastery (org.standing_subject, uuid)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_lateness_credit (integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_recency_weight (integer, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_delivery_legs (org.standing_subject, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_mark_overdue_standing () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_mark_ticket_standing () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_mark_stage_standing () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_refresh_marked_standing (integer) FROM PUBLIC, anon, authenticated;
-- org.profiles_index (a guest's discovery read) falls back to it for a seller with no Standing row, and a
-- view's function calls are checked against its reader: one platform-wide figure, no subject's data.
REVOKE ALL ON FUNCTION org.fn_reliability_efficiency_baseline () FROM PUBLIC;
GRANT EXECUTE ON FUNCTION org.fn_reliability_efficiency_baseline () TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.fn_refresh_delivery_inputs (org.standing_subject, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION org.fn_refresh_marked_standing (integer) TO service_role;

-- Trust signals (Decision #155): derived by the platform only. The setup-progress read is the caller's
-- own (the function refuses another person's id), so it is open to a signed-in caller alone.
REVOKE ALL ON FUNCTION org.fn_verification_stamp (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_refresh_verification_stamp (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.trg_freelancer_profiles_verification_stamp () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_refresh_active_adornments (org.standing_subject, uuid)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION org.fn_compute_profile_setup_progress (uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION org.fn_verification_stamp (uuid) TO service_role;
GRANT EXECUTE ON FUNCTION org.fn_refresh_verification_stamp (uuid) TO service_role;
GRANT EXECUTE ON FUNCTION org.fn_refresh_active_adornments (org.standing_subject, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION org.fn_compute_profile_setup_progress (uuid) TO authenticated, service_role;

-- --- from 20260724113000_entitlements_allowances_enforcement.sql ---

-- The pure mapping and the Standing rung stay client-callable: the rung is shown publicly on a
-- profile, and the mapping discloses nothing. The rest are SERVICE ROLE ONLY. Each takes ANY subject,
-- and with `finance` exposed to PostgREST (00002500) a client grant would hand any signed-in account
-- another subject's plan, usage counters, allowance and — worst — negotiated commission and platform
-- fee. Nothing in the database calls them as a client (every caller is SECURITY DEFINER); a surface
-- that needs the viewer's OWN figures should get a self-scoped wrapper, not a subject argument.
GRANT
EXECUTE ON FUNCTION finance.fn_audience_for (text) TO authenticated;

GRANT
EXECUTE ON FUNCTION finance.fn_active_plan (text, uuid) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_subject_standing_level (text, uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION finance.fn_effective_limit (
    text,
    uuid,
    finance.entitlement_key
) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_has_entitlement (
    text,
    uuid,
    finance.entitlement_key
) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_effective_commission_bp (text, uuid) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_effective_platform_fee_bp (text, uuid) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_current_allowance (
    text,
    uuid,
    finance.entitlement_key
) TO service_role;

REVOKE ALL ON FUNCTION finance.fn_consume_allowance (
    text,
    uuid,
    integer,
    finance.entitlement_key,
    text,
    text,
    uuid
)
FROM public;

REVOKE ALL ON FUNCTION finance.fn_refund_allowance (
    text,
    uuid,
    integer,
    finance.entitlement_key,
    text,
    text,
    uuid
)
FROM public;

GRANT
EXECUTE ON FUNCTION finance.fn_consume_allowance (
    text,
    uuid,
    integer,
    finance.entitlement_key,
    text,
    text,
    uuid
) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_refund_allowance (
    text,
    uuid,
    integer,
    finance.entitlement_key,
    text,
    text,
    uuid
) TO service_role;

-- Run by the metering trigger only: it takes any subject id and reads that subject's week.
REVOKE ALL ON FUNCTION finance.fn_refuse_proposal (text, uuid) FROM PUBLIC, anon, authenticated;

-- The caller-scoped doors onto the proposal allowance. Each derives its subject from auth.uid() (and
-- an active team membership for a team), so neither can address another subject's allowance — which
-- is what keeps `fn_current_allowance` itself, which takes any subject id, service-role only.
REVOKE ALL ON FUNCTION finance.get_proposal_allowance (uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION finance.get_proposal_allowance (uuid) TO authenticated;

REVOKE ALL ON FUNCTION finance.record_proposal_denial (text, uuid, text)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION finance.record_proposal_denial (text, uuid, text) TO authenticated;

-- The public plan catalogue (SBP S1, audit L13): a guest's /pricing has to read the price list, and
-- the finance.plans / plan_entitlements reads stay `TO authenticated` with no table grant to anon.
-- The definer returns public plans and their entitlements only, nothing about a subject, so it is
-- the one finance door `anon` holds.
REVOKE ALL ON FUNCTION finance.get_public_plan_catalogue () FROM PUBLIC;

GRANT
EXECUTE ON FUNCTION finance.get_public_plan_catalogue () TO anon, authenticated;

GRANT
EXECUTE ON FUNCTION finance.fn_footprint_usage (
    text,
    uuid,
    finance.entitlement_key
) TO service_role;

GRANT
EXECUTE ON FUNCTION finance.fn_footprint_remaining (
    text,
    uuid,
    finance.entitlement_key
) TO service_role;

-- --- finance: basket, wishlist & saved cards ---
-- The two predicates ARE the RLS policies on finance.baskets / finance.basket_items, and a policy
-- expression runs as the invoking role, so revoking either would deny every basket read.

GRANT
EXECUTE ON FUNCTION finance.fn_can_manage_basket (text, uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION finance.fn_can_move_wallet_funds (uuid) TO authenticated;

-- ⚠️ finance.simulate_wallet_transaction MOVES REAL MONEY (see 00001210 §7). EXECUTE is granted to
-- `authenticated` and to NOBODY ELSE:
--   * never `anon` — an unauthenticated caller has no wallet to be authorised against;
--   * deliberately not `service_role` either. The whole safety model is "the caller must own the
--     wallets", and service_role has no auth.uid(), so it could only ever be refused by gate 2.
--     Granting it would advertise a door that is bolted shut and invite someone to unbolt it.
-- Even with EXECUTE held, the function refuses unless security.platform_params
-- finance_simulation_enabled is true — seeded false, and flipping it needs human sign-off.
REVOKE ALL ON FUNCTION finance.simulate_wallet_transaction (
    uuid,
    uuid,
    bigint,
    text,
    text
)
FROM public;

GRANT
EXECUTE ON FUNCTION finance.simulate_wallet_transaction (
    uuid,
    uuid,
    bigint,
    text,
    text
) TO authenticated;

-- The owner-capability predicate the payout-schedule, payment-method and saved-card policies call
-- (00002013). A policy expression runs as the invoking role, so it must be executable by it.
GRANT
EXECUTE ON FUNCTION finance.fn_owner_capability (
    text,
    uuid,
    finance.vault_capability
) TO authenticated;

-- The checkout's identity read (00001210 §8). Both answer only about the caller and the entities the
-- caller is a member of. `fn_purchase_owner_json` is their shared body and is NOT granted: a definer
-- calls it as its owner, and exposing it would let a client skip the anonymous-caller guard.
GRANT
EXECUTE ON FUNCTION finance.get_purchase_owner (text, uuid) TO authenticated;

GRANT
EXECUTE ON FUNCTION finance.list_purchase_owners () TO authenticated;

-- One typed code's worth (00001210 §9). The table itself stays unreadable: this answers for the one
-- code the buyer typed and never lists the book.
GRANT
EXECUTE ON FUNCTION finance.resolve_promo_code (text, text, uuid, uuid[]) TO authenticated;

-- A seller's own codes (00001210 §9, MARKETPLACE CK2, Decision #485): each door checks itself that the
-- caller may issue for the seller (finance.fn_can_issue_promo), so signed-in callers reach all three.
-- The gate, the coverage rule and the row shape are internal.
REVOKE ALL ON FUNCTION finance.save_promo_code (text, uuid, text, text, text, integer, bigint, text, uuid[], timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.save_promo_code (text, uuid, text, text, text, integer, bigint, text, uuid[], timestamptz, timestamptz, integer, integer) TO authenticated;
REVOKE ALL ON FUNCTION finance.archive_promo_code (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.archive_promo_code (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.list_own_promo_codes (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.list_own_promo_codes (text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_can_issue_promo (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_promo_covers (finance.promo_codes, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_promo_code_json (finance.promo_codes) FROM PUBLIC, anon, authenticated;

-- A business's invoicing terms (00001210 §10) — gated inside on manage_billing and, for the monthly
-- mode, on KYB verification.
GRANT
EXECUTE ON FUNCTION finance.set_invoicing_terms (text, uuid, text, integer) TO authenticated;

-- Paying a basket from the wallet (00001210 §11). A money-moving function a client may call: it
-- authorises the caller itself (fn_can_manage_basket, KYB, spend limit), re-prices every line, and
-- moves money only through the service-role primitives it calls as its owner.
GRANT EXECUTE ON FUNCTION finance.place_wallet_order(uuid, uuid[], text, jsonb, text, text, bigint, uuid, text) TO authenticated;

-- The seller's own marketplace commission (00001210 §11; Decision #337, ruling M1). It answers only a
-- seller about themselves, or a team to its active members, which is why fn_effective_commission_bp
-- itself stays service-role only.
REVOKE ALL ON FUNCTION finance.get_seller_commission(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.get_seller_commission(text, uuid) TO authenticated;

-- Auto-funding and billing doors (00001250). Each authorises the caller itself: billing controls and
-- paying an invoice on manage_billing; paying on account on fn_can_manage_basket + KYB + monthly
-- invoicing + the on-account limit, crediting only through the primitives it calls as its owner; the
-- standing read answers only for a business the caller can see. Everything else in 00001250 (the
-- queue drain, the wallet watch, the billing run, the statement generator) stays service-role only.
GRANT EXECUTE ON FUNCTION finance.get_billing_settings(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.set_billing_controls(uuid, text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.place_on_account_order(uuid, uuid[], text, jsonb, text, text, bigint, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.get_on_account_standing(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.pay_invoice(uuid) TO authenticated;

-- The wallet's own movements (00001210 §12) — the same posture: each checks the caller's capability on
-- the wallet money leaves and membership of the wallet it lands in, then moves money only through the
-- primitives it calls as its owner. Deciding a spend request moves nothing; it is gated on
-- manage_members and refuses the requester.
GRANT
EXECUTE ON FUNCTION finance.transfer_funds (
    uuid,
    uuid,
    bigint,
    text,
    text
) TO authenticated;

GRANT
EXECUTE ON FUNCTION finance.distribute_vault (uuid, bigint, text) TO authenticated;

GRANT
EXECUTE ON FUNCTION finance.decide_spend_approval (uuid, text) TO authenticated;

-- Spending an approval is the spend gate's step inside a money movement, never a door of its own.
REVOKE ALL ON FUNCTION finance.fn_redeem_spend_approval (uuid, uuid, bigint, text, uuid, boolean)
FROM PUBLIC, anon, authenticated;

-- --- finance: no function is an API endpoint by default (the move off fixtures, 2026-09-23) ---
-- `finance` now has schema usage (00002500), and Postgres grants EXECUTE on every function to PUBLIC
-- by default. Until now nothing could reach them, because nobody had usage on the schema; from here
-- that default would make every finance function callable over the API. The dangerous ones are the
-- ledger and escrow PRIMITIVES — they move money and check nothing about who is asking, because the
-- guarded doors that call them (projects.fund_stage, complete_ticket, approve_stage, the claim path…)
-- do the checking and run them as their owner. Reachable directly, `rpc/fn_wallet_credit` would credit
-- any wallet with any amount.
--
-- So no finance function is reachable by PUBLIC or `anon` unless it is granted by name (the region at
-- the top of this file). The explicit grants to `authenticated` above are the predicates the RLS
-- policies call and the two public resolvers. Every SQL caller of a primitive is SECURITY DEFINER.
-- The service role, the backend's trusted door, keeps them all.

-- …except the simulator, whose EXECUTE belongs to `authenticated` alone (the region above explains
-- why): the region at the top of this file handed it to the service role, so take that back here.
REVOKE EXECUTE ON FUNCTION finance.simulate_wallet_transaction(uuid, uuid, bigint, text, text) FROM service_role;

-- Stated per primitive as well, so no client role can be found holding one even if a broad grant to
-- `authenticated` ever lands above this line.
REVOKE ALL ON FUNCTION finance.fn_wallet_credit (
    uuid,
    text,
    text,
    bigint,
    text,
    text,
    uuid
)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_wallet_debit (
    uuid,
    text,
    text,
    bigint,
    text,
    text,
    uuid
)
FROM authenticated;

-- Ledger reconciliation (Decision #186): writes ops rows and reveals every wallet's figures — the
-- service role and the pg_cron owner only.
REVOKE ALL ON FUNCTION finance.fn_reconcile_wallets () FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION finance.fn_reconcile_wallets () TO service_role;

REVOKE ALL ON FUNCTION finance.fn_transactions_append_only () FROM PUBLIC, anon, authenticated;

-- The pending window (Decision #191): the pending twin of fn_wallet_credit and the chargeback recovery
-- are internal like the primitives; the sweep is the service role's and the pg_cron owner's.
REVOKE ALL ON FUNCTION finance.fn_wallet_credit_pending (uuid, text, text, bigint, text, text, uuid, integer)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION finance.fn_recover_from_pending (uuid, bigint) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION finance.fn_mature_pending_releases (integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION finance.fn_mature_pending_releases (integer) TO service_role;

REVOKE ALL ON FUNCTION finance.fn_hold_ticket_escrow (uuid)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_hold_revision_escrow (uuid)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_release_ticket_escrow (uuid)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_refund_ticket_escrow (uuid)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_fair_exit_release (uuid, integer)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_split_team_payout (uuid, uuid, bigint, text, text, integer)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_generate_consolidated_invoice (
    uuid,
    timestamptz,
    timestamptz
)
FROM authenticated;

REVOKE ALL ON FUNCTION finance.fn_check_spending_limit (uuid, uuid, bigint)
FROM authenticated;

-- The business spend gate (BUSINESSES_AUDIT BF19, BF21, BF22): run only inside the money doors and holds.
REVOKE ALL ON FUNCTION finance.fn_business_threshold (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_assert_business_spend (uuid, uuid, bigint, text, uuid, boolean)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_close_spend_cover (uuid) FROM PUBLIC, anon, authenticated;

-- #region [about_metrics] The public site's live aggregates (00001265, Decision #277)
-- Service role only: PublicMetricsService reads it and serves the cached answer to everyone. A
-- browser never calls it, so the thresholded figures and their freshness stay the service's to
-- decide; no client role may reach it even though the answer is public.
REVOKE ALL ON FUNCTION finance.public_metrics () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.public_metrics () TO service_role;
-- #endregion


-- --- finance: the Stripe fiat rails (00001230, Decision #125) ---
-- USER doors: each authorises the caller with auth.uid() and records a REQUEST — it can never mark
-- money received, an account payable or an identity verified.
REVOKE ALL ON FUNCTION finance.begin_card_payment (text, uuid, uuid, uuid, bigint, text, text, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.begin_card_payment (text, uuid, uuid, uuid, bigint, text, text, uuid, uuid, uuid, jsonb) TO authenticated;
-- Single-ticket funding (Decisions #166, #430): a signed-in payer's door, never anon's. It asks for the
-- Escrow Terms first (LG3, #534); the three-argument fund_ticket is the internal door checkout, card
-- settlement and conversion call, and no client's.
REVOKE ALL ON FUNCTION projects.fund_ticket (uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fund_ticket (uuid, uuid, uuid[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fund_ticket (uuid, uuid, uuid[], jsonb) TO authenticated;
-- Stage funding (Decision #197): the quote is the payer's read; the need, the payee rule and the bind
-- run only inside the guarded doors (fund_stage, begin_card_payment, the claim trigger).
REVOKE ALL ON FUNCTION projects.get_stage_funding_quote (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_stage_funding_quote (uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_stage_funding_need (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_ticket_payee (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_bind_ticket_escrow (uuid) FROM PUBLIC, anon, authenticated;
-- Prepaid escrow TTL and ticket funding (Decision #428): the ticket quote is the payer's read; the
-- funding-stage rule and the TTL run inside the doors; the sweep is the scheduler's alone.
REVOKE ALL ON FUNCTION projects.get_ticket_funding_quote (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_ticket_funding_quote (uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_ticket_funding_stage (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_prepaid_escrow_ttl_hours (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_sweep_expired_prepaid_escrows (timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_sweep_expired_prepaid_escrows (timestamptz, integer) TO service_role;
-- Prepaid later stages (Decision #430): the stage rule, the reservation, its activation and its refund run
-- only inside fund_ticket, the holds and the ticket triggers.
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_fundable (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_reserve_ticket_stage_escrow (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_activate_ticket_reservation (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_refund_ticket_reservations (uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_ticket_prepay_sync () FROM PUBLIC, anon, authenticated;
-- Which stages are prepaid, for anyone on the project (ids only), and the payer's door that takes one
-- back (Decision #556 (b), (d)). Each checks its own authority; neither is anon's.
REVOKE ALL ON FUNCTION projects.get_project_prepaid_stages (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_project_prepaid_stages (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.refund_ticket_stage_reservation (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.refund_ticket_stage_reservation (uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.attach_card_payment (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.attach_card_payment (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.abandon_card_payment (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.abandon_card_payment (uuid, text) TO authenticated;
-- The checkout a card / express top-up pays for (Decision #153): a user door — the payer names the
-- order; only the service-role settle door ever places it from the webhook.
REVOKE ALL ON FUNCTION finance.attach_checkout_order (uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.attach_checkout_order (uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION finance.payout_account_for (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.payout_account_for (text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.record_payout_account (text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.record_payout_account (text, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.begin_identity_verification () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.begin_identity_verification () TO authenticated;
REVOKE ALL ON FUNCTION finance.attach_identity_session (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.attach_identity_session (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.abandon_identity_verification (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.abandon_identity_verification (uuid, text) TO authenticated;

-- PROCESSOR doors: they apply what Stripe REPORTS, so no client role may call them — a user who could
-- would be able to announce their own payment settled or their own account verified. Reached only
-- from the signature-verified webhook and the fat service's own status reads, as service_role.
REVOKE ALL ON FUNCTION finance.settle_card_payment (text, text, bigint, text, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.settle_card_payment (text, text, bigint, text, boolean, uuid) TO service_role;
-- The N1 recovery sweep's worklist: card payments still unsettled after the grace period.
REVOKE ALL ON FUNCTION finance.claim_unsettled_card_payments (interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.claim_unsettled_card_payments (interval, integer) TO service_role;
REVOKE ALL ON FUNCTION finance.record_card_payment_failure (text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_card_payment_failure (text, text, text, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.apply_identity_event (text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.apply_identity_event (text, text, text, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.sync_payout_account (text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.sync_payout_account (text, text) TO service_role;
REVOKE ALL ON FUNCTION finance.record_transfer_created (text, text, text, bigint, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_transfer_created (text, text, text, bigint, text, uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.record_dispute_opened (text, text, text, bigint, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_dispute_opened (text, text, text, bigint, text, text, boolean) TO service_role;
-- FA H3: a dispute's review and its funds withdrawn / reinstated, and a refund made at Stripe.
REVOKE ALL ON FUNCTION finance.record_dispute_updated (text, text, text, text, bigint, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_dispute_updated (text, text, text, text, bigint, text, text, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.record_charge_refunded (text, text, bigint, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_charge_refunded (text, text, bigint, text, text, boolean) TO service_role;
-- FBP MR3: a refund's lifecycle (refund.created / .updated / .failed).
REVOKE ALL ON FUNCTION finance.record_refund_event (text, text, text, text, bigint, text, text, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_refund_event (text, text, text, text, bigint, text, text, text, uuid, boolean) TO service_role;
-- OPERATOR doors (FBP MR3, Decision #464): each refuses anyone but security.is_admin() itself.
REVOKE ALL ON FUNCTION finance.begin_card_refund (uuid, bigint, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.begin_card_refund (uuid, bigint, text, text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION finance.record_card_refund_attempt (uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.record_card_refund_attempt (uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.quote_card_refund (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.quote_card_refund (text) TO authenticated;
REVOKE ALL ON FUNCTION finance.read_unledgered_payments (integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.read_unledgered_payments (integer) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_card_refund_facts (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_card_refund_json (finance.card_refunds) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_attribute_card_refunds (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_reverse_card_refund (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_move_card_refund (uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_card_refunds_guard () FROM PUBLIC, anon, authenticated, service_role;
-- FBP MR5 (Decision #460): the Stripe reconciliation. The window, ledger and record doors are the
-- service's; the read and the resolve are OPERATOR doors that refuse anyone but security.is_admin().
REVOKE ALL ON FUNCTION finance.stripe_reconciliation_window (boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.stripe_reconciliation_window (boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.stripe_reconciliation_ledger (boolean, timestamptz, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.stripe_reconciliation_ledger (boolean, timestamptz, timestamptz, jsonb) TO service_role;
REVOKE ALL ON FUNCTION finance.record_stripe_reconciliation (jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_stripe_reconciliation (jsonb) TO service_role;
REVOKE ALL ON FUNCTION finance.read_stripe_reconciliation (integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.read_stripe_reconciliation (integer) TO authenticated;
REVOKE ALL ON FUNCTION finance.resolve_stripe_reconciliation_item (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.resolve_stripe_reconciliation_item (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_stripe_reconciliation_item_json (finance.stripe_reconciliation_items) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_stripe_reconciliation_guard () FROM PUBLIC, anon, authenticated, service_role;
-- SBP S4 (Decision #252 (f), #618): buying a plan. The checkout door authorises the caller themselves and
-- records nothing; pairing a Customer and recording what a plan event did are the service's.
REVOKE ALL ON FUNCTION finance.begin_plan_checkout (text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.begin_plan_checkout (text, text, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.record_billing_customer (text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_billing_customer (text, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION finance.apply_subscription_event (text, text, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.apply_subscription_event (text, text, jsonb, jsonb, boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.plan_billing_customer (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.plan_billing_customer (text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_plan_billing_subject (text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.claim_subscription_seat_syncs (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.claim_subscription_seat_syncs (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.record_subscription_seats (uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_subscription_seats (uuid, integer) TO service_role;

-- Internal helpers: called only from inside the doors above, never over the API.
REVOKE ALL ON FUNCTION finance.fn_open_chargeback (text, text, bigint, text, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_claim_stripe_event (text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_release_stripe_event (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_complete_stripe_event (text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_stripe_event_replay (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_payout_owner (text, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- --- finance: money movement after the fiat rails (00001240, Decision #126) ---
-- USER doors: authorise the caller themselves; none can report that money arrived or left.
REVOKE ALL ON FUNCTION finance.begin_payout (uuid, bigint, text, boolean, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.begin_payout (uuid, bigint, text, boolean, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.card_owner_for (text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.card_owner_for (text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.record_processor_customer (text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.record_processor_customer (text, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.create_deposit_rule (uuid, bigint, text, finance.deposit_interval, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.create_deposit_rule (uuid, bigint, text, finance.deposit_interval, uuid) TO authenticated;
-- Pause / resume / re-price / archive (A13): the same authority as creating one; checked inside.
REVOKE ALL ON FUNCTION finance.update_deposit_rule (uuid, boolean, bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.update_deposit_rule (uuid, boolean, bigint, boolean) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_deposit_rules_immutable () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.set_income_smoother (text, bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.set_income_smoother (text, bigint, boolean) TO authenticated;
REVOKE ALL ON FUNCTION finance.my_verification_status () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.my_verification_status () TO authenticated;
REVOKE ALL ON FUNCTION finance.ensure_purchase_wallet (text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.ensure_purchase_wallet (text, uuid, text) TO authenticated;
-- A payout schedule is a standing withdrawal: saved with a withdrawal's authority, checked inside.
REVOKE ALL ON FUNCTION finance.save_payout_schedule (text, uuid, text, finance.payout_mode, bigint, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.save_payout_schedule (text, uuid, text, finance.payout_mode, bigint, uuid, boolean) TO authenticated;

-- PROCESSOR doors: service_role only (a client who could call them could announce their own payout
-- sent, their own chargeback won, or a card saved against somebody else's billing profile).
REVOKE ALL ON FUNCTION finance.record_dispute_closed (text, text, text, boolean, text, bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_dispute_closed (text, text, text, boolean, text, bigint, text, text) TO service_role;
REVOKE ALL ON FUNCTION finance.complete_payout (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.complete_payout (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION finance.fail_payout (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fail_payout (uuid, text) TO service_role;
-- The withdrawal lifecycle after the transfer (Decision #202): a reversal, the bank payout's outcome and
-- the stale-pending sweep's claim.
REVOKE ALL ON FUNCTION finance.record_transfer_reversed (text, text, text, bigint, bigint, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_transfer_reversed (text, text, text, bigint, bigint, text, uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.record_bank_payout (text, text, text, text, text, text, text[], text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_bank_payout (text, text, text, text, text, text, text[], text[], boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_claim_stale_payouts (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_claim_stale_payouts (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.record_saved_card (text, uuid, text, text, text, integer, integer, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_saved_card (text, uuid, text, text, text, integer, integer, uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION finance.claim_due_deposit_rules (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.claim_due_deposit_rules (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.bind_scheduled_payment (uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.bind_scheduled_payment (uuid, text, text) TO service_role;
-- The payout-schedule sweep (FINANCE_BUILD_PROMPTS DB4): each due run withdraws as its author through
-- begin_payout. Its strike and its two calculators are called only from inside the doors.
REVOKE ALL ON FUNCTION finance.fn_claim_due_payout_schedules (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_claim_due_payout_schedules (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_payout_schedule_strike (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_payout_schedule_next_run (finance.payout_mode, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_payout_schedule_available (finance.wallets) FROM PUBLIC, anon, authenticated, service_role;

-- Internal helpers.
REVOKE ALL ON FUNCTION finance.fn_payout_destination (finance.wallets) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_deposit_charge_target (finance.deposit_rules) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_min_withdrawal_minor (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_param_minor (text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_minor_units_text (bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_escrow_payer_wallet_type (uuid, uuid) FROM PUBLIC, anon, authenticated;
-- The per-client commission, the client's service fee and the minimums (00001200, 00001220, 00001240;
-- Decision #764): reached only through the hold, release, recovery, quote and order doors. A negotiated
-- rate and a client's total with a seller are commercial terms, so none of these answers a client role.
REVOKE ALL ON FUNCTION finance.fn_client_fee_minor (bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_client_fee_earned (bigint, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_min_stage_price_minor (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_assert_min_stage_price (bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_min_card_payment_minor (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_assert_min_card_payment (bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_negotiated_platform_fee_bp (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_sale_commission_minor (text, uuid, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_fee_terms (uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_stage_fee_minor (bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_stage_fee_bp (bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_fee_position (uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_charge_escrow_fee (uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_lock_fee_positions (uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_return_released_share (uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_escrow_split_quote (uuid[], integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_open_client_approval () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_close_client_approval () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_clearing_days (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_wallet_closing (finance.wallets) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.tg_escrow_client_fee_exit () FROM PUBLIC, anon, authenticated, service_role;

-- Pots (Decision #337, ruling M6; FINANCE_BUILD_PROMPTS DB5): the two USER doors check their caller
-- inside (fn_can_manage_pots). The Available calculator, the income list, the allocation, the
-- authority predicate and the append-only guard are called only from inside the doors.
REVOKE ALL ON FUNCTION finance.save_wallet_pot (uuid, uuid, finance.pot_purpose, text, integer, bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.save_wallet_pot (uuid, uuid, finance.pot_purpose, text, integer, bigint, boolean) TO authenticated;
REVOKE ALL ON FUNCTION finance.move_pot_funds (uuid, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.move_pot_funds (uuid, bigint, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_available_cents (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_is_income_reason (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_apply_pot_allocations (uuid, bigint, text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_can_manage_pots (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_pot_movements_append_only () FROM PUBLIC, anon, authenticated, service_role;

-- Paying in one's own currency (Decision #435): previewing and quoting are the payer's own doors and
-- funding with a conversion the funder's; all check their caller inside. The pricing they share
-- (Decision #730), executing a quote, stamping and refunding escrow, carrying a spend cover, the
-- FX-stamping ledger primitives and the arithmetic are reached only from inside the money doors; the two
-- guards are trigger functions.
REVOKE ALL ON FUNCTION finance.preview_fx_conversion (text, uuid, text, text, bigint, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.preview_fx_conversion (text, uuid, text, text, bigint, text, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.quote_fx_conversion (text, uuid, text, text, bigint, text, text, uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.quote_fx_conversion (text, uuid, text, text, bigint, text, text, uuid, bigint) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_price_fx_conversion (text, uuid, text, text, bigint, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fund_with_conversion (uuid, uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.fund_with_conversion (uuid, uuid, uuid, uuid, uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_execute_fx_quote (uuid, uuid, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_stamp_escrow_fx (uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_refund_escrow_to_payer (uuid, bigint, text) FROM PUBLIC, anon, authenticated;
-- Converting between one's own wallets (FBP DB18): the preview and the conversion are the account's own
-- doors and check their caller inside; the pricing and its arithmetic are reached only from them.
REVOKE ALL ON FUNCTION finance.preview_own_wallet_conversion (uuid, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.preview_own_wallet_conversion (uuid, text, bigint) TO authenticated;
REVOKE ALL ON FUNCTION finance.convert_between_own_wallets (uuid, text, bigint, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.convert_between_own_wallets (uuid, text, bigint, bigint, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_fx_own_conversion_minor (bigint, text, text, numeric, numeric, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_price_own_wallet_conversion (uuid, text, bigint) FROM PUBLIC, anon, authenticated;
-- The deadline bonus held with the escrow (00001200, FBP DB13): reached only through the hold, bind and
-- release doors and the escrow exit trigger.
REVOKE ALL ON FUNCTION finance.fn_stamp_bonus_deadline (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_refund_deadline_bonus (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_escrow_bonus_met (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_escrow_returned (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.tg_escrow_bonus_exit () FROM PUBLIC, anon, authenticated, service_role;
-- The order-refund writer and its helpers (00001210 §9b, FBP DB19): reached only through the refund doors.
REVOKE ALL ON FUNCTION finance.fn_promo_uses (text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_order_line_of_escrow (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_order_line_delivery_began (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_roll_up_order_status (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_record_order_line_refund (uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_record_line_refund (uuid, bigint) FROM PUBLIC, anon, authenticated;
-- The refunds a buyer or provider starts (00001240 §1b, FBP DB21): the two user doors and their helper.
REVOKE ALL ON FUNCTION finance.fn_line_sale_release (finance.order_lines) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_order_paying_wallet (uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_refund_product_line (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.cancel_order_line (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.cancel_order_line (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.refund_session_forfeit (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.refund_session_forfeit (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.cancellable_order_lines (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.cancellable_order_lines (uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION finance.session_forfeits (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.session_forfeits (uuid) TO authenticated;

-- Tax at checkout (00001200 §Tax at checkout, Decision #490, CK4). The switch and the kind test are
-- read inside the order door as its owner. The four doors are the server's alone: a calculation, a
-- tax transaction and a reversal record what Stripe answered, so no client may write or read them.
REVOKE ALL ON FUNCTION finance.fn_tax_collection_on () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_tax_collected (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_order_tax_held (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.record_tax_calculation (text, uuid, text, uuid, text, text, jsonb, bigint, text, text, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_tax_calculation (text, uuid, text, uuid, text, text, jsonb, bigint, text, text, boolean, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION finance.tax_calculation_for (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.tax_calculation_for (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION finance.tax_records_due (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.tax_records_due (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.record_tax_transaction (uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_tax_transaction (uuid, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION finance.record_tax_reversal (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_tax_reversal (uuid, text) TO service_role;
-- The tax inside the platform's own fees (00001270, LEGAL LG8, Decision #649). The switch, the code,
-- the customer and the money doors' two hooks are internal: only the doors call them. The claim,
-- record, unlocated and fail doors are the finance-fee-tax job's, through the service role; an owner
-- reads their own fee statement through finance.get_fee_statement (finance.fn_owner_visible, else 42501).
REVOKE ALL ON FUNCTION finance.fn_fee_tax_on () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_fee_tax_code () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_fee_tax_customer (text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_request_fee_tax (text, uuid, bigint, text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_settle_fee_tax_reversal (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_reverse_fee_tax (text, uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;
-- Paid promotions (00001280, Decision #770): the budget is set aside only by marketplace.promote_listing, and
-- the settlement is the daily job's.
REVOKE ALL ON FUNCTION finance.fn_reserve_promotion_budget (uuid, uuid, bigint, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_settle_promotions (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_settle_promotions (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.claim_fee_taxes (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.claim_fee_taxes (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.record_fee_tax (uuid, bigint, numeric, text, boolean, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_fee_tax (uuid, bigint, numeric, text, boolean, text, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION finance.mark_fee_tax_unlocated (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.mark_fee_tax_unlocated (uuid) TO service_role;
REVOKE ALL ON FUNCTION finance.fail_fee_tax (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fail_fee_tax (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION finance.get_fee_statement (text, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.get_fee_statement (text, uuid, date) TO authenticated;
REVOKE ALL ON FUNCTION finance.fn_carry_spend_cover (uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_wallet_credit_fx (uuid, text, text, bigint, text, text, uuid, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_wallet_debit_fx (uuid, text, text, bigint, text, text, uuid, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_currency_exponent (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_fx_quote_minor (bigint, text, text, numeric, numeric, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_fx_refund_minor (bigint, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_fx_market_hours (timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_fx_conversions_append_only () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_fx_quotes_guard () FROM PUBLIC, anon, authenticated, service_role;
-- The FX switch as one request sees it (Decision #436): read only inside the quote door.
REVOKE ALL ON FUNCTION finance.fn_dev_fx_checkout () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_dev_overrides_honoured () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_fx_checkout_enabled () FROM PUBLIC, anon, authenticated;
-- The daily FX feed (00001200, FBP DB17): only the service role records rates, from the
-- FINANCE_CRON_SECRET cron. The set of currencies a feed must quote is read only inside that door.
REVOKE ALL ON FUNCTION finance.record_fx_rates (text, timestamptz, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.record_fx_rates (text, timestamptz, jsonb, text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_fx_feed_currencies () FROM PUBLIC, anon, authenticated;

-- FINANCE_BUILD_PROMPTS DB3: the scheduler's two sweeps (registered by name in 00005060), the one KYB
-- predicate (any subject's verification, so never a client's to ask) and the open-dispute refusal.
REVOKE ALL ON FUNCTION finance.fn_expire_spend_approvals (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_expire_spend_approvals (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_sweep_idempotency_keys (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_sweep_idempotency_keys (integer) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_kyb_missing (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_assert_no_open_dispute (uuid) FROM PUBLIC, anon, authenticated, service_role;


-- --- files: asset management ---
-- files.fn_can_read IS the SELECT policy on files.items and files.item_variants and the link check of
-- comms.message_attachments, all three for `authenticated`, and a policy expression runs as the
-- invoking role, so that role keeps it. It answers one boolean about one id for auth.uid() and returns
-- false by default. No policy serves `anon` with it.
GRANT EXECUTE ON FUNCTION files.fn_can_read (uuid) TO authenticated;
--
-- The publication gate (T&S SN3). fn_can_read's private arms are internal: only files.fn_can_read and
-- files.fn_reads_public_copy call them, as the owner. The media proxy asks fn_reads_public_copy under the
-- caller's own session (live-objects.ts): one boolean about one file for auth.uid(); an anonymous caller
-- always gets the copy, so `anon` never needs it. The verdict writer is the service role's alone.
REVOKE ALL ON FUNCTION files.fn_can_read_privately (files.items) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION files.fn_reads_public_copy (uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION files.record_publication_screening (uuid, text, text, jsonb, jsonb, uuid, text[], boolean)
FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION files.record_publication_screening (uuid, text, text, jsonb, jsonb, uuid, text[], boolean)
TO service_role;
--
-- The suggestive mark (Decision #686). fn_is_suggestive answers for any id, a private one included,
-- so only the definer reads (fn_public_media_ref) and the service role ask it. fn_withholds_suggestive
-- is one boolean about the caller alone (org.fn_is_minor(auth.uid())): the shared reads ask it under
-- the viewer's own session for their viewer pass. `anon` never needs it: a guest is no person.
REVOKE ALL ON FUNCTION files.fn_is_suggestive (uuid) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION files.fn_is_suggestive (uuid) TO service_role;

REVOKE ALL ON FUNCTION files.fn_withholds_suggestive () FROM public, anon;

GRANT EXECUTE ON FUNCTION files.fn_withholds_suggestive () TO authenticated, service_role;
--
-- org.profiles_index calls these two as its reader, anon included (a view's function calls run as the
-- reader). fn_public_suggestive answers only for a picture that is already public and live, so it
-- discloses nothing about a private file; fn_withheld_from_caller is false for every guest.
REVOKE ALL ON FUNCTION files.fn_public_suggestive (uuid) FROM public;

GRANT EXECUTE ON FUNCTION files.fn_public_suggestive (uuid) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION files.fn_withheld_from_caller (uuid) FROM public;

GRANT EXECUTE ON FUNCTION files.fn_withheld_from_caller (uuid) TO anon, authenticated, service_role;
--
-- The rest are internal. fn_recompute_usage rewrites a metered rollup and the two trigger functions
-- have no meaningful direct call, so none of them is a client entry point (the same discipline
-- applied to the Standing mutators and the allowance meters above).
REVOKE ALL ON FUNCTION files.fn_recompute_usage (files.owner_kind, uuid)
FROM public;

REVOKE ALL ON FUNCTION files.fn_usage_trigger () FROM public;

REVOKE ALL ON FUNCTION files.fn_check_storage_quota () FROM public;

REVOKE ALL ON FUNCTION files.fn_touch_updated_at () FROM public;

GRANT
EXECUTE ON FUNCTION files.fn_recompute_usage (files.owner_kind, uuid) TO service_role;

-- fn_mint_share_slug mints the credential for a share link. Minting is a server decision (the fat
-- backend writes files.share_links), so the client never calls it directly.
REVOKE ALL ON FUNCTION files.fn_mint_share_slug () FROM public;

GRANT EXECUTE ON FUNCTION files.fn_mint_share_slug () TO service_role;

-- fn_resolve_share is the ONLY visitor-reachable door into files.share_links (the table itself has
-- no anon grant on purpose — see 00002520). Executable by anon because an anonymous visitor holding
-- a slug is exactly the case it exists for; it takes the slug as INPUT, so holding EXECUTE grants
-- nothing without already holding a credential.
GRANT
EXECUTE ON FUNCTION files.fn_resolve_share (text) TO anon,
authenticated,
service_role;

-- --- group conversations (00001300: create_group_thread / add_dm_thread_members) ---

-- Both are SECURITY DEFINER and write comms.dm_threads / dm_participants, which carry no client
-- INSERT policy — so the EXECUTE grant IS the access decision, and it is scoped to signed-in
-- callers only. Each function additionally refuses a NULL auth.uid() itself.
REVOKE ALL ON FUNCTION comms.create_group_thread(text, uuid[]) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.create_group_thread(text, uuid[]) TO authenticated;

REVOKE ALL ON FUNCTION comms.add_dm_thread_members(uuid, uuid[]) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.add_dm_thread_members(uuid, uuid[]) TO authenticated;

REVOKE ALL ON FUNCTION comms.set_group_photo(uuid, uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.set_group_photo(uuid, uuid) TO authenticated;

-- --- inbox folders + hiring requests (00001300: set_dm_inbox_folder / send_request_message) ---

-- Same footing as the group RPCs above: definer writes into dm_participants / dm_messages, so the
-- EXECUTE grant is the access decision, and each function re-checks auth.uid() itself.
REVOKE ALL ON FUNCTION comms.set_dm_inbox_folder(uuid, text) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.set_dm_inbox_folder(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION comms.set_dm_starred(uuid, boolean) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.set_dm_starred(uuid, boolean) TO authenticated;

REVOKE ALL ON FUNCTION comms.set_dm_muted(uuid, boolean) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.set_dm_muted(uuid, boolean) TO authenticated;

-- Delete-for-me (COMMS MS5): writes only the caller's own participant row. Its helpers
-- comms.fn_chat_notice_route and comms.tg_notify_reaction run as their owner and carry no client grant.
REVOKE ALL ON FUNCTION comms.set_dm_deleted(uuid, boolean) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.set_dm_deleted(uuid, boolean) TO authenticated;

GRANT EXECUTE ON FUNCTION comms.mark_dm_read(uuid) TO authenticated;

-- comms.fn_read_message_notices, which the two read doors call, takes the person as an argument and
-- carries no client grant (Decision #803).
-- Room read marks and the project's Private Messages (PROJECTS CH3): the room twin of mark_dm_read,
-- and the two reads the project tree makes under the caller's own RLS.
REVOKE ALL ON FUNCTION comms.mark_room_read(uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.mark_room_read(uuid) TO authenticated;

REVOKE ALL ON FUNCTION comms.unread_rooms(uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.unread_rooms(uuid) TO authenticated;

REVOKE ALL ON FUNCTION comms.project_dm_threads(uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.project_dm_threads(uuid) TO authenticated;

-- Bringing a conversation into a project and taking it out (Decision #560): two doors for the
-- participants; the rule they share is internal.
REVOKE ALL ON FUNCTION comms.bring_dm_into_project(uuid, uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.bring_dm_into_project(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION comms.take_dm_out_of_project(uuid, uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.take_dm_out_of_project(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION comms.fn_dm_in_project(uuid, uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION comms.send_request_message(uuid, text, uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.send_request_message(uuid, text, uuid) TO authenticated;

-- --- the send door's write (00001300: send_message; CAS M15, M18; PROJECTS CH4) ---

-- SECURITY INVOKER: the message, attachment and channel-file INSERT policies are the access decision,
-- exactly as for the three inserts it replaces, so EXECUTE grants nothing the caller lacked. A
-- signed-out caller has no row it could write, so anon is not granted.
GRANT EXECUTE ON FUNCTION comms.send_message(text, uuid, text, jsonb, uuid, uuid, uuid[], uuid[], jsonb)
    TO authenticated;

-- --- editing and deleting a message (00001300; PROJECTS CH1, CAS M11) ---

-- The two writers of a message's body after it is sent, and the read that tells a room's reader the
-- edit window and whether the room is frozen. Definers: each re-checks auth.uid(), room access,
-- authorship and the freeze itself, so EXECUTE is the whole access decision and a signed-out caller
-- has nothing to call.
REVOKE ALL ON FUNCTION comms.edit_message(uuid, text, jsonb) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.edit_message(uuid, text, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION comms.delete_message(uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.delete_message(uuid) TO authenticated;

REVOKE ALL ON FUNCTION comms.message_edit_rules(uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.message_edit_rules(uuid) TO authenticated;

-- Operators only, checked inside (security.is_admin(), as finance.list_disputes_for_review).
REVOKE ALL ON FUNCTION comms.get_message_revisions(uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION comms.get_message_revisions(uuid) TO authenticated;

-- The doors' shared rules and the append-only trigger: reached only from definers and the trigger.
REVOKE ALL ON FUNCTION comms.fn_message_room_freeze(text, uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION comms.fn_message_edit_window_minutes() FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION comms.fn_message_for_change(uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION comms.fn_message_change_result(text, uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION comms.tg_message_revisions_append_only() FROM public, anon, authenticated;

-- The DM PII filter's two lookups answer "which projects is this OTHER person party to" — a question
-- no client should be able to ask about anyone. Reached only from the definer trigger.
REVOKE ALL ON FUNCTION comms.fn_dm_protected_project(uuid, uuid, uuid) FROM public, anon, authenticated;

-- The reply guards (00001300) are trigger functions: EXECUTE is checked once, at CREATE TRIGGER,
-- against the trigger's creator, so no client role needs it and none is left holding it.
REVOKE ALL ON FUNCTION comms.tg_guard_message_reply() FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION comms.tg_guard_dm_message_reply() FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION projects.fn_engaged_projects(uuid) FROM public, anon, authenticated, service_role;

-- --- freelancer removal (00001120: release_ticket_to_backlog) ---

-- 🚨 `projects.release_ticket_to_backlog` is SECURITY DEFINER, settles a ticket's held escrow (a refund,
-- or its Fair Exit at the floor: PM-WP4b) and resets the ticket to New — and it carried the default
-- PUBLIC EXECUTE with NO caller check of its own, so any signed-in caller who knew a ticket id could
-- move its escrow and un-claim it (the `reorder_stages` class, Decision #84). It has no application caller: its
-- one reachable door is `projects.remove_project_member` (00001130), a DEFINER function whose
-- owner still executes it after this revoke, and which checks project ownership first.
REVOKE ALL ON FUNCTION projects.release_ticket_to_backlog (uuid)
FROM public, anon, authenticated, service_role;

-- --- escrow settlement doors (00001120 / 00001130 / 00001150) ---

-- 🚨 Five SECURITY DEFINER functions that release or settle escrow carried the default PUBLIC
-- EXECUTE, and `anon` holds USAGE on `projects` (00002500), so each was an RPC a signed-out caller
-- could reach. complete_ticket and delete_ticket had no caller check at all; approve_stage,
-- force_complete_stage and cancel_stage_fair_exit checked only has_project_access, which the
-- assignee passes — so the payee could approve their own payout. Each body now requires a signed-in
-- caller with review authority (projects.can_review_project), and EXECUTE is held by
-- `authenticated` alone. Not `service_role`: every one of them attributes the decision to
-- auth.uid() and refuses without one, so a grant there could only ever produce a refusal.
REVOKE ALL ON FUNCTION projects.complete_ticket (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.complete_ticket (uuid) TO authenticated;

REVOKE ALL ON FUNCTION projects.delete_ticket (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.delete_ticket (uuid) TO authenticated;

REVOKE ALL ON FUNCTION projects.force_complete_stage (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.force_complete_stage (uuid) TO authenticated;

REVOKE ALL ON FUNCTION projects.approve_stage (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.approve_stage (uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION projects.cancel_stage_fair_exit (uuid, uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.cancel_stage_fair_exit (uuid, uuid, integer) TO authenticated;

-- The Fair Exit confirmation's read (Decision #198): it checks review authority itself, like the door.
REVOKE ALL ON FUNCTION projects.preview_stage_fair_exit (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.preview_stage_fair_exit (uuid, uuid) TO authenticated;

-- Internal to preview_stage_fair_exit / cancel_stage_fair_exit; the split helper is pure arithmetic
-- shared with finance.fn_fair_exit_release.
REVOKE ALL ON FUNCTION projects.fn_fair_exit_quote (uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fair_exit_quote_scoped (uuid, integer, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_fair_exit_split (bigint, integer, bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- The Fair Exit floor, the ticket door and the contest window (PM-WP4a, Decision #594). The ticket
-- preview and door, the contest and the reader check their callers themselves; the floor, the quote,
-- the shared stage and ticket bodies, the window helpers and the sweep are theirs alone. The sweep
-- runs as the job (service_role), like the auto-approve.
REVOKE ALL ON FUNCTION projects.preview_ticket_fair_exit (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.preview_ticket_fair_exit (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.cancel_ticket_fair_exit (uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.cancel_ticket_fair_exit (uuid, integer) TO authenticated;
REVOKE ALL ON FUNCTION projects.contest_fair_exit (uuid, text, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.contest_fair_exit (uuid, text, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION projects.ticket_fair_exit_state (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.ticket_fair_exit_state (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_settle_fair_exit_windows (timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_settle_fair_exit_windows (timestamptz, integer) TO service_role;

-- #region [ip_transfer_deeds] The signed transfer record (00001180, LEGAL LG4, Decision #643)
-- The final-release test, the request recorder, the facts and the guard are internal: only the money
-- doors (00001240) and the issue job's doors call them. The claim, issue and fail doors are the
-- `legal-issue-deeds` job's, through the service role. The reader runs as the invoking role inside
-- the table's policy (00002011). The public check and the key list are open to anyone and name no party.
REVOKE ALL ON FUNCTION projects.fn_ip_deed_escrow_final (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_record_ip_transfer_request (uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ip_deed_party (text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ip_deed_facts (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.trg_ip_transfer_deeds_guard () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.claim_ip_transfer_requests (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.claim_ip_transfer_requests (integer) TO service_role;
REVOKE ALL ON FUNCTION projects.issue_ip_transfer_deed (uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.issue_ip_transfer_deed (uuid, text, text, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION projects.fail_ip_transfer_deed (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fail_ip_transfer_deed (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION projects.fn_ip_deed_reader (uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fn_ip_deed_reader (uuid, uuid, uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.verify_ip_transfer_deed (text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.verify_ip_transfer_deed (text, text) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.list_ip_deed_keys () FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.list_ip_deed_keys () TO anon, authenticated, service_role;
-- #endregion

-- #region [audit_packs] A project's audit pack (00001181, LEGAL LG5, Decision #646)
-- The party tests, the state and the failure are internal: only the doors below call them. A person's
-- state, request and download doors are `authenticated`'s, each resolving the person from auth.uid();
-- the operator's door is `authenticated`'s and refuses anyone security.is_admin() does not name. The
-- claim, collect, complete, release and expiry doors are the `legal-audit-packs` job's, through the
-- service role.
REVOKE ALL ON FUNCTION projects.fn_audit_pack_client (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_audit_pack_wallets (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_audit_pack_payee (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_audit_pack_reader (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_audit_pack_state (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fail_audit_pack (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.get_audit_packs () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_audit_packs () TO authenticated;
REVOKE ALL ON FUNCTION projects.request_audit_pack (text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.request_audit_pack (text, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_audit_pack_download (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_audit_pack_download (text) TO authenticated;
REVOKE ALL ON FUNCTION projects.produce_audit_pack (uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.produce_audit_pack (uuid, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.claim_audit_packs (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.claim_audit_packs (integer) TO service_role;
REVOKE ALL ON FUNCTION projects.collect_audit_pack (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.collect_audit_pack (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION projects.complete_audit_pack (uuid, text, bigint, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.complete_audit_pack (uuid, text, bigint, integer, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION projects.release_audit_pack (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.release_audit_pack (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION projects.due_audit_pack_expiries (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.due_audit_pack_expiries (integer) TO service_role;
REVOKE ALL ON FUNCTION projects.expire_audit_pack (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.expire_audit_pack (uuid) TO service_role;
-- #endregion
REVOKE ALL ON FUNCTION projects.fn_fair_exit_floor (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fair_exit_floors (uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fair_exit_lowest_floor (jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fair_exit_quote_for (uuid, uuid, integer, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fair_exit_contest_hours () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_escrow_in_fair_exit_window (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_has_live_fair_exit_window (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fair_exit_open_ticket (uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_fair_exit_end_stage (uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_fair_exit_settle (uuid, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_settle_fair_exit_ticket (uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_stage_deadline (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_due_on (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_project_paused_days (uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_stage_work_clock (uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_overdue (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_stamp_stage_started () FROM PUBLIC, anon, authenticated, service_role;

-- Removal and deletion follow the work (PM-WP4b; Decision #338, ruling P2). The removal preview checks
-- its caller as remove_project_member does (projects.fn_member_removal_target); the history predicate,
-- the exit plan, the settle-and-close body, the ticket and stage archives and the target check are the
-- doors' alone (delete_ticket, delete_stage, remove_project_member). The fundable-payment test is pure
-- and is called by fn_enforce_ticket_checkout_desc, an INVOKER trigger a client's write fires, so the
-- writers hold it.
REVOKE ALL ON FUNCTION projects.preview_remove_project_member (uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.preview_remove_project_member (uuid, uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.ticket_deletability (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.ticket_deletability (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_member_removal_target (uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_has_history (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_exit_plan (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_archive_ticket (uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_close_with_history (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_archive_stage (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_payment_status_fundable (public.payment_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fn_payment_status_fundable (public.payment_status) TO authenticated, service_role;

-- The named ticket-status sets (O·WP5b): pure, and read inside INVOKER triggers a client's write fires,
-- so the writers hold them, as they hold the
-- fundable-payment test above. A guest never reaches one.
REVOKE ALL ON FUNCTION projects.fn_is_work_status (public.ticket_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fn_is_work_status (public.ticket_status) TO authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_is_work_locked_status (public.ticket_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fn_is_work_locked_status (public.ticket_status) TO authenticated, service_role;

-- Cancelling an engagement (Decisions #456, #467): the previews and the doors check review authority
-- themselves; the settle-first helper, the held-ticket read and the blocked read are theirs alone, and
-- the two escrow triggers are never called.
REVOKE ALL ON FUNCTION projects.preview_project_cancel (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.preview_project_cancel (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.cancel_project (uuid, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.cancel_project (uuid, jsonb, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.preview_service_cancel (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.preview_service_cancel (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.cancel_service (uuid, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.cancel_service (uuid, jsonb, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_settle_project_escrow (uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_project_held_tickets (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_project_cancel_blocked (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_activate_funded_service () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_guard_escrow_on_ended_project () FROM PUBLIC, anon, authenticated, service_role;

-- Completing and reopening an engagement (EX1, Decision #546): the read, the preview and both doors
-- check review authority themselves; the one writer of `completed` and its blocked read are theirs
-- (and approve_stage's) alone.
REVOKE ALL ON FUNCTION projects.can_complete_project (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.can_complete_project (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.preview_project_complete (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.preview_project_complete (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.complete_project (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.complete_project (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.reopen_project (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.reopen_project (uuid, text) TO authenticated;
-- Duplicating and deleting a project (Decision #779): each door checks the owner itself; the blocker
-- and the deletion flag are theirs alone.
REVOKE ALL ON FUNCTION projects.duplicate_project (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.duplicate_project (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.project_deletability (uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.project_deletability (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.delete_project (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.delete_project (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_project_delete_blocker (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_project_being_deleted (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_complete_project (uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_project_complete_blocked (uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Internal to review_submission / approve_stage (Decision #194): the settler releases escrow and the
-- notifier writes to anybody's inbox, so neither is callable directly.
REVOKE ALL ON FUNCTION projects.fn_settle_ticket_stage (uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_notify_payees (uuid[], uuid[], text, text, text, text, uuid, uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

-- 🚨 The claim-TTL sweep REFUNDS or re-arms every claimed ticket older than the TTL measured from
-- `p_now` — a caller-supplied argument. With PUBLIC EXECUTE anybody could pass a far-future instant and
-- evict every claimed ticket on the platform in one call. It is a cron job (Decision #516): service_role
-- only.
REVOKE ALL ON FUNCTION projects.fn_release_expired_claims (timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_release_expired_claims (timestamptz, integer) TO service_role;

-- 🚨 The ghosting auto-approve (PM-GH1, Decision #599) ACCEPTS, and so pays out, every submission sent
-- more than 14 days before `p_now`, a caller-supplied argument: with a client grant anybody could pass a
-- far-future instant and release every escrow in review. It is a cron job: service_role only. The Accept
-- body and the stage-completion body move money for whoever calls them, and the reminders' helpers
-- write to anybody's inbox, so nobody calls them directly.
REVOKE ALL ON FUNCTION projects.fn_auto_approve_stale_submissions (timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_auto_approve_stale_submissions (timestamptz, integer) TO service_role;
REVOKE ALL ON FUNCTION projects.fn_accept_submission (uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_complete_ticket_stage (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_settle_stage (uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_settle_stage_if_finished (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_arm_submission_reminders (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_submission_approvers (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.tg_submission_review_clock () FROM PUBLIC, anon, authenticated, service_role;

-- The due-date agreement (PM-WP6; Decision #596 (b), (c)): either side of a claimed ticket proposes and
-- the other answers. Both doors are definers that check the caller's side themselves; the recipient list
-- is internal.
REVOKE ALL ON FUNCTION projects.propose_ticket_due_date (uuid, uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.propose_ticket_due_date (uuid, uuid, date, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.answer_ticket_due_date (uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.answer_ticket_due_date (uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_ticket_client_movers (uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Internal to the claim paths (Decision #165): callable directly, anybody could mark any unfunded
-- ticket Needs funding and notify its owner at will.
REVOKE ALL ON FUNCTION projects.fn_mark_needs_funding (uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Trigger function: EXECUTE is checked at CREATE TRIGGER, so no role needs it.
REVOKE ALL ON FUNCTION projects.fn_ticket_settlement_guard () FROM PUBLIC, anon, authenticated, service_role;

-- Paid revisions (Decision #167). The two doors check review authority / the payer rule themselves;
-- the notifier and the terms trigger are internal (a direct call could notify anybody about anything).
REVOKE ALL ON FUNCTION projects.request_paid_revision (uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.request_paid_revision (uuid, jsonb) TO authenticated;
-- A client pays for a round through the door that asks for the Escrow Terms first (LG3, #534); the
-- one-argument fund_paid_revision is the internal door the basket, card settlement and conversion call.
REVOKE ALL ON FUNCTION projects.fund_paid_revision (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fund_paid_revision (uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fund_paid_revision (uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_notify_revision (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_stage_revision_terms () FROM PUBLIC, anon, authenticated, service_role;
-- The ticket's price (00001120, Decisions #414, #769): read only inside the definer money doors.
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_price (jsonb, bigint, projects.project_stages) FROM PUBLIC, anon, authenticated, service_role;
-- Deadline bonus terms (00001120, FBP DB13): read only inside the definer money doors and quotes.
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_bonus_cutoff (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_deadline_bonus_minor (bigint) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_bonus (uuid, uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;
-- The client's service fee on a stage, the whole hold, and a booking's sittings (Decision #764).
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_client_fee (uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_hold (uuid, uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_sittings_client_fee (bigint, text, integer, jsonb, integer, text) FROM PUBLIC, anon, authenticated, service_role;

-- --- membership doors (00001135) ---

-- SECURITY DEFINER writes into security.audit_logs / comms.fn_notify, which no client role reaches, so
-- the grant is part of the access decision: signed-in callers only. Each body also refuses a NULL
-- auth.uid() itself and applies its own authority check (set_member_role and set_ticket_manager:
-- can_review_project + `hire`; invite_by_email, act_on_invitation and the stage invite-link doors:
-- can_manage_project_members; resolve/redeem_invite_link: any signed-in holder of the token).
REVOKE ALL ON FUNCTION projects.set_member_role (uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.set_member_role (uuid, uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION projects.set_ticket_manager (uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.set_ticket_manager (uuid, uuid, boolean) TO authenticated;

REVOKE ALL ON FUNCTION projects.invite_by_email (uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.invite_by_email (uuid, uuid, text, text) TO authenticated;

REVOKE ALL ON FUNCTION projects.act_on_invitation (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.act_on_invitation (uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION projects.get_stage_invite_link (uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_stage_invite_link (uuid, boolean) TO authenticated;

REVOKE ALL ON FUNCTION projects.revoke_stage_invite_link (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.revoke_stage_invite_link (uuid) TO authenticated;

REVOKE ALL ON FUNCTION projects.resolve_invite_link (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.resolve_invite_link (text) TO authenticated;

REVOKE ALL ON FUNCTION projects.redeem_invite_link (text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.redeem_invite_link (text, text) TO authenticated;

-- Email invitations answered by their link, and their mail (PROJECTS NO1): the landing read and the
-- answer check the addressee themselves; claim and finish are the sender's, the service role alone.
REVOKE ALL ON FUNCTION projects.email_invitation (text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.email_invitation (text) TO authenticated;
REVOKE ALL ON FUNCTION projects.answer_email_invitation (text, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION projects.answer_email_invitation (text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION projects.claim_invitation_mail (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.claim_invitation_mail (integer) TO service_role;
REVOKE ALL ON FUNCTION projects.finish_invitation_mail (uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.finish_invitation_mail (uuid, boolean) TO service_role;
-- The mail's two signed links, pressed signed out (PJ-17, Decision #753): the web service verifies the
-- signature, then calls the door as the service role. The comms list's gate and writer are reached only
-- through the queues' definer doors, as their owner.
REVOKE ALL ON FUNCTION projects.act_on_invitation_mail (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.act_on_invitation_mail (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION comms.fn_invite_mail_blocked (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION comms.fn_record_invite_mail_opt_out (text, text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION comms.fn_record_invite_mail_opt_out_hash (text, text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Internal: called by the two doors above as their owner, never an RPC of its own.
REVOKE ALL ON FUNCTION projects.fn_invite_link_state (projects.stage_invite_links, uuid)
FROM PUBLIC, anon, authenticated, service_role;

-- --- lane view activity marks (00001145) ---
--
-- SECURITY INVOKER reads and one own-row upsert: RLS is the gate, so the grant only keeps them off
-- the anonymous role, whose auth.uid() is NULL and which each body refuses anyway.
REVOKE ALL ON FUNCTION projects.get_nav_activity (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_nav_activity (text) TO authenticated;

REVOKE ALL ON FUNCTION projects.mark_view_seen (text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.mark_view_seen (text, text) TO authenticated;

REVOKE ALL ON FUNCTION projects.fn_touch_updated_at () FROM PUBLIC, anon, authenticated, service_role;

-- --- the public profile read + owner write path (00001040) and the media projection (00001160) ---
--
-- Internal predicates are revoked from PUBLIC: they are called by the definer functions below (as
-- their owner) and never need to be reachable as an RPC. org.fn_profile_visible is the exception —
-- it IS the SELECT policy on the profile detail tables, and a policy expression runs as the
-- invoking role, so it must stay executable by anon and authenticated (the files.fn_can_read rule).

REVOKE ALL ON FUNCTION org.fn_profile_manages (text, uuid)
FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION org.fn_resolve_profile (text)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION org.fn_profile_visible (text, uuid) TO anon,
authenticated,
service_role;

-- The reads: a guest reads a public profile exactly as a member does.
GRANT
EXECUTE ON FUNCTION org.get_profile_view (text) TO anon,
authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION org.get_profile_experience (text) TO anon,
authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION org.get_profile_reviews (text, integer) TO anon,
authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION org.get_profile_roster (text) TO anon,
authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION org.get_profile_portfolio (text) TO anon,
authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION org.get_profile_past_projects (text) TO anon,
authenticated,
service_role;

GRANT
EXECUTE ON FUNCTION org.get_profile_owner (text) TO anon,
authenticated,
service_role;

-- Identity cards are read by signed-in surfaces (rosters, message senders, pickers).
REVOKE ALL ON FUNCTION org.get_party_cards(uuid[]) FROM public, anon;

GRANT EXECUTE ON FUNCTION org.get_party_cards(uuid[]) TO authenticated, service_role;

-- The owner's own date of birth and zone: answers only for auth.uid(), so a guest has nothing to read.
REVOKE ALL ON FUNCTION org.get_own_private_profile() FROM public, anon;

GRANT EXECUTE ON FUNCTION org.get_own_private_profile() TO authenticated, service_role;

-- The caller's own status (Decision #701): writes only auth.uid()'s row, so a guest has nothing to set.
-- Its reads (org.fn_profile_presence, org.fn_presence_calendar_now) stay internal to the definers that
-- call them: get_profile_view carries the document, gated, to everyone who may open the profile.
REVOKE ALL ON FUNCTION org.set_my_presence(jsonb) FROM public, anon;

GRANT EXECUTE ON FUNCTION org.set_my_presence(jsonb) TO authenticated, service_role;

-- The owner's own profile reach (Decision #680): answers only for auth.uid(), and only counts past a
-- floor of three viewers, so a guest has nothing to read.
REVOKE ALL ON FUNCTION org.get_my_profile_reach(integer) FROM public, anon;

GRANT EXECUTE ON FUNCTION org.get_my_profile_reach(integer) TO authenticated, service_role;

-- Followers / following lists are public (a follow is a public edge), so anon may read the cards too;
-- the function itself drops every profile the caller may not see.
REVOKE ALL ON FUNCTION org.get_profile_cards(text[], uuid[]) FROM public;

GRANT EXECUTE ON FUNCTION org.get_profile_cards(text[], uuid[]) TO anon, authenticated, service_role;

-- The owner write path: a signed-in caller only; each function checks the caller manages the profile.
REVOKE ALL ON FUNCTION org.can_manage_profile (text, uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION org.can_manage_profile (text, uuid) TO authenticated,
service_role;

-- The profile service screens the headline and the story, then calls the door as `service_role`
-- (T&S SN4, #621 (C)); no client role executes it or org.fn_save_profile.
REVOKE ALL ON FUNCTION org.save_profile (uuid, text, uuid, jsonb)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION org.save_profile (uuid, text, uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION org.set_profile_avatar (text, uuid, uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION org.set_profile_avatar (text, uuid, uuid) TO authenticated,
service_role;

-- The showcase's alternative text and a portfolio piece are public copy: the profile service screens
-- them and calls each door as `service_role` (PRD-D23, Decision #748); no client role executes them or
-- org.fn_save_showcase / org.fn_save_portfolio_piece.
REVOKE ALL ON FUNCTION org.save_showcase (uuid, text, uuid, jsonb)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION org.save_showcase (uuid, text, uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION org.save_portfolio_piece (uuid, text, uuid, jsonb)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION org.save_portfolio_piece (uuid, text, uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION org.archive_portfolio_piece (text, uuid, uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION org.archive_portfolio_piece (text, uuid, uuid) TO authenticated,
service_role;

-- Blocking (00001043, Decision #749): the three doors a signed-in person calls. The predicate, the
-- refusal and the follow trigger have no client grant: asked directly, either helper would answer
-- "has this person blocked me".
REVOKE ALL ON FUNCTION org.block_person (uuid), org.unblock_person (uuid), org.list_blocked_people ()
FROM public, anon;

GRANT
EXECUTE ON FUNCTION org.block_person (uuid), org.unblock_person (uuid), org.list_blocked_people ()
TO authenticated, service_role;

REVOKE ALL ON FUNCTION org.is_blocked (uuid, uuid), org.fn_refuse_if_blocked (uuid, uuid, text, uuid),
org.tg_refuse_blocked_follow (), comms.trg_dm_block_shield ()
FROM public, anon, authenticated;

-- The profile directories (00001041, Decision #694). The Add education ⁄ role ⁄ certification
-- dialogs search them through `GET /api/lookup/[kind]`, which needs a session, so a signed-in caller
-- only. The readers over public reference tables run as the caller and call the three pure matching
-- helpers, so those are executable too — they read no table. org.lookup_organizations is a definer
-- that returns only public, active businesses. org.fn_uuid_or_null serves org.fn_save_profile (a
-- definer) and stays closed. org.directory_logo_source and org.set_directory_logo serve the logo
-- resolver, which runs as `service_role`; no client role names them.
GRANT EXECUTE ON FUNCTION org.fn_directory_like (text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.fn_directory_rank (text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.fn_directory_limit (integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.lookup_universities (text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.lookup_organizations (text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.lookup_cert_issuers (text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.lookup_certifications (text, uuid, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.lookup_directory_terms (text, text, integer) TO authenticated, service_role;

-- The media projection. The single-item form is internal to the definer reads; the batch form is
-- the door other readers use, and returns nothing that is not already world-readable.
REVOKE ALL ON FUNCTION files.fn_public_media_ref (uuid)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION files.fn_public_media_ref (uuid) TO service_role;

GRANT EXECUTE ON FUNCTION files.get_public_media(uuid[]) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION files.fn_guard_pipeline_columns () FROM public;

REVOKE ALL ON FUNCTION files.fn_guard_folder_columns () FROM public;

REVOKE ALL ON FUNCTION files.fn_guard_hard_delete () FROM public;

-- files.fn_owns_library is a POLICY predicate (the items/folders INSERT and UPDATE checks), so like
-- fn_can_read it must stay executable by the roles those policies run as.
GRANT
EXECUTE ON FUNCTION files.fn_owns_library (files.owner_kind, uuid) TO anon,
authenticated,
service_role;

-- files.fn_folder_in_library and files.fn_library_archived are called from inside both guards, which
-- run as the client's own role.
GRANT
EXECUTE ON FUNCTION files.fn_folder_in_library (uuid, files.owner_kind, uuid, uuid) TO anon,
authenticated,
service_role;

REVOKE ALL ON FUNCTION files.fn_library_archived (files.owner_kind, uuid) FROM public;

GRANT
EXECUTE ON FUNCTION files.fn_library_archived (files.owner_kind, uuid) TO anon,
authenticated,
service_role;

-- The storage meter's one door: it authorises the caller against the principal inside.
REVOKE ALL ON FUNCTION files.get_storage_quota (files.owner_kind, uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION files.get_storage_quota (files.owner_kind, uuid) TO authenticated,
service_role;

-- The download ledger is written by the server only, after it has decided the caller may read the file.
REVOKE ALL ON FUNCTION files.fn_record_download (
    uuid,
    uuid,
    text,
    files.download_via,
    text
)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION files.fn_record_download (
    uuid,
    uuid,
    text,
    files.download_via,
    text
) TO service_role;

-- The purge of soft-deleted bytes (PROJECTS FL1, Decision #564): its claim and its hand-back are the
-- files-soft-delete-purge job's, run with the service role; no client may stamp or clear purged_at.
-- The erasure sweep hands its unconfirmed files back through the same release (ERA1, Decision #616).
-- The hold list both ask is internal.
REVOKE ALL ON FUNCTION files.claim_purge (integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION files.claim_purge (integer, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION files.release_purge (uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION files.release_purge (uuid[]) TO service_role;
REVOKE ALL ON FUNCTION files.fn_item_bytes_held (uuid) FROM PUBLIC, anon, authenticated;

-- The known-image hold (T&S H1, Decision #731): the admission's settle, as the service role, only.
REVOKE ALL ON FUNCTION files.hold_known_image (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION files.hold_known_image (uuid, text) TO service_role;

-- A rescan's hit (PRD-D16, Decision #732): the files-av-rescan job and the backfill, as the service
-- role, only.
REVOKE ALL ON FUNCTION files.quarantine_rescanned_file (uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION files.quarantine_rescanned_file (uuid, jsonb) TO service_role;

-- Who else may open a file (Decision #402). The three doors authorise the caller inside: the Access
-- tab's read, its one save, and the picker's teams, businesses and projects.
REVOKE ALL ON FUNCTION files.get_item_access (uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.get_item_access (uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION files.set_item_access (uuid, files.file_visibility, boolean, jsonb)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION files.set_item_access (uuid, files.file_visibility, boolean, jsonb) TO authenticated,
service_role;

REVOKE ALL ON FUNCTION files.list_access_targets (text, integer) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.list_access_targets (text, integer) TO authenticated, service_role;

-- Shared with me (Decision #570): the caller's own list, so `authenticated` only.
REVOKE ALL ON FUNCTION files.list_shared_with_me (integer) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.list_shared_with_me (integer) TO authenticated, service_role;

-- The console drive's mounts (Decision #723): a member's own reads of their entity, so `authenticated`
-- only; each answers no rows for anyone without an active seat in the entity.
REVOKE ALL ON FUNCTION files.list_shared_with_entity (files.grantee_kind, uuid, integer) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.list_shared_with_entity (files.grantee_kind, uuid, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION files.list_entity_projects (text, uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.list_entity_projects (text, uuid) TO authenticated, service_role;

-- Files a buyer's answer carries to a seller (MARKETPLACE SC13, #639, #648; 00001160 region 20). The
-- share, revoke and use readers run only inside the answer triggers; the delete guard runs as the
-- client role, so its one check is the client's, and answers for the caller's own files only.
REVOKE ALL ON FUNCTION files.fn_answer_file_ids (jsonb) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION files.fn_open_answer_uses (uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION files.fn_share_answer_files (jsonb, uuid, files.grantee_kind, uuid, text, uuid)
FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION files.fn_revoke_answer_files (text, uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION files.fn_answer_files_trigger () FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION files.fn_answer_file_in_use (uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.fn_answer_file_in_use (uuid) TO authenticated;

REVOKE ALL ON FUNCTION files.fn_guard_answer_file_delete () FROM public, anon, authenticated, service_role;

-- A trigger function (share links follow the tier); nobody calls it.
REVOKE ALL ON FUNCTION files.fn_revoke_links_on_tier_drop () FROM public, anon, authenticated;

-- Internal: called only from inside the definers above and files.fn_can_read, which run as the owner.
REVOKE ALL ON FUNCTION files.fn_item_grant_role (uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION files.fn_entity_admin (files.owner_kind, uuid) FROM public, anon, authenticated;

-- Decision #568 ruling 2: whether the caller governs a library's mounts (answers only about the
-- caller), and the door that takes mounts out of a library. Both are signed-in only.
REVOKE ALL ON FUNCTION files.fn_manages_library (files.owner_kind, uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.fn_manages_library (files.owner_kind, uuid) TO authenticated;

REVOKE ALL ON FUNCTION files.unmount_items (uuid []) FROM public, anon;

GRANT EXECUTE ON FUNCTION files.unmount_items (uuid []) TO authenticated;

REVOKE ALL ON FUNCTION files.fn_grantee_card (files.grantee_kind, uuid) FROM public, anon, authenticated;

-- The `workspace` storage policy's withheld-object check runs as the invoking role, so like
-- files.fn_can_read it stays executable by the roles that read storage. It answers one boolean about
-- one object path the caller already named.
GRANT
EXECUTE ON FUNCTION files.fn_storage_object_withheld (text, text) TO anon,
authenticated,
service_role;

-- The owner's Availability editor (00001510). INVOKER: the scheduling policies are the gate.
REVOKE ALL ON FUNCTION scheduling.save_owner_availability (
    scheduling.owner_type,
    uuid,
    jsonb
)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION scheduling.save_owner_availability (
    scheduling.owner_type,
    uuid,
    jsonb
) TO authenticated,
service_role;

-- The booking reads and the one call-request write (00001520). `fn_schedule_host` is internal to the
-- definer functions; the free/busy read is public for a published schedule; a call request needs a
-- signed-in requester.
-- Closing a reschedule round moves an event. The rules that decide WHETHER it may are applied by the
-- scheduling service before it calls this, so a client able to call it directly could skip every one.
REVOKE ALL ON FUNCTION scheduling.close_reschedule_round (
    uuid,
    text,
    uuid,
    uuid,
    text,
    text
)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.close_reschedule_round (
    uuid,
    text,
    uuid,
    uuid,
    text,
    text
) TO service_role;

-- The ballot cap is a trigger function (00001510 §6d); nobody calls it, so nobody is granted it.
REVOKE ALL ON FUNCTION scheduling.fn_cap_reschedule_proposals () FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_guard_reschedule_write () FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_stamp_vote_deadline () FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_vote_deadline (uuid, timestamptz) FROM public, anon, authenticated;

-- The vote-settlement sweep (00001510 §6f) settles for nobody in particular, so no client may run it:
-- pg_cron runs it as the database owner, and `deno task cron:run` through ops.run_job as the service
-- role. Its slot label is its own internal.
REVOKE ALL ON FUNCTION scheduling.fn_settle_votes (timestamptz, integer) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_slot_label (timestamptz, text) FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_settle_votes (timestamptz, integer) TO service_role;

REVOKE ALL ON FUNCTION scheduling.fn_schedule_host (uuid)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_schedule_host (uuid) TO service_role;

REVOKE ALL ON FUNCTION scheduling.get_free_busy (
    uuid,
    timestamptz,
    timestamptz
)
FROM public;

GRANT
EXECUTE ON FUNCTION scheduling.get_free_busy (
    uuid,
    timestamptz,
    timestamptz
) TO anon,
authenticated,
service_role;

REVOKE ALL ON FUNCTION scheduling.request_discovery_call (
    uuid,
    scheduling.call_type,
    timestamptz,
    timestamptz,
    text,
    text,
    text,
    uuid
)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION scheduling.request_discovery_call (
    uuid,
    scheduling.call_type,
    timestamptz,
    timestamptz,
    text,
    text,
    text,
    uuid
) TO authenticated,
service_role;

-- The expiry sweep (00001510 §7) answers for nobody in particular, so no client may run it: pg_cron
-- runs it as the database owner, and `deno task cron:run` through ops.run_job as the service role.
REVOKE ALL ON FUNCTION scheduling.fn_expire_discovery_calls (integer) FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION scheduling.fn_expire_discovery_calls (integer) TO service_role;

-- The discovery-call doors (00001510 §7b). Each names who may make its move, so any signed-in caller
-- may try one; fn_lock_call and fn_notify_call are their internals and nobody else's.
REVOKE ALL ON FUNCTION scheduling.fn_lock_call (uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_notify_call (scheduling.discovery_calls, uuid, text, text, text)
FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_charge_call_no_show (scheduling.discovery_calls, uuid, uuid, timestamptz)
FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.confirm_discovery_call (uuid) FROM public, anon;

REVOKE ALL ON FUNCTION scheduling.decline_discovery_call (uuid, text) FROM public, anon;

REVOKE ALL ON FUNCTION scheduling.propose_call_time (uuid, timestamptz, timestamptz) FROM public, anon;

REVOKE ALL ON FUNCTION scheduling.cancel_discovery_call (uuid, text) FROM public, anon;

REVOKE ALL ON FUNCTION scheduling.mark_call_no_show (uuid, scheduling.call_party) FROM public, anon;

REVOKE ALL ON FUNCTION scheduling.get_own_call_settings (uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION scheduling.confirm_discovery_call (uuid) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION scheduling.decline_discovery_call (uuid, text) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION scheduling.propose_call_time (uuid, timestamptz, timestamptz) TO authenticated,
service_role;

GRANT EXECUTE ON FUNCTION scheduling.cancel_discovery_call (uuid, text) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION scheduling.mark_call_no_show (uuid, scheduling.call_party) TO authenticated,
service_role;

GRANT EXECUTE ON FUNCTION scheduling.get_own_call_settings (uuid) TO authenticated, service_role;

-- Rooms (00001510 §7d). The triggers and helpers are nobody's to call, and the queue doors are the
-- minting service's alone.
REVOKE ALL ON FUNCTION scheduling.fn_sitting_provider () FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_sync_sitting_room () FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_sync_call_room () FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_sync_entry_room () FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_queue_waiting_rooms (uuid, text) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.set_entry_room (uuid[], text, text, text) FROM public, anon;

GRANT EXECUTE ON FUNCTION scheduling.set_entry_room (uuid[], text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_room_connection (uuid, text) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_room_facts (scheduling.rooms) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.claim_rooms_to_mint (integer, uuid[]) FROM public, anon, authenticated;

-- Regenerate (Decision #700): the host's door, its internal clock, and the development-only queue.
REVOKE ALL ON FUNCTION scheduling.fn_room_regenerate_after (uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.regenerate_entry_room (uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION scheduling.regenerate_entry_room (uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.dev_queue_entry_room (uuid, uuid, text) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION scheduling.dev_queue_entry_room (uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION scheduling.attach_room (uuid, uuid, text, text, text, text, boolean, boolean) FROM public, anon,
authenticated;

REVOKE ALL ON FUNCTION scheduling.fail_room (uuid, text, boolean) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.claim_rooms_to_sync (integer) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.room_synced (uuid, text) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION scheduling.claim_rooms_to_mint (integer, uuid[]) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.attach_room (uuid, uuid, text, text, text, text, boolean, boolean) TO service_role;

REVOKE ALL ON FUNCTION scheduling.save_room_registrant (uuid, uuid, text, text, uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.claim_rooms_to_reconcile (integer) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.room_reconciled (uuid, text) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION scheduling.save_room_registrant (uuid, uuid, text, text, uuid) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.claim_rooms_to_reconcile (integer) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.room_reconciled (uuid, text) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.fail_room (uuid, text, boolean) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.claim_rooms_to_sync (integer) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.room_synced (uuid, text) TO service_role;

-- Whether a seat stands on a sitting is an internal question. Answering a review is the attendee's.
REVOKE ALL ON FUNCTION projects.fn_seated_on (uuid, uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION projects.answer_session_review (uuid, boolean) FROM public, anon;

GRANT EXECUTE ON FUNCTION projects.answer_session_review (uuid, boolean) TO authenticated, service_role;

-- Attendance (00001510 §7e). The room read and the join door are a signed-in caller's; the ledger's
-- writer is the webhook's alone, and its readers are the audit's.
REVOKE ALL ON FUNCTION scheduling.fn_room_attendees (scheduling.rooms) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_sync_attendance_row (scheduling.rooms, uuid, text) FROM public, anon,
authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_room_presence (uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fn_room_unmatched (uuid) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.record_presence (
    text, text, text, timestamptz, text, text, text, text, text, text
) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.room_join (text) FROM public, anon;

-- The lobby's read and the standing it shares with room_join (Decision #703): the helper is internal.
REVOKE ALL ON FUNCTION scheduling.fn_room_standing (scheduling.rooms) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.room_lobby (text) FROM public, anon;

REVOKE ALL ON FUNCTION scheduling.get_call_rooms (uuid[]) FROM public, anon;

-- Outbound mirrors (00001510 §7g): the claim and its two answers are the job's, the rest internal.
REVOKE ALL ON FUNCTION scheduling.fn_event_goes_out (scheduling.events) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_event_holders (uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_call_goes_out (scheduling.discovery_calls) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_queue_event_mirrors (uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_queue_call_mirrors (uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_open_event_mirrors (uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.trg_event_mirrors () FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.trg_call_mirrors () FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.trg_attendee_mirrors () FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.trg_room_mirrors () FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.claim_event_mirrors (integer) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.finish_event_mirror (uuid, timestamptz, timestamptz, text, text) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION scheduling.fail_event_mirror (uuid, timestamptz, text) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION scheduling.claim_event_mirrors (integer) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.finish_event_mirror (uuid, timestamptz, timestamptz, text, text) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.fail_event_mirror (uuid, timestamptz, text) TO service_role;

-- Attendance retention (00001510 §7f): run by pg_cron as the owner, by nobody else.
REVOKE ALL ON FUNCTION scheduling.fn_sitting_evidence_held (uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_prune_presence () FROM public, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION scheduling.fn_room_presence (uuid) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.fn_room_unmatched (uuid) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.record_presence (
    text, text, text, timestamptz, text, text, text, text, text, text
) TO service_role;

GRANT EXECUTE ON FUNCTION scheduling.room_join (text) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION scheduling.room_lobby (text) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION scheduling.get_call_rooms (uuid[]) TO authenticated, service_role;

-- The reminder sweep answers for nobody in particular, like the expiry sweep above.
REVOKE ALL ON FUNCTION scheduling.fn_enqueue_due_reminders () FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION scheduling.fn_enqueue_due_reminders () TO service_role;

-- Its helpers are internal: fn_event_alerts reads every person's preferences.
REVOKE ALL ON FUNCTION scheduling.fn_event_takes_reminders (scheduling.events) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_reminder_rows (jsonb) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_event_alerts (uuid, uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION scheduling.fn_reminder_words (integer) FROM public, anon, authenticated, service_role;

-- The seller console's write doors (00001170). INVOKER: the catalogue and marketplace policies are the
-- gate, so a caller can only ever create or edit their own listing. set_listing_status is the
-- exception (Decision #494 (B), #535): a client write to a listing's lifecycle columns is refused for
-- every client role, so the publish door is a definer that checks the seller itself. The sales read
-- is a definer scoped to the caller's own listings inside its WHERE.
-- The copy-carrying doors are the catalogue service's alone (T&S SN4, #621 (C)): it screens the
-- text, then calls them as `service_role` with the seller. No client role executes a door or its
-- INVOKER body (fn_create_listing, fn_save_listing, fn_duplicate_listing).
REVOKE ALL ON FUNCTION catalogue.create_listing (uuid, text, text, text, uuid, text, text)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION catalogue.create_listing (uuid, text, text, text, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION catalogue.save_listing (uuid, uuid, jsonb)
FROM public, anon, authenticated;

GRANT
EXECUTE ON FUNCTION catalogue.save_listing (uuid, uuid, jsonb) TO service_role;

-- The pure shape checks catalogue.fn_save_listing validates a patch with run as the door's definer
-- since T&S SN4 (#621 (C)), so no client role needs them: they stay internal (the sweep above).

REVOKE ALL ON FUNCTION catalogue.set_listing_status (uuid, text)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION catalogue.set_listing_status (uuid, text) TO authenticated,
service_role;

REVOKE ALL ON FUNCTION catalogue.get_listing_sales(uuid[], timestamptz) FROM public, anon;

GRANT EXECUTE ON FUNCTION catalogue.get_listing_sales(uuid[], timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION catalogue.get_listing_rollups(uuid[], date, date) FROM public, anon;

GRANT EXECUTE ON FUNCTION catalogue.get_listing_rollups(uuid[], date, date) TO authenticated, service_role;

-- The catalogue rebuild's doors (Decision #217): the showcase, the batch status action and duplicate.
-- The showcase and duplicate are INVOKER like the doors above, so the owner policies stay the gate;
-- the batch status action is a definer like set_listing_status, which it calls per listing.
-- `fn_listing_file_ok` is the file-ownership predicate those doors, save_listing and the media
-- policy ask as the caller.
REVOKE ALL ON FUNCTION catalogue.apply_listing_media (uuid, jsonb) FROM public, anon;

GRANT EXECUTE ON FUNCTION catalogue.apply_listing_media (uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION catalogue.set_listings_status (uuid[], text) FROM public, anon;

GRANT EXECUTE ON FUNCTION catalogue.set_listings_status (uuid[], text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION catalogue.duplicate_listing (uuid, uuid) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION catalogue.duplicate_listing (uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION catalogue.fn_listing_file_ok (uuid, uuid, text) FROM public, anon;

GRANT EXECUTE ON FUNCTION catalogue.fn_listing_file_ok (uuid, uuid, text) TO authenticated, service_role;

-- The no-history hard delete and its engagement read (Decision #221). The count itself is internal:
-- only the two definers that gate it on the caller call it.
REVOKE ALL ON FUNCTION catalogue.fn_listing_engagements (uuid) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION catalogue.fn_listing_engagements (uuid) TO service_role;

-- Who may hard-delete a listing (Decision #500 (A)): internal to the same two definers.
REVOKE ALL ON FUNCTION catalogue.fn_may_delete_listing (uuid) FROM public, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION catalogue.get_listing_engagement (uuid[]) FROM public, anon;

GRANT EXECUTE ON FUNCTION catalogue.get_listing_engagement (uuid[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION catalogue.delete_listing (uuid) FROM public, anon;

GRANT EXECUTE ON FUNCTION catalogue.delete_listing (uuid) TO authenticated, service_role;

-- Product versions and delivery (00001170, Decision #488). The freeze is reached only from
-- set_listing_status, a definer since #535, so no client role calls it. The ready stamp and the
-- delivery record are the service's word alone.
REVOKE ALL ON FUNCTION catalogue.fn_freeze_product_version (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION catalogue.fn_freeze_product_version (uuid) TO service_role;
-- Requests to sell (00001170, MARKETPLACE SC7): the doors and the read are the signed-in caller's and
-- authorise them with auth.uid() (the paid maker, or the client); the helpers are reached only through them.
REVOKE ALL ON FUNCTION catalogue.fn_sale_stage_party (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION catalogue.fn_stage_delivered_files (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION catalogue.fn_mint_sale_product (uuid) FROM PUBLIC, anon, authenticated, service_role;
-- request_sale's title becomes a product's (T&S SN4, #621 (C)): the door is the service's alone.
REVOKE ALL ON FUNCTION catalogue.request_sale (uuid, uuid, text, uuid[], integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION catalogue.request_sale (uuid, uuid, text, uuid[], integer, text) TO service_role;
REVOKE ALL ON FUNCTION catalogue.decide_sale_request (uuid, boolean, uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.decide_sale_request (uuid, boolean, uuid[], text) TO authenticated;
REVOKE ALL ON FUNCTION catalogue.withdraw_sale_request (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.withdraw_sale_request (uuid) TO authenticated;
REVOKE ALL ON FUNCTION catalogue.project_sale_requests (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.project_sale_requests (uuid) TO authenticated;
REVOKE ALL ON FUNCTION catalogue.mark_product_version_ready (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION catalogue.mark_product_version_ready (uuid) TO service_role;
REVOKE ALL ON FUNCTION catalogue.fn_record_delivery (uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION catalogue.fn_record_delivery (uuid, uuid, uuid) TO service_role;
-- Registry and licence tokens (MARKETPLACE SC9 phase 6, Decision #656). The holder predicate is the
-- entitlements policy's, so every role that reads a purchase runs it; the create and revoke doors are a
-- signed-in caller's; the resolver is the registry's and the gateway's, the service role's alone.
GRANT EXECUTE ON FUNCTION catalogue.fn_is_entitlement_holder (files.owner_kind, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION catalogue.create_licence_token (uuid, text, bytea) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.create_licence_token (uuid, text, bytea) TO authenticated, service_role;
REVOKE ALL ON FUNCTION catalogue.revoke_licence_token (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.revoke_licence_token (uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION catalogue.fn_resolve_licence_token (bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION catalogue.fn_resolve_licence_token (bytea) TO service_role;
-- Session plan versions (00001170, MARKETPLACE SC12, Decision #638): the freeze is reached only from
-- set_listing_status, and the ready stamp is the session-files service's word alone.
REVOKE ALL ON FUNCTION catalogue.fn_freeze_session_plan_version (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION catalogue.fn_freeze_session_plan_version (uuid) TO service_role;
REVOKE ALL ON FUNCTION catalogue.mark_session_plan_version_ready (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION catalogue.mark_session_plan_version_ready (uuid) TO service_role;

-- --- the Project Details sidebar's Teams group (00001100: get_viewer_hired_teams) ---
--
-- Answers only about the caller's own team memberships, so it needs a signed-in caller; a guest has
-- no `auth.uid()` and would only ever read zero rows.
REVOKE ALL ON FUNCTION projects.get_viewer_hired_teams (uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION projects.get_viewer_hired_teams (uuid) TO authenticated;

-- --- the board's provider filter (00001100: get_viewer_stage_seats) ---
--
-- The caller's own seats and their active teams' seats on one project; a guest has none.
REVOKE ALL ON FUNCTION projects.get_viewer_stage_seats (uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION projects.get_viewer_stage_seats (uuid) TO authenticated;

-- --- a stage's display status (00001100 §4: get_stage_display_statuses; PM-S3) ---
--
-- One word, one flag and an open-revision yes or no per stage, only for stages the caller can already
-- read: a guest reads an active public project's stages, as its stage rows are readable, and nothing
-- else (every other arm of its gate is about auth.uid()). Its pure rule (fn_stage_display_status) and
-- the status guard (fn_guard_stage_status, a trigger) are internal and keep the deny-by-default above.
REVOKE ALL ON FUNCTION projects.get_stage_display_statuses (uuid[])
FROM public;

GRANT
EXECUTE ON FUNCTION projects.get_stage_display_statuses (uuid[]) TO anon, authenticated;

-- --- the Members tab's Requests section (00001130 §7b: reject_application) ---
--
-- The managing side's decline of an applicant. The function checks `can_manage_project_members` itself, so a signed-in
-- caller is the only gate needed here; a guest has no `auth.uid()` and nothing to review.
REVOKE ALL ON FUNCTION projects.reject_application (uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION projects.reject_application (uuid) TO authenticated;

-- --- the applicant's side of a proposal (00001130 §6c withdraw_application, §6d list_my_applications) ---
--
-- Both resolve the caller from auth.uid(): withdrawal checks the caller filed the application (or may
-- bind the applying team), and the list returns only the caller's own and their teams' applications.
REVOKE ALL ON FUNCTION projects.withdraw_application (uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION projects.withdraw_application (uuid) TO authenticated;

REVOKE ALL ON FUNCTION projects.list_my_applications (text, uuid)
FROM public, anon;

GRANT
EXECUTE ON FUNCTION projects.list_my_applications (text, uuid) TO authenticated;

-- #region The workspace console (Teams & Businesses, Decision #122)
-- The write and read doors of /teams and /businesses. Each is a definer that resolves the caller from
-- auth.uid() and checks the workspace capability it needs (org.fn_member_can) — never a role name —
-- so all are safe to expose to a signed-in caller and none to a guest. The permission twin, the vault
-- projection, the handle helpers and the membership trigger function stay internal (service role
-- only, from the org region at the top).
GRANT EXECUTE ON FUNCTION org.check_handle (text) TO authenticated;
-- A team's or a business's name is public copy: the workspace service screens it and calls the door as
-- `service_role` (PRD-D23, Decision #748); no client role executes it or org.fn_create_workspace.
REVOKE ALL ON FUNCTION org.create_workspace (uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION org.create_workspace (uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION org.set_workspace_status (text, uuid, text) TO authenticated;
-- The identity patch carries the tagline (a headline): the workspace service screens it and calls the
-- door as `service_role` (T&S SN4, #621 (C)); no client role executes it or org.fn_update_workspace.
REVOKE ALL ON FUNCTION org.update_workspace (uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION org.update_workspace (uuid, text, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION org.invite_workspace_member (text, uuid, text, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.respond_to_workspace_invitation (uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION org.revoke_workspace_invitation (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.resend_workspace_invitation (uuid) TO authenticated;
-- The ask-to-join link and its requests (00001020 §12b, Decision #318). The state rule, the token
-- minter, the link projection and the shared admission stay internal (the org region's blanket revoke).
GRANT EXECUTE ON FUNCTION org.get_workspace_invite_link (text, uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION org.revoke_workspace_invite_link (text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.resolve_workspace_invite_link (text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.redeem_workspace_invite_link (text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.respond_to_join_request (uuid, boolean, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.withdraw_join_request (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.update_workspace_member (text, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION org.transfer_workspace_ownership (text, uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION org.upsert_workspace_role (text, uuid, uuid, text, text, org.workspace_capability[], text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.archive_workspace_role (text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.get_workspace_roster (text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.get_workspace_detail (text, text) TO authenticated;
-- The Talent module's bench (00001020 §17, BU5): answers `forbidden` to anybody without `hire`.
GRANT EXECUTE ON FUNCTION org.get_business_bench (text) TO authenticated;
-- A console's Projects (00001020 §17a, Decision #724): members only; money only to Finance holders.
GRANT EXECUTE ON FUNCTION org.get_workspace_projects (text, text) TO authenticated;

-- Money governance (00001210 §13). The finance schema is deny-by-default (above), so each is granted.
GRANT EXECUTE ON FUNCTION finance.save_team_split (uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.save_split_rule (uuid, finance.split_rule_type, integer, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.preview_team_split (uuid, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.save_spend_policy (uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION finance.preview_spend_envelope (uuid, jsonb) TO authenticated;
-- The envelope reader behind the detail and the preview narrows by the caller, but answers for any
-- business; only those definers call it.
REVOKE ALL ON FUNCTION finance.fn_business_envelopes (uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.request_spend_approval (uuid, bigint, text, text, uuid) TO authenticated;
-- The requester's own door back out of a pending request (BU2, Decision #246).
REVOKE ALL ON FUNCTION finance.withdraw_spend_approval (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.withdraw_spend_approval (uuid) TO authenticated;
-- What a request is for: it reads any business's rows, so only the detail read (a definer) calls it.
REVOKE ALL ON FUNCTION finance.fn_spend_ref (text, uuid) FROM PUBLIC, anon, authenticated;

-- The wallet ledger reads (00001210 §14). SECURITY INVOKER: each answers under the caller's own RLS, so
-- granting them reaches no row the caller could not already select. A signed-out caller has nothing to
-- read, so `anon` is refused outright.
REVOKE EXECUTE ON FUNCTION finance.list_ledger (
    uuid[], integer, timestamptz, uuid, text, text[], timestamptz, timestamptz, text, text[], uuid[],
    text, text[], text[], text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.list_ledger (
    uuid[], integer, timestamptz, uuid, text, text[], timestamptz, timestamptz, text, text[], uuid[],
    text, text[], text[], text
) TO authenticated;
REVOKE EXECUTE ON FUNCTION finance.ledger_flow (uuid[], timestamptz, timestamptz, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.ledger_flow (uuid[], timestamptz, timestamptz, text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION finance.ledger_first_at (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.ledger_first_at (uuid[]) TO authenticated;
REVOKE EXECUTE ON FUNCTION finance.ledger_totals (uuid[], timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.ledger_totals (uuid[], timestamptz, timestamptz) TO authenticated;
REVOKE EXECUTE ON FUNCTION finance.ledger_project_flow (uuid[], date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.ledger_project_flow (uuid[], date, text) TO authenticated;
-- The revenue mix's read (Decision #680). SECURITY DEFINER, but it answers only for the wallets
-- finance.fn_can_view_wallet admits, and only classes and sums leave it.
REVOKE EXECUTE ON FUNCTION finance.ledger_income_sources (uuid[], date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.ledger_income_sources (uuid[], date, text) TO authenticated;

-- The acting-context switches (00001001). The shared writer they call is NOT reachable: it trusts its
-- arguments, and every switch re-checks the membership before calling it.
REVOKE ALL ON FUNCTION security.fn_set_session_context (public.profile_type, uuid, uuid, uuid, uuid)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION security.switch_session_context (public.profile_type, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION security.switch_team_context (uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION security.switch_enterprise_context (uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION security.clear_session_context () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION security.switch_session_context (public.profile_type, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION security.switch_team_context (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION security.switch_enterprise_context (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION security.clear_session_context () TO authenticated;

-- The operator predicate (IW-M8). Executable by PUBLIC until now, i.e. by every role in the cluster.
-- It IS an arm of policies on tables a guest reads (integrations.plugins, plugin_versions, and the
-- `TO public` org policies), and a policy expression runs as the invoking role, so both client roles
-- keep it; it answers only about auth.uid(), which is false for a guest.
REVOKE ALL ON FUNCTION security.is_admin () FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.is_admin () TO anon, authenticated, service_role;

-- The two-step reset doors (00001001, Decision #612 (A)). The list and the reset are OPERATOR doors:
-- each refuses anyone but security.is_admin() itself. security.record_mfa_reset_request is named here
-- only to say it stays the service role's (the deny-by-default region above): the app records a
-- request after checking the password and the code it mailed, which a session calling the database
-- directly could prove neither of. The two fn_ helpers are internal.
GRANT EXECUTE ON FUNCTION security.list_mfa_reset_requests () TO authenticated;
GRANT EXECUTE ON FUNCTION security.record_mfa_reset (uuid, text) TO authenticated;

-- The sensitive-action helpers (00001001, IDENTITY MFA2, Decision #729). fn_session_is_live answers
-- only about the caller's own token, and the route guard asks it under the person's JWT
-- (session-guard.ts). fn_assert_step_up and fn_step_up_window_minutes stay internal: the doors call
-- them.
GRANT EXECUTE ON FUNCTION security.fn_session_is_live () TO authenticated;
-- #endregion

-- #region Scheduling privacy doors (2026-09-28)
-- fn_is_event_attendee IS a SELECT policy arm on scheduling.events (authenticated only — anon reads no
-- event row), so it stays executable by that role. get_event_rooms answers only for the caller's own
-- parties; get_public_blackouts is the visitor's blackout read. The two trigger functions are never
-- called directly.
REVOKE ALL ON FUNCTION scheduling.fn_is_event_attendee (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.fn_is_event_attendee (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.get_event_rooms (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.get_event_rooms (uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.get_own_event_details (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.get_own_event_details (uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.get_public_blackouts (uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scheduling.get_public_blackouts (uuid, timestamptz, timestamptz) TO anon, authenticated, service_role;
-- The guard is INVOKER (it must see the caller's role). EXECUTE on a trigger function is checked
-- once, at CREATE TRIGGER, against the trigger's creator (see 00001001 §4), so no client role needs it;
-- but the body runs as the INVOKING role, so the definer roster helper it calls must be executable by
-- `authenticated` (the only client role that can reach an UPDATE or DELETE on scheduling.events).
REVOKE ALL ON FUNCTION scheduling.fn_guard_rostered_event () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_guard_event_recurrence () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_event_has_roster (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.fn_event_has_roster (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.fn_check_schedule_timezone () FROM PUBLIC, anon, authenticated;
-- Routines (00001510 §5b, Decision #389). fn_guard_event_behavior runs as the invoking role, like the
-- guard above, so the predicate it asks has to be executable by `authenticated`.
REVOKE ALL ON FUNCTION scheduling.fn_guard_event_behavior () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.trg_routine_behavior () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.trg_seat_holds_time () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_event_holds_time (scheduling.events) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.fn_event_holds_time (scheduling.events) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.organise_event (uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.organise_event (uuid, jsonb) TO authenticated, service_role;
-- An edit to a series, written whole (00001510 §5a, Decision #712). SECURITY INVOKER, so RLS is its gate.
REVOKE ALL ON FUNCTION scheduling.write_series (uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.write_series (uuid, jsonb) TO authenticated, service_role;
-- A team's or business's own calendar, opened by handle for a manage_calendar holder (00001510 §5b2,
-- Decision #725). A definer that asks fn_owner_manages itself and takes no person's uuid.
REVOKE ALL ON FUNCTION scheduling.open_entity_schedule (text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.open_entity_schedule (text, text) TO authenticated, service_role;
-- #endregion

-- #region Invitations and clashes (00001510 §5c, 00001520)
REVOKE ALL ON FUNCTION scheduling.fn_invitable_event (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_notify_event_seats (uuid, text, text, text, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.fn_notify_event_seats (uuid, text, text, text, uuid)
TO service_role;
REVOKE ALL ON FUNCTION scheduling.invite_to_event (uuid, uuid[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.invite_to_event (uuid, uuid[], text[]) TO authenticated;
REVOKE ALL ON FUNCTION scheduling.withdraw_invitation (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.withdraw_invitation (uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_detect_event_clashes (uuid, timestamptz, timestamptz, uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.fn_detect_event_clashes (uuid, timestamptz, timestamptz, uuid)
TO authenticated;
-- #endregion

-- #region Guests (00001510 §5d). Service role only, except a host's read of their own guests'
-- addresses and a person's own claim, which judge the caller themselves.
-- Read by fn_guard_rostered_event, which runs as its caller on purpose, so a client role needs it.
REVOKE ALL ON FUNCTION scheduling.fn_event_has_voters (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.fn_event_has_voters (uuid) TO authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_guest_hash (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_spend_guest_quota (text, integer, integer)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_stamp_event_creator () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_guest_safe_text (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_guest_link (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_guest_room_state (scheduling.event_attendees, scheduling.events)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_retire_guest_seat (uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.trg_guest_moved () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.fn_forget_guest_addresses () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.fn_forget_guest_addresses () TO service_role;
REVOKE ALL ON FUNCTION scheduling.claim_guest_mail (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.claim_guest_mail (integer) TO service_role;
REVOKE ALL ON FUNCTION scheduling.finish_guest_mail (uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.finish_guest_mail (uuid, boolean, text) TO service_role;
REVOKE ALL ON FUNCTION scheduling.guest_invitation (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.guest_invitation (text) TO service_role;
REVOKE ALL ON FUNCTION scheduling.guest_answer (text, scheduling.rsvp_response)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.guest_answer (text, scheduling.rsvp_response) TO service_role;
REVOKE ALL ON FUNCTION scheduling.guest_request_code (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.guest_request_code (text) TO service_role;
REVOKE ALL ON FUNCTION scheduling.guest_room_join (text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.guest_room_join (text, text, text) TO service_role;
REVOKE ALL ON FUNCTION scheduling.guest_opt_out (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.guest_opt_out (text) TO service_role;
REVOKE ALL ON FUNCTION scheduling.get_guest_addresses (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.get_guest_addresses (uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION scheduling.guest_seat_is_mine (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.guest_seat_is_mine (text) TO authenticated;
REVOKE ALL ON FUNCTION scheduling.claim_guest_seat (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.claim_guest_seat (text) TO authenticated;
-- #endregion

-- #region Availability presets & recurrence (00001510 §10, Decision #217)
-- The two editor doors need a signed-in caller (save is an invoker under the preset policies; archive
-- a definer that checks fn_can_manage_schedule itself). The occurrence door is the service role's
-- alone: a client able to write spans could open hours its owner never set. The parent-schedule
-- helpers are policy expressions on rules, bands and occurrences, so `authenticated` runs them; they
-- answer only "which schedule", never what is on it. fn_preset_for_blueprint resolves a public
-- listing's preset, like fn_band_covers answers for any schedule. The rest is internal to the gate
-- and the triggers.
REVOKE ALL ON FUNCTION scheduling.save_availability_preset (uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.save_availability_preset (uuid, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.archive_availability_preset (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.archive_availability_preset (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.replace_preset_occurrences (uuid, timestamptz, timestamptz, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.replace_preset_occurrences (uuid, timestamptz, timestamptz, jsonb)
TO service_role;
REVOKE ALL ON FUNCTION scheduling.fn_preset_schedule (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.fn_preset_schedule (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.fn_rule_schedule (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION scheduling.fn_rule_schedule (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.fn_preset_for_blueprint (uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scheduling.fn_preset_for_blueprint (uuid) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION scheduling.fn_occurrence_covers (uuid, scheduling.availability_kind, timestamptz, timestamptz)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.fn_occurrence_covers (uuid, scheduling.availability_kind, timestamptz, timestamptz)
TO service_role;
REVOKE ALL ON FUNCTION scheduling.fn_is_owner_schedule (uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scheduling.fn_is_owner_schedule (uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION scheduling.trg_preset_guard () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.trg_blueprint_preset_binding () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION scheduling.trg_invalidate_preset_compilation () FROM PUBLIC, anon, authenticated;
-- The price of a paid call at a start (Decision #408) is what a published schedule already shows a
-- visitor — its bands and its call offer's fee — so anon holds it too; the definer itself answers
-- nothing for a schedule the caller may not read.
REVOKE ALL ON FUNCTION scheduling.fn_resolved_slot_fee (uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scheduling.fn_resolved_slot_fee (uuid, timestamptz) TO anon, authenticated, service_role;
-- A paid call's quote (SCH-WP6): the same public facts — its price, length and whether it is on sale —
-- plus a yes or no for whether its host can be paid, which a buyer is shown as an available or
-- unavailable call and never as who has to act. The public call offer reads it for a guest too.
REVOKE ALL ON FUNCTION scheduling.get_paid_call_quote (uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scheduling.get_paid_call_quote (uuid, timestamptz) TO anon, authenticated, service_role;
-- #endregion

-- #region Email addresses (00001050, 2026-10-06)
-- org.user_emails is read-only to a client; these definers are its write doors. Each resolves the
-- caller from auth.uid() and touches only the caller's own rows, so every one is safe for a signed-in
-- caller and none for a guest. (The org schema is deny-by-default at the top of this file; the guard
-- trigger function stays unreachable — EXECUTE on a trigger function is checked at CREATE TRIGGER.)
GRANT EXECUTE ON FUNCTION org.get_my_emails () TO authenticated;
GRANT EXECUTE ON FUNCTION org.add_user_email (text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.remove_user_email (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.set_primary_email (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.confirm_user_email (text) TO authenticated;
-- Moving the sign-in address (Decision #451): both act on the caller alone, and the record step
-- refuses unless GoTrue already holds the new address, so neither can move anything by itself.
GRANT EXECUTE ON FUNCTION org.prepare_sign_in_change (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION org.record_sign_in_change (uuid, uuid, boolean) TO authenticated;
-- The token mint returns a RAW verification token, so it is the service role's alone. It lives in
-- `security` because the service role holds USAGE there and not on `org`; `authenticated` holds USAGE
-- on `security` too, which is why the revoke names it explicitly.
REVOKE ALL ON FUNCTION security.issue_email_verification (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.issue_email_verification (uuid) TO service_role;
-- #endregion

-- #region Account lifecycle (00001060)
-- The handle policy and the scheduled removals act on the caller alone (auth.uid()), so they are safe
-- for a signed-in caller and none for a guest. The fn_* helpers stay definer-internal. The erasure
-- sweep and the claim of the files it let go (ERA1, Decision #616) are the service role's alone,
-- through their security-schema doors. So are the path scrub of the files it confirmed gone and the
-- claim and settle of the provider grants it revokes (PRD-C39, PRD-C38, Decision #741). So is the
-- security-log sweep (ERA2, Decision #620); the retention-period reader and the fallback logger it
-- shares with the query-log prune are internal.
GRANT EXECUTE ON FUNCTION org.get_handle_policy () TO authenticated;
GRANT EXECUTE ON FUNCTION org.change_username (text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.get_account_lifecycle () TO authenticated;
GRANT EXECUTE ON FUNCTION org.schedule_freelancer_removal (text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION org.schedule_account_deletion (text) TO authenticated;
GRANT EXECUTE ON FUNCTION org.cancel_deletion_request (text) TO authenticated;
REVOKE ALL ON FUNCTION security.purge_due_account_deletions (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.purge_due_account_deletions (integer) TO service_role;
REVOKE ALL ON FUNCTION security.claim_erased_objects (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.claim_erased_objects (integer) TO service_role;
REVOKE ALL ON FUNCTION security.scrub_erased_paths (uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.scrub_erased_paths (uuid[]) TO service_role;
REVOKE ALL ON FUNCTION security.claim_erased_grants (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.claim_erased_grants (integer) TO service_role;
REVOKE ALL ON FUNCTION security.settle_erased_grants (uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.settle_erased_grants (uuid[], uuid[]) TO service_role;
REVOKE ALL ON FUNCTION security.fn_prune_security_logs (integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.fn_prune_security_logs (integer, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION security.fn_retention_period (text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION security.fn_log_retention_fallback (text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
-- The legal hold, the tombstone and the replay (ERA4, Decision #631): the purge, the replay and the
-- bucket copy's two doors are the service role's; the capture and its helpers run only inside the erasure.
REVOKE ALL ON FUNCTION security.fn_purge_legal_holds (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.fn_purge_legal_holds (timestamptz) TO service_role;
REVOKE ALL ON FUNCTION security.replay_erasures (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.replay_erasures (timestamptz) TO service_role;
REVOKE ALL ON FUNCTION security.claim_unexported_tombstones (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.claim_unexported_tombstones (integer) TO service_role;
REVOKE ALL ON FUNCTION security.confirm_tombstones_exported (jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.confirm_tombstones_exported (jsonb) TO service_role;
REVOKE ALL ON FUNCTION security.fn_has_retained_records (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION security.fn_capture_legal_hold (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION security.fn_legal_hold_due_at (uuid) FROM PUBLIC, anon, authenticated, service_role;
-- #endregion

-- #region Data export (00001061, Decision #450)
-- The person's two doors act on the caller alone (auth.uid()). Every step of the export job is the
-- service role's alone, through its security-schema doors; the org fn_* collectors stay internal.
GRANT EXECUTE ON FUNCTION org.get_data_export () TO authenticated;
GRANT EXECUTE ON FUNCTION org.request_data_export () TO authenticated;
REVOKE ALL ON FUNCTION security.claim_data_exports (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.claim_data_exports (integer) TO service_role;
REVOKE ALL ON FUNCTION security.collect_data_export (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.collect_data_export (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION security.complete_data_export (uuid, text, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.complete_data_export (uuid, text, bigint, integer) TO service_role;
REVOKE ALL ON FUNCTION security.release_data_export (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.release_data_export (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION security.due_data_export_expiries (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.due_data_export_expiries (integer) TO service_role;
REVOKE ALL ON FUNCTION security.expire_data_export (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.expire_data_export (uuid) TO service_role;
-- #endregion

-- #region Auto-replies (00001300)
-- Whether a person is away, busy or out of hours is theirs to keep: the status predicate is reached
-- only from inside the definer trigger, never as an RPC (the comms schema does not revoke PUBLIC by
-- default, Decision #151(c)).
REVOKE ALL ON FUNCTION comms.fn_auto_reply_status (uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.tg_dm_auto_reply () FROM PUBLIC, anon, authenticated;
-- #endregion

-- #region Sessions & cohorts (00001155, Decision #171)
-- `projects` does not revoke PUBLIC by default, so every function here is stated. The internal
-- primitives — above all fn_confirm_seat, which mints a membership and debits a wallet for whatever
-- it is handed — are reachable only from the definers that call them.
REVOKE ALL ON FUNCTION projects.fn_session_param (text, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_is_session_host (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_session_intake_answers (uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_cohort_seats_taken (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_cohort_seats_owed (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_waitlist_cohort (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_waitlist_dispatch (timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_confirm_seat (uuid, uuid, text, uuid, bigint, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_session_presence (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_session_presence (uuid) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_release_seat_escrow (uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_refund_seat_escrow (uuid) FROM PUBLIC, anon, authenticated;
-- The listing's public seat count and curriculum: guests read the entity view.
REVOKE ALL ON FUNCTION projects.get_cohort_offer (uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION projects.get_cohort_offer (uuid) TO anon, authenticated, service_role;
-- Signed-in doors; each authorises the caller with auth.uid().
REVOKE ALL ON FUNCTION projects.reserve_seat (uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.reserve_seat (uuid, integer) TO authenticated;
-- Seat links (Decision #522): the buyer's own reads and doors, and the claim. Helpers are internal.
REVOKE ALL ON FUNCTION projects.get_my_cohort_seats (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_my_cohort_seats (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.share_cohort_seats (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.share_cohort_seats (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.revoke_cohort_seat_link (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.revoke_cohort_seat_link (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_cohort_seat_invite (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_cohort_seat_invite (text) TO authenticated;
REVOKE ALL ON FUNCTION projects.claim_cohort_seat (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.claim_cohort_seat (text) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_seat_code () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_seat_code () TO service_role;
REVOKE ALL ON FUNCTION projects.fn_cohort_first_start (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_cohort_first_start (uuid) TO service_role;
REVOKE ALL ON FUNCTION projects.fn_cohort_claimable (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_cohort_claimable (uuid) TO service_role;
REVOKE ALL ON FUNCTION projects.tg_cohort_sponsored_seats () FROM PUBLIC, anon, authenticated, service_role;
-- A seat link by email (Decision #752): the buyer's door; the mail queue's claim and finish are the
-- sender's (service role) only; the counsel switch's read is internal.
REVOKE ALL ON FUNCTION projects.mail_cohort_seat_link (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.mail_cohort_seat_link (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.claim_seat_link_mail (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.claim_seat_link_mail (integer) TO service_role;
REVOKE ALL ON FUNCTION projects.finish_seat_link_mail (uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.finish_seat_link_mail (uuid, boolean) TO service_role;
-- A pressed link of a seat-link mail (Decision #753's footer): the web service verifies the signature,
-- then calls the door as the service role.
REVOKE ALL ON FUNCTION projects.act_on_seat_link_mail (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.act_on_seat_link_mail (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION projects.fn_seat_mail_enabled () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.cancel_cohort_membership (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.cancel_cohort_membership (uuid) TO authenticated;
-- The waitlist (Decision #455): joining, the buyer's own place, and the seller's queue (which asks
-- catalogue.fn_manages_listing itself).
REVOKE ALL ON FUNCTION projects.join_waitlist (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.join_waitlist (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_waitlist_place (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_waitlist_place (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_listing_waitlist (uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_listing_waitlist (uuid, integer) TO authenticated;
REVOKE ALL ON FUNCTION projects.record_host_attendance (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.record_host_attendance (uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.claim_session_no_show (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.claim_session_no_show (uuid, text) TO authenticated;
-- Definers only: a person reaches a sitting's link through scheduling.room_join, which records the join.
REVOKE ALL ON FUNCTION projects.session_join_link (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.complete_lesson (uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.complete_lesson (uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_session_workspace (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_session_workspace (uuid) TO authenticated;
-- The host's read of each booking's answers (Decision #752): the door asks fn_is_session_host itself;
-- its projection helper is internal.
REVOKE ALL ON FUNCTION projects.get_session_answers (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_session_answers (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_host_session_answers (jsonb, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.set_sitting_link (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.set_sitting_link (uuid, text) TO authenticated;
-- The sweep pg_cron runs (as its owner); the service role may run it by hand.
REVOKE ALL ON FUNCTION finance.auto_release_session_escrow (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.auto_release_session_escrow (timestamptz) TO service_role;
REVOKE ALL ON FUNCTION projects.fn_complete_cohorts (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_complete_cohorts (timestamptz) TO service_role;
-- 1-1 sessions (Decision #211). fn_book_session_slot mints an engagement, a seat and per-sitting escrows
-- and debits whichever wallet it is handed, so only place_wallet_order reaches it; the helpers and the
-- trigger functions are internal; the handshake sweep is pg_cron's, and the service role's by hand.
REVOKE ALL ON FUNCTION projects.fn_session_engagement_for (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_session_host_schedule (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_settle_membership_state (uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_book_session_slot (uuid, uuid, text, uuid, bigint, integer, text, timestamptz, uuid, timestamptz[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.trg_sitting_follows_calendar () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.trg_session_handshake_closed () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_lapse_session_handshakes (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_lapse_session_handshakes (timestamptz) TO service_role;
-- Group sittings (00001155 §4c). The provider's two doors authorise the caller with auth.uid(); the
-- mirror count and the round guard are internal.
REVOKE ALL ON FUNCTION projects.schedule_sitting (uuid, text, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.schedule_sitting (uuid, text, timestamptz, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION projects.retitle_sitting (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.retitle_sitting (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_sync_sitting_mirrors (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.trg_sitting_round_guard () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_write_group_sitting (uuid, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
-- Opening and cancelling a group cohort (00001155 §4d, Decision #498). The two doors and the seller's
-- read ask catalogue.fn_manages_listing themselves; the enrolment sweep is the waitlist job's.
REVOKE ALL ON FUNCTION projects.open_cohort (uuid, timestamptz, text, timestamptz[], integer, integer, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.open_cohort (uuid, timestamptz, text, timestamptz[], integer, integer, timestamptz, text) TO authenticated;
REVOKE ALL ON FUNCTION projects.cancel_cohort (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.cancel_cohort (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_listing_cohorts (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_listing_cohorts (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_close_cohort_enrolment (timestamptz) FROM PUBLIC, anon, authenticated, service_role;
-- Rolling weekly templates (00001155 §10, SC11). The seller's door asks catalogue.fn_manages_listing
-- itself; the generator is the `cohort-template-chains` job's and the door's; the helpers are internal.
REVOKE ALL ON FUNCTION projects.fn_cancel_cohort_sittings (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_sitting_lengths (marketplace.service_blueprints, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_weekly_templates_refusal (jsonb, integer[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_template_chain (timestamptz, jsonb, text, integer[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_blueprint_timezone (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_open_template_cohorts (timestamptz, integer, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.save_group_schedule (uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.save_group_schedule (uuid, text, jsonb) TO authenticated;
-- Session plan files (00001155 region 17, MARKETPLACE SC12, Decision #638): the doors read auth.uid()
-- (a seat-holder, or the host for the list and Reveal now); the version pin and the file states take a
-- person as an argument, so they are reached only through those doors.
REVOKE ALL ON FUNCTION projects.fn_seat_plan_version (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_session_file_states (uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_session_file_visible (uuid, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.fn_session_file_visible (uuid, uuid, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION projects.session_file_location (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.session_file_location (uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.session_files (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.session_files (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.reveal_session_files (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.reveal_session_files (uuid) TO authenticated;
-- #endregion

-- #region Disputes (00001260, Decision #212)
-- `finance` revokes PUBLIC by default (above); stated per function anyway. The internal steps move
-- money or skip the party check — reachable only from the doors that call them, as their owner.
REVOKE ALL ON FUNCTION finance.fn_dispute_context (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_dispute_party (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_dispute_review_by (timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_escrow_has_open_dispute (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_sitting_claim_dismissed (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_dispute_attendance_audit (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_split_seat_escrow (uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_settle_dispute (uuid, text, integer, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_settle_order_line_dispute (uuid, text, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_advance_dispute (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_notify_dispute_escalated (uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_dispute_records_immutable () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_guard_evidence_file () FROM PUBLIC, anon, authenticated, service_role;
-- Signed-in doors; each authorises the caller with auth.uid() (a party, or security.is_admin()).
REVOKE ALL ON FUNCTION finance.respond_to_dispute (uuid, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.respond_to_dispute (uuid, text, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION finance.escalate_dispute (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.escalate_dispute (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.get_dispute (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.get_dispute (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.resolve_dispute (uuid, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.resolve_dispute (uuid, text, integer, text) TO authenticated;
-- The product dispute (FBP DB21): a buyer reports a downloaded product while its sale clears; the history reads.
REVOKE ALL ON FUNCTION finance.open_order_line_dispute (uuid, text, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.open_order_line_dispute (uuid, text, text, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION finance.order_line_disputes (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.order_line_disputes (uuid[]) TO authenticated;
-- The ticket dispute (PROJECTS EX2, Decisions #548, #549): either side raises one, offers, accepts.
REVOKE ALL ON FUNCTION finance.open_ticket_dispute (uuid, uuid, text, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.open_ticket_dispute (uuid, uuid, text, text, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION finance.propose_dispute_offer (uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.propose_dispute_offer (uuid, integer, text) TO authenticated;
REVOKE ALL ON FUNCTION finance.accept_dispute_offer (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.accept_dispute_offer (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.ticket_dispute_state (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.ticket_dispute_state (uuid) TO authenticated;
-- The raise's body and its statement check, shared with the Fair Exit contest (PM-WP4a): reached only
-- from open_ticket_dispute and projects.contest_fair_exit.
REVOKE ALL ON FUNCTION finance.fn_raise_ticket_dispute (uuid, uuid, uuid[], text, text, text, text, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_assert_dispute_statement (text, text, uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;
-- The Evidence Vault (PROJECTS EX3): the parties and operators read it; only the dispute service, as the
-- service role, says its bytes are copied; the manifest builder and the freeze are internal.
REVOKE ALL ON FUNCTION finance.get_dispute_vault (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.get_dispute_vault (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.mark_dispute_vault_ready (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.mark_dispute_vault_ready (uuid) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_dispute_vault_manifest (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_freeze_dispute_vault (uuid) FROM PUBLIC, anon, authenticated, service_role;
-- Its internals: the sides, the contested escrows, an offer's arithmetic and the settlement.
REVOKE ALL ON FUNCTION finance.fn_ticket_escrow_side (uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_ticket_dispute_escrows (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_dispute_offer_split (uuid[], integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_settle_ticket_dispute (uuid, text, integer, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
-- Whether a ticket is in a live dispute: projects.fn_ticket_immutability_guard asks it as the client's
-- own statement runs (an invoker trigger), and the board reads it for its Disputed tag. A yes or no on
-- a ticket id, nothing more.
REVOKE ALL ON FUNCTION finance.fn_ticket_has_live_dispute (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.fn_ticket_has_live_dispute (uuid) TO authenticated;
-- The operator queue: signed-in callers reach it, and it refuses anyone but security.is_admin() (42501).
REVOKE ALL ON FUNCTION finance.list_disputes_for_review (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.list_disputes_for_review (text) TO authenticated;
-- The sweep pg_cron runs (as its owner); the service role may run it by hand.
REVOKE ALL ON FUNCTION finance.sweep_disputes (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.sweep_disputes (timestamptz) TO service_role;
-- #endregion

-- #region Reviews (00001670, Decision #487)
-- The doors and the two reads are the signed-in caller's; each checks the anchor, the party and the
-- window itself, and hide_review refuses anyone but an operator (42501). Every helper they call
-- (fn_engagement_targets, fn_session_targets, fn_is_own_target, fn_can_answer, fn_answerers,
-- fn_notify_received, fn_authored, fn_answerable, fn_target_card, fn_recount_rating) is granted to no
-- client: it runs as its owner inside a door. The reminder job is the service role's and pg_cron's.
GRANT EXECUTE ON FUNCTION reviews.submit_review (text, uuid, reviews.review_target_type, uuid, numeric, text, text)
TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.edit_review (uuid, numeric, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.withdraw_review (uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.reply_to_review (uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.edit_reply (uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.hide_review (uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.get_reviewables (text) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.get_review_actions (uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.fn_send_review_reminders (timestamptz) TO service_role;
-- RV2 (Decision #486): the warning's read and the acknowledgement are the freelancer's; the reveal
-- job is the service role's and pg_cron's. Every other new helper (fn_client_targets,
-- fn_counterpart, fn_reveal, fn_after_review_change, fn_recompute_client_trust, fn_client_trust_shown,
-- fn_project_client, fn_project_trust_warning, fn_assert_client_trust_consent and the dispute
-- trigger's function) runs as its owner inside a door, a trigger or the job.
GRANT EXECUTE ON FUNCTION reviews.get_client_trust_warning (text) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.acknowledge_client_trust (text) TO authenticated;
GRANT EXECUTE ON FUNCTION reviews.fn_reveal_due (timestamptz) TO service_role;
-- #endregion

-- #region ops — the job registry (00001650, Decision #203)
-- `ops` is exposed to PostgREST for ops.log_entries, so each of these would otherwise be an RPC. Only
-- the manual-run door is reachable, and only by the service role (`deno task cron:run`); pg_cron runs
-- the rest as their owner.
REVOKE ALL ON FUNCTION ops.fn_log_scheduler_event (text, text, text, text, jsonb, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_job_command (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_unschedule_job (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_schedule_job (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_touch_updated_at () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.tg_scheduled_jobs_apply () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_dispatch_http_job (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_settle_http_dispatches () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_report_failed_runs () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_watch_jobs () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_prune_job_history (interval) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.run_job (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.run_job (text) TO service_role;
-- #endregion

-- #region [contact] Contact requests (00001655, Decision #276)
-- The intake door is the one public RPC: a guest (`anon`) and a signed-in sender (`authenticated`)
-- both reach it, and it re-checks everything they send. The operator's status move is reachable by
-- a signed-in caller and refuses anyone but security.is_admin(). The reference generator and the
-- record guard run only inside them (as their owner), so no role holds them.
REVOKE ALL ON FUNCTION ops.fn_contact_reference () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_guard_contact_request () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.submit_contact_request (text, text, boolean, jsonb, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.submit_contact_request (text, text, boolean, jsonb, uuid[]) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.set_contact_request_status (text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION ops.set_contact_request_status (text, text) TO authenticated;
-- Remove on an unsent attachment: a signed-in sender, for their own files only (checked inside).
REVOKE ALL ON FUNCTION ops.discard_contact_attachment (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.discard_contact_attachment (uuid) TO authenticated, service_role;
-- The sweep's claim: the app's cron route only, as the service role.
REVOKE ALL ON FUNCTION ops.fn_claim_stale_contact_attachments (interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_claim_stale_contact_attachments (interval, integer) TO service_role;
-- #endregion

-- #region Service instantiation (00001175, Decision #209)
-- `marketplace` has no deny-by-default sweep, so each function is stated. The three doors authorise the
-- caller with auth.uid() inside; the projection runs only inside them, as their owner.
REVOKE ALL ON FUNCTION marketplace.fn_service_draft_json (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_service_draft_json (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_plain_text_html (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_plain_text_html (text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.get_service_draft (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.get_service_draft (uuid) TO authenticated, service_role;
-- The buyer's title becomes the engagement's (T&S SN4, #650 (C)): the project service screens it and
-- calls the door as `service_role`; no client role executes it or its body.
REVOKE ALL ON FUNCTION marketplace.instantiate_service_blueprint (uuid, uuid, jsonb, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.instantiate_service_blueprint (uuid, uuid, jsonb, text, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_instantiate_service_blueprint (uuid, jsonb, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION marketplace.archive_service_draft (text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.archive_service_draft (text, text) TO authenticated, service_role;
-- A One-Off or Task bought at checkout (Decision #457): written only by finance.place_wallet_order, as
-- the buyer, so no client role executes the purchase door or the helpers it shares with the doors above.
REVOKE ALL ON FUNCTION marketplace.fn_blueprint_stage_terms (marketplace.service_blueprints) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_blueprint_stage_terms (marketplace.service_blueprints) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_write_blueprint_stages (uuid, marketplace.service_blueprints, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_write_blueprint_stages (uuid, marketplace.service_blueprints, jsonb) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_scoped_service_price (uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_scoped_service_price (uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_scoped_service_bonus (uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_scoped_service_bonus (uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_scoped_service_client_fee (uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_scoped_service_client_fee (uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_intake_answers (jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_intake_answers (jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_buy_scoped_service (uuid, text, jsonb, date, boolean, text, jsonb, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_buy_scoped_service (uuid, text, jsonb, date, boolean, text, jsonb, boolean, uuid) TO service_role;

-- The buyer questions' history (Decision #780): the count and the version read are internal to the
-- trigger and the definers; the builder's note reads its own listing's count.
REVOKE ALL ON FUNCTION marketplace.fn_intake_answer_count (uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_intake_answer_count (uuid, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_intake_fields_at (uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_intake_fields_at (uuid, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION marketplace.trg_intake_revision () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION catalogue.get_listing_intake_answers (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.get_listing_intake_answers (uuid) TO authenticated, service_role;
-- #endregion

-- #region Promoted placements (00001176, 00001178; Decisions #454, #770)
-- The seller's three doors authorise the caller inside (auth.uid(), catalogue.fn_manages_listing), and the
-- operator's report asks security.is_admin().
REVOKE ALL ON FUNCTION marketplace.promote_listing (uuid, text, text, integer, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.promote_listing (uuid, text, text, integer, bigint) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.stop_listing_promotion (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.stop_listing_promotion (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.get_listing_promotion (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.get_listing_promotion (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.read_promotion_report (integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.read_promotion_report (integer) TO authenticated, service_role;
-- The server fills a slot and records what came of it. Who is competing, and who saw what, never reaches a
-- browser.
REVOKE ALL ON FUNCTION marketplace.promotion_board () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.promotion_board () TO service_role;
REVOKE ALL ON FUNCTION marketplace.promotion_viewer_state (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.promotion_viewer_state (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.record_promotion_events (uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.record_promotion_events (uuid, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION marketplace.record_promotion_slots (jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.record_promotion_slots (jsonb) TO service_role;
-- Everything else runs only inside those doors, finance.place_wallet_order, search.fn_nearest_for_viewer and
-- the scheduled jobs, as their owner.
REVOKE ALL ON FUNCTION marketplace.fn_promotion_dial (text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_dial (text, numeric) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_switch (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_switch (text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_niche (text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_niche (text, text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_reliability (uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_reliability (uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_flight () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_flight () TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_price (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_price (text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_state (marketplace.promoted_placements) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_state (marketplace.promoted_placements) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_earned_promotions (uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_earned_promotions (uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_open_listing_promotions (uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_open_listing_promotions (uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_allocation (uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_allocation (uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_cooldown (text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_cooldown (text, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_daily_slots (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_daily_slots (text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_admit_promotions (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_admit_promotions (text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_view (marketplace.promoted_placements) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_view (marketplace.promoted_placements) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_attributed_click (uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_attributed_click (uuid, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_is_promoted_view (uuid, text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_is_promoted_view (uuid, text, uuid, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_sale_share_bp (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_sale_share_bp (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_scan_promotions () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_scan_promotions () TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_roll_up_promotions () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_roll_up_promotions () TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_set_promotion_rates (date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_set_promotion_rates (date) TO service_role;
-- #endregion

-- #region Quote requests and offers (00001177, Decision #458)
-- The seven doors and the read authorise the caller with auth.uid() inside. The helpers run only
-- inside them, as their owner. Checkout's terms are called by finance.place_wallet_order as the buyer,
-- so no client role executes them directly.
REVOKE ALL ON FUNCTION marketplace.fn_lock_quote (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_lock_quote (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_lock_quote_offer (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_lock_quote_offer (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_party_name (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_party_name (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_link (marketplace.quote_requests, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_link (marketplace.quote_requests, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_notify_quote (marketplace.quote_requests, uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_notify_quote (marketplace.quote_requests, uuid, text, text, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_listing_title (marketplace.quote_requests) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_listing_title (marketplace.quote_requests) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_basket (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_basket (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_offer_line (uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_offer_line (uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_offer_terms (uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_offer_terms (uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.request_quote (uuid, text, bigint, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.request_quote (uuid, text, bigint, text, text, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.issue_quote (uuid, uuid, text, text[], bigint, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.issue_quote (uuid, uuid, text, text[], bigint, integer, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.get_quote_cards (uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.get_quote_cards (uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_terms (marketplace.quote_offers) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_terms (marketplace.quote_offers) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_hash (jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_hash (jsonb) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_offers_stamp () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_record_kept () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_thread (marketplace.quote_requests) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_thread (marketplace.quote_requests) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_event (marketplace.quote_requests, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_event (marketplace.quote_requests, uuid, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_put_offer (marketplace.quote_requests, text, text[], bigint, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_put_offer (marketplace.quote_requests, text, text[], bigint, integer, integer, text) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_quote_paid (uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION marketplace.fn_quote_paid (uuid, uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.send_quote_offer (uuid, text, text[], bigint, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.send_quote_offer (uuid, text, text[], bigint, integer, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.withdraw_quote_offer (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.withdraw_quote_offer (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.decline_quote_request (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.decline_quote_request (uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.accept_quote_offer (uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.accept_quote_offer (uuid, boolean) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.decline_quote_offer (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.decline_quote_offer (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.withdraw_quote_request (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.withdraw_quote_request (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.get_quotes_with (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION marketplace.get_quotes_with (uuid) TO authenticated, service_role;
-- #endregion

-- #region Listing analytics and the client pipeline (Decision #217, C5)
-- The rollup writer and its backfill read every seller's interest, basket and order rows: the service
-- role and the job only. The pipeline is INVOKER and answers under the caller's own policies; its three
-- definer helpers answer only about listings the caller manages, so a signed-in caller may run them
-- and a guest may not.
REVOKE ALL ON FUNCTION analytics.fn_rollup_listings (date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION analytics.fn_rollup_listings (date) TO service_role;
REVOKE ALL ON FUNCTION analytics.fn_backfill_listing_rollups (date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION analytics.fn_backfill_listing_rollups (date, date) TO service_role;
REVOKE ALL ON FUNCTION catalogue.fn_manages_listing (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.fn_manages_listing (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION catalogue.fn_candidate_listings (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.fn_candidate_listings (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION catalogue.fn_seller_order_lines (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.fn_seller_order_lines (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION catalogue.get_client_pipeline (uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION catalogue.get_client_pipeline (uuid, integer) TO authenticated, service_role;
-- #endregion

-- #region Entity channels (00001300, Decision #306)
-- The two doors are definers that write dm_threads / dm_participants (no client write policy), so the
-- grant is the access decision: signed-in callers only, each re-checking membership itself. The rest
-- are internals — the sync primitives write participant rows for whoever they are handed, and the list
-- answers for any viewer id — reached only from the doors, the triggers and org.get_workspace_detail.
REVOKE ALL ON FUNCTION comms.create_entity_channel (text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.create_entity_channel (text, uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION comms.archive_entity_channel (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.archive_entity_channel (uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION comms.update_entity_channel (uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.update_entity_channel (uuid, text, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION comms.fn_can_manage_entity_channel (uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.fn_channel_slug (text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION comms.fn_channel_slug (text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION comms.fn_entity_member_ids (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.fn_entity_channel_list (text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.fn_ensure_default_channel (text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.fn_sync_channel_member (text, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.tg_entity_channel_seed_members () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.tg_entity_member_channels () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION comms.tg_entity_default_channel () FROM PUBLIC, anon, authenticated;
-- #endregion

-- #region Escrow age (00001200, MR7)
-- The internal reader takes any clock and answers for every payer, so no client role reaches it; the
-- service role may run it by hand. The operator door: signed-in callers reach it, and it refuses
-- anyone but security.is_admin() (42501), which /admin/ledger answers with a 404.
REVOKE ALL ON FUNCTION finance.fn_escrow_age (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_escrow_age (timestamptz) TO service_role;
REVOKE ALL ON FUNCTION finance.read_escrow_age () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.read_escrow_age () TO authenticated;
-- #endregion

-- #region Seller tax reporting (00001200, LEGAL LG6)
-- The internal reader answers for every seller, so no client role reaches it; it is not granted to the
-- service role either, which may not read the org columns it joins (Decision #382). The operator door:
-- signed-in callers reach it, and it refuses anyone but security.is_admin() (42501), which the export
-- route answers with a 404.
REVOKE ALL ON FUNCTION finance.fn_seller_tax_report (integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.read_seller_tax_report (integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.read_seller_tax_report (integer) TO authenticated;
-- #endregion

-- #region Seller tax documents (00001200, LEGAL LG6)
-- The seller's own doors: each answers only for the caller's own files. The two helpers read any
-- file and any project, so no client role reaches them.
REVOKE ALL ON FUNCTION finance.fn_tax_document_client (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_tax_document_json (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.list_tax_documents () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.list_tax_documents () TO authenticated;
REVOKE ALL ON FUNCTION finance.mark_tax_document (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.mark_tax_document (uuid) TO authenticated;
REVOKE ALL ON FUNCTION finance.share_tax_document (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.share_tax_document (uuid, uuid) TO authenticated;
-- #endregion

-- #region AML monitoring signals and the Safety Hold (00001240, Decision #529)
-- The dials, the relation, the churn and hold checks answer about anyone at any clock, so no client role
-- reaches them; they run inside finance.begin_payout and the escrow trigger. The trigger functions are
-- reached only as triggers. The operator door: signed-in callers reach it, and it refuses anyone but
-- security.is_admin() (42501), which /admin/ledger answers with a 404.
REVOKE ALL ON FUNCTION finance.fn_aml_dial_int (text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_safety_hold_enabled () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_aml_round_trip_people (finance.escrows) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_aml_churn (uuid, uuid, bigint, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_safety_hold (uuid, uuid, bigint, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finance.fn_aml_record_round_trip () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_aml_signals_append_only () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.read_aml_signals (integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.read_aml_signals (integer) TO authenticated;
-- #endregion


-- #region Conservation identity (00001200, FBP DB16)
-- The nightly check writes ops rows and reveals every currency's figures: the service role and the
-- pg_cron owner only. The operator read: signed-in callers reach it, and it refuses anyone but
-- security.is_admin() (42501), which /admin/ledger answers with a 404.
REVOKE ALL ON FUNCTION finance.fn_check_conservation () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_check_conservation () TO service_role;
-- The shadow journal's nightly check (FBP MR8b): the scheduler and the service role only. Its posting
-- core (finance.fn_journal_*) is internal and holds no grant.
REVOKE ALL ON FUNCTION finance.fn_check_journal () FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance.fn_check_journal () TO service_role;
REVOKE ALL ON FUNCTION finance.get_ledger_health () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.get_ledger_health () TO authenticated;
-- #endregion


-- #region Money and job alerts (00001660, MR4)
-- The claim and the record move alerts forward: the service role (the ops-deliver-alerts route) and
-- the pg_cron owner only. The operator read: signed-in callers reach it, and it refuses anyone but
-- security.is_admin() (42501), which /admin/ledger answers with a 404. The helpers are internal.
REVOKE ALL ON FUNCTION ops.fn_claim_alerts (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_claim_alerts (integer) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_record_alert_delivery (uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_record_alert_delivery (uuid, boolean, text) TO service_role;
REVOKE ALL ON FUNCTION ops.read_alert_deliveries () FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.read_alert_deliveries () TO authenticated;
REVOKE ALL ON FUNCTION ops.fn_alert_fingerprint (text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION ops.fn_alert_sample (jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION ops.fn_alert_short (text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION ops.fn_alert_keep () FROM PUBLIC, anon, authenticated;
-- #endregion

-- #region Job, webhook and heartbeat alerts (00001650, 00001660; OPS5)
-- The staleness and webhook passes, the webhook failure record, the heartbeat, the in-app delivery and
-- the drill: the service role only (the webhook services, /api/ops/health, the alert sweep, an
-- operator's drill), and pg_cron runs the passes as their owner inside ops.fn_watch_jobs. The cadence
-- helpers are pure and internal.
REVOKE ALL ON FUNCTION ops.fn_cron_field_values (text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_cron_field_values (text, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_cron_max_gap (text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_cron_max_gap (text) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_report_stale_jobs (timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_report_stale_jobs (timestamptz, integer) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_record_webhook_failure (text, text, integer, text, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_record_webhook_failure (text, text, integer, text, integer, text, text) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_watch_webhooks (timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_watch_webhooks (timestamptz, integer) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_heartbeat (timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_heartbeat (timestamptz) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_deliver_alert_in_app (uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_deliver_alert_in_app (uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION ops.fn_raise_alert (text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.fn_raise_alert (text, text) TO service_role;
-- #endregion

-- #region [reports] The review sink (00001665, T&S R1)
-- Both doors are the service role's alone: ReportsBackendService reads the subject under the
-- reporter's JWT first, and the detectors run server-side. No client role files a report directly.
-- The record guard runs only as a trigger.
REVOKE ALL ON FUNCTION ops.fn_guard_report () FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.file_report (uuid, text, uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.file_report (uuid, text, uuid, text, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION ops.file_automated_finding (text, text, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.file_automated_finding (text, text, uuid, uuid, text, jsonb) TO service_role;
-- Tier 3's queue doors (T&S SN6): the drain's alone, as service_role. The enqueue trigger function is
-- internal (the sweep above).
REVOKE ALL ON FUNCTION ops.lease_moderation_queue (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.lease_moderation_queue (integer) TO service_role;
REVOKE ALL ON FUNCTION ops.complete_moderation_queue (uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.complete_moderation_queue (uuid[]) TO service_role;
REVOKE ALL ON FUNCTION ops.retry_moderation_queue (uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.retry_moderation_queue (uuid, text) TO service_role;
REVOKE ALL ON FUNCTION ops.tier3_window (text, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.tier3_window (text, uuid, integer, integer) TO service_role;
-- #endregion

-- #region [projects] The dependency engine (PM-D7b, #608)
-- A client opens a waiting stage by hand; a participant reads each stage's opening; the platform runs the
-- sweep. The predicates, the guard, the opener and the settlement hook are internal.
REVOKE ALL ON FUNCTION projects.open_stage (uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.open_stage (uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.get_stage_openings (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION projects.get_stage_openings (uuid) TO authenticated;
REVOKE ALL ON FUNCTION projects.fn_open_due_stages (timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION projects.fn_open_due_stages (timestamptz, integer) TO service_role;
REVOKE ALL ON FUNCTION projects.fn_stage_is_open (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_stage_opens_at (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_stage_waiting_message (uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_guard_stage_open_work () FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_open_stage (uuid, uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION projects.fn_open_due_dependants (uuid, uuid) FROM PUBLIC, anon, authenticated;
-- #endregion

-- #region [security] Content-report penalties (00001001, T&S R4)
-- The issuing door is internal: only R3's resolve door, running as the owner, writes a content penalty,
-- so no role holds EXECUTE, the service role included. The reversal is an operator door: granted to
-- authenticated and refused inside to anyone but security.is_admin() (#625).
REVOKE ALL ON FUNCTION security.fn_issue_content_penalty (uuid, numeric, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION security.fn_reverse_penalty (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION security.fn_reverse_penalty (uuid, text) TO authenticated;
-- #endregion

-- #region [security] Penalties move Standing (00001001, T&S R5)
-- The Standing penalty sum is internal (its callers are definers). The expiry is the daily
-- penalty-expiry job's, run as the owner by pg_cron and by hand through the service role (#629).
REVOKE ALL ON FUNCTION security.fn_standing_penalty (text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION security.fn_expire_penalties (integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION security.fn_expire_penalties (integer) TO service_role;
-- #endregion

-- #region [reports] The reviewer's doors (00001665, T&S R3)
-- Operator doors: granted to authenticated and refused inside to anyone but security.is_admin(), the
-- dispute desk's pattern. The subject map and the person helper are internal.
REVOKE ALL ON FUNCTION ops.list_reports_for_review (text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.list_reports_for_review (text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION ops.read_report_subject (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.read_report_subject (uuid) TO authenticated;
REVOKE ALL ON FUNCTION ops.resolve_report (uuid, text, text, numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.resolve_report (uuid, text, text, numeric, integer) TO authenticated;
REVOKE ALL ON FUNCTION ops.fn_report_subject_source (text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_report_desk_person (uuid) FROM PUBLIC, anon, authenticated, service_role;
-- #endregion

-- #region [reports] Copyright notices, the takedown hold and the counter-notice (00001665 region 6, MARKETPLACE SC8)
-- The notice door is the public form's service's alone (service role, behind its
-- rate limit). The takedown and lift doors are operator doors: granted to authenticated and refused
-- inside to anyone but security.is_admin(). The counter-notice door and the seller's read ask
-- catalogue.fn_manages_listing inside. The status write and the hold's helpers are internal.
REVOKE ALL ON FUNCTION catalogue.fn_apply_listing_status (uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.file_copyright_notice (uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.file_copyright_notice (uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION ops.take_down_listing (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.take_down_listing (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION ops.lift_listing_takedown (uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.lift_listing_takedown (uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION ops.file_counter_notice (uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.file_counter_notice (uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION ops.get_listing_takedown (uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ops.get_listing_takedown (uuid) TO authenticated;
REVOKE ALL ON FUNCTION ops.fn_listing_sellers (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_listing_console_url (uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_report_subject_team (text, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION ops.fn_lift_takedown (uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
-- #endregion

-- #region search: Discovery Readiness (Decision #670)
-- The owner's door: a freelancer reads their own readiness (auth.uid(), no id taken) and a team's
-- `edit_profile` holder the team's. The compute, refresh, sweep and trigger functions stay closed
-- (the first region): only definers and the service role reach them.
GRANT EXECUTE ON FUNCTION search.get_discovery_readiness (text, uuid) TO authenticated, service_role;
-- #endregion
