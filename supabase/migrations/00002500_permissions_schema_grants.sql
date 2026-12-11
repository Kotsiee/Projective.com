-- =============================================================================
-- SCHEMA-LEVEL GRANTS / REVOKES & ALTER DEFAULT PRIVILEGES
-- Consolidated verbatim from the original numbered migrations (Category 2:
-- Security, RLS & Permissions). Source file noted before each statement group.
-- =============================================================================


-- --- from 0200_permissions.sql ---

REVOKE USAGE ON SCHEMA analytics,
comms,
files,
finance,
integrations,
marketplace,
ops,
org,
projects,
search,
security
FROM
    anon,
    authenticated,
    service_role;

REVOKE ALL ON ALL TABLES IN SCHEMA analytics,
comms,
files,
finance,
integrations,
marketplace,
ops,
org,
projects,
search,
security
FROM
    anon,
    authenticated,
    service_role;

-- `org` is exposed to PostgREST, and usage is all a client role receives here (IDENTITY_AND_WORKSPACES_AUDIT
-- IW-H7). The schema-wide `GRANT ALL` on every table and sequence, and the default privileges that
-- handed the same to every FUTURE table and view, are gone: they made RLS the only barrier, so a table
-- that shipped without it (org.profile_follows, Decision #102(a)) was writable by a signed-out caller.
-- Every org table a client role reaches is now named in 00002520 with the verbs its policies give a
-- meaning to, and every org view in 00003005. A new org table or view is unreachable until somebody
-- grants it by name, which the probe rls_exposed_tables.sql holds to RLS plus a policy.
GRANT USAGE ON SCHEMA org TO anon, authenticated;

-- The service role is held to the same rule: usage here, then only what 00002520 names (Decision #382).
GRANT USAGE ON SCHEMA org TO service_role;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon,
authenticated,
service_role;

GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon,
authenticated,
service_role;

GRANT USAGE ON SCHEMA comms TO authenticated;

-- The notification dispatcher (Decision #344 (a)) calls comms.fn_claim_deliveries,
-- fn_record_delivery_result and fn_dispatch_enabled under the service role, which
-- 00002510's deny-by-default region gives EXECUTE on every comms function to. A
-- function grant is unusable without the schema, and the service role had none here.
GRANT USAGE ON SCHEMA comms TO service_role;

GRANT ALL ON ALL TABLES IN SCHEMA comms TO authenticated;

GRANT ALL ON ALL SEQUENCES IN SCHEMA comms TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA comms
GRANT ALL ON TABLES TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA comms
GRANT ALL ON SEQUENCES TO authenticated;

-- TRUNCATE is not row-level, so RLS does not bound it. `GRANT ALL` above includes
-- it, which means the policies added in 00002012 could be stepped around entirely:
-- a caller who cannot SELECT one row of comms.dm_messages could still discard the
-- whole table. Revoked here, and again from the default privileges so a table added
-- tomorrow does not quietly re-acquire it.
--
-- Nothing in the application truncates as `authenticated`; truncation is a
-- maintenance act and belongs to the service role, which is unaffected by this.
--
-- SCOPE, stated rather than assumed: the same `GRANT ALL` pattern is used for
-- `public`, `files`, `projects`, `marketplace` and `reviews`, so the same
-- reasoning applies to every one of them. Only `comms` is revoked here because
-- that is the schema this change is about; the rest is recorded in
-- documentation/architecture/READ_API_FINDINGS.md for a human to decide, since a
-- platform-wide privilege change deserves its own review rather than riding along.

REVOKE TRUNCATE ON ALL TABLES IN SCHEMA comms
FROM
    authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA comms
REVOKE TRUNCATE ON TABLES
FROM
    authenticated;

GRANT USAGE ON SCHEMA files TO anon, authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA files TO authenticated,
service_role;

GRANT ALL ON ALL SEQUENCES IN SCHEMA files TO authenticated,
service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA files
GRANT ALL ON TABLES TO authenticated,
service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA files
GRANT ALL ON SEQUENCES TO authenticated,
service_role;

GRANT USAGE ON SCHEMA projects TO authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA projects TO authenticated,
service_role;

GRANT ALL ON ALL SEQUENCES IN SCHEMA projects TO authenticated,
service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA projects
GRANT ALL ON TABLES TO authenticated,
service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA projects
GRANT ALL ON SEQUENCES TO authenticated,
service_role;

-- Same reasoning as the `comms` revoke above, and now the same need: with RLS
-- newly enabled on projects.ticket_history, user_preferences,
-- project_required_skills and project_invitations (00002001), `GRANT ALL` would
-- otherwise leave TRUNCATE as a way straight around every policy in 00002011 —
-- TRUNCATE is not row-level, so a caller who cannot SELECT one row of the ticket
-- audit log could still discard the whole table, which is exactly the outcome
-- those policies exist to prevent.
--
-- Nothing in the application truncates as `authenticated`; truncation is a
-- maintenance act and belongs to the service role, which is unaffected.
--
-- SCOPE, unchanged: `public`, `files` and `marketplace` still
-- carry the same `GRANT ALL` pattern (`reviews` lost it to Decision #487) and are recorded in
-- documentation/architecture/READ_API_FINDINGS.md for a human, since a
-- platform-wide privilege change deserves its own review.

REVOKE TRUNCATE ON ALL TABLES IN SCHEMA projects
FROM
    authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA projects
REVOKE TRUNCATE ON TABLES
FROM
    authenticated;

GRANT USAGE ON SCHEMA search TO anon, authenticated, service_role;

GRANT SELECT ON ALL TABLES IN SCHEMA search TO anon, authenticated;

GRANT
SELECT
    ON ALL SEQUENCES IN SCHEMA search TO anon,
    authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA search TO service_role;

GRANT ALL ON ALL SEQUENCES IN SCHEMA search TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA search
GRANT
SELECT ON TABLES TO anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA search
GRANT
SELECT ON SEQUENCES TO anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA search
GRANT ALL ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA search
GRANT ALL ON SEQUENCES TO service_role;

-- ops is exposed through PostgREST for ops.log_entries ingestion only. USAGE grants no table
-- privilege: every ops table stays revoked above unless 00002520 grants it by name.
GRANT USAGE ON SCHEMA ops TO anon, authenticated, service_role;

GRANT USAGE ON SCHEMA marketplace TO anon, authenticated;

-- USAGE only: the buy flow's door (marketplace.instantiate_service_blueprint) is called by the project
-- service as `service_role` after it has screened the buyer's title (T&S SN4, #650 (C)). No marketplace
-- table is granted to it here; the door is a definer.
GRANT USAGE ON SCHEMA marketplace TO service_role;

GRANT ALL ON ALL TABLES IN SCHEMA marketplace TO anon, authenticated;

GRANT ALL ON ALL SEQUENCES IN SCHEMA marketplace TO anon,
authenticated;

-- Usage only. A review is written through the doors in 00001670 and nothing else (Decision #487,
-- closing #83's reviews half): 00002520 grants SELECT on reviews.entity_reviews by name, and no
-- client role holds a write privilege on any table in the schema.
GRANT USAGE ON SCHEMA reviews TO anon, authenticated;


-- --- from 0205_security.sql ---

GRANT USAGE ON SCHEMA security TO authenticated;

GRANT USAGE ON SCHEMA security TO service_role;


-- --- from 0208_files.sql ---

GRANT USAGE ON SCHEMA files TO service_role, authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA files TO service_role;

GRANT ALL ON ALL SEQUENCES IN SCHEMA files TO service_role;

GRANT
SELECT,
INSERT
,
UPDATE,
DELETE ON ALL TABLES IN SCHEMA files TO authenticated;

GRANT USAGE,
SELECT
    ON ALL SEQUENCES IN SCHEMA files TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA files
GRANT ALL ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA files
GRANT
SELECT,
INSERT
,
UPDATE,
DELETE ON TABLES TO authenticated;


-- --- from 20260724100000_scheduling_schema_availability.sql ---

-- `anon` needs schema usage because a PUBLISHED schedule is deliberately visitor-readable (a
-- visitor must see when someone is free in order to book them). Row-level exposure is still
-- governed entirely by the policies in §7 — usage on the schema grants nothing by itself.
GRANT USAGE ON SCHEMA scheduling TO anon,
authenticated;

GRANT USAGE ON SCHEMA scheduling TO service_role;


-- --- from 20260724101000_integrations_connections.sql ---

-- =============================================================================================
-- 20260724101000_integrations_connections.sql
-- Availability & Discovery Calls foundation (2/5) — the FIRST tables in the `integrations` schema:
-- the third-party provider catalogue and per-user OAuth connections (calendar sync + conferencing).
--
-- ADDITIVE ONLY. The `integrations` schema has existed since `0001_init_schemas.sql` (declared,
-- described in `documentation/database/Schemas.md` as "OAuth connections and third-party app
-- installations") but has been EMPTY — zero tables. Nothing is altered here; this populates it.
-- Authored, NOT applied to any live database.
--
-- ⚠️ AUTHENTICATION ≠ AUTHORIZATION. The existing Google OAuth (`supabase/config.toml`,
-- `apps/web/features/auth/core/oauth.ts`, Decision #7) is SIGN-IN only — GoTrue owns that identity
-- handshake and no third-party API token is retained. This table models a DIFFERENT, additional
-- consent: a long-lived API authorization the platform stores so it can act on the user's behalf
-- later (read free/busy, mint a meeting room). The two flows must never be conflated or share a
-- token store.
--
-- ⚠️ NO PLAINTEXT SECRETS. `access_token_cipher` / `refresh_token_cipher` hold ciphertext produced
-- by token-vault.ts under `ENCRYPTION_KEY` (SYSTEM_ARCHITECTURE.md §Environment Variable Contract),
-- exactly like the PII posture in PRODUCT_SPEC.md §Data Privacy & The "Vault". The base table is
-- DEFINER-ONLY (RLS on, no policy, no `authenticated` grant) — the hidden-ledger posture the
-- `finance` schema already uses. Clients read `integrations.v_my_connections`, which cannot project
-- a token column.
-- =============================================================================================

-- `anon` needs schema usage only to read the public provider CATALOGUE (§2) — the token store in
-- §3 has no grant to any client role at all.
GRANT USAGE ON SCHEMA integrations TO anon,
authenticated;

GRANT USAGE ON SCHEMA integrations TO service_role;


-- --- from 20260724110000_analytics_event_substrate.sql ---

GRANT USAGE ON SCHEMA analytics TO authenticated;


-- --- the move off fixtures (2026-09-22): discovery reads the database ---
--
-- `catalogue` shipped with no privileges at all. Usage for all three roles: a signed-out visitor
-- browses published listings exactly as a signed-in one does, and every row-level decision is made
-- by the policies in 00002020 — usage on the schema grants nothing by itself.
GRANT USAGE ON SCHEMA catalogue TO anon, authenticated, service_role;

-- `editorial` and `community` (Decision #274), granted the way `catalogue` is: usage for all three
-- roles, because the help centre, the changelog, Projective's articles and the public feedback board
-- are read by signed-out visitors as often as by members. Usage grants nothing by itself — and
-- nothing broad follows it: there is no schema-wide table grant to either client role. Every table a
-- client role reaches is named in 00002520 with the narrowest verbs it needs, under its surface's
-- region, has RLS on (00002001) and is filtered by 00002021; every function is revoked from the
-- client roles by default in 00002510 and granted back by name.
GRANT USAGE ON SCHEMA editorial TO anon, authenticated, service_role;

GRANT USAGE ON SCHEMA community TO anon, authenticated, service_role;

-- `finance` is exposed to PostgREST under RLS (Decision #68(a), lifted 2026-09-23 with the product
-- owner's approval). Usage grants nothing by itself — and nothing broad follows it: every table a
-- client role reaches is named in 00002520 with the narrowest privilege it needs, has RLS on
-- (00002001) and is filtered by the policies in 00002013; the tables with no grant (promo codes,
-- idempotency keys, ratings, the reconciliation view) stay reachable only through SECURITY DEFINER
-- functions and the service role. The functions matter as much as the tables: Postgres grants
-- EXECUTE to PUBLIC by default, and with usage granted the ledger primitives would be callable over
-- the API — 00002510 revokes them before anything can reach them. `anon` reads one table, the FX floor.
GRANT USAGE ON SCHEMA finance TO anon, authenticated, service_role;

-- Guests read PUBLIC projects. Nine `FOR SELECT TO public` policies in 00002011 were written for
-- exactly this visitor (`status = 'active' AND visibility = 'public'`) and were unreachable, because
-- `anon` had no usage on the schema (Decision #85(e)). Usage alone still grants nothing — the
-- table-level SELECTs in 00002520 name the handful of tables a public project page reads, and no
-- write privilege reaches `anon` here.
GRANT USAGE ON SCHEMA projects TO anon;

-- TRUNCATE is not row-level, so RLS does not bound it (Decision #83). `marketplace` is `GRANT ALL` to
-- both client roles, which included TRUNCATE; exposing it to PostgREST is what makes that worth
-- closing. PostgREST never issues TRUNCATE, so this is defence in depth. `reviews` grants clients
-- SELECT alone since Decision #487; its revokes stay so a table added there never acquires TRUNCATE.
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA marketplace FROM anon, authenticated;

REVOKE TRUNCATE ON ALL TABLES IN SCHEMA reviews FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA marketplace REVOKE TRUNCATE ON TABLES FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA reviews REVOKE TRUNCATE ON TABLES FROM anon, authenticated;

-- The same for `files` (2026-09-23), the schema the public profile's media pipeline lives in. It is
-- `GRANT ALL` above, so every media row and WebP tier could be emptied by a caller RLS would not let
-- read a single row of it. The service role and the definer functions are unaffected; nothing in the
-- application truncates as a client. (`org` needed the same revoke until IW-H7 took its blanket grant
-- away: 00002520 grants no org table TRUNCATE.)
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA files FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA files REVOKE TRUNCATE ON TABLES FROM anon, authenticated;

-- #region Function EXECUTE — deny by default (SAC1, PRD-C7)
-- Postgres gives EXECUTE on every new function to PUBLIC through the GLOBAL default privileges, and a
-- per-schema `ALTER DEFAULT PRIVILEGES IN SCHEMA x REVOKE … FROM PUBLIC` cannot remove it: per-schema
-- defaults only add to the global ones. So the migration role's global default is revoked here, once,
-- and a function it creates after this line starts with no client grant in any schema. Every function
-- that already exists is closed by the first region of 00002510, on every reset.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Supabase adds its own per-schema default in `public`: EXECUTE for `anon` and `authenticated` on
-- every function postgres creates there. No app schema carries any other client EXECUTE default.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
-- #endregion

-- #region The two-step pending role (PRD-C40)
-- `two_step_pending` (00000001) is the role of a token that still owes its two-step code. The roles
-- that switch to a token's role are made its members, as for `authenticated`: PostgREST's
-- `authenticator` (Storage's `supabase_storage_admin` reaches it through that one) and `postgres`.
-- So a held token is answered as a role with no privilege (42501, "permission denied"), never
-- served. Realtime needs no grant (its reserved `supabase_realtime_admin` may not be given one): it
-- accepts the subscription, but its per-change filter (`realtime.apply_rls`) checks the token's role's
-- column privileges, so an insert or update reaches it as `Error 401: Unauthorized` with no row and a
-- delete with no column. The role is granted nothing else: no schema USAGE, no table, no function.
DO $$
DECLARE
    v_member text;
BEGIN
    FOREACH v_member IN ARRAY ARRAY['authenticator', 'postgres'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_member) THEN
            EXECUTE pg_catalog.format('GRANT two_step_pending TO %I', v_member);
        END IF;
    END LOOP;
END
$$;
-- #endregion
