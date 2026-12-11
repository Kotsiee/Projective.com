-- =============================================================================================
-- Probe: the access token's presentation claims (Decision #341, ruling E1 Q9) —
-- public.custom_access_token_hook's `active_context` carries `layoutDirection` and `timezone` beside
-- `displayCurrency`, `locale` and `dateFormat`, so the account chrome reads them from the verified
-- token instead of from org.user_preferences on every hydration. Nothing about role, capability, team
-- or vault rights is added, and the minted token still fits the `sb-access-token` cookie.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/access_token_claims.sql
--
-- Fixture (seeded data, adjusted inside the transaction): P, a person with a preferences row and a
-- stated timezone (seed `marisdelacroix`). On a hook without the two claims, case 1 fails with the
-- keys absent. A clean run prints only PASS (and one NOTICE with the measured cookie size).
-- =============================================================================================

BEGIN;

-- #region Helpers
-- The `active_context` claim the hook mints for p_user right now.
CREATE FUNCTION pg_temp.ctx(p_user uuid) RETURNS jsonb LANGUAGE sql AS $$
    SELECT public.custom_access_token_hook(jsonb_build_object('user_id', p_user, 'claims', '{}'::jsonb))
           #> '{claims,app_metadata,active_context}';
$$;

-- Assert that every key of p_expected appears in p_actual with the same value.
CREATE FUNCTION pg_temp.expect(p_label text, p_actual jsonb, p_expected jsonb) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_actual IS NULL OR NOT (p_actual @> p_expected) THEN
        RAISE EXCEPTION 'PROBE FAIL %: expected % in %', p_label, p_expected, p_actual;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END;
$$;

-- Assert that p_object carries exactly the keys p_keys, no more and no fewer.
CREATE FUNCTION pg_temp.expect_keys(p_label text, p_object jsonb, p_keys text[]) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_actual text[];
BEGIN
    SELECT array_agg(k ORDER BY k) INTO v_actual FROM jsonb_object_keys(p_object) AS k;
    IF v_actual IS DISTINCT FROM (SELECT array_agg(k ORDER BY k) FROM unnest(p_keys) AS k) THEN
        RAISE EXCEPTION 'PROBE FAIL %: keys % are not %', p_label, v_actual, p_keys;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END;
$$;

-- The unpadded base64url length of p_bytes octets.
CREATE FUNCTION pg_temp.b64len(p_bytes integer) RETURNS integer LANGUAGE sql AS $$
    SELECT ceil(p_bytes * 4 / 3.0)::integer;
$$;
-- #endregion

DO $$
DECLARE
    v_p uuid;
    v_zone text;
    v_ctx jsonb;
    v_largest integer := 0;
    v_largest_user text;
    v_payload jsonb;
    v_cookie integer;
    r record;
