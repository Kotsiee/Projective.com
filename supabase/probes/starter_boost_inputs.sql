-- =============================================================================================
-- Probe: whose portfolio counts as verified for the starter boost and its turns (Decision #772):
-- search.fn_starter_boost_inputs. How the boost is scored is packages/backend/services/explore/ranking.test.ts.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/starter_boost_inputs.sql
--
-- What is asserted:
--   1  the seeded dials, and the boost's size in search.search_weights;
--   2  a passed identity check and three public pieces are on the list; every other identity state is not;
--   3  two pieces, a private piece, an archived one, or one with no picture a guest can see, is not enough;
--   4  an empty profile is not on the list, and neither is any team;
--   5  the dials move it: how many pieces, how fast it fades, how long a turn lasts, and whether it asks at all;
--   6  no client role can read it: the list says who has passed an identity check.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …` and aborts the run.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures and helpers (as postgres)
DO $$
DECLARE v_user uuid; v_empty uuid;
BEGIN
    SELECT fp.user_id INTO v_user FROM org.freelancer_profiles fp
     WHERE fp.kyc_status = 'verified' AND (SELECT count(*) FROM org.portfolios pf WHERE pf.user_id = fp.user_id) = 3
     ORDER BY fp.user_id LIMIT 1;
    SELECT fp.user_id INTO v_empty FROM org.freelancer_profiles fp
     WHERE NOT EXISTS (SELECT 1 FROM org.portfolios pf WHERE pf.user_id = fp.user_id)
     ORDER BY (fp.kyc_status = 'verified') DESC, fp.user_id LIMIT 1;
    IF v_user IS NULL OR v_empty IS NULL THEN
        RAISE EXCEPTION 'FAIL 0 fixtures: three pieces %, none % (npm run db:reset)', v_user, v_empty;
    END IF;
    PERFORM set_config('probe.u', v_user::text, true);
    PERFORM set_config('probe.empty', v_empty::text, true);
    PERFORM set_config('probe.piece', (SELECT pf.id FROM org.portfolios pf WHERE pf.user_id = v_user ORDER BY pf.id LIMIT 1)::text, true);
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.' || p_key)::uuid $$;

CREATE FUNCTION pg_temp.eq(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got «%», expected «%»', p_label, p_got, p_want; END IF;
END $$;

CREATE FUNCTION pg_temp.listed(p_key text DEFAULT 'u') RETURNS text LANGUAGE sql AS $$
    SELECT (search.fn_starter_boost_inputs() -> 'verified_ids' ? pg_temp.id(p_key)::text)::text
$$;

CREATE FUNCTION pg_temp.dials() RETURNS text LANGUAGE sql AS $$
    SELECT concat_ws(' ', d ->> 'requires_verified', d ->> 'fade_reviews', d ->> 'turn_hours') FROM search.fn_starter_boost_inputs() d
$$;

SET LOCAL session_replication_role = replica;
-- #endregion

-- #region 1. Seeds
DO $$
BEGIN
    PERFORM pg_temp.eq('1a dials', pg_temp.dials() || ' ' || (SELECT p.value #>> '{}' FROM security.platform_params p WHERE p.key = 'starter_boost_min_pieces'), 'true 5 6 3');
    PERFORM pg_temp.eq('1b size', (SELECT w.weight::float || ' ' || w.is_active FROM search.search_weights w WHERE w.key = 'starter_boost'), '0.75 true');
    RAISE NOTICE 'PASS 1 the boost is 0.75, asks for a verified portfolio of 3 pieces, fades over 5 reviews and is dealt every 6 hours';
END $$;
-- #endregion

-- #region 2. The identity check
SAVEPOINT s;
DO $$
DECLARE k text;
BEGIN
    PERFORM pg_temp.eq('2a verified, three pieces', pg_temp.listed(), 'true');
    FOR k IN SELECT e.enumlabel FROM pg_enum e WHERE e.enumtypid = 'finance.kyc_status'::regtype AND e.enumlabel <> 'verified' LOOP
        UPDATE org.freelancer_profiles SET kyc_status = k::finance.kyc_status WHERE user_id = pg_temp.id('u');
        PERFORM pg_temp.eq('2b ' || k, pg_temp.listed(), 'false');
    END LOOP;
    RAISE NOTICE 'PASS 2 a passed identity check with three pieces is on the list, and no other identity state is';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 3. The pieces
DO $$
BEGIN
    UPDATE org.portfolios SET is_public = false WHERE id = pg_temp.id('piece');
    PERFORM pg_temp.eq('3a one made private', pg_temp.listed(), 'false');
    UPDATE org.portfolios SET is_public = true, archived_at = now() WHERE id = pg_temp.id('piece');
    PERFORM pg_temp.eq('3b one archived', pg_temp.listed(), 'false');
    UPDATE org.portfolios SET archived_at = NULL WHERE id = pg_temp.id('piece');
    PERFORM pg_temp.eq('3c back again', pg_temp.listed(), 'true');
    -- Its pictures taken down, then no picture at all.
    UPDATE files.items SET visibility = 'private' WHERE id IN (
        SELECT m.file_id FROM org.portfolio_media m WHERE m.portfolio_id = pg_temp.id('piece')
        UNION ALL SELECT pf.cover_file_id FROM org.portfolios pf WHERE pf.id = pg_temp.id('piece'));
    PERFORM pg_temp.eq('3d its picture withheld', pg_temp.listed(), 'false');
    DELETE FROM org.portfolio_media WHERE portfolio_id = pg_temp.id('piece');
    UPDATE org.portfolios SET cover_file_id = NULL WHERE id = pg_temp.id('piece');
    PERFORM pg_temp.eq('3e no picture', pg_temp.listed(), 'false');
    DELETE FROM org.portfolios WHERE id = pg_temp.id('piece');
    PERFORM pg_temp.eq('3f two pieces', pg_temp.listed(), 'false');
    RAISE NOTICE 'PASS 3 two pieces, or a third that is private, archived or has no picture a guest can see, is not a verified portfolio';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 4. Empty profiles and teams
DO $$
BEGIN
    UPDATE org.freelancer_profiles SET kyc_status = 'verified' WHERE user_id = pg_temp.id('empty');
    PERFORM pg_temp.eq('4a an identity check alone', pg_temp.listed('empty'), 'false');
    PERFORM pg_temp.eq('4b teams', (SELECT count(*) FROM org.teams t WHERE search.fn_starter_boost_inputs() -> 'verified_ids' ? t.id::text)::text, '0');
    RAISE NOTICE 'PASS 4 an identity check with an empty profile is not on the list, and no team is';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 5. The dials
DO $$
BEGIN
    UPDATE security.platform_params SET value = '4' WHERE key = 'starter_boost_min_pieces';
    PERFORM pg_temp.eq('5a four pieces', pg_temp.listed(), 'false');
    UPDATE security.platform_params SET value = '0' WHERE key = 'starter_boost_min_pieces';
    PERFORM pg_temp.eq('5b never none', pg_temp.listed('empty') || ' ' || pg_temp.listed(), 'false true');
    UPDATE security.platform_params SET value = 'false' WHERE key = 'starter_boost_requires_verified';
    UPDATE security.platform_params SET value = '8' WHERE key = 'starter_boost_fade_reviews';
    UPDATE security.platform_params SET value = '0' WHERE key = 'discovery_turn_hours';
    PERFORM pg_temp.eq('5c the rest', pg_temp.dials(), 'false 8 0');
    DELETE FROM security.platform_params WHERE key IN ('starter_boost_requires_verified', 'starter_boost_min_pieces', 'starter_boost_fade_reviews', 'discovery_turn_hours');
    PERFORM pg_temp.eq('5d unset, it still asks', pg_temp.dials(), 'true 5 6');
    RAISE NOTICE 'PASS 5 the number of pieces, the fading, the turn and the requirement follow the dials, and with none set it asks for a verified portfolio';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 6. Who may read it
DO $$
BEGIN
    PERFORM pg_temp.eq('6 execute', (SELECT string_agg(has_function_privilege(r, 'search.fn_starter_boost_inputs()', 'EXECUTE')::text, ' ' ORDER BY n)
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) WITH ORDINALITY x (r, n)), 'false false true');
    RAISE NOTICE 'PASS 6 only the server can read who has a verified portfolio';
END $$;
-- #endregion

ROLLBACK;
