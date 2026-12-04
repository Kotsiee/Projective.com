-- =============================================================================================
-- Probe: the avatar rule's second rung on a public profile (Decision #687) — org.get_profile_view's
-- `oauth_avatar` is the sign-in provider's picture (`avatar_url`, else `picture`) only while no photo
-- is uploaded, and no other key of auth.users' metadata leaves with it. And the photo step (#687 (h)):
-- org.fn_has_profile_picture counts an upload or a provider picture the renderer accepts, and the
-- account ring and the Discovery Score's `photo` part read it alike.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded
-- local DB (from PowerShell):
--   Get-Content -Encoding UTF8 supabase/probes/profile_oauth_avatar.sql |
--     docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1
--
-- Reads the seeded freelancer `renkoda` by name. A clean run prints only PASS.
-- =============================================================================================

BEGIN;

DO $$
DECLARE
    v_ren uuid;
    v_view jsonb;
BEGIN
    SELECT u.user_id INTO v_ren FROM org.users_public u WHERE u.username = 'renkoda';
    IF v_ren IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: renkoda missing (deno task db:reset)';
    END IF;

    UPDATE auth.users
    SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
        'avatar_url', 'https://lh3.googleusercontent.com/a/probe-avatar-url',
        'picture', 'https://lh3.googleusercontent.com/a/probe-picture',
        'probe_secret', 'never-leaves'
    )
    WHERE id = v_ren;

    -- An uploaded photo wins: the provider's picture is not offered at all.
    UPDATE org.users_public
    SET avatar_file_id = (SELECT f.id FROM files.items f LIMIT 1)
    WHERE user_id = v_ren;
    v_view := org.get_profile_view('renkoda');
    IF v_view ->> 'oauth_avatar' IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL an uploaded photo still sent the provider picture: %', v_view ->> 'oauth_avatar';
    END IF;

    -- No upload: `avatar_url` first, then `picture`.
    UPDATE org.users_public SET avatar_file_id = NULL WHERE user_id = v_ren;
    v_view := org.get_profile_view('@renkoda');
    IF v_view ->> 'oauth_avatar' IS DISTINCT FROM 'https://lh3.googleusercontent.com/a/probe-avatar-url' THEN
        RAISE EXCEPTION 'FAIL no upload did not fall back to avatar_url: %', v_view ->> 'oauth_avatar';
    END IF;
    UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data - 'avatar_url' WHERE id = v_ren;
    v_view := org.get_profile_view('renkoda');
    IF v_view ->> 'oauth_avatar' IS DISTINCT FROM 'https://lh3.googleusercontent.com/a/probe-picture' THEN
        RAISE EXCEPTION 'FAIL no avatar_url did not fall back to picture: %', v_view ->> 'oauth_avatar';
    END IF;
    IF v_view::text LIKE '%never-leaves%' THEN
        RAISE EXCEPTION 'FAIL another metadata key left auth.users with the picture';
    END IF;

    -- Neither key, or an empty one: nothing.
    UPDATE auth.users
    SET raw_user_meta_data = (raw_user_meta_data - 'picture') || '{"avatar_url": ""}'::jsonb
    WHERE id = v_ren;
    IF org.get_profile_view('renkoda') ->> 'oauth_avatar' IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL an empty avatar_url was offered as a picture';
    END IF;
    RAISE NOTICE 'PASS oauth_avatar is the provider picture only without an upload, avatar_url before picture, and nothing else';
END $$;

-- The photo step counts the picture a person is SHOWN with (Decision #687 (h)): an upload, or a
-- provider picture the renderer accepts, never one it would drop. The account ring
-- (org.fn_compute_profile_setup_progress) and the Discovery Score's `photo` part agree every time.
DO $$
DECLARE
    v_ren uuid;
    v_case record;
    v_has boolean;
    v_ring boolean;
    v_part boolean;
BEGIN
    SELECT u.user_id INTO v_ren FROM org.users_public u WHERE u.username = 'renkoda';
    FOR v_case IN
        SELECT * FROM (VALUES
            (true, '{"avatar_url": ""}'::jsonb, true),
            (false, '{"avatar_url": "https://lh3.googleusercontent.com/a/probe"}'::jsonb, true),
            (false, '{"picture": "HTTPS://LH3.GoogleUserContent.com:443/a/probe"}'::jsonb, true),
            (false, '{"avatar_url": "", "picture": "https://lh5.googleusercontent.com/a/probe"}'::jsonb, true),
            (false, '{}'::jsonb, false),
            (false, '{"avatar_url": "http://lh3.googleusercontent.com/a/probe"}'::jsonb, false),
            (false, '{"avatar_url": "https://lh3.googleusercontent.com.evil.example/a"}'::jsonb, false),
            (false, '{"avatar_url": "https://evil.example\\@lh3.googleusercontent.com/a"}'::jsonb, false),
            (false, '{"avatar_url": "https://me@lh3.googleusercontent.com/a"}'::jsonb, false),
            (false, '{"avatar_url": "javascript:alert(1)", "picture": "https://lh3.googleusercontent.com/a"}'::jsonb, false)
        ) AS c (uploaded, meta, expected)
    LOOP
        UPDATE org.users_public
        SET avatar_file_id = CASE WHEN v_case.uploaded THEN (SELECT f.id FROM files.items f LIMIT 1) END
        WHERE user_id = v_ren;
        UPDATE auth.users
        SET raw_user_meta_data = (COALESCE(raw_user_meta_data, '{}'::jsonb) - 'avatar_url' - 'picture') || v_case.meta
        WHERE id = v_ren;

        v_has := org.fn_has_profile_picture(v_ren);
        v_ring := org.fn_compute_profile_setup_progress(v_ren) -> 'completed_keys' ? 'avatar';
        SELECT (p ->> 'done')::boolean INTO v_part
        FROM jsonb_array_elements(search.fn_compute_freelancer_discovery_score(v_ren) -> 'checklist') i,
            jsonb_array_elements(i -> 'parts') p
        WHERE i ->> 'id' = 'setup_profile' AND p ->> 'id' = 'photo';
        IF v_has IS DISTINCT FROM v_case.expected
            OR v_ring IS DISTINCT FROM v_case.expected
            OR v_part IS DISTINCT FROM v_case.expected THEN
            RAISE EXCEPTION 'FAIL photo step (uploaded %, %): expected %, got picture % ring % part %',
                v_case.uploaded, v_case.meta, v_case.expected, v_has, v_ring, v_part;
        END IF;
    END LOOP;
    RAISE NOTICE 'PASS an upload or a renderable sign-in picture earns the photo step on the ring and the score alike; an unsafe one earns nothing';
END $$;

ROLLBACK;