BEGIN
    -- #region Fixture
    SELECT user_id, timezone INTO STRICT v_p, v_zone FROM org.users_public WHERE username = 'marisdelacroix';
    IF v_zone IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL fixture: the seed states no timezone for marisdelacroix';
    END IF;
    PERFORM 1 FROM org.user_preferences WHERE user_id = v_p;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PROBE FAIL fixture: the seed has no preferences row for marisdelacroix';
    END IF;
    -- #endregion

    -- #region 1. A seeded person: the row's direction and the profile's zone ride the claim
    PERFORM pg_temp.expect(
        '1 seeded person: layoutDirection is the row''s (auto), timezone is the profile''s',
        pg_temp.ctx(v_p),
        jsonb_build_object('layoutDirection', 'auto', 'timezone', v_zone)
    );
    -- #endregion

    -- #region 2. The claim follows the stored values, not a default
    UPDATE org.user_preferences SET layout_direction = 'rtl' WHERE user_id = v_p;
    UPDATE org.users_public SET timezone = 'America/Sao_Paulo' WHERE user_id = v_p;
    PERFORM pg_temp.expect(
        '2 changed row: layoutDirection rtl, timezone America/Sao_Paulo',
        pg_temp.ctx(v_p),
        '{"layoutDirection":"rtl","timezone":"America/Sao_Paulo"}'
    );
    -- #endregion

    -- #region 3. No preferences row and no stated zone: 'auto' and null, never an absent key
    DELETE FROM org.user_preferences WHERE user_id = v_p;
    UPDATE org.users_public SET timezone = NULL WHERE user_id = v_p;
    v_ctx := pg_temp.ctx(v_p);
    PERFORM pg_temp.expect(
        '3 no preferences row: layoutDirection auto, timezone null, the other defaults intact',
        v_ctx,
        '{"layoutDirection":"auto","timezone":null,"displayCurrency":"GBP","locale":"en-GB","dateFormat":null}'
    );
    IF NOT (v_ctx ? 'timezone') THEN
        RAISE EXCEPTION 'PROBE FAIL 3: timezone must be stamped as JSON null, not left out: %', v_ctx;
    END IF;
    -- A blank zone is no zone.
    UPDATE org.users_public SET timezone = '  ' WHERE user_id = v_p;
    PERFORM pg_temp.expect('3b a blank timezone reads null', pg_temp.ctx(v_p), '{"timezone":null}');
    -- #endregion

    -- #region 4. The claim's keys are exactly the documented set: nothing about authority was added
    PERFORM pg_temp.expect_keys(
        '4 active_context keys are the documented set',
        v_ctx,
        ARRAY['type', 'id', 'role', 'handle', 'isClient', 'isFreelancer', 'isOperator', 'onboarded',
              'isRestricted', 'termsDue', 'belongsToTeam', 'belongsToBusiness', 'businessHeadroom',
              'twoStep', 'displayCurrency', 'locale', 'dateFormat', 'country', 'layoutDirection',
              'timezone']
    );
    -- #endregion

    -- #region 5. The minted token still fits the session cookie, for every seeded account
    -- GoTrue signs the hook's claims as the JWT payload. Rebuild a GoTrue-shaped claim set around each
    -- seeded account's stored metadata, widened by a worst-case Google sign-in block (two picture URLs,
    -- the provider ids), run it through the hook, and size the cookie the app sets:
    -- `sb-access-token=` + header.payload.signature. The header is an ES256 one with a key id and the
    -- signature an ES256 one (86 characters), the larger of the two algorithms Supabase signs with.
    -- jsonb's text form puts a space after every `:` and `,`, which GoTrue's compact JSON does not, so
    -- the measure is an over-estimate. Browsers keep a cookie's name and value up to 4096 bytes.
    FOR r IN
        SELECT u.id, up.username, u.email, u.raw_app_meta_data, u.raw_user_meta_data
          FROM auth.users u JOIN org.users_public up ON up.user_id = u.id
    LOOP
        v_payload := public.custom_access_token_hook(jsonb_build_object(
            'user_id', r.id,
            'claims', jsonb_build_object(
                'iss', 'https://abcdefghijklmnopqrst.supabase.co/auth/v1',
                'sub', r.id,
                'aud', 'authenticated',
                'exp', 1900000000,
                'iat', 1899996400,
                'email', r.email,
                'phone', '',
                'app_metadata', COALESCE(r.raw_app_meta_data, '{}'::jsonb)
                    || '{"provider":"google","providers":["email","google"]}'::jsonb,
                'user_metadata', COALESCE(r.raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
                    'avatar_url', 'https://lh3.googleusercontent.com/a/' || repeat('A', 88) || '=s96-c',
                    'picture', 'https://lh3.googleusercontent.com/a/' || repeat('A', 88) || '=s96-c',
                    'email', r.email,
                    'email_verified', true,
                    'phone_verified', false,
                    'full_name', 'Maximiliana Alexandrina Featherstonehaugh-Montgomery',
                    'name', 'Maximiliana Alexandrina Featherstonehaugh-Montgomery',
                    'iss', 'https://accounts.google.com',
                    'provider_id', '123456789012345678901',
                    'sub', '123456789012345678901'),
                'role', 'authenticated',
                'aal', 'aal2',
                'amr', '[{"method":"totp","timestamp":1899996400},{"method":"oauth","timestamp":1899996000}]'::jsonb,
                'session_id', gen_random_uuid(),
                'is_anonymous', false)
        )) -> 'claims';
        v_cookie := octet_length('sb-access-token=')
            + pg_temp.b64len(octet_length('{"alg":"ES256","kid":"00000000-0000-0000-0000-000000000000","typ":"JWT"}'))
            + 1 + pg_temp.b64len(octet_length(v_payload::text))
            + 1 + 86;
        IF v_cookie > v_largest THEN
            v_largest := v_cookie;
            v_largest_user := r.username;
        END IF;
    END LOOP;
    IF v_largest = 0 THEN
        RAISE EXCEPTION 'PROBE FAIL 5: no seeded account was measured';
    END IF;
    RAISE NOTICE 'largest sb-access-token cookie: % bytes (%)', v_largest, v_largest_user;
    IF v_largest > 4096 THEN
        RAISE EXCEPTION 'PROBE FAIL 5: the access token for % needs a % byte cookie, over 4096', v_largest_user, v_largest;
    END IF;
    RAISE NOTICE 'PASS 5 every seeded account''s token fits the sb-access-token cookie';
    -- #endregion
END;
$$;

ROLLBACK;
