-- ============================================================================
-- 00001001 functions security context
-- Consolidated verbatim from: 0004_security_tables.sql, 0099_helpers_functions.sql, 20260715120000_access_token_context_hook.sql
-- ============================================================================

-- #region 1. Penalties — the one Standing sum and the aggregates trigger (T&S R5, Decision #629)

-- The Standing penalty term of one subject: its active, unlapsed trust_score penalties. The ONE
-- definition every Standing writer reads (this trigger and org.fn_refresh_delivery_inputs, the sweep):
-- a discovery_rank penalty moves the Explore rank only, never Standing (#629, amending #597 (b)).
-- Internal; its callers are definers.
CREATE OR REPLACE FUNCTION security.fn_standing_penalty(p_subject_type text, p_subject_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.sum(p.severity), 0)
      FROM security.penalties p
     WHERE p.subject_type = p_subject_type
       AND p.subject_id = p_subject_id
       AND p.penalty_type = 'trust_score'
       AND p.status = 'active'
       AND (p.expires_at IS NULL OR p.expires_at > pg_catalog.now());
$$;

-- AFTER INSERT / UPDATE / DELETE on security.penalties (00001800): every write re-sums the subject's
-- caches. The discovery_rank sum goes to search.profiles_index.discovery_penalty, which only the
-- platform's own ranking reads (G15, #340 (i)). The Standing sum goes to a business's
-- system_penalty_score, and to a person's, freelancer's or team's org.entity_standing.penalty_severity,
-- whose Standing is then recomputed (a demotion records 'demoted' there) — only when the subject holds
-- a Standing row and the sum moved. So an issue, a reversal and an expiry all move Standing at once,
-- and no penalty writer sums for itself (T&S R5, #148 (c), #340 T4, #629).
CREATE OR REPLACE FUNCTION security.fn_recalc_penalty_aggregates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_subject_type text;
    v_subject_id uuid;
    v_discovery numeric(6,2);
    v_standing numeric(6,2);
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_subject_type := OLD.subject_type;
        v_subject_id := OLD.subject_id;
    ELSE
        v_subject_type := NEW.subject_type;
        v_subject_id := NEW.subject_id;
    END IF;

    SELECT COALESCE(pg_catalog.sum(p.severity), 0) INTO v_discovery
      FROM security.penalties p
     WHERE p.subject_type = v_subject_type
       AND p.subject_id = v_subject_id
       AND p.penalty_type = 'discovery_rank'
       AND p.status = 'active'
       AND (p.expires_at IS NULL OR p.expires_at > pg_catalog.now());
    v_standing := security.fn_standing_penalty(v_subject_type, v_subject_id);

    UPDATE search.profiles_index pi
       SET discovery_penalty = v_discovery
     WHERE pi.entity_id = v_subject_id
       AND pi.entity_type::text = v_subject_type;

    IF v_subject_type = 'business' THEN
        UPDATE org.business_profiles bp
           SET system_penalty_score = v_standing
         WHERE bp.id = v_subject_id;
    ELSIF v_subject_type IN ('user', 'freelancer', 'team') THEN
        UPDATE org.entity_standing s
           SET penalty_severity = v_standing
         WHERE s.subject_type = v_subject_type::org.standing_subject
           AND s.subject_id = v_subject_id
           AND s.penalty_severity IS DISTINCT FROM v_standing;
        IF FOUND THEN
            PERFORM org.fn_recompute_standing(v_subject_type::org.standing_subject, v_subject_id);
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

-- The daily penalty-expiry job (00005060): flips every active penalty whose expires_at has passed to
-- 'expired', oldest first, at most p_limit a run, SKIP LOCKED so a run never waits on a reversal. The
-- aggregates trigger then re-sums each subject, so the lapse reaches Standing and the discovery cache
-- the same day. Every sum already ignores a lapsed penalty; this makes the record and the caches say
-- so. Returns how many it expired. Service role only (00002510).
CREATE OR REPLACE FUNCTION security.fn_expire_penalties(p_limit integer DEFAULT 5000)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n integer;
BEGIN
    WITH due AS (
        SELECT p.id
          FROM security.penalties p
         WHERE p.status = 'active'
           AND p.expires_at IS NOT NULL
           AND p.expires_at <= pg_catalog.now()
         ORDER BY p.expires_at
         LIMIT GREATEST(1, COALESCE(p_limit, 5000))
         FOR UPDATE SKIP LOCKED
    )
    UPDATE security.penalties p
       SET status = 'expired'
      FROM due
     WHERE p.id = due.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END;
$$;

COMMENT ON FUNCTION security.fn_expire_penalties(integer) IS
'The daily penalty-expiry job: active penalties past expires_at become expired; the aggregates trigger then moves Standing and the discovery cache (T&S R5, #629).';

-- #endregion

-- #region 1b. The operator check

-- Whether the CALLER is a platform operator. A definer, because ops.admin_users is readable by no
-- client role; it answers only about auth.uid(), so it is no oracle. The search_path is pinned
-- (IW-M8): a definer resolving names through the caller's path could be steered to a planted
-- `ops.admin_users`. EXECUTE is granted by name in 00002510, not to PUBLIC.
CREATE OR REPLACE FUNCTION security.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ops.admin_users au
    WHERE au.user_id = auth.uid()
  );
$$;

-- #endregion

-- #region 2. Context switches — the only writers of security.session_context
-- The acting context is ONE of: personal (every slot NULL), a freelancer profile, a business, a team
-- or an enterprise — ck_session_context_one_slot makes a second slot unrepresentable. Every switch
-- UPSERTS: a user with no row yet (nothing seeded one) used to UPDATE zero rows, return success and
-- stay exactly where they were. The table carries a SELECT-only client policy, so these definers are
-- the only way a context changes, and each re-checks the membership it claims — the access-token hook
-- then re-checks it again at every mint (00001700), so a context outlives nobody's seat.
CREATE OR REPLACE FUNCTION security.fn_set_session_context(
  p_type public.profile_type,
  p_profile uuid,
  p_team uuid,
  p_enterprise uuid,
  p_audit_entity uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO security.session_context (
    user_id, active_profile_type, active_profile_id, active_team_id, active_enterprise_id, updated_at
  ) VALUES (auth.uid(), p_type, p_profile, p_team, p_enterprise, now())
  ON CONFLICT (user_id) DO UPDATE SET
    active_profile_type = EXCLUDED.active_profile_type,
    active_profile_id = EXCLUDED.active_profile_id,
    active_team_id = EXCLUDED.active_team_id,
    active_enterprise_id = EXCLUDED.active_enterprise_id,
    updated_at = now();

  INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, actor_profile_id, actor_team_id)
  VALUES (auth.uid(), 'session.switch_context', 'security.session_context', p_audit_entity, p_profile, p_team);
END;
$$;

-- A freelancer profile (the caller's own, live) or a business the caller is an active member of. A
-- freelancer profile given up (00001060: `is_freelancer` off for its 90-day window) is not live; the
-- access-token hook (00001700) asks the same question at every mint.
CREATE OR REPLACE FUNCTION security.switch_session_context(
  p_type public.profile_type,
  p_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
  END IF;
  IF p_type = 'freelancer' THEN
    IF NOT EXISTS (
      SELECT 1 FROM org.freelancer_profiles f
      JOIN org.users_public u ON u.user_id = f.user_id
      WHERE f.user_id = auth.uid() AND f.user_id = p_id AND u.is_freelancer
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'context: you do not have a freelancer profile';
    END IF;
  ELSIF p_type = 'business' THEN
    IF NOT EXISTS (
      SELECT 1 FROM org.business_members m
      JOIN org.business_profiles b ON b.id = m.business_id
      WHERE m.business_id = p_id AND m.user_id = auth.uid() AND m.status = 'active' AND b.status <> 'archived'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'context: you are not an active member of this business';
    END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'context: choose a freelancer profile or a business';
  END IF;
  PERFORM security.fn_set_session_context(p_type, p_id, NULL, NULL, p_id);
END;
$$;

-- A team the caller is an active member of. The hook always read `active_team_id`; nothing wrote it.
CREATE OR REPLACE FUNCTION security.switch_team_context(p_team_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM org.team_members m
    JOIN org.teams t ON t.id = m.team_id
    WHERE m.team_id = p_team_id AND m.user_id = auth.uid() AND m.status = 'active' AND t.status <> 'archived'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'context: you are not an active member of this team';
  END IF;
  PERFORM security.fn_set_session_context(NULL, NULL, p_team_id, NULL, p_team_id);
END;
$$;

-- An enterprise the caller owns or is an active member of (buyer-only, Decisions #9/#10), and that is
-- not archived (IW-L1) — the rule the team and business switches already apply to their entity, and
-- the list ContextBackendService.enterprises offers. The access-token hook re-checks it at every mint.
CREATE OR REPLACE FUNCTION security.switch_enterprise_context(p_enterprise_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM org.enterprises o
       WHERE o.id = p_enterprise_id AND o.status <> 'archived'
         AND (o.owner_user_id = auth.uid()
              OR EXISTS (SELECT 1 FROM org.enterprise_members m
                         WHERE m.enterprise_id = o.id AND m.user_id = auth.uid() AND m.status = 'active'))
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'context: you are not an active member of this enterprise';
  END IF;
  PERFORM security.fn_set_session_context(NULL, NULL, NULL, p_enterprise_id, p_enterprise_id);
END;
$$;

-- Back to personal, for anybody — including a client with no freelancer profile, who previously had
-- no way home once they had switched into a business.
CREATE OR REPLACE FUNCTION security.clear_session_context()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
  END IF;
  PERFORM security.fn_set_session_context(NULL, NULL, NULL, NULL, auth.uid());
END;
$$;

-- #endregion

-- #region 3. current_context() also exposes the active enterprise (additive)
-- Extend the RLS helper (migration 0099) to surface the new claim alongside the existing three.
CREATE OR REPLACE FUNCTION security.current_context()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'user_id', auth.uid(),
    'active_profile_type',    auth.jwt()->>'active_profile_type',
    'active_profile_id',      auth.jwt()->>'active_profile_id',
    'active_team_id',         auth.jwt()->>'active_team_id',
    'active_enterprise_id', auth.jwt()->>'active_enterprise_id'
  );
$$;

-- #region 4. Route slugs — the minter and the immutability guard
--
-- Every public route on this platform addresses a row by an opaque, prefixed, immutable slug
-- (`prj-pkksys2xhd`, `stg-w4n8zqe6mt`). The format, and the reasoning behind each of its choices, is
-- stated once in `packages/types/slugs/slug.ts`; this is its Postgres twin. `slug.contract.test.ts`
-- reads THIS FILE and asserts the alphabet and the body length below are character-identical to the
-- TypeScript constants, because two implementations of one format is precisely the drift that stays
-- invisible until a row is minted through the wrong path and cannot be addressed.
--
-- They live in `security` rather than beside any one table because three schemas mint slugs
-- (`projects`, `marketplace`) and a copy per schema is a copy per schema to keep in step. EXECUTE is
-- revoked below, and `security` IS exposed to PostgREST, so an un-revoked function here is an RPC
-- anybody can call.
--
-- A TRIGGER DOES NOT RUN AS THE TABLE OWNER. Postgres checks EXECUTE on the trigger FUNCTION once, at
-- `CREATE TRIGGER` time, against the trigger's creator — but the body still executes as the INVOKING
-- role, so a call it makes to another function is privilege-checked at runtime against THAT role.
-- This file previously said otherwise, and the guard below was `SECURITY INVOKER` as a result: every
-- INSERT into a slugged table by `authenticated` OR `service_role` failed with
-- `permission denied for function mint_slug`, raised from inside a guard the caller never named.
-- The guard is `SECURITY DEFINER` for exactly that reason — see the note above it.

-- Mint one slug: `p_prefix`, a hyphen, and 10 symbols drawn uniformly from the 32-symbol alphabet.
--
-- `% 32` is uniform because 256 is a whole multiple of 32 — which is why the alphabet excludes exactly
-- four characters (`0`, `1`, `i`, `l`) and lands on 32 rather than 31. One member of each confusable
-- group is dropped, not the whole group: `o` is unambiguous precisely because `0` is gone. Dropping it
-- too would leave 31 symbols, which needs rejection sampling — and the modulo written without it is
-- silently biased toward the first symbols. A biased address still routes, so nothing would ever have
-- reported it.
--
-- VOLATILE, and it matters: `gen_random_bytes` is not stable, and a mislabelled IMMUTABLE/STABLE here
-- would let the planner evaluate this once and hand the same slug to every row of a multi-row insert.
CREATE OR REPLACE FUNCTION security.mint_slug(p_prefix text)
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
    SELECT p_prefix || '-' || string_agg(
        substr(
            '23456789abcdefghjkmnopqrstuvwxyz',
            (pg_catalog.get_byte(extensions.gen_random_bytes(1), 0) % 32) + 1,
            1
        ),
        ''
    )
    FROM pg_catalog.generate_series(1, 10);
$$;

COMMENT ON FUNCTION security.mint_slug(text) IS
'Mints one opaque route slug: the given prefix, a hyphen, and 10 symbols drawn uniformly from the 32-character confusable-free alphabet (50 bits). The Postgres twin of mintSlug() in @projective/types/slugs; the two alphabets are cross-checked by slug.contract.test.ts.';

-- Fill a slug that no insert supplied, and refuse one an update tries to move. `TG_ARGV[0]` is the
-- prefix, so one function serves every slugged table rather than four near-copies.
--
-- The INSERT half is why the columns can be NOT NULL with no DEFAULT: a BEFORE ROW trigger runs before
-- constraints are checked, so filling NULL here satisfies NOT NULL (verified by execution, not
-- assumed). A DEFAULT could not do this job — a DEFAULT expression may not contain a subquery, so
-- generating 10 symbols inline would mean four copies of a ten-line expression with four chances to
-- diverge, and column defaults are laid down in category 0, before any function exists to call.
--
-- The UPDATE half is the immutability guarantee, and it RAISES rather than silently pinning the old
-- value. An ordinary `UPDATE ... SET title = ...` never mentions the slug, so `NEW.slug` already
-- equals `OLD.slug` and nothing fires; the only way to reach the exception is to genuinely try to move
-- an address, which is a bug worth hearing about rather than absorbing. Silently reverting it would
-- let the caller believe the write landed.
--
-- SECURITY DEFINER, and it is load-bearing rather than defensive. A trigger function runs as the
-- INVOKING role, so as `authenticated` this called `security.mint_slug` — which is deliberately
-- revoked from PUBLIC — and every insert into a slugged table died on a function the caller never
-- named. Running as the owner breaks that cycle without handing any client role EXECUTE, which is
-- what keeps `mint_slug` off PostgREST: granting it instead would make `POST /rpc/mint_slug`
-- callable by anyone signed in, and by `anon` too, which is the surface the REVOKE below removes.
--
-- Definer is safe here because the body is closed. It touches no table, runs no dynamic SQL, and
-- takes exactly two inputs: `TG_ARGV[0]`, fixed at `CREATE TRIGGER` time and therefore settable only
-- by someone who already owns the table, and `NEW.slug`, which is compared and — when NULL —
-- overwritten. There is no value a caller can supply that reaches the owner's privileges.
CREATE OR REPLACE FUNCTION security.fn_slug_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.slug IS NULL THEN
            NEW.slug := security.mint_slug(TG_ARGV[0]);
        END IF;
    ELSIF NEW.slug IS DISTINCT FROM OLD.slug THEN
        RAISE EXCEPTION
            'A % slug is permanent and cannot be changed (% -> %).', TG_ARGV[0], OLD.slug, NEW.slug
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION security.fn_slug_guard() IS
'BEFORE INSERT OR UPDATE trigger for any table with a slug column. On insert, mints one when none was supplied (running before NOT NULL is checked); on update, refuses any change to an existing slug, which is what makes a slug a permanent address rather than a convention.';

-- fn_slug_guard's contract on a column named `ref` (comms.dm_threads, Decision #339 ruling N1), with
-- one difference: the insert ALWAYS mints and discards any supplied value, so no caller can choose a
-- conversation's address. A second small function rather than a column-name argument to the shared
-- guard, whose closed body is what makes it safe as a definer: a dynamic column would let whoever
-- writes the CREATE TRIGGER aim it at any column. Definer for the reason stated above.
CREATE OR REPLACE FUNCTION security.fn_ref_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.ref := security.mint_slug(TG_ARGV[0]);
    ELSIF NEW.ref IS DISTINCT FROM OLD.ref THEN
        RAISE EXCEPTION
            'A % ref is permanent and cannot be changed (% -> %).', TG_ARGV[0], OLD.ref, NEW.ref
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION security.fn_ref_guard() IS
'BEFORE INSERT OR UPDATE trigger for a table addressed by a ref column (comms.dm_threads). On insert, always mints one with the prefix in TG_ARGV[0], replacing any supplied value; on update, refuses any change (23514).';

-- None of these is callable over PostgREST. `security` is an exposed schema and CREATE FUNCTION grants
-- EXECUTE to PUBLIC by default, so without this a signed-out caller could mint slugs at will —
-- harmless in itself, but surface with no purpose.
--
-- These REVOKEs hold for every client role BECAUSE the guard above is `SECURITY DEFINER`: the only
-- caller that needs `mint_slug` reaches it as the owner. Do not answer a
-- `permission denied for function mint_slug` by granting EXECUTE here — that re-opens the RPC this
-- removes. The cause is a slug caller running as the invoker; make that caller a definer instead.
REVOKE ALL ON FUNCTION security.mint_slug(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION security.fn_slug_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION security.fn_ref_guard() FROM PUBLIC;

-- #endregion

-- #region Derived-column guard
-- A rating, a review count, a view or order counter is DERIVED: a definer trigger or function
-- computes it from rows the owner does not control (`reviews.recalculate_entity_rating` for the
-- ratings). The owner's own-row UPDATE policy still reaches those columns, so without this a seller
-- could PATCH their listing to `rating_average = 5, rating_count = 900` through the API and every
-- card, ranking and search score would repeat it.
--
-- The guard refuses a CLIENT write to any column named in the trigger's arguments. "Client" is the
-- role executing the statement: PostgREST runs a request as `anon` or `authenticated`, while a
-- `SECURITY DEFINER` function runs its statements as its owner and the service role as
-- `service_role` — so the rating trigger, the seed and server-side jobs pass untouched, and nothing
-- that legitimately maintains these columns needs to know the guard exists. This is why the function
-- is deliberately NOT `SECURITY DEFINER`: as a definer it would read its own owner as the caller
-- and wave every client write through.
--
-- UPDATE: the column may not change. INSERT: the column may only start EMPTY — zero for a counter,
-- an average or a balance, false for a flag, null for a server-stamped time — because a new row
-- claiming 900 reviews, a pot holding £10,000 or an item "purchased" yesterday is the same forgery
-- arriving by the other door. A write that restates the current value (PostgREST PATCHing a whole
-- row back) passes, because nothing moved.
--
-- Raises `42501` (insufficient_privilege): the write is refused for who is making it, not for what
-- it contains.
CREATE OR REPLACE FUNCTION security.fn_guard_derived_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_col text;
    v_new jsonb;
    v_old jsonb;
BEGIN
    -- A client's write, or a seller's through a service-role door (its marker, T&S SN4).
    IF current_user NOT IN ('anon', 'authenticated')
       AND COALESCE(pg_catalog.current_setting('projective.client_write', true), '') <> 'on' THEN
        RETURN NEW;
    END IF;

    v_new := to_jsonb(NEW);
    v_old := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END;

    FOREACH v_col IN ARRAY TG_ARGV LOOP
        IF TG_OP = 'UPDATE' THEN
            IF v_new -> v_col IS DISTINCT FROM v_old -> v_col THEN
                RAISE EXCEPTION '%.% is derived and cannot be written directly', TG_TABLE_NAME, v_col
                    USING ERRCODE = '42501';
            END IF;
        -- On INSERT a derived column must start EMPTY: null, zero or false. Judged by the JSON type
        -- rather than by casting, so a derived timestamp (`purchased_at`) is refused with this message
        -- instead of failing a numeric cast.
        ELSIF jsonb_typeof(v_new -> v_col) = 'number' THEN
            IF (v_new ->> v_col)::numeric <> 0 THEN
                RAISE EXCEPTION '%.% is derived and must start at zero', TG_TABLE_NAME, v_col
                    USING ERRCODE = '42501';
            END IF;
        ELSIF jsonb_typeof(v_new -> v_col) = 'boolean' THEN
            IF (v_new ->> v_col)::boolean THEN
                RAISE EXCEPTION '%.% is derived and must start false', TG_TABLE_NAME, v_col
                    USING ERRCODE = '42501';
            END IF;
        ELSIF COALESCE(jsonb_typeof(v_new -> v_col), 'null') <> 'null' THEN
            RAISE EXCEPTION '%.% is derived and must start empty', TG_TABLE_NAME, v_col
                USING ERRCODE = '42501';
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION security.fn_guard_derived_columns() IS
'BEFORE INSERT OR UPDATE trigger: refuses an anon/authenticated write to the derived columns named in its arguments (ratings, counts, balances, server-stamped times). An INSERT may only start them empty — null, zero or false; an UPDATE may not change them. Definer functions, the service role and the seed pass.';

REVOKE ALL ON FUNCTION security.fn_guard_derived_columns() FROM PUBLIC;

-- The same idea for IDENTITY columns: who a row is between, and what it is about. A policy's
-- `WITH CHECK` sees only the post-image, so "either party may update this" cannot also say "but not
-- the parties themselves" — a host could rewrite `requester_user_id` and drop a request into a
-- stranger's inbox as though they had sent it. This refuses a client UPDATE that changes any named
-- column, of any type; inserts are the policy's job and pass untouched.
CREATE OR REPLACE FUNCTION security.fn_guard_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_col text;
    v_new jsonb;
    v_old jsonb;
BEGIN
    IF TG_OP <> 'UPDATE' OR (current_user NOT IN ('anon', 'authenticated')
       AND COALESCE(pg_catalog.current_setting('projective.client_write', true), '') <> 'on') THEN
        RETURN NEW;
    END IF;

    v_new := to_jsonb(NEW);
    v_old := to_jsonb(OLD);
    FOREACH v_col IN ARRAY TG_ARGV LOOP
        IF v_new -> v_col IS DISTINCT FROM v_old -> v_col THEN
            RAISE EXCEPTION '%.% cannot be changed once written', TG_TABLE_NAME, v_col
                USING ERRCODE = '42501';
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION security.fn_guard_immutable_columns() IS
'BEFORE UPDATE trigger: refuses an anon/authenticated UPDATE that changes any column named in its arguments (the parties and subject of a row). Definer functions and the service role pass.';

REVOKE ALL ON FUNCTION security.fn_guard_immutable_columns() FROM PUBLIC;
-- #endregion

-- #region 5. Two-step reset — a lost authenticator (Decision #612 (A))
-- A person who lost their authenticator cannot reach aal2, and ruling I3 makes aal2 mandatory for
-- withdrawals, payout-account changes, ownership transfer, co-owner grants, erasure and a sign-in
-- change. GoTrue keeps no recovery codes, so an operator removes the factors after re-verifying the
-- person. Three doors, all writing only security.audit_logs (ids and the method, never an address):
--
--   security.record_mfa_reset_request  SERVICE ROLE ONLY. The app records a request after it has
--                                      checked the person's password (GoTrue's grant) and a code
--                                      mailed to the sign-in address; a session calling the database
--                                      directly could prove neither, so it cannot open one.
--   security.list_mfa_reset_requests   operators: every open request, and the method its reset needs.
--   security.record_mfa_reset          operators: records the reset BEFORE the service removes the
--                                      factors with GoTrue's admin API, so a failure there leaves the
--                                      record (and the hold MFA3 builds on it) rather than a silent
--                                      reset. `user.mfa_reset` is what `mfa_reset_hold_hours` reads.
--
-- The method follows the person, not the operator's choice: `payout_kyc` when they hold a VERIFIED
-- personal payout account (the operator checks them against its KYC), `sign_in_address` otherwise
-- (the request already carries both proofs).

-- The re-verification a reset of p_user must use. Internal.
CREATE OR REPLACE FUNCTION security.fn_mfa_reset_method(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM finance.payout_accounts pa
             WHERE pa.owner_type IN ('user', 'freelancer')
               AND pa.owner_id = p_user
               AND pa.status = 'verified'
        ) THEN 'payout_kyc'
        ELSE 'sign_in_address'
    END;
$$;

COMMENT ON FUNCTION security.fn_mfa_reset_method(uuid) IS
'The re-verification a two-step reset of the person must use (Decision #612 (A)): payout_kyc with a verified personal payout account, else sign_in_address. Internal.';

-- When p_user's open reset request was made: their newest user.mfa_reset_requested row with no
-- user.mfa_reset after it, or NULL. Internal.
CREATE OR REPLACE FUNCTION security.fn_open_mfa_reset_request(p_user uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT req.created_at
      FROM (
        SELECT MAX(a.created_at) AS created_at
          FROM security.audit_logs a
         WHERE a.user_id = p_user AND a.action = 'user.mfa_reset_requested'
      ) req
     WHERE req.created_at IS NOT NULL
       AND NOT EXISTS (
        SELECT 1 FROM security.audit_logs r
         WHERE r.user_id = p_user AND r.action = 'user.mfa_reset' AND r.created_at >= req.created_at
       );
$$;

COMMENT ON FUNCTION security.fn_open_mfa_reset_request(uuid) IS
'When the person''s open two-step reset request was made (the newest user.mfa_reset_requested with no user.mfa_reset after it), or NULL. Internal.';

-- Record a reset request the APP has proven (Decision #612 (A)). Service role only: p_user is the
-- verified session's subject the service passes, never request input. One open request at a time:
-- a repeat while one is open records nothing. p_proofs names what the app checked.
CREATE OR REPLACE FUNCTION security.record_mfa_reset_request(p_user uuid, p_proofs text[])
RETURNS timestamptz
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_open timestamptz;
BEGIN
    IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user) THEN
        RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF p_proofs IS NULL OR NOT (p_proofs @> ARRAY['password', 'sign_in_address']::text[]) THEN
        RAISE EXCEPTION 'proofs_missing' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mfa-reset:' || p_user::text));
    v_open := security.fn_open_mfa_reset_request(p_user);
    IF v_open IS NOT NULL THEN
        RETURN v_open;
    END IF;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (p_user, 'user.mfa_reset_requested', 'auth.users', p_user,
            pg_catalog.jsonb_build_object('proofs', pg_catalog.to_jsonb(p_proofs)))
    RETURNING created_at INTO v_open;
    RETURN v_open;
END;
$$;

COMMENT ON FUNCTION security.record_mfa_reset_request(uuid, text[]) IS
'Service role only (Decision #612 (A)): records one open two-step reset request after the app checked the person''s password and a code mailed to their sign-in address (p_proofs must name both); a repeat while one is open returns the open one.';

-- Every open reset request, for the operator console. Refuses anyone but a platform operator.
CREATE OR REPLACE FUNCTION security.list_mfa_reset_requests()
RETURNS TABLE (
    user_id uuid,
    handle text,
    display_name text,
    requested_at timestamptz,
    proofs jsonb,
    method text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT security.is_admin() THEN
        RAISE EXCEPTION 'not_operator' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT req.user_id,
           up.username,
           NULLIF(pg_catalog.btrim(COALESCE(up.first_name, '') || ' ' || COALESCE(up.last_name, '')), ''),
           req.created_at,
           COALESCE(req.metadata -> 'proofs', '[]'::jsonb),
           security.fn_mfa_reset_method(req.user_id)
      FROM (
        SELECT DISTINCT ON (a.user_id) a.user_id, a.created_at, a.metadata
          FROM security.audit_logs a
         WHERE a.action = 'user.mfa_reset_requested'
         ORDER BY a.user_id, a.created_at DESC
      ) req
      LEFT JOIN org.users_public up ON up.user_id = req.user_id
     WHERE security.fn_open_mfa_reset_request(req.user_id) IS NOT NULL
     ORDER BY req.created_at;
END;
$$;

COMMENT ON FUNCTION security.list_mfa_reset_requests() IS
'Operators only (security.is_admin(), else 42501 not_operator): every open two-step reset request (Decision #612 (A)) with the person''s handle and name, the proofs it carried and the re-verification its reset needs.';

-- Record a reset an operator is about to make. Refuses: a non-operator (42501 not_operator), a person
-- with no open request (P0001 no_open_request), and a method other than the person's
-- (P0001 method_mismatch). Writes ONE user.mfa_reset row (finance.fn_safety_hold holds the person's
-- withdrawals for mfa_reset_hold_hours from it, Decision #612 (B)) and the person's required
-- account.mfa_reset notice, which states that wait. Idempotent for an hour: a retry after the service failed
-- to remove the factors finds the reset it already recorded for the newest request and records
-- nothing, so the service can carry on removing. After that hour a reset needs a new request, so a
-- stale click can never remove an authenticator the person added since.
CREATE OR REPLACE FUNCTION security.record_mfa_reset(p_user uuid, p_method text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_operator uuid := auth.uid();
    v_requested timestamptz;
    v_hold integer;
BEGIN
    IF v_operator IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'not_operator' USING ERRCODE = '42501';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mfa-reset:' || p_user::text));
    v_requested := security.fn_open_mfa_reset_request(p_user);
    IF v_requested IS NULL THEN
        IF EXISTS (
            SELECT 1 FROM security.audit_logs r
             WHERE r.user_id = p_user AND r.action = 'user.mfa_reset'
               AND r.created_at > pg_catalog.now() - interval '1 hour'
               AND r.created_at >= (
                SELECT MAX(q.created_at) FROM security.audit_logs q
                 WHERE q.user_id = p_user AND q.action = 'user.mfa_reset_requested'
               )
        ) THEN
            RETURN;
        END IF;
        RAISE EXCEPTION 'no_open_request' USING ERRCODE = 'P0001';
    END IF;
    IF p_method IS DISTINCT FROM security.fn_mfa_reset_method(p_user) THEN
        RAISE EXCEPTION 'method_mismatch' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (p_user, 'user.mfa_reset', 'auth.users', p_user,
            pg_catalog.jsonb_build_object(
                'method', p_method,
                'operator_id', v_operator,
                'requested_at', v_requested
            ));

    -- The same reading finance.fn_safety_hold gives the dial, so the notice states the hold it starts.
    v_hold := finance.fn_aml_dial_int('mfa_reset_hold_hours', 72);
    PERFORM comms.fn_notify(
        p_user, 'account.mfa_reset', 'Two-step verification was reset',
        'Our team turned two-step verification off for your account after checking it was you. '
            || CASE WHEN v_hold > 0
                    THEN 'As a precaution, withdrawals wait ' || v_hold::text || ' hours from now. '
                    ELSE '' END
            || 'Add an authenticator again from Settings. If this wasn''t you, contact support at once.',
        'users', p_user, '{}'::jsonb, v_operator, NULL, NULL, NULL, '/settings/account#two-step'
    );
END;
$$;

COMMENT ON FUNCTION security.record_mfa_reset(uuid, text) IS
'Operators only (Decision #612 (A)): records the two-step reset of a person with an open request, by the re-verification their account needs (method_mismatch otherwise), BEFORE the service removes the factors; a repeat within the hour records nothing; writes one user.mfa_reset audit row (read by the mfa_reset_hold_hours withdrawal hold, MFA3) and the required account.mfa_reset notice.';
-- #endregion

-- #region 5b. Sensitive actions — a live session and a recent code (IDENTITY MFA2, Decision #729)
-- Six actions need more than a signed-in session (ruling I3 (a), (b); #451): a withdrawal, a
-- payout-account change, an ownership transfer, a co-owner grant, an erasure and a change of sign-in
-- address. An access token lives an hour and is verified without the database, so a token whose
-- session was signed out, or whose person was banned, still acts until it expires; and an enrolled
-- person's session stays aal2 for up to 30 days, which proves a code was entered once, not now. The
-- doors ask two things of the caller's own token:
--
--   security.fn_session_is_live   its session_id is still a row of auth.sessions, not past
--                                 not_after, and its person is neither banned nor deleted. The route
--                                 guard asks it too (session-guard.ts, cached briefly), so a revoked
--                                 token keeps the cache's window, not the token's hour.
--   security.fn_assert_step_up    a live session, then a code from an authenticator given within
--                                 step_up_window_minutes (00005001; 10): the newest `amr` entry
--                                 whose method is `totp`, on an aal2 token. A person with no verified
--                                 factor is refused two_step_required, unless the door admits them on
--                                 the password re-check its route makes (erasure and the sign-in
--                                 address change pass p_factorless_ok).
--   security.fn_assert_erasure_reauth  the erasure's: fn_assert_step_up(true), then, for a person
--                                 with no authenticator, a password or Google sign-in from the same
--                                 window (P0001 reauth_required, Decision #743).
--
-- Each raises SQLSTATE PT401 (PostgREST answers HTTP 401) with its MESSAGE led by the reason
-- (session_revoked · two_step_required · step_up_required) and its DETAIL the bare reason, which
-- packages/backend/core/step-up.ts maps to the route's { stepUp } answer. The service role passes
-- (a NULL auth.uid(), or a service-role token acting for a person through security.fn_assume_actor,
-- whose route made the checks): the fn_assert_adult convention, since no person's session is at stake.

-- The step-up window in minutes: step_up_window_minutes, a whole number from 1 to 60; missing or
-- malformed, 10. Internal.
CREATE OR REPLACE FUNCTION security.fn_step_up_window_minutes()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT CASE
                   WHEN jsonb_typeof(p.value) = 'number' AND (p.value #>> '{}') ~ '^([1-9]|[1-5][0-9]|60)$'
                   THEN (p.value #>> '{}')::integer
               END
          FROM security.platform_params p
         WHERE p.key = 'step_up_window_minutes'
    ), 10);
$$;

COMMENT ON FUNCTION security.fn_step_up_window_minutes() IS
'How many minutes a two-step code stays fresh for the six sensitive actions (Decision #729): the step_up_window_minutes dial, a whole number 1–60; 10 when missing or malformed. Internal.';

-- Whether the caller's session still stands. Granted to authenticated: it answers only about the
-- caller's own token, and session-guard.ts asks it under the person's JWT.
CREATE OR REPLACE FUNCTION security.fn_session_is_live()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NULL
        OR COALESCE(auth.jwt() ->> 'role', '') = 'service_role'
        OR EXISTS (
            SELECT 1
              FROM auth.sessions s
              JOIN auth.users u ON u.id = s.user_id
             WHERE s.id = CASE
                              WHEN (auth.jwt() ->> 'session_id')
                                   ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                              THEN (auth.jwt() ->> 'session_id')::uuid
                          END
               AND s.user_id = auth.uid()
               AND (s.not_after IS NULL OR s.not_after > now())
               AND (u.banned_until IS NULL OR u.banned_until <= now())
               AND u.deleted_at IS NULL
        );
$$;

COMMENT ON FUNCTION security.fn_session_is_live() IS
'The caller''s session still stands (IDENTITY MFA2, Decision #729): the token''s session_id is a row of auth.sessions for auth.uid(), not past not_after, and the person is neither banned nor deleted. True for the service role. A token with no session_id is not live. Granted to authenticated (session-guard.ts asks it under the person''s JWT, cached briefly); the doors ask it through security.fn_assert_step_up.';

-- The gate a sensitive door asks before it writes. p_factorless_ok admits a person with no verified
-- authenticator (their route re-checked the password); everyone else needs a fresh code. Internal.
CREATE OR REPLACE FUNCTION security.fn_assert_step_up(p_factorless_ok boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_claims jsonb := COALESCE(auth.jwt(), '{}'::jsonb);
    v_proved double precision;
BEGIN
    IF v_uid IS NULL OR COALESCE(v_claims ->> 'role', '') = 'service_role' THEN
        RETURN;
    END IF;
    IF NOT security.fn_session_is_live() THEN
        RAISE EXCEPTION USING ERRCODE = 'PT401',
            MESSAGE = 'session_revoked: this session was signed out — sign in again',
            DETAIL = 'session_revoked';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = v_uid AND f.status = 'verified') THEN
        IF COALESCE(p_factorless_ok, false) THEN
            RETURN;
        END IF;
        RAISE EXCEPTION USING ERRCODE = 'PT401',
            MESSAGE = 'two_step_required: turn on two-step verification first',
            DETAIL = 'two_step_required';
    END IF;
    SELECT max((e ->> 'timestamp')::double precision) INTO v_proved
      FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(v_claims -> 'amr') = 'array' THEN v_claims -> 'amr' ELSE '[]'::jsonb END
           ) e
     WHERE e ->> 'method' = 'totp'
       AND jsonb_typeof(e -> 'timestamp') = 'number';
    IF COALESCE(v_claims ->> 'aal', '') <> 'aal2'
       OR v_proved IS NULL
       OR v_proved < extract(epoch FROM now()) - security.fn_step_up_window_minutes() * 60 THEN
        RAISE EXCEPTION USING ERRCODE = 'PT401',
            MESSAGE = 'step_up_required: enter a code from your authenticator first',
            DETAIL = 'step_up_required';
    END IF;
END;
$$;

COMMENT ON FUNCTION security.fn_assert_step_up(boolean) IS
'The six sensitive actions'' gate (IDENTITY MFA2, Decision #729): PT401 session_revoked when the caller''s session no longer stands (security.fn_session_is_live); PT401 two_step_required when they have no verified authenticator, unless p_factorless_ok (erasure and the sign-in address change, whose routes re-check the password); PT401 step_up_required unless the token is aal2 with an amr totp entry from the last step_up_window_minutes. DETAIL is the bare reason. The service role passes. Internal: org.transfer_workspace_ownership, org.fn_assert_reserved_change (a reserved right added), org.prepare_sign_in_change, finance.begin_payout and finance.record_payout_account; the erasure doors ask it through security.fn_assert_erasure_reauth.';

-- The erasure's gate (Decision #729 (B), narrowed by Decision #743). security.fn_assert_step_up(true)
-- first: a live session and, for a person with an authenticator, a code from the last
-- step_up_window_minutes. A person without one must have SIGNED IN within that window: the newest
-- `amr` entry whose method is `password` (GoTrue's password grant) or `oauth` (Google: the ID-token
-- grant or the redirect). The erasure route makes that sign-in when the person confirms (their current
-- password, or a Google ID token for their own Google identity, checked by GoTrue) and calls the door
-- with the session the check minted, so the door is the gate: a token of a session that signed in
-- earlier is refused, wherever it is sent from. Raises P0001 reauth_required. The service role passes.
-- Internal.
CREATE OR REPLACE FUNCTION security.fn_assert_erasure_reauth()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_claims jsonb := COALESCE(auth.jwt(), '{}'::jsonb);
    v_signed_in double precision;
BEGIN
    PERFORM security.fn_assert_step_up(true);
    IF v_uid IS NULL OR COALESCE(v_claims ->> 'role', '') = 'service_role' THEN
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = v_uid AND f.status = 'verified') THEN
        RETURN;
    END IF;
    SELECT max((e ->> 'timestamp')::double precision) INTO v_signed_in
      FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(v_claims -> 'amr') = 'array' THEN v_claims -> 'amr' ELSE '[]'::jsonb END
           ) e
     WHERE e ->> 'method' IN ('password', 'oauth')
       AND jsonb_typeof(e -> 'timestamp') = 'number';
    IF v_signed_in IS NULL
       OR v_signed_in < extract(epoch FROM now()) - security.fn_step_up_window_minutes() * 60 THEN
        RAISE EXCEPTION 'reauth_required' USING ERRCODE = 'P0001',
            DETAIL = 'confirm with the current password, or with Google, first';
    END IF;
END;
$$;

COMMENT ON FUNCTION security.fn_assert_erasure_reauth() IS
'The erasure''s gate (Decisions #729 (B), #743): security.fn_assert_step_up(true), then, for a person with no verified authenticator, P0001 reauth_required unless the token''s amr has a password or oauth entry from the last step_up_window_minutes (the session the erasure route minted by checking the current password or a Google ID token). The service role passes. Internal: org.schedule_account_deletion, org.schedule_freelancer_removal (explicit).';
-- #endregion

-- #region 6. Content-report penalties (T&S R4)
-- An actioned report (ops.reports, T&S R1) costs its author Standing (Decisions #148 (d), #340 T4,
-- #625). The size and the lapse are the reviewer's, inside moderation_penalty_max (00005001); left
-- NULL, each takes the reason's moderation_penalty_defaults entry, and only a default may say "never
-- lapses" (days null). The author is penalised as the freelancer they work as, else as a person: a
-- freelancer's Standing row is (freelancer, user_id), the courtesy no-show's and the workload report's
-- rule. The two leakage reasons are pii_violation, every other reason content_report; source_id is
-- the report either way, and uq_penalties_report (00004002) holds one penalty per report.

-- Internal: R3's resolve door calls it, as the owner, after it moves the report to actioned. No role
-- holds EXECUTE (00002510). Returns the penalty, or NULL when the author's account was erased (the
-- report still resolves). Refusals: P0002 (no such report), 55000 (the report is not actioned),
-- 23505 (it already carries a penalty), 22023 'severity: …' / 'days: …' (outside the ceiling, or no
-- default to fall back on).
CREATE OR REPLACE FUNCTION security.fn_issue_content_penalty(
    p_report uuid,
    p_severity numeric DEFAULT NULL,
    p_days integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_report ops.reports%ROWTYPE;
    v_default jsonb;
    v_max jsonb;
    v_max_severity numeric := 50;
    v_max_days integer := 730;
    v_severity numeric;
    v_days integer;
    v_subject text;
    v_id uuid;
BEGIN
    SELECT * INTO v_report FROM ops.reports r WHERE r.id = p_report FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'penalty: no such report';
    END IF;
    IF v_report.status <> 'actioned' THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = pg_catalog.format('penalty: only an actioned report carries a penalty; this one is %s', v_report.status);
    END IF;
    IF EXISTS (SELECT 1 FROM security.penalties p
                WHERE p.source_id = p_report AND p.source_type IN ('content_report', 'pii_violation')) THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'penalty: this report already carries a penalty';
    END IF;
    IF v_report.reported_user_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT pp.value -> v_report.reason INTO v_default
      FROM security.platform_params pp WHERE pp.key = 'moderation_penalty_defaults';
    SELECT pp.value INTO v_max
      FROM security.platform_params pp WHERE pp.key = 'moderation_penalty_max';
    IF pg_catalog.jsonb_typeof(v_max -> 'severity') = 'number' THEN
        v_max_severity := (v_max ->> 'severity')::numeric;
    END IF;
    IF pg_catalog.jsonb_typeof(v_max -> 'days') = 'number' THEN
        v_max_days := (v_max ->> 'days')::numeric::integer;
    END IF;

    IF p_severity IS NOT NULL THEN
        v_severity := p_severity;
    ELSIF pg_catalog.jsonb_typeof(v_default -> 'severity') = 'number' THEN
        v_severity := (v_default ->> 'severity')::numeric;
    ELSE
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = pg_catalog.format('severity: no default is set for %s, so give one', v_report.reason);
    END IF;
    IF v_severity <= 0 OR v_severity > v_max_severity THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = pg_catalog.format('severity: must be above 0 and at most %s', v_max_severity);
    END IF;

    IF p_days IS NOT NULL THEN
        IF p_days < 1 OR p_days > v_max_days THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = pg_catalog.format('days: must be between 1 and %s', v_max_days);
        END IF;
        v_days := p_days;
    ELSIF pg_catalog.jsonb_typeof(v_default -> 'days') = 'number' THEN
        v_days := (v_default ->> 'days')::numeric::integer;
    ELSIF pg_catalog.jsonb_typeof(v_default -> 'days') = 'null' THEN
        v_days := NULL;
    ELSE
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = pg_catalog.format('days: no default is set for %s, so give one', v_report.reason);
    END IF;

    v_subject := CASE
        WHEN EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = v_report.reported_user_id)
            THEN 'freelancer'
        ELSE 'user'
    END;

    INSERT INTO security.penalties (
        subject_type, subject_id, penalty_type, source_type, source_id, severity, reason, issued_by, expires_at
    ) VALUES (
        v_subject, v_report.reported_user_id, 'trust_score',
        CASE WHEN v_report.reason IN ('contact_leakage', 'evasion_fragmentation') THEN 'pii_violation'
             ELSE 'content_report' END,
        p_report, v_severity,
        pg_catalog.format('A reviewer upheld a report: %s', v_report.reason),
        v_report.resolved_by,
        CASE WHEN v_days IS NULL THEN NULL
             ELSE pg_catalog.now() + pg_catalog.make_interval(days => v_days) END
    )
    RETURNING id INTO v_id;
    RETURN v_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'penalty: this report already carries a penalty';
END;
$$;

COMMENT ON FUNCTION security.fn_issue_content_penalty(uuid, numeric, integer) IS
'One trust_score penalty for an actioned ops.reports row, on its author as the freelancer they work as else as a person; size and lapse default per reason and are capped by moderation_penalty_max. Internal: R3''s resolve door (T&S R4, #625).';

-- An operator lifts a penalty that should not stand (any source, not only reports). Granted to
-- authenticated, refused inside to anyone but security.is_admin(). The row stays: status 'reversed'
-- and reversed_at, and one security.audit_logs row names the operator and their note. The AFTER
-- trigger on security.penalties re-sums the subject's aggregates. Refusals: 42501 (not an operator),
-- 22023 'note: …', P0002 (no such penalty), 55000 (not active). Returns {id, status, reversedAt}.
CREATE OR REPLACE FUNCTION security.fn_reverse_penalty(p_penalty uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_note text := pg_catalog.btrim(COALESCE(p_note, ''));
    v_penalty security.penalties%ROWTYPE;
    v_at timestamptz := pg_catalog.now();
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'penalty: only a platform operator can reverse a penalty';
    END IF;
    IF pg_catalog.length(v_note) = 0 OR pg_catalog.length(v_note) > 2000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'note: say why the penalty is reversed, in at most 2000 characters';
    END IF;
    SELECT * INTO v_penalty FROM security.penalties p WHERE p.id = p_penalty FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'penalty: no such penalty';
    END IF;
    IF v_penalty.status <> 'active' THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = pg_catalog.format('penalty: only an active penalty can be reversed; this one is %s', v_penalty.status);
    END IF;

    UPDATE security.penalties p SET status = 'reversed', reversed_at = v_at WHERE p.id = p_penalty;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (auth.uid(), 'penalty.reversed', 'security.penalties', p_penalty,
            pg_catalog.jsonb_build_object(
                'note', v_note,
                'penaltyType', v_penalty.penalty_type,
                'sourceType', v_penalty.source_type,
                'severity', v_penalty.severity));
    RETURN pg_catalog.jsonb_build_object('id', p_penalty, 'status', 'reversed', 'reversedAt', v_at);
END;
$$;

COMMENT ON FUNCTION security.fn_reverse_penalty(uuid, text) IS
'An operator reverses an active penalty with a note: status reversed, reversed_at set, audited; never a DELETE (T&S R4, #625).';

-- #endregion

-- #region Public copy refuses contact and payment details (T&S P2a; Decision #147 §1.B, #622 (A), #634)
-- A stranger reads public copy, and it never unlocks (PRODUCT_SPEC §Messaging 1.B), so the database
-- refuses an offending field outright, before it is stored, rather than masking it: the author wrote
-- it and must see and fix it (ruling T2 (a)). The refusal is SQLSTATE 22023 with the message
-- '<column>: <sentence>', DETAIL the column and HINT 'public_copy', which every write service turns
-- into a 422 on that column's field (`publicCopyRefusal`, packages/backend/core/public-copy.ts).
--
-- The categories are P1d's (#628): comms.fn_pii_categories, one categoriser for the protected phase
-- and for public copy, never a second copy of its patterns or host lists. Free text is held to every
-- category. A structured link (a profile link, an enterprise's website) is held to a host rule
-- instead (#622 (A), refined by #634): https only, never a payment host, a messaging or
-- direct-message link, a booking page or another marketplace; a social profile passes like a
-- portfolio site. None of it reads handover_unlocked_at: the Projective Unlock never reaches here.

-- The plain words a refusal names each category with, in the categoriser's pass order: the nouns of
-- PII_CATEGORY_NOUNS (packages/types/comms/pii.ts), which public-copy.contract.test.ts holds this list to.
-- "phone numbers and email addresses"; NULL for an empty list. Internal.
CREATE OR REPLACE FUNCTION security.fn_public_copy_category_words(p_categories text[])
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_order constant text[] := ARRAY[
        'email', 'payment_link', 'contact_link', 'social_handle', 'handle', 'crypto', 'iban', 'bank_account',
        'card', 'phone'];
    v_words constant text[] := ARRAY[
        'email addresses',
        'payment links',
        'links to messaging apps, social media, booking pages or other marketplaces',
        'social media handles',
        'payment handles',
        'crypto wallet addresses',
        'bank account numbers',
        'sort codes and account numbers',
        'card numbers',
        'phone numbers'];
    v_nouns text[] := '{}';
    v_n integer;
BEGIN
    FOR i IN 1 .. pg_catalog.array_length(v_order, 1) LOOP
        IF v_order[i] = ANY (COALESCE(p_categories, '{}')) THEN
            v_nouns := v_nouns || v_words[i];
        END IF;
    END LOOP;
    v_n := COALESCE(pg_catalog.array_length(v_nouns, 1), 0);
    IF v_n = 0 THEN
        RETURN NULL;
    ELSIF v_n = 1 THEN
        RETURN v_nouns[1];
    END IF;
    RETURN pg_catalog.array_to_string(v_nouns[1 : v_n - 1], ', ') || ' and ' || v_nouns[v_n];
END;
$$;

-- The text a public field shows, read from one stored string: markup tags removed (so a number split
-- by a <strong> run reads whole again) and character references decoded (`&#64;` is an @). A string
-- with no `<` or `&` comes back as written. Internal.
CREATE OR REPLACE FUNCTION security.fn_public_copy_text(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v text := p_text;
    v_ref text[];
    v_code bigint;
BEGIN
    IF v IS NULL OR v !~ '[<&]' THEN
        RETURN v;
    END IF;
    v := pg_catalog.regexp_replace(v, '<[^>]*>', '', 'g');
    FOR v_ref IN SELECT m FROM pg_catalog.regexp_matches(v, '&#([xX][0-9A-Fa-f]{1,6}|[0-9]{1,7});', 'g') AS t (m) LOOP
        v_code := CASE WHEN v_ref[1] ~ '^[xX]'
            THEN ('x' || pg_catalog.lpad(pg_catalog.substr(v_ref[1], 2), 8, '0'))::bit(32)::bigint
            ELSE v_ref[1]::bigint END;
        IF v_code BETWEEN 1 AND 1114111 AND v_code NOT BETWEEN 55296 AND 57343 THEN
            v := pg_catalog.replace(v, '&#' || v_ref[1] || ';', pg_catalog.chr(v_code::integer));
        END IF;
    END LOOP;
    v := pg_catalog.replace(v, '&nbsp;', ' ');
    v := pg_catalog.replace(v, '&commat;', '@');
    v := pg_catalog.replace(v, '&period;', '.');
    v := pg_catalog.replace(v, '&colon;', ':');
    v := pg_catalog.replace(v, '&sol;', '/');
    v := pg_catalog.replace(v, '&plus;', '+');
    v := pg_catalog.replace(v, '&quot;', '"');
    v := pg_catalog.replace(v, '&apos;', '''');
    v := pg_catalog.replace(v, '&lt;', '<');
    v := pg_catalog.replace(v, '&gt;', '>');
    v := pg_catalog.replace(v, '&amp;', '&');
    RETURN v;
END;
$$;

-- Every link address a stored string carries in markup (href, src, action): a link hides its
-- address from the text a reader sees, so each one is categorised on its own. Internal.
CREATE OR REPLACE FUNCTION security.fn_public_copy_links(p_text text)
RETURNS SETOF text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT security.fn_public_copy_text(COALESCE(m[1], m[2], m[3]))
      FROM pg_catalog.regexp_matches(
               p_text,
               '(?:href|src|action)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|''([^'']*)''|([^ \t\r\n>]+))',
               'gi') AS t (m)
     WHERE p_text ~* '(href|src|action)[ \t\r\n]*=';
$$;

-- The strings of one stored value a reader can see: a text column's one string, and every string at
-- any depth of a jsonb or array column, save an identifier: a UUID under a key that names one (`id`,
-- `…Id`, `…_id`, or a list of them, such as a file manifest's `fileId`). A random UUID reads as a
-- phone number about one time in seven, and a reference is never shown as copy. The same UUID under
-- any other key is judged like any text, so the shape cannot carry a number past the floor. Internal.
CREATE OR REPLACE FUNCTION security.fn_public_copy_strings(p_value jsonb)
RETURNS SETOF text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    WITH RECURSIVE walk (k, v) AS (
        SELECT NULL::text, p_value
        UNION ALL
        SELECT c.k, c.v
          FROM walk w
         CROSS JOIN LATERAL (
             SELECT e.key, e.value
               FROM pg_catalog.jsonb_each(
                        CASE WHEN pg_catalog.jsonb_typeof(w.v) = 'object' THEN w.v ELSE '{}'::jsonb END) AS e
             UNION ALL
             SELECT w.k, a.value
               FROM pg_catalog.jsonb_array_elements(
                        CASE WHEN pg_catalog.jsonb_typeof(w.v) = 'array' THEN w.v ELSE '[]'::jsonb END) AS a
         ) AS c (k, v)
    )
    SELECT w.v #>> '{}'
      FROM walk w
     WHERE pg_catalog.jsonb_typeof(w.v) = 'string'
       AND NOT (
           COALESCE(w.k ~ '(^ids?$|Ids?$|_ids?$)', false)
           AND (w.v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       );
$$;

-- The categories any string of one stored value carries (security.fn_public_copy_strings), each read
-- as its shown text and with each of its links, in the categoriser's pass order, each once. Empty when
-- the value is clean. Internal.
CREATE OR REPLACE FUNCTION security.fn_public_copy_categories(p_value jsonb)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_order constant text[] := ARRAY[
        'email', 'payment_link', 'contact_link', 'social_handle', 'handle', 'crypto', 'iban', 'bank_account',
        'card', 'phone'];
    v_found text[] := '{}';
    v_leaf text;
    v_link text;
BEGIN
    IF p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) = 'null' THEN
        RETURN '{}';
    END IF;
    FOR v_leaf IN SELECT s FROM security.fn_public_copy_strings(p_value) AS s LOOP
        CONTINUE WHEN v_leaf = '';
        v_found := v_found || comms.fn_pii_categories(security.fn_public_copy_text(v_leaf));
        FOR v_link IN SELECT security.fn_public_copy_links(v_leaf) LOOP
            v_found := v_found || comms.fn_pii_categories(v_link);
        END LOOP;
    END LOOP;
    RETURN ARRAY(
        SELECT o.c FROM pg_catalog.unnest(v_order) WITH ORDINALITY AS o (c, i)
         WHERE o.c = ANY (v_found) ORDER BY o.i);
END;
$$;

-- Refuse one public field when its value carries any category (22023, '<field>: Public text can't
-- include …', DETAIL the field, HINT 'public_copy'). For a door that writes public copy itself and
-- for the trigger below. Internal.
CREATE OR REPLACE FUNCTION security.fn_assert_public_copy(p_field text, p_value jsonb)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_categories text[] := security.fn_public_copy_categories(p_value);
BEGIN
    IF pg_catalog.cardinality(v_categories) > 0 THEN
        RAISE EXCEPTION '%: Public text can''t include %.', p_field, security.fn_public_copy_category_words(v_categories)
            USING ERRCODE = '22023', DETAIL = p_field, HINT = 'public_copy';
    END IF;
END;
$$;

-- Why one public link is refused, or NULL when it may be shown (#622 (A), #634): an https address
-- only (mailto:, tel:, sms:, http: and every other scheme refused); never a payment host; never a
-- messaging app, a direct-message link, a booking page or another marketplace, which is
-- the categoriser's `contact_link` less the social networks, whose profile passes like a portfolio
-- site (LinkedIn, Instagram, Facebook, X / Twitter, TikTok, Snapchat, Threads; their DM addresses,
-- ig.me, fb.me, m.me and messenger.com, are not profiles and stay refused). Internal.
CREATE OR REPLACE FUNCTION security.fn_public_link_refusal(p_url text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v text := pg_catalog.btrim(COALESCE(p_url, ''));
    v_host text;
    v_categories text[];
BEGIN
    IF v = '' THEN
        RETURN NULL;
    END IF;
    IF v !~* '^https://[^/?# \t\r\n]+' THEN
        RETURN 'A link must be a web address starting with https://.';
    END IF;
    -- The host as a browser reads it: any user name before an @ dropped (`https://me@wa.me` opens
    -- wa.me, while the categoriser reads `me@wa.me` as an email address), then the port and a final dot.
    v_host := pg_catalog.lower(pg_catalog.substring(v, '^[Hh][Tt][Tt][Pp][Ss]://([^/?# \t\r\n]+)'));
    v_host := pg_catalog.regexp_replace(v_host, '^.*@', '');
    v_host := pg_catalog.regexp_replace(v_host, ':[0-9]*$', '');
    v_host := pg_catalog.regexp_replace(v_host, '\.$', '');
    -- The whole address and its bare host, so a host is judged whatever the path around it says.
    v_categories := comms.fn_pii_categories(v) || comms.fn_pii_categories('https://' || v_host || '/');
    IF 'payment_link' = ANY (v_categories) THEN
        RETURN 'A link can''t point to a payment service.';
    END IF;
    IF 'contact_link' = ANY (v_categories)
       AND v_host !~ '(^|\.)(linkedin|instagram|facebook|twitter|tiktok|snapchat)\.[a-z]{2,}(\.[a-z]{2})?$'
       AND v_host !~ '(^|\.)(x\.com|threads\.net)$' THEN
        RETURN 'A link can''t point to a messaging app, a booking page or another marketplace.';
    END IF;
    RETURN NULL;
END;
$$;

-- BEFORE INSERT OR UPDATE OF its columns (00001895): every column named in TG_ARGV is public free
-- text, refused with fn_assert_public_copy when it carries any category. On UPDATE a column is read
-- only when it changed, so a row stored before this rule is not frozen by an unrelated edit, while
-- any new or changed words are held to it, drafts and private briefs included (an invitee reads a
-- brief before any engagement, and a draft is one click from public). SECURITY DEFINER because the
-- categoriser is no client's to execute (00002510).
CREATE OR REPLACE FUNCTION security.tg_refuse_public_pii()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_new jsonb := pg_catalog.to_jsonb(NEW);
    v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN pg_catalog.to_jsonb(OLD) END;
    v_column text;
BEGIN
    FOREACH v_column IN ARRAY TG_ARGV LOOP
        IF NOT v_new ? v_column THEN
            RAISE EXCEPTION 'security.tg_refuse_public_pii: %.% has no column %', TG_TABLE_SCHEMA, TG_TABLE_NAME, v_column;
        END IF;
        CONTINUE WHEN TG_OP = 'UPDATE' AND (v_new -> v_column) IS NOT DISTINCT FROM (v_old -> v_column);
        PERFORM security.fn_assert_public_copy(v_column, v_new -> v_column);
    END LOOP;
    RETURN NEW;
END;
$$;

-- BEFORE INSERT OR UPDATE OF its columns (00001895): every column named in TG_ARGV is a public link,
-- refused (22023, '<field>: <why>', DETAIL the field, HINT 'public_copy') when
-- fn_public_link_refusal says why. Read only when it changed, as above. Internal.
CREATE OR REPLACE FUNCTION security.tg_refuse_public_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_new jsonb := pg_catalog.to_jsonb(NEW);
    v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN pg_catalog.to_jsonb(OLD) END;
    v_column text;
    v_why text;
BEGIN
    FOREACH v_column IN ARRAY TG_ARGV LOOP
        IF NOT v_new ? v_column THEN
            RAISE EXCEPTION 'security.tg_refuse_public_link: %.% has no column %', TG_TABLE_SCHEMA, TG_TABLE_NAME, v_column;
        END IF;
        CONTINUE WHEN TG_OP = 'UPDATE' AND (v_new -> v_column) IS NOT DISTINCT FROM (v_old -> v_column);
        v_why := security.fn_public_link_refusal(v_new ->> v_column);
        IF v_why IS NOT NULL THEN
            RAISE EXCEPTION '%: %', v_column, v_why
                USING ERRCODE = '22023', DETAIL = v_column, HINT = 'public_copy';
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;

-- Why a person's name may not be shown (PRD-D24, Decision #748): `{first_name: sentence}`,
-- `{last_name: sentence}`, both, or `{}` when it may. Each half is judged alone, then the two as every
-- surface shows them, side by side (`concat_ws(' ', first, last)`), so a phone number split across them
-- is still a phone number; that refusal names the half that completes it (the last name, or the
-- first name when only it changed), and counts only what neither half carries alone. `p_first_changed`
-- / `p_last_changed` say which halves a write changes: an unchanged half is not judged, as
-- tg_refuse_public_pii leaves an unchanged column alone, so a name stored before the rule never blocks
-- an edit beside it. The sentence is the floor's own. Internal.
CREATE OR REPLACE FUNCTION security.fn_public_name_refusal(
    p_first_name text,
    p_last_name text,
    p_first_changed boolean DEFAULT true,
    p_last_changed boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_first text := pg_catalog.btrim(COALESCE(p_first_name, ''));
    v_last text := pg_catalog.btrim(COALESCE(p_last_name, ''));
    v_out jsonb := '{}';
    v_categories text[];
    v_alone text[];
BEGIN
    IF p_first_changed THEN
        v_categories := security.fn_public_copy_categories(pg_catalog.to_jsonb(v_first));
        IF pg_catalog.cardinality(v_categories) > 0 THEN
            v_out := v_out || pg_catalog.jsonb_build_object('first_name',
                'Public text can''t include ' || security.fn_public_copy_category_words(v_categories) || '.');
        END IF;
    END IF;
    IF p_last_changed THEN
        v_categories := security.fn_public_copy_categories(pg_catalog.to_jsonb(v_last));
        IF pg_catalog.cardinality(v_categories) > 0 THEN
            v_out := v_out || pg_catalog.jsonb_build_object('last_name',
                'Public text can''t include ' || security.fn_public_copy_category_words(v_categories) || '.');
        END IF;
    END IF;
    IF v_out = '{}'::jsonb AND (p_first_changed OR p_last_changed) AND v_first <> '' AND v_last <> '' THEN
        v_alone := security.fn_public_copy_categories(pg_catalog.to_jsonb(v_first))
                   || security.fn_public_copy_categories(pg_catalog.to_jsonb(v_last));
        v_categories := ARRAY(
            SELECT c FROM pg_catalog.unnest(security.fn_public_copy_categories(
                pg_catalog.to_jsonb(v_first || ' ' || v_last))) AS c
             WHERE c <> ALL (v_alone));
        IF pg_catalog.cardinality(v_categories) > 0 THEN
            v_out := pg_catalog.jsonb_build_object(
                CASE WHEN p_last_changed THEN 'last_name' ELSE 'first_name' END,
                'Public text can''t include ' || security.fn_public_copy_category_words(v_categories) || '.');
        END IF;
    END IF;
    RETURN v_out;
END;
$$;

-- BEFORE INSERT OR UPDATE OF first_name, last_name ON org.users_public (00001895, PRD-D24): a person's
-- name is public copy, refused by fn_public_name_refusal (22023, '<column>: <sentence>', DETAIL the
-- column, HINT 'public_copy'), the first name's refusal first. Sign-up provisioning never meets it:
-- it withholds a refused name before its insert (public.provision_user_profile, Decision #748).
-- SECURITY DEFINER because the categoriser is no client's to execute (00002510). Internal.
CREATE OR REPLACE FUNCTION security.tg_refuse_public_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_refusal jsonb;
    v_column text;
BEGIN
    v_refusal := security.fn_public_name_refusal(
        NEW.first_name,
        NEW.last_name,
        TG_OP = 'INSERT' OR NEW.first_name IS DISTINCT FROM OLD.first_name,
        TG_OP = 'INSERT' OR NEW.last_name IS DISTINCT FROM OLD.last_name);
    IF v_refusal <> '{}'::jsonb THEN
        v_column := CASE WHEN v_refusal ? 'first_name' THEN 'first_name' ELSE 'last_name' END;
        RAISE EXCEPTION '%: %', v_column, v_refusal ->> v_column
            USING ERRCODE = '22023', DETAIL = v_column, HINT = 'public_copy';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region 7. The acting user of a service-role door (T&S SN4; Decisions #621 (C), #650 (A))
-- The public-copy write doors (a profile's headline and bio, listing, product and service copy, a
-- project's brief) are called by their write service as `service_role`, after the service has screened
-- the text, with the person it acts for. Each door makes that person `auth.uid()` for its own body, so
-- every predicate the body already asks (`org.fn_profile_manages`, `org.is_active_team_member`,
-- `projects.can_edit_project_details`, `security.is_admin`, …) answers for them, and hands the previous
-- value back to `fn_release_actor`. The pattern is `finance.settle_card_payment`'s (00001230). Only the
-- service role executes a door (00002510), and no client role executes these three, so a client cannot
-- choose who it acts as. A NULL actor leaves nobody signed in, and the body refuses that in its own
-- words, as it always has.
--
-- A door whose body was INVOKER (the catalogue's create, save and duplicate) passes `p_client`: its
-- body now runs as the door's definer, where the client-only locks and guards
-- (`security.fn_guard_derived_columns`, `fn_guard_immutable_columns`, `catalogue.trg_published_locks`)
-- would stand aside, so they read the `projective.client_write` marker it sets and apply exactly as
-- they did to the seller's own session. They read it inline (`current_setting`), not through a helper:
-- a guard runs as whoever wrote the row.
CREATE OR REPLACE FUNCTION security.fn_assume_actor(p_actor uuid, p_client boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
DECLARE
    v_prior text := pg_catalog.current_setting('request.jwt.claim.sub', true);
BEGIN
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_actor::text, ''), true);
    PERFORM pg_catalog.set_config('projective.client_write', CASE WHEN p_client THEN 'on' ELSE '' END, true);
    RETURN v_prior;
END;
$$;

COMMENT ON FUNCTION security.fn_assume_actor(uuid, boolean) IS
'Makes p_actor auth.uid() for the rest of the transaction (nobody, for a NULL actor) and returns the previous request.jwt.claim.sub, for security.fn_release_actor; p_client marks the write as the actor''s own (the projective.client_write setting the client-only guards read). Called first by every service-role public-copy door (T&S SN4, #621 (C)). Internal: no client role executes it.';

CREATE OR REPLACE FUNCTION security.fn_release_actor(p_prior text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
BEGIN
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_prior, ''), true);
    PERFORM pg_catalog.set_config('projective.client_write', '', true);
END;
$$;

COMMENT ON FUNCTION security.fn_release_actor(text) IS
'Puts back the request.jwt.claim.sub security.fn_assume_actor replaced and clears its client-write marker. Internal: no client role executes it.';
-- #endregion
