-- =============================================================================================
-- 00003005_permissions_view_grants.sql — GRANTs on VIEWS (Category 3, trailing).
--
-- A GRANT on a view can only run AFTER the view exists (Category 3: Views), so these cannot live in
-- the Category-2 table-grants file (00002520_permissions_table_grants.sql), which runs first — doing
-- so raises `relation "…" does not exist`. Table / sequence grants stay in Category 2; grants on
-- views trail their definitions here. (Root CLAUDE.md §1: view grants are the one permission class
-- that must follow Category 3, not precede it.)
-- =============================================================================================

-- #region comms
GRANT SELECT ON comms.message_file_details TO authenticated;
GRANT SELECT ON comms.message_file_details TO service_role;

GRANT SELECT ON comms.notification_feed TO authenticated;
GRANT SELECT ON comms.notification_unread_counts TO authenticated;
GRANT SELECT ON comms.notification_delivery_health TO authenticated;
-- #endregion

-- #region org
-- `org` sets no default privileges (IW-H7, 00002500), so a view is unreachable until it is named
-- here. Both are read-only: a view that joins is not auto-updatable, and SELECT is all either needs.
-- profiles_index is a definer view that masks a minor's location itself; it serves the signed-out
-- directory, so `anon` reads it too.
GRANT SELECT ON org.profiles_index TO anon, authenticated;
-- security_invoker: the caller's own policies on business_members, users_public and user_emails apply.
GRANT SELECT ON org.view_business_staff TO authenticated;
-- #endregion

-- #region integrations
-- v_my_connections is the column-safe read over the definer-only integrations.user_connections;
-- exposing the view (not the base table) is how token columns stay structurally unreachable.
GRANT SELECT ON integrations.v_my_connections TO authenticated;
-- v_plugin_catalog is security_invoker, so the plugins/plugin_versions RLS still gates it.
GRANT SELECT ON integrations.v_plugin_catalog TO anon,
authenticated;
-- #endregion

-- #region finance
-- SECURITY INVOKER view over finance.wallets/transactions (no RLS policy = definer-only), reachable
-- only via a SECURITY DEFINER wrapper / service-role — matching the hidden-ledger posture. Exposed to
-- service_role for the reconciliation job / admin tooling.
GRANT SELECT ON finance.v_wallet_reconciliation TO service_role;
REVOKE ALL ON finance.v_ops_unledgered_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_ops_unledgered_payments TO service_role;
REVOKE ALL ON finance.v_fx_conversion_reconciliation FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_fx_conversion_reconciliation TO service_role;
REVOKE ALL ON finance.v_fx_exposure FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_fx_exposure TO service_role;
REVOKE ALL ON finance.v_fx_own_conversion_net FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_fx_own_conversion_net TO service_role;
REVOKE ALL ON finance.v_wallet_drift FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_wallet_drift TO service_role;
REVOKE ALL ON finance.v_conservation_identity FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_conservation_identity TO service_role;
REVOKE ALL ON finance.v_stripe_expected_balance FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_stripe_expected_balance TO service_role;
REVOKE ALL ON finance.v_trial_balance FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_trial_balance TO service_role;
REVOKE ALL ON finance.v_journal_subledger_drift FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_journal_subledger_drift TO service_role;
REVOKE ALL ON finance.v_journal_ties FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_journal_ties TO service_role;
-- The newest rate per pair (FA C20, #588 (a)): security_invoker over finance.fx_rates, whose policy
-- admits anon and authenticated, so it reaches exactly what the table does: public reference data that
-- FxService reads as `anon` to convert a price for a signed-out visitor too (Decision #69). Read-only.
REVOKE ALL ON finance.v_fx_rates_current FROM PUBLIC, anon, authenticated;
GRANT SELECT ON finance.v_fx_rates_current TO anon, authenticated, service_role;
-- #endregion

-- #region analytics
GRANT SELECT ON analytics.v_unregistered_events TO service_role;
-- #endregion

-- The landing hero's aggregates (00003004) — public by design, four numbers and a currency.
GRANT SELECT ON search.platform_stats TO anon, authenticated;
