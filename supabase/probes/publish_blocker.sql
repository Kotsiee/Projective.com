-- Decision #720 — a draft is published only once its profile is complete. org.fn_publish_blocker(kind,
-- id) answers the first open part of the profile, in the score's order, as {key, label, href} — a
-- business's brand mark, headline, description and location; a team's photo, headline, story and two
-- showcase pieces — with `href` opening that part's editor on the console Profile, or NULL when nothing
-- is left. org.set_workspace_status refuses draft -> active while it answers (`55000
-- publish_incomplete:`, DETAIL {next}); a restore is never held by it. org.get_workspace_detail carries
-- it as `publish_blocker` for a draft and NULL otherwise, and no client role may call it directly.
-- Run on a reset DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/probes/publish_blocker.sql
-- Everything runs in one transaction and is rolled back.
BEGIN;
CREATE FUNCTION pg_temp.act(p_username text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v uuid;
BEGIN
    SELECT u.user_id INTO v FROM org.users_public u WHERE u.username = p_username;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v::text, true);
END $f$;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAILED: %', p_what; END IF;
    RAISE NOTICE 'ok — %', p_what;
END $f$;

-- Read as the probe's owner: a client role has no direct grant on the tables.
CREATE FUNCTION pg_temp.id(p_kind text, p_slug text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $f$
    SELECT CASE p_kind
        WHEN 'team' THEN (SELECT t.id FROM org.teams t WHERE t.slug = p_slug)
        ELSE (SELECT b.id FROM org.business_profiles b WHERE b.slug = p_slug) END;
$f$;

-- A status move as the current claims: the new status, or `SQLSTATE MESSAGE | DETAIL` when refused.
CREATE FUNCTION pg_temp.move(p_kind text, p_slug text, p_status text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_msg text; v_detail text;
BEGIN
    RETURN org.set_workspace_status(p_kind, pg_temp.id(p_kind, p_slug), p_status)->>'status';
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    RETURN SQLSTATE || ' ' || v_msg || ' | ' || COALESCE(v_detail, '');
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.act(text), pg_temp.check(boolean, text), pg_temp.id(text, text),
    pg_temp.move(text, text, text) TO authenticated;

-- #region Who may call it
SELECT pg_temp.check(
    NOT has_function_privilege('authenticated', 'org.fn_publish_blocker(text, uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'org.fn_publish_blocker(text, uuid)', 'EXECUTE'),
    'no client role may call it directly');
SELECT pg_temp.check(org.fn_publish_blocker('business', gen_random_uuid()) IS NULL
    AND org.fn_publish_blocker('team', gen_random_uuid()) IS NULL,
    'an unknown entity answers NULL');
-- #endregion

-- #region A business: the profile's parts, in the score's order
UPDATE org.business_profiles SET status = 'draft' WHERE slug = 'heliafinance';
SELECT pg_temp.check(org.fn_publish_blocker('business', pg_temp.id('business', 'heliafinance')) IS NULL,
    'a complete profile leaves nothing to finish');
UPDATE org.business_profiles SET headline = '' WHERE slug = 'heliafinance';
SELECT pg_temp.check(
    org.fn_publish_blocker('business', pg_temp.id('business', 'heliafinance'))
      = '{"key": "headline", "label": "Write a headline", "href": "/businesses/heliafinance/profile#headline"}'::jsonb,
    'a cleared headline is the part to finish, opening its editor');
UPDATE org.business_profiles SET (logo_file_id, country) = (NULL, '') WHERE slug = 'heliafinance';
SELECT pg_temp.check(
    org.fn_publish_blocker('business', pg_temp.id('business', 'heliafinance'))
      = '{"key": "brand_mark", "label": "Upload the brand mark", "href": "/businesses/heliafinance/profile#photo"}'::jsonb,
    'the brand mark comes first, and opens the photo editor');

SELECT pg_temp.act('priyaraman');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(
    (SELECT d->'publish_blocker'->>'key' = 'brand_mark'
       FROM (SELECT org.get_workspace_detail('business', 'heliafinance') d) x),
    'the draft''s detail carries it');
SELECT pg_temp.check(
    (SELECT v LIKE '55000 publish_incomplete: finish the business''s profile before publishing it — upload the brand mark | %'
        AND split_part(v, ' | ', 2)::jsonb->'next'->>'href' = '/businesses/heliafinance/profile#photo'
       FROM (SELECT pg_temp.move('business', 'heliafinance', 'active') v) x),
    'Publish is refused on the part, which DETAIL names');
RESET ROLE;
SELECT pg_temp.check(
    (SELECT status = 'draft' FROM org.business_profiles WHERE slug = 'heliafinance'),
    'and nothing changed');

-- The profile finished: a mark (atlas's), a headline and a location.
UPDATE org.business_profiles
   SET (logo_file_id, headline, country) = (
       (SELECT s.logo_file_id FROM org.business_profiles s WHERE s.slug = 'atlaslabs'),
       'Treasury for modern teams', 'United Kingdom')
 WHERE slug = 'heliafinance';
SELECT pg_temp.act('priyaraman');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.move('business', 'heliafinance', 'active') = 'active',
    'once the profile is complete, Publish goes through');
SELECT pg_temp.check(
    (SELECT d->'publish_blocker' = 'null'::jsonb FROM (SELECT org.get_workspace_detail('business', 'heliafinance') d) x),
    'a live business''s detail has nothing to finish');
RESET ROLE;
-- #endregion

-- #region A restore is never held
UPDATE org.business_profiles SET (status, headline) = ('archived', '') WHERE slug = 'heliafinance';
SELECT pg_temp.act('priyaraman');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.move('business', 'heliafinance', 'restore') = 'active',
    'a business that was published restores to active with its profile unfinished');
RESET ROLE;
-- #endregion

-- #region A team: the team profile's parts
UPDATE org.teams SET status = 'draft' WHERE slug = 'studiofern';
SELECT pg_temp.check(org.fn_publish_blocker('team', pg_temp.id('team', 'studiofern')) IS NULL,
    'a team with a complete profile has nothing to finish');
UPDATE org.teams SET headline = '' WHERE slug = 'studiofern';
SELECT pg_temp.check(
    org.fn_publish_blocker('team', pg_temp.id('team', 'studiofern'))
      = '{"key": "headline", "label": "Write a headline", "href": "/teams/studiofern/profile#headline"}'::jsonb,
    'a team''s cleared headline is the part, opening the team Profile''s editor');
SELECT pg_temp.act('saoirsebyrne');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(pg_temp.move('team', 'studiofern', 'active') LIKE '55000 publish_incomplete: finish the team''s profile%',
    'a team''s Publish is refused the same way');
RESET ROLE;
-- #endregion

ROLLBACK;
