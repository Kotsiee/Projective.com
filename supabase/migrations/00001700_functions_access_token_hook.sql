-- ============================================================================
-- 00001700 functions access token hook
-- Consolidated verbatim from: 20260715120000_access_token_context_hook.sql
-- ============================================================================

-- #endregion

-- #region 3b. The two-step hold (PRD-C40, Decision #736)
-- A token of a person with a VERIFIED authenticator that has not given the code (`aal1`: the
-- password or Google alone) leaves the hook with the role `two_step_pending` in place of
-- `authenticated`. The role holds no privilege anywhere (00000001, 00002500), so PostgREST and
-- Storage refuse such a token and Realtime sends it no row, until the code upgrades the session to
-- `aal2`, whose tokens carry `authenticated` again. Only an `authenticated` claim is ever
-- rewritten (an `anon` or service token passes), and a malformed `user_id` is never held and never
-- raises, because the hook's error path calls this too.
CREATE OR REPLACE FUNCTION security.fn_two_step_hold(p_event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
BEGIN
  IF p_event #>> '{claims,role}' IS DISTINCT FROM 'authenticated'
     OR COALESCE(p_event #>> '{claims,aal}', 'aal1') IN ('aal2', 'aal3') THEN
    RETURN p_event;
  END IF;
  IF (p_event ->> 'user_id') ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN
    v_user := (p_event ->> 'user_id')::uuid;
  END IF;
  IF v_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = v_user AND f.status = 'verified'
  ) THEN
    RETURN pg_catalog.jsonb_set(p_event, '{claims,role}', '"two_step_pending"'::jsonb, false);
  END IF;
  RETURN p_event;
END;
$$;

COMMENT ON FUNCTION security.fn_two_step_hold(jsonb) IS
  'PRD-C40 (#736): the access-token hook''s event with claims.role = two_step_pending when an authenticated, non-aal2 token belongs to a person with a verified authenticator; otherwise unchanged. Called only by public.custom_access_token_hook, on both its paths.';
-- #endregion

-- #region 4. The custom access token hook
-- Resolves the acting context from session_context and stamps it into the JWT claims. Runs as the
-- GoTrue admin role (supabase_auth_admin); SECURITY DEFINER so it can read the org/security tables
-- regardless of RLS. `search_path = ''` (all identifiers fully qualified) hardens it against
-- search_path hijacking. It MUST NOT raise — any failure returns the event with no chrome claim
-- added so token issuance (i.e. login) never breaks over a chrome-only claim. The two-step hold
-- (security.fn_two_step_hold, PRD-C40) is not chrome: both paths return the event through it.
CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_claims jsonb;
  v_app_meta jsonb;

  -- Raw session_context state.
  v_profile_type text;
  v_profile_id uuid;
  v_team_id uuid;
  v_enterprise_id uuid;

  -- Profile inputs.
  v_username text;
  v_is_freelancer boolean := false;
  v_is_operator boolean := false;
  -- Whether a Projective profile exists at all.
  --
  -- An OAuth sign-up reaches GoTrue with no username and no dob, so `public.handle_new_user`
  -- deliberately leaves it profile-less until /join calls `public.complete_onboarding` (00001010).
  -- Until then the identity is authenticated and owns nothing: every table that attributes a row to
  -- `org.users_public(user_id)` -- projects, tickets, catalogue listings -- carries a foreign key
  -- that cannot be satisfied, so the write dies deep in Postgres with a constraint name rather than
  -- a sentence anybody can act on.
  --
  -- Stamping the fact into the token is what lets the app route those accounts back to finish
  -- onboarding WITHOUT a database round trip in a middleware that is deliberately network-free. Like
  -- every other claim here it is chrome only: it decides which screen is painted, never what the
  -- caller may do, and the foreign key stays the thing that actually holds.
  v_onboarded boolean := false;
  -- Whether the person is 13–17 today (org.fn_is_minor, Decision #190) — derived from dob at every
  -- mint, so it lifts on the 18th birthday at the next refresh. Chrome only: it lets the app explain a
  -- locked buy/sell control up front; org.fn_assert_adult in each door is what refuses.
  v_restricted boolean := false;
  -- Whether the person must accept the Terms again before using the app (org.fn_needs_reacceptance,
  -- Decision #446): no accepted version, or one older than the newest material version in effect.
  -- Chrome only: the dashboard guard bounces on it to /join?complete=terms.
  v_terms_due boolean := false;

  -- The account's standing facts the sidebar gates on (BUSINESSES_AUDIT BF3), whichever context it
  -- acts in: an active seat in a live (non-archived) team / business, and whether the plan's
  -- `businesses_owned` allowance has room for one more (the figure org.get_workspace_roster meters).
  -- Chrome only: org.create_workspace re-checks the allowance and refuses on its own.
  v_belongs_team boolean := false;
  v_belongs_business boolean := false;
  v_business_limit integer;
  v_business_headroom boolean := true;
  -- Whether the person uses two-step verification: a VERIFIED authenticator in auth.mfa_factors
  -- (Decision #612 (C)). An account fact like the three above. Chrome and routing only: the sign-in
  -- code step reads it to decide whether an aal1 session is asked for a code before anything serves it;
  -- GoTrue's own aal and amr claims, which this function never touches, say what the session proved.
  v_two_step boolean := false;

  -- Presentation preferences (org.user_preferences). Chrome-only: they decide which currency and
  -- locale the viewer's figures are FORMATTED in, never what any ledger row stores or settles at.
  v_display_currency text;
  v_locale text;
  v_date_format text;
  -- The document direction the person chose (org.user_preferences.layout_direction), and the IANA
  -- zone their profile states (org.users_public.timezone). Presentation only, like the three above:
  -- they decide how the page is laid out and which clock a time is drawn in (Decision #341, ruling
  -- E1 Q9), never who may read or write anything.
  v_layout_direction text;
  v_timezone text;
  -- The person's confirmed country (org.user_preferences.country): what a create form pre-selects as
  -- the currency of what they make (ruling M5 (b)). NULL until they confirm one.
  v_country text;

  -- Resolved chrome context.
  v_type text := 'personal';
  v_id uuid;
  v_role text := 'member';
  v_handle text;
  v_ctx_is_freelancer boolean := false;
  v_ctx_is_client boolean := true;
BEGIN
  v_user_id := (event->>'user_id')::uuid;
  v_claims := COALESCE(event->'claims', '{}'::jsonb);
  v_app_meta := COALESCE(v_claims->'app_metadata', '{}'::jsonb);

  -- Profile-level inputs (may be absent for a pre-onboarding / OAuth-landing account).
  SELECT up.username, COALESCE(up.is_freelancer, false), COALESCE(up.is_operator, false),
         NULLIF(TRIM(up.timezone), '')
    INTO v_username, v_is_freelancer, v_is_operator, v_timezone
  FROM org.users_public up
  WHERE up.user_id = v_user_id;

  -- Read IMMEDIATELY, before the next SELECT overwrites it: `FOUND` reports whether the statement
  -- just executed returned a row, and every query below resets it. This is the only honest test --
  -- `v_username IS NOT NULL` would report a profile-less account for anyone whose username column is
  -- somehow blank, and the column is NOT NULL, so the two differ only in the case where the answer
  -- matters.
  v_onboarded := FOUND;
  v_restricted := v_onboarded AND org.fn_is_minor(v_user_id);
  v_terms_due := v_onboarded AND org.fn_needs_reacceptance(v_user_id);

  IF v_onboarded THEN
    v_belongs_team := EXISTS (
      SELECT 1 FROM org.team_members tm JOIN org.teams t ON t.id = tm.team_id
       WHERE tm.user_id = v_user_id AND tm.status = 'active' AND t.status <> 'archived');
    v_belongs_business := EXISTS (
      SELECT 1 FROM org.business_members bm JOIN org.business_profiles b ON b.id = bm.business_id
       WHERE bm.user_id = v_user_id AND bm.status = 'active' AND b.status <> 'archived');
    v_business_limit := finance.fn_effective_limit('user', v_user_id, 'businesses_owned'::finance.entitlement_key);
    v_business_headroom := v_business_limit IS NULL
      OR finance.fn_footprint_usage('user', v_user_id, 'businesses_owned'::finance.entitlement_key) < v_business_limit;
  END IF;
  v_two_step := EXISTS (
    SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = v_user_id AND f.status = 'verified');

  -- Raw active-context state.
  SELECT sc.active_profile_type::text, sc.active_profile_id, sc.active_team_id, sc.active_enterprise_id
    INTO v_profile_type, v_profile_id, v_team_id, v_enterprise_id
  FROM security.session_context sc
  WHERE sc.user_id = v_user_id;

  -- Presentation preferences. A row may not exist yet (the seed trigger runs AFTER INSERT on
  -- org.users_public), so each falls back to the column's default rather than a NULL claim.
  SELECT UPPER(NULLIF(TRIM(pr.preferred_display_currency), '')), NULLIF(TRIM(pr.locale), ''),
         pr.date_format, pr.country, pr.layout_direction::text
    INTO v_display_currency, v_locale, v_date_format, v_country, v_layout_direction
  FROM org.user_preferences pr
  WHERE pr.user_id = v_user_id;

  v_display_currency := COALESCE(v_display_currency, 'GBP');
  v_locale := COALESCE(v_locale, 'en-GB');
  v_layout_direction := COALESCE(v_layout_direction, 'auto');

  -- A stored context is only a PREFERENCE: it is honoured while the membership it names still holds,
  -- and dropped (back to personal, raw claims included) the moment it does not — a member removed
  -- from a team, or a team archived, stops acting as it at the next mint instead of carrying the
  -- claim until they happen to switch. security.current_context() reads these raw claims for RLS.
  -- Each slot asks exactly what its security.switch_* asked when it was written (00001001).
  IF v_enterprise_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM org.enterprises o
        WHERE o.id = v_enterprise_id AND o.status <> 'archived'
          AND (o.owner_user_id = v_user_id
               OR EXISTS (SELECT 1 FROM org.enterprise_members m
                          WHERE m.enterprise_id = o.id AND m.user_id = v_user_id AND m.status = 'active'))) THEN
    v_enterprise_id := NULL;
  END IF;
  IF v_team_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM org.team_members tm JOIN org.teams t ON t.id = tm.team_id
        WHERE tm.team_id = v_team_id AND tm.user_id = v_user_id AND tm.status = 'active' AND t.status <> 'archived') THEN
    v_team_id := NULL;
  END IF;
  IF v_profile_type = 'business' AND NOT EXISTS (
       SELECT 1 FROM org.business_members bm JOIN org.business_profiles b ON b.id = bm.business_id
        WHERE bm.business_id = v_profile_id AND bm.user_id = v_user_id AND bm.status = 'active' AND b.status <> 'archived') THEN
    v_profile_type := NULL;
    v_profile_id := NULL;
  END IF;
  -- The freelancer slot is the caller's own LIVE profile (IW-L2): a profile given up keeps its row
  -- for the 90-day window with `is_freelancer` off, and must not keep riding the raw claim.
  IF v_profile_type = 'freelancer' AND NOT COALESCE(
       v_profile_id = v_user_id AND v_is_freelancer
       AND EXISTS (SELECT 1 FROM org.freelancer_profiles f WHERE f.user_id = v_user_id), false) THEN
    v_profile_type := NULL;
    v_profile_id := NULL;
  END IF;

  -- Resolve the four-context matrix (enterprise > team > business > personal). role collapses to
  -- admin for the owner and admin presets (the member row's derived `role`, org.fn_member_role_sync),
  -- member otherwise — the chrome's coarse answer; capability checks ask org.fn_member_can.
  IF v_enterprise_id IS NOT NULL THEN
    v_type := 'enterprise';
    v_id := v_enterprise_id;
    SELECT o.handle INTO v_handle FROM org.enterprises o WHERE o.id = v_enterprise_id;
    IF EXISTS (SELECT 1 FROM org.enterprises o WHERE o.id = v_enterprise_id AND o.owner_user_id = v_user_id) THEN
      v_role := 'admin';
    ELSE
      SELECT CASE WHEN m.role IN ('owner', 'admin') THEN 'admin' ELSE 'member' END
        INTO v_role
      FROM org.enterprise_members m
      WHERE m.enterprise_id = v_enterprise_id AND m.user_id = v_user_id AND m.status = 'active';
    END IF;
    -- Enterprises are the buyer-only entity (Decision #9/#10).
    v_ctx_is_freelancer := false;
    v_ctx_is_client := true;

  ELSIF v_team_id IS NOT NULL THEN
    v_type := 'team';
    v_id := v_team_id;
    SELECT t.slug INTO v_handle FROM org.teams t WHERE t.id = v_team_id;
    SELECT CASE WHEN tm.role IN ('owner', 'admin') THEN 'admin' ELSE 'member' END
      INTO v_role
    FROM org.team_members tm
    WHERE tm.team_id = v_team_id AND tm.user_id = v_user_id AND tm.status = 'active';
    v_ctx_is_freelancer := v_is_freelancer;
    v_ctx_is_client := v_is_operator OR NOT v_is_freelancer;

  ELSIF v_profile_type = 'business' AND v_profile_id IS NOT NULL THEN
    v_type := 'business';
    v_id := v_profile_id;
    SELECT b.slug INTO v_handle FROM org.business_profiles b WHERE b.id = v_profile_id;
    SELECT CASE WHEN bm.role IN ('owner', 'admin') THEN 'admin' ELSE 'member' END
      INTO v_role
    FROM org.business_members bm
    WHERE bm.business_id = v_profile_id AND bm.user_id = v_user_id AND bm.status = 'active';
    -- A business is buyer-side — "a Client with multiple members" (Decisions #61, #230 (a)) — so the
    -- context is a client's whoever acts in it: a freelancer acting as a business buys, never sells.
    -- The person's own persona is untouched (org.users_public) and returns on the switch back.
    v_ctx_is_freelancer := false;
    v_ctx_is_client := true;

  ELSE
    -- Personal: the individual's own space (freelancer persona, or a client with no entity selected).
    v_type := 'personal';
    v_id := v_user_id;
    v_handle := v_username;
    v_role := 'member';
    v_ctx_is_freelancer := v_is_freelancer;
    v_ctx_is_client := v_is_operator OR NOT v_is_freelancer;
  END IF;

  v_role := COALESCE(v_role, 'member');

  -- 1. Raw top-level claims for security.current_context() / RLS. jsonb_set is strict — a NULL value
  -- would collapse the whole object — so NULL slots are stamped as an explicit JSON `null`.
  v_claims := jsonb_set(v_claims, '{active_profile_type}', COALESCE(to_jsonb(v_profile_type), 'null'::jsonb), true);
  v_claims := jsonb_set(v_claims, '{active_profile_id}', COALESCE(to_jsonb(v_profile_id), 'null'::jsonb), true);
  v_claims := jsonb_set(v_claims, '{active_team_id}', COALESCE(to_jsonb(v_team_id), 'null'::jsonb), true);
  v_claims := jsonb_set(v_claims, '{active_enterprise_id}', COALESCE(to_jsonb(v_enterprise_id), 'null'::jsonb), true);

  -- 2. Resolved chrome context for the web app (@projective/types/auth).
  --
  -- `displayCurrency` + `locale` ride the SAME claim rather than a second one because they are read
  -- at the same moment and by the same consumer: the app decodes this object (unverified) to decide
  -- which currency and locale the first SSR byte formats money in, so shipping them apart would mean
  -- a figure could paint in one currency and correct itself to another after hydration. They grant
  -- nothing — a tampered claim only changes the symbol the tamperer's own browser draws, while every
  -- stored amount keeps its origin currency and every settlement uses the snapshot on its own row.
  --
  -- `layoutDirection` and `timezone` complete the presentation set (Decision #341, ruling E1 Q9), so
  -- the account chrome reads currency, locale, date order, direction and zone from the token rather
  -- than from org.user_preferences on every hydration. A preferences save re-issues the session, which
  -- is all the invalidation they need. Nothing about role, capability, team or vault rights is newly
  -- trusted because of them.
  --
  -- `onboarded` rides it for the same reason and one more: the consumer reads it in a middleware,
  -- and the whole point of putting it here is that resolving it any other way costs a query on every
  -- authenticated request. It is stamped false ONLY when this function positively looked and found
  -- no profile row; the EXCEPTION handler below returns the event unchanged, so a failure omits the
  -- claim entirely rather than asserting an account is un-onboarded. The consumer treats an absent
  -- claim as onboarded, which is what keeps a legacy token — or a hook that errored — from walking a
  -- fully set-up user back through onboarding they already finished.
  v_app_meta := jsonb_set(
    v_app_meta,
    '{active_context}',
    jsonb_build_object(
      'type', v_type,
      'id', v_id,
      'role', v_role,
      'handle', v_handle,
      'isClient', v_ctx_is_client,
      'isFreelancer', v_ctx_is_freelancer,
      -- Operator mode (org.users_public.is_operator): a freelancer acting as a client. Stamped on its
      -- own because `isClient` cannot say why — the Teams persona gate needs the reason (Decision #228).
      'isOperator', v_is_operator,
      'onboarded', v_onboarded,
      'isRestricted', v_restricted,
      'termsDue', v_terms_due,
      -- Account facts, not context facts: the same in every context the person acts in.
      'belongsToTeam', v_belongs_team,
      'belongsToBusiness', v_belongs_business,
      'businessHeadroom', v_business_headroom,
      'twoStep', v_two_step,
      'displayCurrency', v_display_currency,
      'locale', v_locale,
      'dateFormat', v_date_format,
      'country', v_country,
      'layoutDirection', v_layout_direction,
      'timezone', v_timezone
    ),
    true
  );
  v_claims := jsonb_set(v_claims, '{app_metadata}', v_app_meta, true);

  RETURN security.fn_two_step_hold(jsonb_set(event, '{claims}', v_claims, true));
EXCEPTION
  WHEN OTHERS THEN
    -- Never block token issuance on a chrome-claim failure; the app degrades to a guest/personal shell.
    -- The two-step hold is not chrome: a failure here never lifts it (PRD-C40).
    RETURN security.fn_two_step_hold(event);
END;
$$;
