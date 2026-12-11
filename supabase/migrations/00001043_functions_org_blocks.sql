-- ============================================================================
-- 00001043 functions org blocks
-- Blocking between two people (Decision #749, PJ-78): the predicate every door asks, the refusal it
-- raises, and the block, unblock and list doors.
-- ============================================================================

-- #region Blocking between two people (Decision #749)
-- A block is one person's boundary with another, and it works both ways whoever made it: while either
-- holds a live block on the other (org.person_blocks, lifted_at NULL), neither can open or write in a
-- one-to-one conversation with the other, share a file with the other by name, invite the other to a
-- project, team or business, apply to the other's project, ask the other for a quote, or follow the
-- other. It never touches a contract: shared projects and stages, their rooms, tickets, submissions,
-- approvals, escrow, disputes and reviews, and the team or business channels and groups both are
-- already in, carry on (#749 (B)). Nor is it a verdict: nothing reads a block into Standing, a ranking
-- or a review queue (#749 (F)). Profiles stay readable both ways, because a guest can read them anyway.
--
-- Every door asks one predicate, org.is_blocked, through org.fn_refuse_if_blocked, which raises the
-- typed refusal PB403. The person who blocked is told so (HINT `blocked_by_you`, naming whom); the
-- other reads a neutral sentence that never says they were blocked (HINT `unavailable`, #749 (D)).
-- Neither helper has a client grant (00002510): asked directly, either would answer "has this person
-- blocked me", which no caller may ask.

-- Whether either of two people holds a live block on the other. FALSE for a NULL or the same person.
CREATE OR REPLACE FUNCTION org.is_blocked(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_a IS NOT NULL AND p_b IS NOT NULL AND p_a <> p_b AND EXISTS (
        SELECT 1
          FROM org.person_blocks b
         WHERE b.lifted_at IS NULL
           AND ((b.blocker_user_id = p_a AND b.blocked_user_id = p_b)
             OR (b.blocker_user_id = p_b AND b.blocked_user_id = p_a))
    );
$$;

-- Refuse `p_action` by `p_actor` towards `p_other` when a block stands between them, or between
-- `p_party` and `p_other` (a project's owner, whose block a delegate's invitation must not route
-- around). Raises PB403: when `p_actor` is the one who blocked `p_other`, the sentence names them and
-- says how to undo it (HINT `blocked_by_you`); otherwise it is neutral (HINT `unavailable`). The
-- actions: message · share · invite · apply · quote · follow.
CREATE OR REPLACE FUNCTION org.fn_refuse_if_blocked(
    p_actor uuid,
    p_other uuid,
    p_action text,
    p_party uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_name text;
BEGIN
    IF NOT (
        org.is_blocked(p_actor, p_other)
        OR (p_party IS NOT NULL AND p_party IS DISTINCT FROM p_actor AND org.is_blocked(p_party, p_other))
    ) THEN
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1 FROM org.person_blocks b
         WHERE b.lifted_at IS NULL AND b.blocker_user_id = p_actor AND b.blocked_user_id = p_other
    ) THEN
        SELECT COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''), u.username)
          INTO v_name
          FROM org.users_public u
         WHERE u.user_id = p_other;
        RAISE EXCEPTION USING
            ERRCODE = 'PB403',
            HINT = 'blocked_by_you',
            MESSAGE = pg_catalog.format(
                'You blocked %s. Unblock them to %s.',
                COALESCE(v_name, 'this person'),
                CASE p_action
                    WHEN 'message' THEN 'message them'
                    WHEN 'share' THEN 'share files with them'
                    WHEN 'invite' THEN 'invite them'
                    WHEN 'apply' THEN 'apply to their project'
                    WHEN 'quote' THEN 'ask them for a quote'
                    WHEN 'follow' THEN 'follow them'
                    ELSE 'do that'
                END
            );
    END IF;

    RAISE EXCEPTION USING
        ERRCODE = 'PB403',
        HINT = 'unavailable',
        MESSAGE = CASE p_action
            WHEN 'message' THEN 'You can''t message this person.'
            WHEN 'share' THEN 'You can''t share this file with this person.'
            WHEN 'invite' THEN 'You can''t invite this person.'
            WHEN 'apply' THEN 'You can''t apply to this project.'
            WHEN 'quote' THEN 'You can''t ask this person for a quote.'
            WHEN 'follow' THEN 'You can''t follow this person.'
            ELSE 'You can''t do that with this person.'
        END;
END;
$$;

-- Block a person as the caller (Decision #749). Idempotent: a second press answers the block that
-- stands. Blocking removes what already joins the two, both ways (#749 (C)): every live person grant on
-- a file one of them owns, or granted, to the other is revoked (a column, never a DELETE, as
-- files.set_item_access revokes), and each one's follow of the other is removed. A file the other
-- reaches through a project, a team or a business stays open to them that way. Unblocking restores
-- neither. Nobody is told (#749 (D)).
--
-- Answers { blocked, userId, blockedAt, revokedGrants, removedFollows }.
-- Errors: 42501 signed out; 22023 the caller themselves; P0002 nobody by that id.
CREATE OR REPLACE FUNCTION org.block_person(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_at timestamptz;
    v_grants integer := 0;
    v_follows integer := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_user IS NULL OR p_user = v_uid THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'person: you can''t block yourself';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = p_user) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'person: no one on Projective has that account';
    END IF;

    -- One live block per (blocker, blocked): a double press waits here and then finds the first.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'org.person_block:' || v_uid::text || ':' || p_user::text, 0
    ));
    SELECT b.created_at INTO v_at
      FROM org.person_blocks b
     WHERE b.blocker_user_id = v_uid AND b.blocked_user_id = p_user AND b.lifted_at IS NULL;
    IF v_at IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object(
            'blocked', true, 'userId', p_user, 'blockedAt', v_at, 'revokedGrants', 0, 'removedFollows', 0
        );
    END IF;

    INSERT INTO org.person_blocks (blocker_user_id, blocked_user_id)
    VALUES (v_uid, p_user)
    RETURNING created_at INTO v_at;

    WITH revoked AS (
        UPDATE files.item_grants g
           SET revoked_at = pg_catalog.now(), revoked_by = v_uid, updated_at = pg_catalog.now()
          FROM files.items i
         WHERE i.id = g.item_id
           AND g.revoked_at IS NULL
           AND g.grantee_kind = 'user'::files.grantee_kind
           AND (
               (g.grantee_id = p_user AND (i.owner_user_id = v_uid OR g.granted_by = v_uid))
               OR (g.grantee_id = v_uid AND (i.owner_user_id = p_user OR g.granted_by = p_user))
           )
        RETURNING g.id
    )
    SELECT pg_catalog.count(*)::integer INTO v_grants FROM revoked;

    WITH removed AS (
        DELETE FROM org.profile_follows f
         WHERE f.target_entity_type = 'user'
           AND (
               (f.follower_user_id = v_uid AND f.target_entity_id = p_user)
               OR (f.follower_user_id = p_user AND f.target_entity_id = v_uid)
           )
        RETURNING f.id
    )
    SELECT pg_catalog.count(*)::integer INTO v_follows FROM removed;

    RETURN pg_catalog.jsonb_build_object(
        'blocked', true, 'userId', p_user, 'blockedAt', v_at,
        'revokedGrants', v_grants, 'removedFollows', v_follows
    );
END;
$$;

-- Lift the caller's own block on a person (Decision #749). Idempotent, and it lifts only the caller's
-- half: a block the other person holds still stands. The row is kept with `lifted_at` (nothing is
-- erased); a later block is a new row. Answers { blocked: false, userId }.
CREATE OR REPLACE FUNCTION org.unblock_person(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_user IS NULL OR p_user = v_uid THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'person: you can''t block yourself';
    END IF;
    UPDATE org.person_blocks b
       SET lifted_at = pg_catalog.now()
     WHERE b.blocker_user_id = v_uid AND b.blocked_user_id = p_user AND b.lifted_at IS NULL;
    RETURN pg_catalog.jsonb_build_object('blocked', false, 'userId', p_user);
END;
$$;

-- The people the caller has blocked, newest first: Settings → Privacy's Blocked people list (#749 (E)).
-- A definer so the list names each person whatever their profile's visibility, because the caller
-- must always be able to find and unblock someone they blocked. Only the caller's own blocks; a block
-- someone holds on the caller is never listed.
CREATE OR REPLACE FUNCTION org.list_blocked_people()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    RETURN COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'userId', u.user_id,
                   'handle', u.username,
                   'name', COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''), u.username),
                   'avatar', files.fn_public_media_ref(u.avatar_file_id),
                   'oauthAvatar', COALESCE(
                       NULLIF(au.raw_user_meta_data ->> 'avatar_url', ''),
                       NULLIF(au.raw_user_meta_data ->> 'picture', '')
                   ),
                   'blockedAt', b.created_at
               ) ORDER BY b.created_at DESC, b.id)
          FROM org.person_blocks b
          JOIN org.users_public u ON u.user_id = b.blocked_user_id
          LEFT JOIN auth.users au ON au.id = u.user_id
         WHERE b.blocker_user_id = auth.uid() AND b.lifted_at IS NULL
    ), '[]'::jsonb);
END;
$$;

-- The follow floor (Decision #749): a follow of a person is refused while a block stands between the
-- two, on every path. The Follow control writes the table directly under its own-edge policies
-- (00002010), so the refusal lives here rather than in a door. A team, business or enterprise follow is
-- not a person's and is never refused.
CREATE OR REPLACE FUNCTION org.tg_refuse_blocked_follow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.target_entity_type = 'user' THEN
        PERFORM org.fn_refuse_if_blocked(NEW.follower_user_id, NEW.target_entity_id, 'follow');
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion
