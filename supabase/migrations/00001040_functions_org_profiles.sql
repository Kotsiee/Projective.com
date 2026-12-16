-- =============================================================================================
-- 00001040_functions_org_profiles.sql — the public profile: its read, and its owner's write path
-- (Category 1: functions).
--
-- `/[handle]` resolves one of four entity kinds by handle — an individual (org.users_public), a
-- team, a business or an enterprise — and paints the same page for all of them. Everything that
-- page reads comes through the definer functions below, for the reason org.profiles_index is a
-- definer view: the underlying tables hold far more than a visitor may see (`users_public.dob`, a
-- business's tax id and billing email, a team's payout model) and RLS is ROW-level, so any policy
-- that admits a visitor to a row admits them to every column on it. These functions project only
-- the public facts, and decide visibility themselves.
--
-- WRITES go through definer RPCs too, and that is the security model rather than a convenience:
-- org.users_public and org.freelancer_profiles carry counters, ratings, KYC state and capability
-- flags beside the handful of fields an owner may edit, and a row-level UPDATE policy cannot tell
-- `headline` from `rating_average`. So the client write policies on those tables are gone
-- (00002010) and org.save_profile is the one door — it names every column it will touch. The write
-- service screens the headline and the story, then calls it as `service_role` with the acting user
-- (T&S SN4, #621 (C)).
--
-- The polymorphic owner vocabulary ('user' · 'team' · 'business' · 'enterprise') is the
-- org.profile_follows one: an individual is ONE owner whether their profile renders as a client or a
-- freelancer.
-- =============================================================================================

-- #region 1. Owner predicates + handle resolution

-- May the caller MANAGE this profile — edit its fields, media and settings? An individual owns
-- their own; a team's or a business's is whoever holds `edit_profile` there (the owner and admin
-- presets, or a custom role that grants it — the workspace permission twin, org.fn_member_can); an
-- enterprise's its owner's or an admin's. Deliberately narrower than membership: a member may
-- READ an unlisted entity profile, not rewrite it.
CREATE OR REPLACE FUNCTION org.fn_profile_manages(p_owner_type text, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN auth.uid () IS NULL OR p_owner_id IS NULL THEN false
        WHEN security.is_admin () THEN true
        WHEN p_owner_type = 'user' THEN p_owner_id = auth.uid ()
        WHEN p_owner_type = 'team' THEN
            org.fn_member_can ('team', p_owner_id, 'edit_profile')
        WHEN p_owner_type = 'business' THEN
            org.fn_member_can ('business', p_owner_id, 'edit_profile')
        WHEN p_owner_type = 'enterprise' THEN
            EXISTS (SELECT 1 FROM org.enterprises o WHERE o.id = p_owner_id AND o.owner_user_id = auth.uid ())
            OR org.is_enterprise_member (p_owner_id, 'admin'::org.enterprise_role)
        ELSE false
    END;
$$;

-- The same predicate, exposed to the fat service so it can refuse an unauthorised media upload
-- BEFORE it spends a decode on it. A thin wrapper rather than granting the fn_ directly, so the
-- predicate's own grants stay internal to the policies that call it.
CREATE OR REPLACE FUNCTION org.can_manage_profile(p_owner_type text, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT org.fn_profile_manages (p_owner_type, p_owner_id);
$$;

-- May the caller SEE this profile at all? The same visibility rule as org.profiles_index — a public
-- or unlisted individual, an active public/unlisted team or business (BP1, Decision #244: a draft,
-- archived or invite-only business is missing to anyone outside it, as a team already was; Teams
-- P1 pins the team arm with supabase/probes/team_profile_visibility.sql), an active enterprise —
-- plus two arms the directory has no reason for: whoever manages the profile always sees it (the
-- owner of a private profile must be able to look at it), and a member sees their own entity,
-- whatever its status.
CREATE OR REPLACE FUNCTION org.fn_profile_visible(p_owner_type text, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT org.fn_profile_manages (p_owner_type, p_owner_id) OR CASE
        WHEN p_owner_type = 'user' THEN
            EXISTS (
                SELECT 1 FROM org.users_public u
                WHERE u.user_id = p_owner_id AND u.visibility IN ('public', 'unlisted')
            )
        WHEN p_owner_type = 'team' THEN
            EXISTS (
                SELECT 1 FROM org.teams t
                WHERE t.id = p_owner_id AND t.status = 'active' AND t.visibility IN ('public', 'unlisted')
            )
            OR org.is_active_team_member (p_owner_id)
        WHEN p_owner_type = 'business' THEN
            EXISTS (
                SELECT 1 FROM org.business_profiles b
                WHERE b.id = p_owner_id AND b.status = 'active' AND b.visibility IN ('public', 'unlisted')
            )
            OR org.is_active_business_member (p_owner_id)
        WHEN p_owner_type = 'enterprise' THEN
            EXISTS (
                SELECT 1 FROM org.enterprises o
                WHERE o.id = p_owner_id AND o.status = 'active'::org.enterprise_status
            )
            OR org.is_enterprise_member (p_owner_id)
        ELSE false
    END;
$$;

-- `@handle` → the entity it names. Leading `@`s and case are ignored. The four namespaces are
-- separate UNIQUE columns, so two entities CAN share a handle; the order below is the tie-break and
-- is the same one the directory's `handle` column implies — a person first, then the multi-member
-- entities they run.
CREATE OR REPLACE FUNCTION org.fn_resolve_profile(p_handle text)
RETURNS TABLE (owner_type text, owner_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH h AS (
        SELECT lower(btrim(regexp_replace(COALESCE(p_handle, ''), '^@+', ''))) AS v
    )
    SELECT x.owner_type, x.owner_id
    FROM (
        SELECT 1 AS rank, 'user'::text AS owner_type, u.user_id AS owner_id
        FROM org.users_public u, h WHERE lower(u.username) = h.v
        UNION ALL
        SELECT 2, 'team', t.id FROM org.teams t, h WHERE lower(t.slug) = h.v
        UNION ALL
        SELECT 3, 'business', b.id FROM org.business_profiles b, h WHERE lower(b.slug) = h.v
        UNION ALL
        SELECT 4, 'enterprise', o.id FROM org.enterprises o, h WHERE lower(o.handle) = h.v
    ) x, h
    WHERE h.v <> ''
    ORDER BY x.rank
    LIMIT 1;
$$;

-- The owner a `@handle` names, for a caller who may see it — NULL for an unknown handle and for a
-- hidden profile alike (the same answer, so a private profile's existence is not disclosed). The
-- cheap resolution the scheduling readers need to find the owner's schedule without the full
-- profile document; fn_resolve_profile itself stays internal because it ignores visibility.
CREATE OR REPLACE FUNCTION org.get_profile_owner(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_id uuid;
BEGIN
    SELECT r.owner_type, r.owner_id INTO v_type, v_id FROM org.fn_resolve_profile (p_handle) r;
    IF v_id IS NULL OR NOT org.fn_profile_visible (v_type, v_id) THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object('owner_type', v_type, 'owner_id', v_id);
END;
$$;
-- #endregion

-- #region 2. The profile read
-- One call paints the whole profile chrome: identity, the showcase, the context bar, the metrics
-- strip, the owner's presentation switches and the viewer's own relationship to the profile. NULL
-- for an unknown handle AND for a profile the caller may not see — the two are deliberately
-- indistinguishable, so a private profile's existence is not disclosed by a different answer.
--
-- Raw facts in, presentation out: this returns snake_case facts (a bio document, skill labels,
-- language codes, storage refs) and the fat service maps them onto the `ProfileView` Zod SSOT —
-- labels, tiers and URLs are decided once, in TypeScript, where the fixtures already decide them.
CREATE OR REPLACE FUNCTION org.get_profile_view(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_id uuid;
    v_uid uuid := auth.uid ();
    v_owner boolean;
    v_seller boolean := false;
    v_base jsonb;
    v_sched_type scheduling.owner_type;
    v_completed integer := 0;
BEGIN
    SELECT r.owner_type, r.owner_id INTO v_type, v_id FROM org.fn_resolve_profile (p_handle) r;
    IF v_id IS NULL OR NOT org.fn_profile_visible (v_type, v_id) THEN
        RETURN NULL;
    END IF;
    v_owner := org.fn_profile_manages (v_type, v_id);

    IF v_type = 'user' THEN
        SELECT jsonb_build_object(
            'kind', CASE WHEN u.is_freelancer THEN 'freelancer' ELSE 'client' END,
            'handle', u.username,
            'name', NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
            'first_name', u.first_name,
            'last_name', u.last_name,
            'headline', COALESCE(u.headline, ''),
            'bio', u.bio,
            'visibility', u.visibility,
            -- A minor's location and local time are never broadcast (Decision #208); the owner sees them.
            'city', CASE WHEN org.fn_is_minor(u.user_id) AND NOT v_owner THEN NULL ELSE u.city END,
            'country', CASE WHEN org.fn_is_minor(u.user_id) AND NOT v_owner THEN NULL ELSE u.country END,
            'timezone', CASE WHEN org.fn_is_minor(u.user_id) AND NOT v_owner THEN NULL ELSE u.timezone END,
            'language_names', to_jsonb(u.languages),
            'languages', COALESCE((
                SELECT jsonb_agg(
                    jsonb_build_object('code', ul.code, 'level', ul.level)
                    ORDER BY array_position(
                        ARRAY['native', 'fluent', 'professional', 'conversational', 'basic'], ul.level
                    ), ul.code
                )
                FROM org.user_languages ul WHERE ul.user_id = u.user_id
            ), '[]'::jsonb),
            'skills', COALESCE((
                SELECT jsonb_agg(COALESCE(sk.label, s.slug) ORDER BY s.ord)
                FROM unnest(f.skills) WITH ORDINALITY AS s (slug, ord)
                LEFT JOIN org.skills sk ON sk.slug = s.slug
            ), '[]'::jsonb),
            'avatar', files.fn_public_media_ref (u.avatar_file_id),
            -- The avatar rule's second rung (@projective/types/user avatar.ts, Decision #687): the
            -- sign-in provider's picture, only while no photo is uploaded, RAW — the service renders it
            -- only through the provider-host allowlist. Only the one picture key leaves auth.users.
            'oauth_avatar', CASE WHEN u.avatar_file_id IS NULL THEN (
                SELECT COALESCE(NULLIF(au.raw_user_meta_data->>'avatar_url', ''),
                                NULLIF(au.raw_user_meta_data->>'picture', ''))
                FROM auth.users au WHERE au.id = u.user_id
            ) END,
            'banner', files.fn_public_media_ref (u.banner_file_id),
            'member_since', u.created_at,
            'rating', jsonb_build_object(
                'as_helper', jsonb_build_object(
                    'value', COALESCE(f.rating_average, 0), 'count', COALESCE(f.rating_count, 0)
                ),
                'as_client', jsonb_build_object(
                    'value', COALESCE(u.rating_average, 0), 'count', COALESCE(u.rating_count, 0)
                )
            ),
            -- Decision #486 (B), (D): a person is a client party too; NULL below 3 provider reviews.
            'client_trust', reviews.fn_client_trust_shown('user', u.user_id),
            'verified', COALESCE(f.kyc_status = 'verified'::finance.kyc_status, false),
            'verification_stamp', COALESCE((
                SELECT es.verification_stamp FROM org.entity_standing es
                WHERE es.subject_type = 'freelancer'::org.standing_subject AND es.subject_id = u.user_id
            ), 'none'),
            'hire_intake', CASE WHEN u.is_freelancer THEN COALESCE(f.hire_intake, '[]'::jsonb) ELSE '[]'::jsonb END,
            'response_minutes', NULL
        ), u.is_freelancer
        INTO v_base, v_seller
        FROM org.users_public u
        LEFT JOIN org.freelancer_profiles f ON f.user_id = u.user_id
        WHERE u.user_id = v_id;
        v_sched_type := 'user';

        IF v_seller THEN
            SELECT count(DISTINCT sa.project_stage_id)::int INTO v_completed
            FROM projects.stage_assignments sa
            JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
            WHERE sa.freelancer_profile_id = v_id AND ps.completed_at IS NOT NULL;
        ELSE
            SELECT count(*)::int INTO v_completed
            FROM projects.project_stages ps
            JOIN projects.projects p ON p.id = ps.project_id
            WHERE p.owner_user_id = v_id AND p.client_business_id IS NULL AND ps.completed_at IS NOT NULL;
        END IF;

    ELSIF v_type = 'team' THEN
        SELECT jsonb_build_object(
            'kind', 'team',
            'handle', t.slug,
            'name', t.name,
            'headline', COALESCE(t.headline, ''),
            'bio', t.bio,
            'visibility', t.visibility,
            'city', NULL,
            'country', NULL,
            'timezone', NULL,
            'language_names', '[]'::jsonb,
            'languages', '[]'::jsonb,
            'skills', '[]'::jsonb,
            'avatar', files.fn_public_media_ref (t.avatar_file_id),
            'banner', files.fn_public_media_ref (t.banner_file_id),
            'member_since', t.created_at,
            'rating', jsonb_build_object(
                'as_helper', jsonb_build_object(
                    'value', COALESCE(t.rating_average, 0), 'count', COALESCE(t.rating_count, 0)
                ),
                'as_client', jsonb_build_object('value', 0, 'count', 0)
            ),
            'verified', false,
            'verification_stamp', 'none',
            'hire_intake', COALESCE(t.hire_intake, '[]'::jsonb),
            'response_minutes', NULL,
            -- Teams P1 (the business arm's BP1 shape, Decision #244). Why an outsider gets NULL here —
            -- fn_profile_visible's team arm, inverted (status first, then reach); NULL while anybody
            -- may open it, so only a member is ever told. And the console doors as the viewer's OWN
            -- seat answers them: "Manage team" on edit_profile (the owner and admin presets, or a
            -- custom role that grants it — #250 (b)), the Settings link on manage_settings.
            'workspace', jsonb_build_object(
                'hidden_reason', CASE
                    WHEN t.status = 'archived' THEN 'archived'
                    WHEN t.status = 'draft' THEN 'draft'
                    WHEN t.visibility = 'invite_only' THEN 'invite_only'
                END,
                'viewer_edits', org.fn_member_can ('team', t.id, 'edit_profile'),
                'viewer_settings', org.fn_member_can ('team', t.id, 'manage_settings')
            ),
            -- A DM is person-to-person (comms.get_or_create_dm_thread), so a Message to a team reaches
            -- its owner, as a business's does (#244 (C)) — already public on the roster.
            'contact', jsonb_build_object(
                'handle', up.username,
                'name', NULLIF(btrim(concat_ws(' ', up.first_name, up.last_name)), '')
            )
        )
        INTO v_base
        FROM org.teams t
        LEFT JOIN org.users_public up ON up.user_id = t.owner_user_id
        WHERE t.id = v_id;
        v_seller := true;
        v_sched_type := 'team';

        SELECT count(DISTINCT sa.project_stage_id)::int INTO v_completed
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE sa.team_id = v_id AND ps.completed_at IS NOT NULL;

    ELSIF v_type = 'business' THEN
        SELECT jsonb_build_object(
            'kind', 'business',
            'handle', b.slug,
            'name', b.name,
            'headline', COALESCE(b.headline, ''),
            'bio', b.bio,
            'visibility', b.visibility,
            'city', b.address_city,
            'country', b.country,
            'timezone', b.timezone,
            'language_names', to_jsonb(b.languages),
            'languages', '[]'::jsonb,
            'skills', '[]'::jsonb,
            'avatar', files.fn_public_media_ref (b.logo_file_id),
            'banner', files.fn_public_media_ref (b.banner_file_id),
            'member_since', b.created_at,
            'rating', jsonb_build_object(
                'as_helper', jsonb_build_object('value', 0, 'count', 0),
                'as_client', jsonb_build_object(
                    'value', COALESCE(b.rating_average, 0), 'count', COALESCE(b.rating_count, 0)
                )
            ),
            -- Decision #486 (B): the Client Trust Score, NULL below 3 freelancer reviews.
            'client_trust', reviews.fn_client_trust_shown('business', b.id),
            'verified', b.kyb_status = 'verified'::finance.kyc_status,
            'verification_stamp', CASE WHEN b.kyb_status = 'verified'::finance.kyc_status
                THEN 'corporate_verified' ELSE 'none' END,
            'hire_intake', '[]'::jsonb,
            'response_minutes', NULL,
            -- BP1 (Decision #244). Why an outsider gets NULL here — fn_profile_visible's business arm,
            -- inverted (status first, then reach); NULL while anybody may open it, so only a member is
            -- ever told. And the console doors as the viewer's OWN seat answers them — never
            -- fn_profile_manages' platform-admin arm, which opens the profile but no console.
            'workspace', jsonb_build_object(
                'hidden_reason', CASE
                    WHEN b.status = 'archived' THEN 'archived'
                    WHEN b.status = 'draft' THEN 'draft'
                    WHEN b.visibility = 'invite_only' THEN 'invite_only'
                END,
                'viewer_edits', org.fn_member_can ('business', b.id, 'edit_profile'),
                'viewer_settings', org.fn_member_can ('business', b.id, 'manage_settings')
            ),
            -- A DM is person-to-person (comms.get_or_create_dm_thread), so a Message to a business
            -- reaches its owner — already public on the roster.
            'contact', jsonb_build_object(
                'handle', up.username,
                'name', NULLIF(btrim(concat_ws(' ', up.first_name, up.last_name)), '')
            )
        )
        INTO v_base
        FROM org.business_profiles b
        LEFT JOIN org.users_public up ON up.user_id = b.owner_user_id
        WHERE b.id = v_id;
        v_sched_type := 'business';

        SELECT count(*)::int INTO v_completed
        FROM projects.project_stages ps
        JOIN projects.projects p ON p.id = ps.project_id
        WHERE p.client_business_id = v_id AND ps.completed_at IS NOT NULL;

    ELSE
        SELECT jsonb_build_object(
            'kind', 'enterprise',
            'handle', o.handle,
            'name', COALESCE(NULLIF(btrim(o.trading_name), ''), o.legal_name),
            'headline', '',
            'bio', '{}'::jsonb,
            'visibility', 'public',
            'city', o.address_city,
            'country', o.address_country,
            'timezone', NULL,
            'language_names', '[]'::jsonb,
            'languages', '[]'::jsonb,
            'skills', '[]'::jsonb,
            'avatar', files.fn_public_media_ref (o.logo_file_id),
            'banner', NULL,
            'member_since', o.created_at,
            'rating', jsonb_build_object(
                'as_helper', jsonb_build_object('value', 0, 'count', 0),
                'as_client', jsonb_build_object('value', 0, 'count', 0)
            ),
            'verified', o.verification_level <> 'unverified'::org.enterprise_verification_level,
            'verification_stamp', CASE WHEN o.verification_level = 'verified'::org.enterprise_verification_level
                THEN 'corporate_verified' ELSE 'none' END,
            'hire_intake', '[]'::jsonb,
            'response_minutes', NULL
        )
        INTO v_base
        FROM org.enterprises o WHERE o.id = v_id;
        v_sched_type := 'enterprise';
    END IF;

    IF v_base IS NULL THEN
        RETURN NULL;
    END IF;

    RETURN v_base || jsonb_build_object(
        'owner_type', v_type,
        'owner_id', v_id,
        'viewer_is_owner', v_owner,
        'viewer_follows', v_uid IS NOT NULL AND EXISTS (
            SELECT 1 FROM org.profile_follows pf
            WHERE pf.follower_user_id = v_uid
              AND pf.target_entity_type = v_type AND pf.target_entity_id = v_id
        ),
        'followers', (
            SELECT count(*) FROM org.profile_follows pf
            WHERE pf.target_entity_type = v_type AND pf.target_entity_id = v_id
        ),
        'following', CASE WHEN v_type = 'user' THEN (
            SELECT count(*) FROM org.profile_follows pf WHERE pf.follower_user_id = v_id
        ) ELSE 0 END,
        'showcase', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'position', s.position,
                    'alt', s.alt,
                    'media', files.fn_public_media_ref (s.file_id)
                )
                ORDER BY s.position
            )
            FROM org.profile_showcase_items s
            WHERE s.owner_type = v_type AND s.owner_id = v_id
        ), '[]'::jsonb),
        'settings', (
            SELECT jsonb_build_object(
                'allow_avatar_expand', ps.allow_avatar_expand,
                'show_location', ps.show_location,
                'show_local_time', ps.show_local_time
            )
            FROM org.profile_settings ps
            WHERE ps.owner_type = v_type AND ps.owner_id = v_id
        ),
        'completed_stages', v_completed,
        -- A seller's earned rung. A TEAM's carries the client-valued inputs that moved it (Teams P1
        -- SPEC 4): stages signed off, completion, on-time delivery and disputes, read from the team's
        -- own row — the row its public rung and trust signals below are read from. Only from the
        -- volume the ladder's first earned rung demands (`min_completed_stages` of level 2): a rate
        -- over a stage or two is a claim one engagement could make, which the volume floor exists to
        -- stop (PRODUCT_SPEC §Standing). A person's rates stay off their page — publishing them is
        -- not ruled — and a subject with no row yet stands on level 1 with no factor to cite.
        -- The efficiency terms (PM-WP5b, Decision #609) say whether they read the team's own figure:
        -- `on_time_measured` is false below the minimum history (work overdue now counts toward it,
        -- Decision #767), when the rung reads the platform baseline; `on_time_rate` is the plain share
        -- sent by the end of the due day, never the graded figure the rung scores; estimate accuracy and load resilience appear only while their weight dial is above
        -- 0 (a term that weighs nothing does not stand behind the rung), as a figure or, below the
        -- minimum history, `null`.
        'standing', CASE WHEN v_seller THEN COALESCE((
            SELECT jsonb_build_object('level', sl.level, 'label', sl.label)
                || CASE WHEN v_type = 'team' AND es.stages_completed >= (
                    SELECT fl.min_completed_stages FROM org.standing_levels fl WHERE fl.level = 2
                ) THEN jsonb_build_object('factors', jsonb_build_object(
                    'stages_completed', es.stages_completed,
                    'completion_rate', es.completion_rate,
                    'on_time_rate', es.on_time_rate,
                    'dispute_rate', es.dispute_rate,
                    'on_time_measured', GREATEST(es.delivery_samples, es.on_time_samples)
                            >= org.fn_standing_dial('standing_min_delivery_history', 5)
                        AND es.on_time_samples > 0
                ) || CASE WHEN org.fn_standing_dial('standing_weight_estimate_accuracy', 0) > 0
                        THEN jsonb_build_object('estimate_accuracy', CASE
                            WHEN GREATEST(es.delivery_samples, es.on_time_samples)
                                >= org.fn_standing_dial('standing_min_delivery_history', 5)
                            THEN es.estimate_accuracy END)
                        ELSE '{}'::jsonb END
                  || CASE WHEN org.fn_standing_dial('standing_weight_load_resilience', 0) > 0
                        THEN jsonb_build_object('load_resilience', CASE
                            WHEN GREATEST(es.delivery_samples, es.on_time_samples)
                                >= org.fn_standing_dial('standing_min_delivery_history', 5)
                            THEN es.load_resilience END)
                        ELSE '{}'::jsonb END) ELSE '{}'::jsonb END
            FROM org.entity_standing es
            JOIN org.standing_levels sl ON sl.level = es.level
            WHERE es.subject_id = v_id
              AND es.subject_type = CASE WHEN v_type = 'team'
                  THEN 'team'::org.standing_subject ELSE 'freelancer'::org.standing_subject END
            LIMIT 1
        ), (
            SELECT jsonb_build_object('level', sl.level, 'label', sl.label)
            FROM org.standing_levels sl WHERE sl.level = 1
        )) ELSE NULL END,
        'architect', EXISTS (
            SELECT 1 FROM org.entity_achievements ea
            WHERE ea.subject_id = v_id AND ea.achievement_code = 'architect'
        ),
        -- Every earned trust signal a SELLER holds, unranked; the service ranks them and shows three.
        'adornments', CASE WHEN v_seller THEN COALESCE((
            SELECT to_jsonb(es.active_adornments)
            FROM org.entity_standing es
            WHERE es.subject_id = v_id
              AND es.subject_type = CASE WHEN v_type = 'team'
                  THEN 'team'::org.standing_subject ELSE 'freelancer'::org.standing_subject END
        ), '[]'::jsonb) ELSE '[]'::jsonb END,
        -- The published weekly bands. A schedule nobody published is the owner's draft — visible to
        -- them (so the edit surface can round-trip it) and to nobody else.
        'hours', (
            SELECT jsonb_build_object(
                'timezone', sc.timezone,
                'published', sc.is_published,
                'rules', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'weekday', ar.weekday,
                            'start_minute', ar.start_minute,
                            'end_minute', ar.end_minute,
                            'kind', ar.kind
                        )
                        ORDER BY ar.kind, ar.weekday, ar.start_minute
                    )
                    FROM scheduling.availability_rules ar
                    WHERE ar.schedule_id = sc.id AND ar.is_active
                ), '[]'::jsonb)
            )
            FROM scheduling.schedules sc
            WHERE sc.owner_type = v_sched_type AND sc.owner_id = v_id
              AND (sc.is_published OR v_owner)
        ),
        -- A person's status (Decision #701): all of it for the owner; for anyone else NULL while it
        -- is hidden or the person is a minor (org.fn_profile_presence, 00001042). Entities have none.
        'presence', CASE WHEN v_type = 'user' THEN org.fn_profile_presence (v_id, v_owner) END,
        -- Only the public half of the call offer: whether a free intro exists. Fees, buffers and
        -- booking rules are read by the Availability editor through the owner's own RLS.
        'free_consultation', v_seller AND EXISTS (
            SELECT 1
            FROM scheduling.schedules sc
            JOIN scheduling.call_settings cs ON cs.schedule_id = sc.id
            WHERE sc.owner_type = v_sched_type AND sc.owner_id = v_id
              AND sc.is_published AND cs.accepts_calls AND cs.courtesy_enabled
        )
    );
END;
$$;

-- The caller's own date of birth and time zone. Clients hold no column grant on
-- org.users_public.dob · city · country · timezone (00002520), because a SELECT policy is row-level
-- and the table's admits every signed-in reader: this definer is how the owner, and only the owner,
-- reads them (Settings → Account, the zone a calendar, wallet or heatmap is drawn in).
CREATE OR REPLACE FUNCTION org.get_own_private_profile()
RETURNS TABLE (dob date, timezone text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT u.dob, u.timezone FROM org.users_public u WHERE u.user_id = auth.uid();
$$;
-- #endregion

-- #region 3. The section reads
-- Experience — an individual's ledger: roles, education and certifications, in the order the owner
-- arranged them. NULL when the profile is unknown or hidden (the caller 404s the section).
CREATE OR REPLACE FUNCTION org.get_profile_experience(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_id uuid;
    v_owner boolean;
BEGIN
    SELECT r.owner_type, r.owner_id INTO v_type, v_id FROM org.fn_resolve_profile (p_handle) r;
    IF v_id IS NULL OR NOT org.fn_profile_visible (v_type, v_id) THEN
        RETURN NULL;
    END IF;
    IF v_type <> 'user' THEN
        RETURN jsonb_build_object('experience', '[]'::jsonb, 'education', '[]'::jsonb, 'certifications', '[]'::jsonb);
    END IF;
    v_owner := COALESCE(auth.uid () = v_id, false);
    -- A matched row (Decision #694) also carries its directory logo: `logo_path` once re-hosted, else
    -- `logo_domain` for the app's resolver; a matched Projective business carries its own logo and
    -- handle while it is still public. The certificate proof is the OWNER's alone.
    RETURN jsonb_build_object(
        'experience', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', e.id, 'org_name', e.org_name, 'role', e.role, 'start_year', e.start_year,
                'start_month', e.start_month, 'end_year', e.end_year, 'end_month', e.end_month,
                'is_current', e.is_current, 'summary', e.summary,
                'logo', files.fn_public_media_ref (e.logo_file_id),
                'organization_id', o.id, 'business_id', b.id,
                'logo_domain', o.domain, 'logo_path', o.logo_path,
                'business_logo', CASE WHEN b.id IS NOT NULL THEN files.fn_public_media_ref (b.logo_file_id) END,
                'business_slug', b.slug
            ) ORDER BY e.sort_order, e.created_at)
            FROM org.experience_entries e
            LEFT JOIN org.directory_organizations o ON o.id = e.organization_id
            LEFT JOIN org.business_profiles b ON b.id = e.business_id
                AND b.status = 'active' AND b.visibility = 'public'
            WHERE e.user_id = v_id
        ), '[]'::jsonb),
        'education', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', d.id, 'school', d.school, 'credential', d.credential, 'field', d.field,
                'start_year', d.start_year, 'start_month', d.start_month,
                'end_year', d.end_year, 'end_month', d.end_month,
                'logo', files.fn_public_media_ref (d.logo_file_id),
                'university_id', u.id, 'logo_domain', u.domains[1], 'logo_path', u.logo_path
            ) ORDER BY d.sort_order, d.created_at)
            FROM org.education_entries d
            LEFT JOIN org.directory_universities u ON u.id = d.university_id
            WHERE d.user_id = v_id
        ), '[]'::jsonb),
        'certifications', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', c.id, 'name', c.name, 'issuer', c.issuer, 'issued_year', c.issued_year,
                'issued_month', c.issued_month, 'expires_year', c.expires_year,
                'expires_month', c.expires_month, 'credential_url', c.credential_url,
                'credential_id', c.credential_id,
                'verified', c.verified, 'logo', files.fn_public_media_ref (c.logo_file_id),
                'issuer_id', i.id, 'catalog_id', c.catalog_id,
                'logo_domain', i.domain, 'logo_path', i.logo_path,
                'proof', CASE WHEN v_owner AND f.id IS NOT NULL THEN jsonb_build_object(
                    'id', f.id, 'name', f.display_name, 'mime_type', f.mime_type
                ) END
            ) ORDER BY c.sort_order, c.created_at)
            FROM org.certifications c
            LEFT JOIN org.directory_cert_issuers i ON i.id = c.issuer_id
            LEFT JOIN files.items f ON f.id = c.proof_file_id
            WHERE c.user_id = v_id
        ), '[]'::jsonb)
    );
END;
$$;

-- Reviews the profile RECEIVED, newest first. An individual is reviewed on two tracks: as a
-- freelancer (by clients) and as a client (by freelancers), and `author_role` records the AUTHOR's
-- side so the app can filter by stance. The engagement title is disclosed only when that project is
-- itself public — a review may be public while the work it was about is confidential. The listing
-- the engagement was bought from is public by definition and always named. Only visible reviews are
-- read (Decision #487): a withdrawn or hidden one leaves the profile with its reply, and an engagement
-- review stays off it until it is revealed (Decision #486). `reciprocal` says the other side's review
-- of the author shows too.
CREATE OR REPLACE FUNCTION org.get_profile_reviews(p_handle text, p_limit integer DEFAULT 60)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_id uuid;
BEGIN
    SELECT r.owner_type, r.owner_id INTO v_type, v_id FROM org.fn_resolve_profile (p_handle) r;
    IF v_id IS NULL OR NOT org.fn_profile_visible (v_type, v_id) THEN
        RETURN NULL;
    END IF;
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC)
        FROM (
            SELECT
                rv.id,
                rv.rating,
                rv.title,
                rv.comment,
                rv.created_at,
                -- The profile's stance in the engagement → the author sat on the other side.
                CASE WHEN rv.target_entity_type IN ('freelancer', 'team') THEN 'client' ELSE 'freelancer' END
                    AS author_role,
                up.username AS author_handle,
                NULLIF(btrim(concat_ws(' ', up.first_name, up.last_name)), '') AS author_name,
                files.fn_public_media_ref (up.avatar_file_id) AS author_avatar,
                CASE WHEN p.visibility = 'public' THEN p.title END AS context_title,
                sb.title AS listing_title,
                sb.slug AS listing_slug,
                rv.reply_comment,
                rv.replied_at,
                rv.reply_edited_at,
                rv.edited_at,
                -- Both sides of the engagement reviewed each other, and both reviews show (#486).
                EXISTS (SELECT 1 FROM reviews.entity_reviews o
                         WHERE o.id = reviews.fn_counterpart (rv.id) AND o.is_visible) AS reciprocal
            FROM reviews.entity_reviews rv
            JOIN org.users_public up ON up.user_id = rv.reviewer_user_id
            LEFT JOIN projects.projects p ON p.id = rv.project_id
            LEFT JOIN marketplace.service_blueprints sb ON sb.id = rv.service_blueprint_id
            WHERE rv.target_entity_id = v_id
              AND rv.is_visible
              AND (
                  (v_type = 'user' AND rv.target_entity_type IN ('user', 'freelancer'))
                  OR (v_type = 'team' AND rv.target_entity_type = 'team')
                  OR (v_type = 'business' AND rv.target_entity_type = 'business')
              )
            ORDER BY rv.created_at DESC
            LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 60), 200))
        ) x
    ), '[]'::jsonb);
END;
$$;

-- The roster of a multi-member entity, and — for an enterprise — the departments it is grouped
-- by. Active memberships only; a member's display facts come from their public row and their
-- avatar from its public rendition. Empty for an individual.
CREATE OR REPLACE FUNCTION org.get_profile_roster(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_id uuid;
BEGIN
    SELECT r.owner_type, r.owner_id INTO v_type, v_id FROM org.fn_resolve_profile (p_handle) r;
    IF v_id IS NULL OR NOT org.fn_profile_visible (v_type, v_id) THEN
        RETURN NULL;
    END IF;

    IF v_type = 'team' THEN
        -- A team row is PUBLIC facts only (Teams P1): the role's preset name — a custom role reads as
        -- its base preset, because a custom role's name is member-only (org.team_roles RLS) and no
        -- role carries a "public" flag — never the member's title, plus since when they belong and
        -- their top two skills by label. The skills are the member's OWN profile's, so they are
        -- answered only to a reader that member's profile admits (fn_profile_visible's user arm): a
        -- private member's skills stay off the team page as they are off their own. No stake, no
        -- tickets in hand.
        RETURN jsonb_build_object('departments', '[]'::jsonb, 'members', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'handle', up.username,
                'name', NULLIF(btrim(concat_ws(' ', up.first_name, up.last_name)), ''),
                'avatar', files.fn_public_media_ref (up.avatar_file_id),
                'role', initcap(r.base_preset),
                'since', tm.joined_at,
                'skills', CASE WHEN org.fn_profile_visible ('user', tm.user_id) THEN COALESCE((
                    SELECT jsonb_agg(COALESCE(sk.label, s.slug) ORDER BY s.ord)
                    FROM unnest(f.skills) WITH ORDINALITY AS s (slug, ord)
                    LEFT JOIN org.skills sk ON sk.slug = s.slug
                    WHERE s.ord <= 2
                ), '[]'::jsonb) ELSE '[]'::jsonb END,
                'is_freelancer', up.is_freelancer,
                'departments', '[]'::jsonb
            ) ORDER BY org.fn_preset_rank (tm.role) DESC, tm.joined_at)
            FROM org.team_members tm
            JOIN org.team_roles r ON r.id = tm.role_id
            JOIN org.users_public up ON up.user_id = tm.user_id
            LEFT JOIN org.freelancer_profiles f ON f.user_id = tm.user_id
            WHERE tm.team_id = v_id AND tm.status = 'active'
        ), '[]'::jsonb));
    ELSIF v_type = 'business' THEN
        -- A business row reads the member's title, else the base preset's label — never a custom
        -- role's name, which RLS keeps to members (org.business_roles) — and since when they belong
        -- (BP1, Decision #244).
        RETURN jsonb_build_object('departments', '[]'::jsonb, 'members', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'handle', up.username,
                'name', NULLIF(btrim(concat_ws(' ', up.first_name, up.last_name)), ''),
                'avatar', files.fn_public_media_ref (up.avatar_file_id),
                'role', COALESCE(NULLIF(btrim(bm.title), ''), initcap(r.base_preset)),
                'since', bm.joined_at,
                'is_freelancer', up.is_freelancer,
                'departments', '[]'::jsonb
            ) ORDER BY org.fn_preset_rank (bm.role) DESC, bm.joined_at)
            FROM org.business_members bm
            JOIN org.business_roles r ON r.id = bm.role_id
            JOIN org.users_public up ON up.user_id = bm.user_id
            WHERE bm.business_id = v_id AND bm.status = 'active'
        ), '[]'::jsonb));
    ELSIF v_type = 'enterprise' THEN
        RETURN jsonb_build_object(
            'departments', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'name', d.name,
                    'member_count', (
                        SELECT count(*) FROM org.enterprise_members m
                        WHERE m.enterprise_id = v_id AND m.status = 'active' AND d.name = ANY (m.departments)
                    )
                ) ORDER BY d.ord)
                FROM org.enterprises o, unnest(o.departments) WITH ORDINALITY AS d (name, ord)
                WHERE o.id = v_id
            ), '[]'::jsonb),
            'members', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'handle', up.username,
                    'name', NULLIF(btrim(concat_ws(' ', up.first_name, up.last_name)), ''),
                    'avatar', files.fn_public_media_ref (up.avatar_file_id),
                    'role', initcap(m.role::text),
                    'is_freelancer', up.is_freelancer,
                    'departments', to_jsonb(m.departments)
                ) ORDER BY m.joined_at)
                FROM org.enterprise_members m
                JOIN org.users_public up ON up.user_id = m.user_id
                WHERE m.enterprise_id = v_id AND m.status = 'active'
            ), '[]'::jsonb)
        );
    END IF;
    RETURN jsonb_build_object('departments', '[]'::jsonb, 'members', '[]'::jsonb);
END;
$$;

-- The portfolio masonry ("Selected work") — the owner's own pieces, public ones only for a visitor.
-- A piece is its `items` (Decision #688): one to five org.portfolio_media renditions in order, each
-- `{kind, position, caption, media}` with `media` the public reference; `cover` is the optional
-- still that overrides the tile (else item 1 is the tile). A piece written before its items existed
-- has none and its cover is drawn as its one item (and is then not also a `cover`). An item whose
-- rendition is gone, or withheld from this viewer (files.fn_public_media_ref), is left out, and a
-- piece left with no item is not drawable and is left out rather than drawn as an empty tile. An
-- archived piece is left out for everyone. `is_public` travels so the owner's editor can say which
-- pieces visitors cannot see; the file ids (each item's and the cover's) travel to the OWNER only,
-- because their editor keeps an item by naming its file.
CREATE OR REPLACE FUNCTION org.get_profile_portfolio(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_id uuid;
    v_owner boolean;
BEGIN
    SELECT r.owner_type, r.owner_id INTO v_type, v_id FROM org.fn_resolve_profile (p_handle) r;
    IF v_id IS NULL OR NOT org.fn_profile_visible (v_type, v_id) THEN
        RETURN NULL;
    END IF;
    IF v_type <> 'user' THEN
        RETURN '[]'::jsonb;
    END IF;
    v_owner := org.fn_profile_manages (v_type, v_id);
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'id', pf.id, 'title', pf.title, 'client', pf.client_name, 'category', pf.category,
            'description', pf.description, 'is_public', pf.is_public, 'created_at', pf.created_at,
            'cover', CASE WHEN lg.legacy THEN NULL ELSE files.fn_public_media_ref (pf.cover_file_id) END,
            'cover_file_id', CASE WHEN v_owner AND NOT lg.legacy THEN pf.cover_file_id END,
            'items', it.items
        ) ORDER BY pf.sort_order, pf.created_at DESC)
        FROM org.portfolios pf
        CROSS JOIN LATERAL (
            SELECT NOT EXISTS (SELECT 1 FROM org.portfolio_media m WHERE m.portfolio_id = pf.id) AS legacy
        ) lg
        CROSS JOIN LATERAL (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'kind', s.kind, 'position', s.position, 'caption', s.caption, 'media', s.ref,
                       'file_id', CASE WHEN v_owner THEN s.file_id END
                   ) ORDER BY s.position), '[]'::jsonb) AS items
            FROM (
                SELECT m.kind, m.position, m.caption, m.file_id, files.fn_public_media_ref (m.file_id) AS ref
                FROM org.portfolio_media m
                WHERE m.portfolio_id = pf.id
                UNION ALL
                SELECT 'image', 1::smallint, NULL::text, pf.cover_file_id,
                       files.fn_public_media_ref (pf.cover_file_id)
                WHERE lg.legacy AND pf.cover_file_id IS NOT NULL
            ) s
            WHERE s.ref IS NOT NULL
        ) it
        WHERE pf.user_id = v_id AND (pf.is_public OR v_owner) AND pf.archived_at IS NULL
          AND jsonb_array_length(it.items) > 0
    ), '[]'::jsonb);
END;
$$;

-- The "Completed projects" list — engagements the profile POSTED or DELIVERED on that finished.
--
-- Two gates, both required, and neither is the profile owner's to lift: the project must have been
-- public (a private engagement is never disclosed by a profile that took part in it), and its client
-- must allow portfolio display (`portfolio_display_rights = 'allowed'` — `embargoed` and `forbidden`
-- both keep it off every profile, the poster's own included, because the flag is the client's promise
-- to the people who delivered it as much as a restriction on them).
--
-- "Delivered on" is an assignment that was ever real: `declined`, `cancelled` and `pending_funding`
-- (a blueprint draft nobody was committed to) never put anybody to work. Returns the posting entity's
-- identity with each project, because a completed brief is framed by who commissioned it.
CREATE OR REPLACE FUNCTION org.get_profile_past_projects(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_id uuid;
BEGIN
    SELECT r.owner_type, r.owner_id INTO v_type, v_id FROM org.fn_resolve_profile (p_handle) r;
    IF v_id IS NULL OR NOT org.fn_profile_visible (v_type, v_id) THEN
        RETURN NULL;
    END IF;
    RETURN COALESCE((
        SELECT jsonb_agg(x.doc ORDER BY x.finished DESC)
        FROM (
            SELECT
                p.updated_at AS finished,
                jsonb_build_object(
                    'slug', p.slug,
                    'title', p.title,
                    'summary', COALESCE(p.description_text, ''),
                    'format', p.format,
                    'currency', p.currency,
                    'budget_amount_cents', p.budget_amount_cents,
                    'created_at', p.created_at,
                    'phases', COALESCE((
                        SELECT jsonb_agg(ps.name ORDER BY ps.sort_order)
                        FROM projects.project_stages ps WHERE ps.project_id = p.id
                    ), '[]'::jsonb),
                    'roles', COALESCE((
                        SELECT jsonb_agg(DISTINCT sr.role_title)
                        FROM projects.stage_staffing_roles sr
                        JOIN projects.project_stages ps ON ps.id = sr.project_stage_id
                        WHERE ps.project_id = p.id
                    ), '[]'::jsonb),
                    'skills', COALESCE((
                        SELECT jsonb_agg(sk.label ORDER BY sk.label)
                        FROM projects.project_required_skills prs
                        JOIN org.skills sk ON sk.id = prs.skill_id
                        WHERE prs.project_id = p.id
                    ), '[]'::jsonb),
                    'poster', CASE
                        WHEN p.client_business_id IS NOT NULL THEN (
                            SELECT jsonb_build_object(
                                'handle', b.slug, 'name', b.name, 'kind', 'business',
                                'avatar', files.fn_public_media_ref (b.logo_file_id),
                                'verified', b.kyb_status = 'verified'::finance.kyc_status
                            ) FROM org.business_profiles b WHERE b.id = p.client_business_id
                        )
                        WHEN p.owner_team_id IS NOT NULL THEN (
                            SELECT jsonb_build_object(
                                'handle', t.slug, 'name', t.name, 'kind', 'team',
                                'avatar', files.fn_public_media_ref (t.avatar_file_id),
                                'verified', false
                            ) FROM org.teams t WHERE t.id = p.owner_team_id
                        )
                        ELSE (
                            SELECT jsonb_build_object(
                                'handle', up.username,
                                'name', COALESCE(NULLIF(btrim(concat_ws(' ', up.first_name, up.last_name)), ''), up.username),
                                'kind', CASE WHEN up.is_freelancer THEN 'freelancer' ELSE 'user' END,
                                'avatar', files.fn_public_media_ref (up.avatar_file_id),
                                'verified', false
                            ) FROM org.users_public up WHERE up.user_id = p.owner_user_id
                        )
                    END
                ) AS doc
            FROM projects.projects p
            WHERE p.status = 'completed'
              AND p.visibility = 'public'
              AND p.portfolio_display_rights = 'allowed'
              AND (
                  (v_type = 'user' AND (
                      p.owner_user_id = v_id
                      OR EXISTS (
                          SELECT 1 FROM projects.project_participants pp
                          WHERE pp.project_id = p.id AND pp.profile_type = 'freelancer' AND pp.profile_id = v_id
                      )
                      OR EXISTS (
                          SELECT 1 FROM projects.stage_assignments sa
                          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                          WHERE ps.project_id = p.id AND sa.freelancer_profile_id = v_id
                            AND sa.status NOT IN ('declined', 'cancelled', 'pending_funding')
                      )
                  ))
                  OR (v_type = 'team' AND (
                      p.owner_team_id = v_id
                      OR EXISTS (
                          SELECT 1 FROM projects.stage_assignments sa
                          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                          WHERE ps.project_id = p.id AND sa.team_id = v_id
                            AND sa.status NOT IN ('declined', 'cancelled', 'pending_funding')
                      )
                  ))
                  OR (v_type = 'business' AND p.client_business_id = v_id)
                  OR (v_type = 'enterprise' AND p.owner_enterprise_id = v_id)
              )
            ORDER BY p.updated_at DESC
            LIMIT 24
        ) x
    ), '[]'::jsonb);
END;
$$;
-- #endregion

-- #region 4. Public identity cards — the batch door for every other surface
-- A person's display facts for ANY surface that shows other people (project rosters, message
-- senders, contact pickers, review authors): name, handle and the avatar's public rendition. The
-- one place those are resolved, so an avatar change reaches every surface on its next read instead
-- of living in a dozen copies — and the one door that reads other people's rows without exposing
-- the columns a visitor may never see. Capped per call; order is not preserved (callers key by id).
--
-- PL/pgSQL rather than SQL on purpose: a SQL-language body is validated when the function is
-- CREATED, and files.fn_public_media_ref is created later, in 00001160 — a PL/pgSQL body resolves it
-- when it runs, so the file order between the org and files function files stays free.
--
-- `oauth_avatar` is the sign-in provider's picture (Google writes `avatar_url`, keeps `picture`), the
-- second rung of the avatar rule (`@projective/types/user` avatar.ts): shown when there is no uploaded
-- photo. It is user-writable metadata, so it leaves here RAW and the caller renders it only after the
-- provider-host allowlist (`safeOAuthAvatarUrl`) accepts it. Only the one picture key is projected —
-- never the rest of `raw_user_meta_data`.
--
-- WHO is answered (PRD-C26, Decision #481, ruled by the owner): a person whose card the caller may
-- see (org.fn_party_visible below). A private person is withheld from a stranger, so an id cannot be
-- turned into a name, and still renders for everyone they deal with.

-- May the caller see this person's identity CARD (name, handle, picture), as opposed to their profile
-- page? "Private" hides the page and the directory entry, not a name where the person acts (a private
-- member stays on a team roster, a private person on a business bench: PRODUCT_SPEC). So: anyone
-- org.fn_profile_visible admits (self, an admin, a public or unlisted person), or a person who shares
-- a context with the caller:
--   · a project both are parties to: owner or client, a participant, a live stage seat (directly or
--     through an active team), a live cohort seat, a pending or accepted invitation either way, or an
--     application. The caller's side is projects.has_project_access, or their own invitation or
--     application on that project;
--   · a team, business or enterprise both belong to (owner or active member), or a pending
--     invitation to it on either side;
--   · a conversation both are in (a DM or group thread);
--   · a notification that person caused for the caller.
-- Not granted to any client role: get_party_cards calls it as its owner. PL/pgSQL for the file-order
-- reason below (projects.has_project_access is created in 00001100). The cheap arms run first; the
-- project arm walks only that person's own projects.
CREATE OR REPLACE FUNCTION org.fn_party_visible(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid ();
BEGIN
    IF p_user_id IS NULL THEN
        RETURN false;
    END IF;
    IF org.fn_profile_visible ('user', p_user_id) THEN
        RETURN true;
    END IF;
    IF v_me IS NULL THEN
        RETURN false;
    END IF;

    -- A conversation both are in.
    IF EXISTS (
        SELECT 1
        FROM comms.dm_participants a
        JOIN comms.dm_participants b ON b.thread_id = a.thread_id
        WHERE a.user_id = v_me AND b.user_id = p_user_id
    ) THEN
        RETURN true;
    END IF;

    -- A notification that person caused for the caller.
    IF EXISTS (
        SELECT 1 FROM comms.notifications n
        WHERE n.user_id = v_me AND n.actor_user_id = p_user_id
    ) THEN
        RETURN true;
    END IF;

    -- A team, business or enterprise both belong to, or are invited to.
    IF EXISTS (
        WITH party AS (
            SELECT 'team'::text AS kind, tm.team_id AS entity, tm.user_id
            FROM org.team_members tm
            WHERE tm.status = 'active' AND tm.user_id IN (v_me, p_user_id)
            UNION ALL
            SELECT 'team', t.id, t.owner_user_id
            FROM org.teams t WHERE t.owner_user_id IN (v_me, p_user_id)
            UNION ALL
            SELECT 'business', bm.business_id, bm.user_id
            FROM org.business_members bm
            WHERE bm.status = 'active' AND bm.user_id IN (v_me, p_user_id)
            UNION ALL
            SELECT 'business', b.id, b.owner_user_id
            FROM org.business_profiles b WHERE b.owner_user_id IN (v_me, p_user_id)
            UNION ALL
            SELECT 'enterprise', em.enterprise_id, em.user_id
            FROM org.enterprise_members em
            WHERE em.status = 'active' AND em.user_id IN (v_me, p_user_id)
            UNION ALL
            SELECT 'enterprise', o.id, o.owner_user_id
            FROM org.enterprises o WHERE o.owner_user_id IN (v_me, p_user_id)
            UNION ALL
            SELECT CASE WHEN i.team_id IS NOT NULL THEN 'team' ELSE 'business' END,
                   COALESCE(i.team_id, i.business_id), i.target_user_id
            FROM org.org_invitations i
            WHERE i.status = 'pending' AND i.target_user_id IN (v_me, p_user_id)
        )
        SELECT 1 FROM party a
        JOIN party b ON b.kind = a.kind AND b.entity = a.entity
        WHERE a.user_id = v_me AND b.user_id = p_user_id
    ) THEN
        RETURN true;
    END IF;

    -- A project both are parties to.
    RETURN EXISTS (
        WITH theirs AS (
            SELECT p.id FROM projects.projects p
            WHERE p_user_id IN (p.owner_user_id, p.client_user_id)
            UNION
            SELECT pp.project_id FROM projects.project_participants pp
            WHERE pp.profile_type = 'freelancer' AND pp.profile_id = p_user_id
            UNION
            SELECT pp.project_id FROM projects.project_participants pp
            JOIN org.business_profiles bp ON bp.id = pp.profile_id
            WHERE pp.profile_type = 'business' AND bp.owner_user_id = p_user_id
            UNION
            SELECT ps.project_id FROM projects.stage_assignments sa
            JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
            WHERE sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_user_id
                AND sa.status NOT IN ('declined', 'cancelled', 'released')
            UNION
            SELECT ps.project_id FROM projects.stage_assignments sa
            JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
            JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.status = 'active'
            WHERE sa.assignee_type = 'team' AND tm.user_id = p_user_id
                AND sa.status NOT IN ('declined', 'cancelled', 'released')
            UNION
            SELECT c.project_id FROM projects.cohort_memberships cm
            JOIN projects.cohorts c ON c.id = cm.cohort_id
            WHERE cm.user_id = p_user_id AND cm.status <> 'cancelled'
            UNION
            SELECT pi.project_id FROM projects.project_invitations pi
            WHERE p_user_id IN (pi.target_user_id, pi.inviter_user_id) AND pi.status IN ('pending', 'accepted')
            UNION
            SELECT pa.project_id FROM projects.project_applications pa
            WHERE pa.applicant_user_id = p_user_id
        )
        SELECT 1 FROM theirs t
        WHERE projects.has_project_access (t.id)
            OR EXISTS (SELECT 1 FROM projects.project_invitations pi
                       WHERE pi.project_id = t.id AND pi.target_user_id = v_me
                           AND pi.status IN ('pending', 'accepted'))
            OR EXISTS (SELECT 1 FROM projects.project_applications pa
                       WHERE pa.project_id = t.id AND pa.applicant_user_id = v_me)
    );
END;
$$;

-- Is this person SHOWN with a picture of their own? The setup ladders' photo step (Decision #687 (h),
-- ruled by the owner): an uploaded photo, or — the avatar rule's second rung — the sign-in provider's
-- picture (`avatar_url`, else `picture`, the value `oauth_avatar` sends) when the renderer would draw
-- it: https on an `OAUTH_AVATAR_HOSTS` host (`@projective/types/user` avatar.ts; `avatar.test.ts`
-- pins the two host lists together). The host is read stricter than a browser's URL parser (no
-- userinfo, no percent-encoded or bracketed host), so a picture that would not render never counts.
-- Read by org.fn_compute_profile_setup_progress and search.fn_compute_freelancer_discovery_score, so
-- the account ring and the Discovery Score agree. INVOKER, and not granted to any client role: only
-- those definers call it, as their owner.
CREATE OR REPLACE FUNCTION org.fn_has_profile_picture(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM org.users_public u WHERE u.user_id = p_user_id AND u.avatar_file_id IS NOT NULL
    ) OR EXISTS (
        SELECT 1
        FROM auth.users au
        CROSS JOIN LATERAL (
            SELECT substring(
                lower(btrim(COALESCE(NULLIF(au.raw_user_meta_data ->> 'avatar_url', ''),
                                     NULLIF(au.raw_user_meta_data ->> 'picture', ''))))
                FROM '^https://([^/?#@\\:\[\][:space:]]+)(?::[0-9]+)?(?:[/?#]|$)'
            ) AS host
        ) h
        CROSS JOIN unnest(ARRAY['lh3.googleusercontent.com', 'googleusercontent.com', 'images.unsplash.com']) AS a (allowed)
        WHERE au.id = p_user_id AND (h.host = a.allowed OR h.host LIKE '%.' || a.allowed)
    );
$$;

CREATE OR REPLACE FUNCTION org.get_party_cards(p_user_ids uuid[])
RETURNS TABLE (
    user_id uuid,
    username text,
    first_name text,
    last_name text,
    is_freelancer boolean,
    avatar jsonb,
    oauth_avatar text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT u.user_id, u.username, u.first_name, u.last_name, u.is_freelancer,
           files.fn_public_media_ref (u.avatar_file_id),
           COALESCE(NULLIF(au.raw_user_meta_data->>'avatar_url', ''),
                    NULLIF(au.raw_user_meta_data->>'picture', ''))
    FROM org.users_public u
    LEFT JOIN auth.users au ON au.id = u.user_id
    WHERE u.user_id = ANY (p_user_ids[1:500])
        AND org.fn_party_visible (u.user_id);
END;
$$;

-- The same public identity for a profile of ANY kind — a person, team, business or enterprise — as
-- the /saved page and a profile's followers / following lists show it (Decision #180). Pairs are
-- (p_types[i], p_ids[i]); a pair the caller may not see (org.fn_profile_visible) is simply absent, so
-- a private profile never leaks through someone's saved list or follow graph. PL/pgSQL for the same
-- file-order reason as get_party_cards.
CREATE OR REPLACE FUNCTION org.get_profile_cards(p_types text[], p_ids uuid[])
RETURNS TABLE (
    owner_type text,
    owner_id uuid,
    kind text,
    handle text,
    name text,
    avatar jsonb,
    oauth_avatar text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    WITH pairs AS (
        SELECT DISTINCT t.owner_type, t.owner_id
        FROM unnest(p_types[1:500], p_ids[1:500]) AS t (owner_type, owner_id)
        WHERE org.fn_profile_visible (t.owner_type, t.owner_id)
    )
    SELECT p.owner_type, p.owner_id,
           CASE WHEN u.is_freelancer THEN 'freelancer' ELSE 'client' END,
           u.username,
           COALESCE(NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.username),
           files.fn_public_media_ref (u.avatar_file_id),
           COALESCE(NULLIF(au.raw_user_meta_data->>'avatar_url', ''), NULLIF(au.raw_user_meta_data->>'picture', ''))
    FROM pairs p
    JOIN org.users_public u ON p.owner_type = 'user' AND u.user_id = p.owner_id
    LEFT JOIN auth.users au ON au.id = u.user_id
    UNION ALL
    SELECT p.owner_type, p.owner_id, 'team', t.slug, t.name, files.fn_public_media_ref (t.avatar_file_id), NULL
    FROM pairs p JOIN org.teams t ON p.owner_type = 'team' AND t.id = p.owner_id
    UNION ALL
    SELECT p.owner_type, p.owner_id, 'business', b.slug, b.name, files.fn_public_media_ref (b.logo_file_id), NULL
    FROM pairs p JOIN org.business_profiles b ON p.owner_type = 'business' AND b.id = p.owner_id
    UNION ALL
    SELECT p.owner_type, p.owner_id, 'enterprise', o.handle,
           COALESCE(NULLIF(btrim(o.trading_name), ''), o.legal_name),
           files.fn_public_media_ref (o.logo_file_id), NULL
    FROM pairs p JOIN org.enterprises o ON p.owner_type = 'enterprise' AND o.id = p.owner_id;
END;
$$;
-- #endregion

-- #region 5. The owner write path
-- Save the owner-editable fields of a profile in ONE transaction. `p_patch` carries only the
-- sections being changed (an absent key is untouched); list sections REPLACE the whole list. The
-- friendly validation is the route's (Zod); this re-checks every hard limit, because a definer
-- function is the last thing between a crafted request and the row.
--
-- Errors are raised with SQLSTATE 22023 and a message of the form `<field>: <reason>` so the fat
-- service can pin the refusal to the input that caused it.
-- The door (T&S SN4; Decisions #621 (C), #650 (A)): the profile service screens the headline and the story for hate, abuse
-- and threats, then calls this as `service_role` with the person it acts for (security.fn_assume_actor).
-- No client role executes it or the body below (00002510), so no public text reaches a profile
-- unscreened.
CREATE OR REPLACE FUNCTION org.save_profile(p_actor uuid, p_owner_type text, p_owner_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor);
    v_out jsonb;
BEGIN
    v_out := org.fn_save_profile (p_owner_type, p_owner_id, p_patch);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body, run as the acting user. Internal: no client role executes it (00002510).
CREATE OR REPLACE FUNCTION org.fn_save_profile(p_owner_type text, p_owner_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_patch jsonb := COALESCE(p_patch, '{}'::jsonb);
    v_item jsonb;
    v_i integer;
    v_text text;
    v_keep uuid[];
    v_id uuid;
    -- A role's or a qualification's months, and a certification's (Decisions #692, #695).
    v_start_month numeric;
    v_end_month numeric;
    v_issued_month numeric;
    v_expires_month numeric;
    -- A ledger row's directory matches (Decision #694): the school ⁄ employer ⁄ issuer, and the
    -- Projective business ⁄ catalogue certification beside it.
    v_match uuid;
    v_match2 uuid;
    v_proof uuid;
    v_cred text;
    -- Why a certification's link may not be shown (security.fn_public_link_refusal), or NULL.
    v_why text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in to edit a profile';
    END IF;
    IF p_owner_type NOT IN ('user', 'team', 'business', 'enterprise') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'owner: unknown profile kind';
    END IF;
    IF NOT org.fn_profile_manages (p_owner_type, p_owner_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'owner: you cannot edit this profile';
    END IF;
    IF jsonb_typeof(v_patch) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'patch: expected an object';
    END IF;

    -- #region Shared text limits
    IF v_patch ? 'headline' AND char_length(COALESCE(v_patch ->> 'headline', '')) > 160 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'headline: must be 160 characters or fewer';
    END IF;
    IF v_patch ? 'story' AND char_length(COALESCE(v_patch ->> 'story', '')) > 4000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'story: must be 4,000 characters or fewer';
    END IF;
    IF v_patch ? 'timezone' AND NULLIF(v_patch ->> 'timezone', '') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = v_patch ->> 'timezone') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'timezone: not a known time zone';
    END IF;
    -- #endregion

    -- #region Individual
    IF p_owner_type = 'user' THEN
        IF v_patch ? 'first_name' AND char_length(btrim(COALESCE(v_patch ->> 'first_name', ''))) NOT BETWEEN 1 AND 60 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'first_name: enter a first name (60 characters or fewer)';
        END IF;
        IF v_patch ? 'last_name' AND char_length(btrim(COALESCE(v_patch ->> 'last_name', ''))) > 60 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'last_name: must be 60 characters or fewer';
        END IF;
        IF v_patch ? 'visibility' AND COALESCE(v_patch ->> 'visibility', '') NOT IN ('public', 'unlisted', 'private') THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'visibility: choose public, unlisted or private';
        END IF;

        UPDATE org.users_public u SET
            first_name = CASE WHEN v_patch ? 'first_name' THEN btrim(v_patch ->> 'first_name') ELSE u.first_name END,
            last_name = CASE WHEN v_patch ? 'last_name' THEN NULLIF(btrim(v_patch ->> 'last_name'), '') ELSE u.last_name END,
            headline = CASE WHEN v_patch ? 'headline' THEN btrim(COALESCE(v_patch ->> 'headline', '')) ELSE u.headline END,
            bio = CASE WHEN v_patch ? 'story' THEN jsonb_build_object('text', COALESCE(v_patch ->> 'story', '')) ELSE u.bio END,
            city = CASE WHEN v_patch ? 'city' THEN NULLIF(btrim(v_patch ->> 'city'), '') ELSE u.city END,
            country = CASE WHEN v_patch ? 'country' THEN NULLIF(btrim(v_patch ->> 'country'), '') ELSE u.country END,
            timezone = CASE WHEN v_patch ? 'timezone' THEN NULLIF(v_patch ->> 'timezone', '') ELSE u.timezone END,
            visibility = CASE WHEN v_patch ? 'visibility' THEN v_patch ->> 'visibility' ELSE u.visibility END,
            updated_at = now()
        WHERE u.user_id = p_owner_id;

        -- Languages: the leveled set replaces the old one, and the legacy text[] (the directory's
        -- match set) is kept in step as upper-case codes so the two can never disagree.
        IF v_patch ? 'languages' THEN
            IF jsonb_typeof(v_patch -> 'languages') <> 'array' OR jsonb_array_length(v_patch -> 'languages') > 12 THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'languages: up to 12 languages';
            END IF;
            DELETE FROM org.user_languages WHERE user_id = p_owner_id;
            FOR v_item IN SELECT * FROM jsonb_array_elements(v_patch -> 'languages') LOOP
                IF COALESCE(v_item ->> 'code', '') !~ '^[A-Za-z]{2,3}$' THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'languages: each language needs a 2–3 letter code';
                END IF;
                IF COALESCE(v_item ->> 'level', '') NOT IN ('native', 'fluent', 'professional', 'conversational', 'basic') THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'languages: choose a proficiency for every language';
                END IF;
                INSERT INTO org.user_languages (user_id, code, level)
                VALUES (p_owner_id, lower(v_item ->> 'code'), v_item ->> 'level')
                ON CONFLICT (user_id, code) DO UPDATE SET level = EXCLUDED.level;
            END LOOP;
            UPDATE org.users_public u
            SET languages = COALESCE((
                SELECT array_agg(upper(ul.code) ORDER BY array_position(
                    ARRAY['native', 'fluent', 'professional', 'conversational', 'basic'], ul.level), ul.code)
                FROM org.user_languages ul WHERE ul.user_id = p_owner_id
            ), '{}'::text[])
            WHERE u.user_id = p_owner_id;
        END IF;

        -- Skills live on the freelancer row; a client has none to edit.
        IF v_patch ? 'skills' THEN
            IF jsonb_typeof(v_patch -> 'skills') <> 'array' OR jsonb_array_length(v_patch -> 'skills') > 15 THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'skills: up to 15 skills';
            END IF;
            IF EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(v_patch -> 'skills') s
                WHERE char_length(btrim(s)) NOT BETWEEN 1 AND 40
            ) THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'skills: each skill is 1–40 characters';
            END IF;
            -- Stored as the vocabulary SLUG when the label names a known skill (so the directory and
            -- the search index keep matching on one spelling), otherwise as the owner's own words;
            -- de-duplicated case-insensitively while keeping the order the owner chose.
            -- The window runs over the RESOLVED value, so "Design systems" and "design-systems" are
            -- one skill, not two.
            UPDATE org.freelancer_profiles f
            SET skills = ARRAY(
                    SELECT r.v
                    FROM (
                        SELECT m.v, m.ord, row_number() OVER (PARTITION BY lower(m.v) ORDER BY m.ord) AS rn
                        FROM (
                            SELECT
                                COALESCE((
                                    SELECT sk.slug FROM org.skills sk
                                    WHERE sk.slug = lower(btrim(s.v)) OR lower(sk.label) = lower(btrim(s.v))
                                    ORDER BY (sk.slug = lower(btrim(s.v))) DESC
                                    LIMIT 1
                                ), btrim(s.v)) AS v,
                                s.ord
                            FROM jsonb_array_elements_text(v_patch -> 'skills') WITH ORDINALITY AS s (v, ord)
                        ) m
                    ) r
                    WHERE r.rn = 1
                    ORDER BY r.ord
                ),
                updated_at = now()
            WHERE f.user_id = p_owner_id;
        END IF;

        -- Experience — the whole ordered list. Rows the owner kept are updated in place (their ids
        -- survive, so nothing that links to one breaks); rows they removed are deleted.
        IF v_patch ? 'experience' THEN
            IF jsonb_typeof(v_patch -> 'experience') <> 'array' OR jsonb_array_length(v_patch -> 'experience') > 30 THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'experience: up to 30 roles';
            END IF;
            v_keep := '{}';
            v_i := 0;
            FOR v_item IN SELECT * FROM jsonb_array_elements(v_patch -> 'experience') LOOP
                IF char_length(btrim(COALESCE(v_item ->> 'org_name', ''))) NOT BETWEEN 1 AND 120
                   OR char_length(btrim(COALESCE(v_item ->> 'role', ''))) NOT BETWEEN 1 AND 120
                   OR COALESCE(v_item ->> 'start_year', '') !~ '^\d{4}$'
                   OR (NULLIF(v_item ->> 'end_year', '') IS NOT NULL AND v_item ->> 'end_year' !~ '^\d{4}$')
                   OR char_length(COALESCE(v_item ->> 'summary', '')) > 600 THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('experience.%s: check the enterprise, role and years', v_i);
                END IF;
                -- The months are optional (a role may be year-only): each a JSON integer 1–12, or
                -- null/absent. A string, a fraction or a 13 is refused, never coerced. The CASE keeps the
                -- cast from ever seeing a non-number.
                IF COALESCE(jsonb_typeof(v_item -> 'start_month'), 'null') NOT IN ('null', 'number')
                   OR COALESCE(jsonb_typeof(v_item -> 'end_month'), 'null') NOT IN ('null', 'number') THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('experience.%s: check the months', v_i);
                END IF;
                v_start_month := CASE WHEN jsonb_typeof(v_item -> 'start_month') = 'number' THEN (v_item ->> 'start_month')::numeric END;
                v_end_month := CASE WHEN jsonb_typeof(v_item -> 'end_month') = 'number' THEN (v_item ->> 'end_month')::numeric END;
                IF (v_start_month IS NOT NULL AND (v_start_month NOT BETWEEN 1 AND 12 OR v_start_month <> trunc(v_start_month)))
                   OR (v_end_month IS NOT NULL AND (v_end_month NOT BETWEEN 1 AND 12 OR v_end_month <> trunc(v_end_month))) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('experience.%s: check the months', v_i);
                END IF;
                IF v_end_month IS NOT NULL AND NULLIF(v_item ->> 'end_year', '') IS NULL THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('experience.%s: an end month needs an end year', v_i);
                END IF;
                IF v_start_month IS NOT NULL AND v_end_month IS NOT NULL
                   AND v_item ->> 'start_year' = v_item ->> 'end_year' AND v_end_month < v_start_month THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('experience.%s: the end date can''t be before the start date', v_i);
                END IF;
                -- Public copy (PRD-D17, #634, #737): refused here first so the refusal names the row, the
                -- table's trigger behind it (00001895).
                PERFORM security.fn_assert_public_copy(format('experience.%s.org_name', v_i), to_jsonb(btrim(v_item ->> 'org_name')));
                PERFORM security.fn_assert_public_copy(format('experience.%s.role', v_i), to_jsonb(btrim(v_item ->> 'role')));
                PERFORM security.fn_assert_public_copy(format('experience.%s.summary', v_i), to_jsonb(COALESCE(v_item ->> 'summary', '')));
                -- A match is kept only while the text names it (Decision #694): an id whose row is
                -- named differently -- edited text, a stale draft, a forged id -- is dropped, never
                -- refused, and the role saves as the typed employer. A business must be public and
                -- active to be matched; a directory employer wins if both arrive.
                v_match := (
                    SELECT o.id FROM org.directory_organizations o
                    WHERE o.id = org.fn_uuid_or_null (v_item ->> 'organization_id')
                      AND o.name = btrim(v_item ->> 'org_name')
                );
                v_match2 := CASE WHEN v_match IS NULL THEN (
                    SELECT b.id FROM org.business_profiles b
                    WHERE b.id = org.fn_uuid_or_null (v_item ->> 'business_id')
                      AND b.name = btrim(v_item ->> 'org_name')
                      AND b.status = 'active' AND b.visibility = 'public'
                ) END;
                v_id := NULLIF(v_item ->> 'id', '')::uuid;
                IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM org.experience_entries e WHERE e.id = v_id AND e.user_id = p_owner_id) THEN
                    UPDATE org.experience_entries e SET
                        org_name = btrim(v_item ->> 'org_name'),
                        organization_id = v_match,
                        business_id = v_match2,
                        role = btrim(v_item ->> 'role'),
                        start_year = v_item ->> 'start_year',
                        start_month = v_start_month::smallint,
                        end_year = CASE WHEN COALESCE((v_item ->> 'is_current')::boolean, false) THEN NULL ELSE NULLIF(v_item ->> 'end_year', '') END,
                        -- A current role has no end, so its end month goes with its end year.
                        end_month = CASE WHEN COALESCE((v_item ->> 'is_current')::boolean, false) THEN NULL ELSE v_end_month::smallint END,
                        is_current = COALESCE((v_item ->> 'is_current')::boolean, false),
                        summary = COALESCE(v_item ->> 'summary', ''),
                        sort_order = v_i
                    WHERE e.id = v_id;
                ELSE
                    INSERT INTO org.experience_entries (user_id, org_name, role, start_year, start_month, end_year, end_month, is_current, summary, sort_order, organization_id, business_id)
                    VALUES (
                        p_owner_id, btrim(v_item ->> 'org_name'), btrim(v_item ->> 'role'), v_item ->> 'start_year',
                        v_start_month::smallint,
                        CASE WHEN COALESCE((v_item ->> 'is_current')::boolean, false) THEN NULL ELSE NULLIF(v_item ->> 'end_year', '') END,
                        CASE WHEN COALESCE((v_item ->> 'is_current')::boolean, false) THEN NULL ELSE v_end_month::smallint END,
                        COALESCE((v_item ->> 'is_current')::boolean, false), COALESCE(v_item ->> 'summary', ''), v_i,
                        v_match, v_match2
                    )
                    RETURNING id INTO v_id;
                END IF;
                v_keep := v_keep || v_id;
                v_i := v_i + 1;
            END LOOP;
            DELETE FROM org.experience_entries e WHERE e.user_id = p_owner_id AND NOT (e.id = ANY (v_keep));
        END IF;

        IF v_patch ? 'education' THEN
            IF jsonb_typeof(v_patch -> 'education') <> 'array' OR jsonb_array_length(v_patch -> 'education') > 20 THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'education: up to 20 entries';
            END IF;
            v_keep := '{}';
            v_i := 0;
            FOR v_item IN SELECT * FROM jsonb_array_elements(v_patch -> 'education') LOOP
                IF char_length(btrim(COALESCE(v_item ->> 'school', ''))) NOT BETWEEN 1 AND 120
                   OR char_length(btrim(COALESCE(v_item ->> 'credential', ''))) NOT BETWEEN 1 AND 80
                   OR char_length(btrim(COALESCE(v_item ->> 'field', ''))) > 120
                   OR COALESCE(v_item ->> 'start_year', '') !~ '^\d{4}$'
                   OR (NULLIF(v_item ->> 'end_year', '') IS NOT NULL AND v_item ->> 'end_year' !~ '^\d{4}$') THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('education.%s: check the school, credential and years', v_i);
                END IF;
                -- The months, as a role's (Decision #695): each a JSON integer 1–12, or null/absent;
                -- a string, a fraction or a 13 is refused, never coerced.
                IF COALESCE(jsonb_typeof(v_item -> 'start_month'), 'null') NOT IN ('null', 'number')
                   OR COALESCE(jsonb_typeof(v_item -> 'end_month'), 'null') NOT IN ('null', 'number') THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('education.%s: check the months', v_i);
                END IF;
                v_start_month := CASE WHEN jsonb_typeof(v_item -> 'start_month') = 'number' THEN (v_item ->> 'start_month')::numeric END;
                v_end_month := CASE WHEN jsonb_typeof(v_item -> 'end_month') = 'number' THEN (v_item ->> 'end_month')::numeric END;
                IF (v_start_month IS NOT NULL AND (v_start_month NOT BETWEEN 1 AND 12 OR v_start_month <> trunc(v_start_month)))
                   OR (v_end_month IS NOT NULL AND (v_end_month NOT BETWEEN 1 AND 12 OR v_end_month <> trunc(v_end_month))) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('education.%s: check the months', v_i);
                END IF;
                IF v_end_month IS NOT NULL AND NULLIF(v_item ->> 'end_year', '') IS NULL THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('education.%s: an end month needs an end year', v_i);
                END IF;
                IF v_start_month IS NOT NULL AND v_end_month IS NOT NULL
                   AND v_item ->> 'start_year' = v_item ->> 'end_year' AND v_end_month < v_start_month THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('education.%s: the end date can''t be before the start date', v_i);
                END IF;
                PERFORM security.fn_assert_public_copy(format('education.%s.school', v_i), to_jsonb(btrim(v_item ->> 'school')));
                PERFORM security.fn_assert_public_copy(format('education.%s.credential', v_i), to_jsonb(btrim(v_item ->> 'credential')));
                PERFORM security.fn_assert_public_copy(format('education.%s.field', v_i), to_jsonb(btrim(COALESCE(v_item ->> 'field', ''))));
                -- The university match, kept only while `school` is its name (Decision #694).
                v_match := (
                    SELECT u.id FROM org.directory_universities u
                    WHERE u.id = org.fn_uuid_or_null (v_item ->> 'university_id')
                      AND u.name = btrim(v_item ->> 'school')
                );
                v_id := NULLIF(v_item ->> 'id', '')::uuid;
                IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM org.education_entries d WHERE d.id = v_id AND d.user_id = p_owner_id) THEN
                    UPDATE org.education_entries d SET
                        school = btrim(v_item ->> 'school'),
                        university_id = v_match,
                        credential = btrim(v_item ->> 'credential'),
                        field = btrim(COALESCE(v_item ->> 'field', '')),
                        start_year = v_item ->> 'start_year',
                        start_month = v_start_month::smallint,
                        end_year = NULLIF(v_item ->> 'end_year', ''),
                        end_month = v_end_month::smallint,
                        sort_order = v_i
                    WHERE d.id = v_id;
                ELSE
                    INSERT INTO org.education_entries (user_id, school, university_id, credential, field, start_year, start_month, end_year, end_month, sort_order)
                    VALUES (
                        p_owner_id, btrim(v_item ->> 'school'), v_match, btrim(v_item ->> 'credential'),
                        btrim(COALESCE(v_item ->> 'field', '')), v_item ->> 'start_year', v_start_month::smallint,
                        NULLIF(v_item ->> 'end_year', ''), v_end_month::smallint, v_i
                    )
                    RETURNING id INTO v_id;
                END IF;
                v_keep := v_keep || v_id;
                v_i := v_i + 1;
            END LOOP;
            DELETE FROM org.education_entries d WHERE d.user_id = p_owner_id AND NOT (d.id = ANY (v_keep));
        END IF;

        -- Certifications keep their PLATFORM verification only while the credential is the one that
        -- was checked: an unchanged name + issuer keeps `verified`; any edit to either clears it.
        IF v_patch ? 'certifications' THEN
            IF jsonb_typeof(v_patch -> 'certifications') <> 'array' OR jsonb_array_length(v_patch -> 'certifications') > 20 THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'certifications: up to 20 certifications';
            END IF;
            v_keep := '{}';
            v_i := 0;
            FOR v_item IN SELECT * FROM jsonb_array_elements(v_patch -> 'certifications') LOOP
                v_text := NULLIF(btrim(COALESCE(v_item ->> 'credential_url', '')), '');
                IF char_length(btrim(COALESCE(v_item ->> 'name', ''))) NOT BETWEEN 1 AND 120
                   OR char_length(btrim(COALESCE(v_item ->> 'issuer', ''))) NOT BETWEEN 1 AND 120
                   OR COALESCE(v_item ->> 'issued_year', '') !~ '^\d{4}$'
                   OR (NULLIF(v_item ->> 'expires_year', '') IS NOT NULL AND v_item ->> 'expires_year' !~ '^\d{4}$')
                   OR (v_text IS NOT NULL AND (v_text !~* '^https://[^\s]+$' OR char_length(v_text) > 500)) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s: check the name, issuer, years and link (https only)', v_i);
                END IF;
                v_cred := NULLIF(btrim(COALESCE(v_item ->> 'credential_id', '')), '');
                IF char_length(v_cred) > 120 THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s: the credential ID is up to 120 characters', v_i);
                END IF;
                -- The issue and expiry months (Decision #695), checked as a role's.
                IF COALESCE(jsonb_typeof(v_item -> 'issued_month'), 'null') NOT IN ('null', 'number')
                   OR COALESCE(jsonb_typeof(v_item -> 'expires_month'), 'null') NOT IN ('null', 'number') THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s: check the months', v_i);
                END IF;
                v_issued_month := CASE WHEN jsonb_typeof(v_item -> 'issued_month') = 'number' THEN (v_item ->> 'issued_month')::numeric END;
                v_expires_month := CASE WHEN jsonb_typeof(v_item -> 'expires_month') = 'number' THEN (v_item ->> 'expires_month')::numeric END;
                IF (v_issued_month IS NOT NULL AND (v_issued_month NOT BETWEEN 1 AND 12 OR v_issued_month <> trunc(v_issued_month)))
                   OR (v_expires_month IS NOT NULL AND (v_expires_month NOT BETWEEN 1 AND 12 OR v_expires_month <> trunc(v_expires_month))) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s: check the months', v_i);
                END IF;
                IF v_expires_month IS NOT NULL AND NULLIF(v_item ->> 'expires_year', '') IS NULL THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s: an expiry month needs an expiry year', v_i);
                END IF;
                IF v_issued_month IS NOT NULL AND v_expires_month IS NOT NULL
                   AND v_item ->> 'issued_year' = v_item ->> 'expires_year' AND v_expires_month < v_issued_month THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s: it can''t expire before it was issued', v_i);
                END IF;
                PERFORM security.fn_assert_public_copy(format('certifications.%s.name', v_i), to_jsonb(btrim(v_item ->> 'name')));
                PERFORM security.fn_assert_public_copy(format('certifications.%s.issuer', v_i), to_jsonb(btrim(v_item ->> 'issuer')));
                -- The link rule, not the free-text one: an issuer's verification page passes, a
                -- payment, messaging or booking host does not (#634 (A)).
                v_why := security.fn_public_link_refusal(v_text);
                IF v_why IS NOT NULL THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s.credential_url: %s', v_i, v_why),
                        DETAIL = format('certifications.%s.credential_url', v_i), HINT = 'public_copy';
                END IF;
                -- The issuer match and the catalogue certification, each kept only while its text is
                -- the matched name, the certification only under the matched issuer (Decision #694).
                v_match := (
                    SELECT i.id FROM org.directory_cert_issuers i
                    WHERE i.id = org.fn_uuid_or_null (v_item ->> 'issuer_id')
                      AND i.name = btrim(v_item ->> 'issuer')
                );
                v_match2 := (
                    SELECT k.id FROM org.certification_catalog k
                    WHERE k.id = org.fn_uuid_or_null (v_item ->> 'catalog_id')
                      AND k.name = btrim(v_item ->> 'name') AND k.issuer_id = v_match
                );
                v_id := NULLIF(v_item ->> 'id', '')::uuid;
                -- The proof is the owner's own finished, unarchived upload. A NEW one that is not is
                -- refused; the one already on the row is kept as it is, so a later archive of that
                -- file never blocks an unrelated save of the whole list.
                v_proof := org.fn_uuid_or_null (v_item ->> 'proof_file_id');
                IF v_proof IS NOT NULL
                   AND NOT EXISTS (
                       SELECT 1 FROM org.certifications c
                       WHERE c.id = v_id AND c.user_id = p_owner_id AND c.proof_file_id = v_proof
                   )
                   AND NOT EXISTS (
                       SELECT 1 FROM files.items f
                       WHERE f.id = v_proof AND f.owner_type = 'user' AND f.owner_user_id = p_owner_id
                         AND f.status = 'uploaded' AND NOT COALESCE(f.is_archived, false)
                   ) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('certifications.%s: attach a certificate from your own files', v_i);
                END IF;
                IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM org.certifications c WHERE c.id = v_id AND c.user_id = p_owner_id) THEN
                    UPDATE org.certifications c SET
                        issuer_id = v_match,
                        catalog_id = v_match2,
                        credential_id = v_cred,
                        proof_file_id = v_proof,
                        verified = c.verified AND c.name = btrim(v_item ->> 'name') AND c.issuer = btrim(v_item ->> 'issuer'),
                        verified_at = CASE
                            WHEN c.verified AND c.name = btrim(v_item ->> 'name') AND c.issuer = btrim(v_item ->> 'issuer')
                            THEN c.verified_at END,
                        name = btrim(v_item ->> 'name'),
                        issuer = btrim(v_item ->> 'issuer'),
                        issued_year = v_item ->> 'issued_year',
                        issued_month = v_issued_month::smallint,
                        expires_year = NULLIF(v_item ->> 'expires_year', ''),
                        expires_month = v_expires_month::smallint,
                        credential_url = v_text,
                        sort_order = v_i
                    WHERE c.id = v_id;
                ELSE
                    INSERT INTO org.certifications (
                        user_id, name, issuer, issuer_id, catalog_id, issued_year, issued_month, expires_year,
                        expires_month, credential_url, credential_id, proof_file_id, sort_order
                    )
                    VALUES (
                        p_owner_id, btrim(v_item ->> 'name'), btrim(v_item ->> 'issuer'), v_match, v_match2,
                        v_item ->> 'issued_year', v_issued_month::smallint, NULLIF(v_item ->> 'expires_year', ''),
                        v_expires_month::smallint, v_text, v_cred, v_proof, v_i
                    )
                    RETURNING id INTO v_id;
                END IF;
                v_keep := v_keep || v_id;
                v_i := v_i + 1;
            END LOOP;
            DELETE FROM org.certifications c WHERE c.user_id = p_owner_id AND NOT (c.id = ANY (v_keep));
        END IF;
    -- #endregion

    -- #region Team
    ELSIF p_owner_type = 'team' THEN
        IF v_patch ? 'name' AND char_length(btrim(COALESCE(v_patch ->> 'name', ''))) NOT BETWEEN 1 AND 80 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: enter a team name (80 characters or fewer)';
        END IF;
        IF v_patch ? 'visibility' AND COALESCE(v_patch ->> 'visibility', '') NOT IN ('public', 'unlisted', 'invite_only') THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'visibility: choose public, unlisted or invite only';
        END IF;
        UPDATE org.teams t SET
            name = CASE WHEN v_patch ? 'name' THEN btrim(v_patch ->> 'name') ELSE t.name END,
            headline = CASE WHEN v_patch ? 'headline' THEN btrim(COALESCE(v_patch ->> 'headline', '')) ELSE t.headline END,
            bio = CASE WHEN v_patch ? 'story' THEN jsonb_build_object('text', COALESCE(v_patch ->> 'story', '')) ELSE t.bio END,
            visibility = CASE WHEN v_patch ? 'visibility' THEN v_patch ->> 'visibility' ELSE t.visibility END,
            updated_at = now()
        WHERE t.id = p_owner_id;
    -- #endregion

    -- #region Business
    ELSIF p_owner_type = 'business' THEN
        IF v_patch ? 'name' AND char_length(btrim(COALESCE(v_patch ->> 'name', ''))) NOT BETWEEN 1 AND 80 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: enter a business name (80 characters or fewer)';
        END IF;
        UPDATE org.business_profiles b SET
            name = CASE WHEN v_patch ? 'name' THEN btrim(v_patch ->> 'name') ELSE b.name END,
            headline = CASE WHEN v_patch ? 'headline' THEN btrim(COALESCE(v_patch ->> 'headline', '')) ELSE b.headline END,
            bio = CASE WHEN v_patch ? 'story' THEN jsonb_build_object('text', COALESCE(v_patch ->> 'story', '')) ELSE b.bio END,
            address_city = CASE WHEN v_patch ? 'city' THEN NULLIF(btrim(v_patch ->> 'city'), '') ELSE b.address_city END,
            country = CASE WHEN v_patch ? 'country' THEN NULLIF(btrim(v_patch ->> 'country'), '') ELSE b.country END,
            timezone = CASE WHEN v_patch ? 'timezone' THEN NULLIF(v_patch ->> 'timezone', '') ELSE b.timezone END,
            updated_at = now()
        WHERE b.id = p_owner_id;
    -- #endregion

    -- #region Enterprise — the trading name is the only presentational field it carries
    ELSE
        IF v_patch ? 'name' AND char_length(btrim(COALESCE(v_patch ->> 'name', ''))) > 120 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: must be 120 characters or fewer';
        END IF;
        UPDATE org.enterprises o SET
            trading_name = CASE WHEN v_patch ? 'name' THEN NULLIF(btrim(v_patch ->> 'name'), '') ELSE o.trading_name END,
            address_city = CASE WHEN v_patch ? 'city' THEN NULLIF(btrim(v_patch ->> 'city'), '') ELSE o.address_city END,
            address_country = CASE WHEN v_patch ? 'country' THEN NULLIF(btrim(v_patch ->> 'country'), '') ELSE o.address_country END,
            updated_at = now()
        WHERE o.id = p_owner_id;
    END IF;
    -- #endregion

    -- #region Presentation switches (every kind)
    IF v_patch ? 'settings' THEN
        IF jsonb_typeof(v_patch -> 'settings') <> 'object' THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'settings: expected an object';
        END IF;
        INSERT INTO org.profile_settings AS ps (owner_type, owner_id, allow_avatar_expand, show_location, show_local_time)
        VALUES (
            p_owner_type, p_owner_id,
            COALESCE((v_patch -> 'settings' ->> 'allow_avatar_expand')::boolean, false),
            COALESCE((v_patch -> 'settings' ->> 'show_location')::boolean, true),
            COALESCE((v_patch -> 'settings' ->> 'show_local_time')::boolean, true)
        )
        ON CONFLICT (owner_type, owner_id) DO UPDATE SET
            allow_avatar_expand = COALESCE((v_patch -> 'settings' ->> 'allow_avatar_expand')::boolean, ps.allow_avatar_expand),
            show_location = COALESCE((v_patch -> 'settings' ->> 'show_location')::boolean, ps.show_location),
            show_local_time = COALESCE((v_patch -> 'settings' ->> 'show_local_time')::boolean, ps.show_local_time),
            updated_at = now();
    END IF;
    -- #endregion

    RETURN jsonb_build_object('ok', true);
END;
$$;

-- Point the profile photo at a new AVATAR RENDITION. The pipeline has already written the rendition
-- (service role, after the quarantine scan) — this is the step that decides whether the caller may
-- put it on this profile, and it re-checks everything about the file rather than trusting that the
-- id came from the pipeline: it must be a live, public avatar rendition in the avatars bucket,
-- belonging to this profile's owner. The previous rendition is retired (soft-deleted) so it leaves
-- every listing; its bytes stay, because nothing here is hard-deleted.
CREATE OR REPLACE FUNCTION org.set_profile_avatar(p_owner_type text, p_owner_id uuid, p_file_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prev uuid;
BEGIN
    IF auth.uid () IS NULL OR NOT org.fn_profile_manages (p_owner_type, p_owner_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'owner: you cannot edit this profile';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM files.items i
        WHERE i.id = p_file_id
          AND i.purpose = 'avatar'::files.asset_purpose
          AND i.bucket_id = 'avatars'
          AND i.visibility = 'public'::files.file_visibility
          AND i.status = 'uploaded'::files.file_status
          AND i.deleted_at IS NULL
          AND ((p_owner_type = 'user' AND i.owner_type = 'user'::files.owner_kind AND i.owner_user_id = p_owner_id)
               OR (p_owner_type <> 'user' AND i.owner_type::text = p_owner_type AND i.owner_entity_id = p_owner_id))
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'file: not a processed profile photo for this profile';
    END IF;

    IF p_owner_type = 'user' THEN
        SELECT u.avatar_file_id INTO v_prev FROM org.users_public u WHERE u.user_id = p_owner_id;
        UPDATE org.users_public SET avatar_file_id = p_file_id, updated_at = now() WHERE user_id = p_owner_id;
    ELSIF p_owner_type = 'team' THEN
        SELECT t.avatar_file_id INTO v_prev FROM org.teams t WHERE t.id = p_owner_id;
        UPDATE org.teams SET avatar_file_id = p_file_id, updated_at = now() WHERE id = p_owner_id;
    ELSIF p_owner_type = 'business' THEN
        SELECT b.logo_file_id INTO v_prev FROM org.business_profiles b WHERE b.id = p_owner_id;
        UPDATE org.business_profiles SET logo_file_id = p_file_id, updated_at = now() WHERE id = p_owner_id;
    ELSE
        SELECT o.logo_file_id INTO v_prev FROM org.enterprises o WHERE o.id = p_owner_id;
        UPDATE org.enterprises SET logo_file_id = p_file_id, updated_at = now() WHERE id = p_owner_id;
    END IF;

    IF v_prev IS NOT NULL AND v_prev <> p_file_id THEN
        UPDATE files.items SET deleted_at = now()
        WHERE id = v_prev AND purpose = 'avatar'::files.asset_purpose AND deleted_at IS NULL;
    END IF;
    RETURN jsonb_build_object('ok', true, 'file_id', p_file_id, 'previous', v_prev);
END;
$$;

-- Replace the showcase with the given slots in ONE transaction: `p_slots` is the whole grid,
-- `[{position, file_id, alt}]`, and a slot absent from it is emptied. Every file must be a live,
-- public SHOWCASE rendition of this profile's owner; slot 1 — the primary thumbnail every card
-- leads with — must be an image. Renditions that drop out of the grid are retired.
-- The door (PRD-D23, Decision #748; T&S SN4, #621 (C)): the profile service screens every slot's
-- alternative text for hate, abuse and threats, then calls this as `service_role` with the person it
-- acts for (security.fn_assume_actor). No client role executes it or the body below (00002510).
CREATE OR REPLACE FUNCTION org.save_showcase(p_actor uuid, p_owner_type text, p_owner_id uuid, p_slots jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor);
    v_out jsonb;
BEGIN
    v_out := org.fn_save_showcase (p_owner_type, p_owner_id, p_slots);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body, run as the acting user. Internal: no client role executes it (00002510).
CREATE OR REPLACE FUNCTION org.fn_save_showcase(p_owner_type text, p_owner_id uuid, p_slots jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_slot jsonb;
    v_pos integer;
    v_file uuid;
    v_mime text;
    v_before uuid[];
    v_after uuid[] := '{}';
BEGIN
    IF v_uid IS NULL OR NOT org.fn_profile_manages (p_owner_type, p_owner_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'owner: you cannot edit this profile';
    END IF;
    IF jsonb_typeof(COALESCE(p_slots, 'null'::jsonb)) <> 'array' OR jsonb_array_length(p_slots) > 6 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'slots: up to six showcase slots';
    END IF;

    SELECT COALESCE(array_agg(s.file_id), '{}') INTO v_before
    FROM org.profile_showcase_items s WHERE s.owner_type = p_owner_type AND s.owner_id = p_owner_id;

    DELETE FROM org.profile_showcase_items s WHERE s.owner_type = p_owner_type AND s.owner_id = p_owner_id;

    FOR v_slot IN SELECT * FROM jsonb_array_elements(p_slots) LOOP
        v_pos := NULLIF(v_slot ->> 'position', '')::integer;
        v_file := NULLIF(v_slot ->> 'file_id', '')::uuid;
        IF v_pos IS NULL OR v_pos NOT BETWEEN 1 AND 6 OR v_file IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'slots: every slot needs a position (1–6) and a file';
        END IF;
        IF char_length(COALESCE(v_slot ->> 'alt', '')) > 200 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('slots.%s: alternative text is 200 characters or fewer', v_pos);
        END IF;
        SELECT i.mime_type INTO v_mime
        FROM files.items i
        WHERE i.id = v_file
          AND i.purpose = 'showcase'::files.asset_purpose
          AND i.bucket_id = 'showcase'
          AND i.visibility = 'public'::files.file_visibility
          AND i.status = 'uploaded'::files.file_status
          AND i.deleted_at IS NULL
          AND ((p_owner_type = 'user' AND i.owner_type = 'user'::files.owner_kind AND i.owner_user_id = p_owner_id)
               OR (p_owner_type <> 'user' AND i.owner_type::text = p_owner_type AND i.owner_entity_id = p_owner_id));
        IF v_mime IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('slots.%s: not a processed showcase file for this profile', v_pos);
        END IF;
        IF v_pos = 1 AND v_mime NOT LIKE 'image/%' THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'slots.1: the first slot is the profile''s thumbnail and must be an image';
        END IF;
        INSERT INTO org.profile_showcase_items (owner_type, owner_id, position, file_id, alt, created_by)
        VALUES (p_owner_type, p_owner_id, v_pos, v_file, COALESCE(v_slot ->> 'alt', ''), v_uid);
        v_after := v_after || v_file;
    END LOOP;

    UPDATE files.items i SET deleted_at = now()
    WHERE i.id = ANY (v_before) AND NOT (i.id = ANY (v_after))
      AND i.purpose = 'showcase'::files.asset_purpose AND i.deleted_at IS NULL;

    RETURN jsonb_build_object('ok', true, 'slots', jsonb_array_length(p_slots));
END;
$$;

-- Create or edit ONE portfolio piece ("Selected work", Decisions #439 / #688). `p_piece` is
-- `{id?, title, client?, category?, description?, is_public, cover_file_id?, media?}`.
--
-- `media` is the piece's items in order, one to five `{file_id, kind?, caption?}`: a `file_id` that is
-- already one of this piece's items (or, on a piece written before items existed, its cover) is KEPT
-- with the kind it was stored as; any other must be a live, public SHOWCASE rendition of this person,
-- of the stated kind (`image/*` · `video/*` · `model/gltf-binary` / `model/gltf+json`), that no
-- showcase slot, listing, other piece or other item holds — the pipeline cut it for this write — so
-- retiring it later can never take media off another surface. A new piece needs `media`; an edit
-- without it keeps the items, and an edit with it replaces the list.
--
-- `cover_file_id` is the OPTIONAL still that overrides the tile: absent keeps the cover, `null`
-- clears it, an id sets it (held to the same rules, and a still). A cover that is also one of the
-- items is dropped as a cover — the item already is the tile — which is how a piece written before
-- items existed moves its cover into its first item.
--
-- Whatever this write stops holding (a dropped item, a replaced or cleared cover) is retired
-- (soft-deleted), as a replaced avatar is. Only a freelancer has a portfolio; the freelancer row is
-- locked so the 60-piece cap and the order hold under concurrent saves, and the piece's own row is
-- locked so two saves of one piece cannot interleave their item lists.
--
-- The door (PRD-D23, Decision #748; T&S SN4, #621 (C)): the profile service screens the piece's
-- title, client, category, description and captions for hate, abuse and threats, then calls this as
-- `service_role` with the person it acts for (security.fn_assume_actor). No client role executes it
-- or the body below (00002510).
CREATE OR REPLACE FUNCTION org.save_portfolio_piece(p_actor uuid, p_owner_type text, p_owner_id uuid, p_piece jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor);
    v_out jsonb;
BEGIN
    v_out := org.fn_save_portfolio_piece (p_owner_type, p_owner_id, p_piece);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body, run as the acting user. Internal: no client role executes it (00002510).
CREATE OR REPLACE FUNCTION org.fn_save_portfolio_piece(p_owner_type text, p_owner_id uuid, p_piece jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_piece jsonb := COALESCE(p_piece, '{}'::jsonb);
    v_id uuid;
    v_title text;
    v_client text;
    v_category text;
    v_description text;
    v_public boolean;
    v_cover uuid;
    v_cover_given boolean;
    v_prev_cover uuid;
    v_prev_files uuid[] := '{}';
    v_kept jsonb := '{}'::jsonb;
    v_media jsonb;
    v_entry jsonb;
    v_file uuid;
    v_kind text;
    v_caption text;
    v_mime text;
    v_files uuid[] := '{}';
    v_kinds text[] := '{}';
    v_captions text[] := '{}';
    v_final uuid[];
    v_first integer;
BEGIN
    IF v_uid IS NULL OR NOT org.fn_profile_manages (p_owner_type, p_owner_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'owner: you cannot edit this profile';
    END IF;
    IF p_owner_type <> 'user' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'owner: only a freelancer''s profile has a portfolio';
    END IF;
    PERFORM 1 FROM org.freelancer_profiles f WHERE f.user_id = p_owner_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'owner: only a freelancer''s profile has a portfolio';
    END IF;
    IF jsonb_typeof(v_piece) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'piece: expected an object';
    END IF;

    v_id := NULLIF(v_piece ->> 'id', '')::uuid;
    v_title := btrim(COALESCE(v_piece ->> 'title', ''));
    v_client := NULLIF(btrim(COALESCE(v_piece ->> 'client', '')), '');
    v_category := NULLIF(btrim(COALESCE(v_piece ->> 'category', '')), '');
    v_description := COALESCE(v_piece ->> 'description', '');
    v_public := COALESCE((v_piece ->> 'is_public')::boolean, true);
    v_cover_given := v_piece ? 'cover_file_id';
    v_cover := NULLIF(v_piece ->> 'cover_file_id', '')::uuid;
    v_media := v_piece -> 'media';
    IF v_media IS NOT NULL AND jsonb_typeof(v_media) = 'null' THEN
        v_media := NULL;
    END IF;

    IF char_length(v_title) NOT BETWEEN 1 AND 120 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'title: give the piece a title (120 characters or fewer)';
    END IF;
    IF char_length(COALESCE(v_client, '')) > 120 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'client: must be 120 characters or fewer';
    END IF;
    IF char_length(COALESCE(v_category, '')) > 60 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'category: must be 60 characters or fewer';
    END IF;
    IF char_length(v_description) > 2000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'description: must be 2,000 characters or fewer';
    END IF;
    IF v_media IS NOT NULL AND jsonb_typeof(v_media) <> 'array' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: expected a list';
    END IF;
    IF v_media IS NOT NULL AND jsonb_array_length(v_media) NOT BETWEEN 1 AND 5 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: add between one and five pictures, videos or 3D models';
    END IF;

    IF v_id IS NOT NULL THEN
        SELECT pf.cover_file_id INTO v_prev_cover
        FROM org.portfolios pf
        WHERE pf.id = v_id AND pf.user_id = p_owner_id AND pf.archived_at IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'piece: not one of your portfolio pieces';
        END IF;
        SELECT COALESCE(array_agg(m.file_id ORDER BY m.position), '{}'),
               COALESCE(jsonb_object_agg(m.file_id::text, m.kind), '{}'::jsonb)
        INTO v_prev_files, v_kept
        FROM org.portfolio_media m
        WHERE m.portfolio_id = v_id AND m.file_id IS NOT NULL;
        -- A piece written before its items existed: its cover is its one item, and may be kept as one.
        IF NOT EXISTS (SELECT 1 FROM org.portfolio_media m WHERE m.portfolio_id = v_id)
           AND v_prev_cover IS NOT NULL THEN
            v_kept := jsonb_build_object(v_prev_cover::text, 'image');
        END IF;
        IF NOT v_cover_given THEN
            v_cover := v_prev_cover;
        END IF;
    ELSE
        IF v_media IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: add a picture, a video or a 3D model';
        END IF;
        IF (SELECT count(*) FROM org.portfolios pf WHERE pf.user_id = p_owner_id AND pf.archived_at IS NULL) >= 60 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'piece: up to 60 portfolio pieces';
        END IF;
    END IF;

    IF v_media IS NOT NULL THEN
        FOR v_entry IN SELECT e FROM jsonb_array_elements(v_media) e LOOP
            IF jsonb_typeof(v_entry) <> 'object' THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: expected an object';
            END IF;
            v_file := NULLIF(v_entry ->> 'file_id', '')::uuid;
            IF v_file IS NULL THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: every item needs its file';
            END IF;
            IF v_file = ANY (v_files) THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: the same file is in the piece twice';
            END IF;
            v_caption := NULLIF(btrim(COALESCE(v_entry ->> 'caption', '')), '');
            IF char_length(COALESCE(v_caption, '')) > 200 THEN
                RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'caption: must be 200 characters or fewer';
            END IF;
            IF v_kept ? v_file::text THEN
                v_kind := v_kept ->> v_file::text;
            ELSE
                v_kind := v_entry ->> 'kind';
                IF v_kind IS NULL OR v_kind NOT IN ('image', 'video', 'model') THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: an item is a picture, a video or a 3D model';
                END IF;
                SELECT i.mime_type INTO v_mime
                FROM files.items i
                WHERE i.id = v_file
                  AND i.purpose = 'showcase'::files.asset_purpose
                  AND i.bucket_id = 'showcase'
                  AND i.visibility = 'public'::files.file_visibility
                  AND i.status = 'uploaded'::files.file_status
                  AND i.deleted_at IS NULL
                  AND i.owner_type = 'user'::files.owner_kind
                  AND i.owner_user_id = p_owner_id;
                IF v_mime IS NULL THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: not processed media for this profile';
                END IF;
                IF NOT ((v_kind = 'image' AND v_mime LIKE 'image/%')
                        OR (v_kind = 'video' AND v_mime LIKE 'video/%')
                        OR (v_kind = 'model' AND v_mime IN ('model/gltf-binary', 'model/gltf+json'))) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: that file is not the kind it was added as';
                END IF;
                IF EXISTS (SELECT 1 FROM org.profile_showcase_items s WHERE s.file_id = v_file)
                   OR EXISTS (
                       SELECT 1 FROM catalogue.listing_media m
                       WHERE v_file IN (m.file_id, m.rendition_file_id, m.poster_file_id)
                   )
                   OR EXISTS (SELECT 1 FROM org.portfolios pf WHERE pf.cover_file_id = v_file)
                   OR EXISTS (SELECT 1 FROM org.portfolio_media m WHERE m.file_id = v_file) THEN
                    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'media: that file is already in use';
                END IF;
            END IF;
            v_files := v_files || v_file;
            v_kinds := v_kinds || v_kind;
            v_captions := v_captions || v_caption;
        END LOOP;
        v_final := v_files;
    ELSE
        v_final := v_prev_files;
    END IF;

    -- The item already is the tile; a cover naming it is no override.
    IF v_cover IS NOT NULL AND v_cover = ANY (v_final) THEN
        v_cover := NULL;
    END IF;
    IF v_cover IS NOT NULL AND v_cover IS DISTINCT FROM v_prev_cover THEN
        SELECT i.mime_type INTO v_mime
        FROM files.items i
        WHERE i.id = v_cover
          AND i.purpose = 'showcase'::files.asset_purpose
          AND i.bucket_id = 'showcase'
          AND i.visibility = 'public'::files.file_visibility
          AND i.status = 'uploaded'::files.file_status
          AND i.deleted_at IS NULL
          AND i.owner_type = 'user'::files.owner_kind
          AND i.owner_user_id = p_owner_id;
        IF v_mime IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'cover: not a processed cover picture for this profile';
        END IF;
        IF v_mime NOT LIKE 'image/%' THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'cover: a portfolio cover has to be a still image';
        END IF;
        IF EXISTS (SELECT 1 FROM org.profile_showcase_items s WHERE s.file_id = v_cover)
           OR EXISTS (
               SELECT 1 FROM catalogue.listing_media m
               WHERE v_cover IN (m.file_id, m.rendition_file_id, m.poster_file_id)
           )
           OR EXISTS (
               SELECT 1 FROM org.portfolios pf
               WHERE pf.cover_file_id = v_cover AND pf.id IS DISTINCT FROM v_id
           )
           OR EXISTS (SELECT 1 FROM org.portfolio_media m WHERE m.file_id = v_cover) THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'cover: that picture is already in use';
        END IF;
    END IF;

    IF v_id IS NULL THEN
        SELECT COALESCE(min(pf.sort_order), 0) - 1 INTO v_first
        FROM org.portfolios pf WHERE pf.user_id = p_owner_id AND pf.archived_at IS NULL;
        INSERT INTO org.portfolios (user_id, title, description, client_name, category, is_public, cover_file_id, sort_order)
        VALUES (p_owner_id, v_title, v_description, v_client, v_category, v_public, v_cover, v_first)
        RETURNING id INTO v_id;
    ELSE
        UPDATE org.portfolios pf SET
            title = v_title,
            description = v_description,
            client_name = v_client,
            category = v_category,
            is_public = v_public,
            cover_file_id = v_cover
        WHERE pf.id = v_id;
    END IF;

    IF v_media IS NOT NULL THEN
        DELETE FROM org.portfolio_media m WHERE m.portfolio_id = v_id;
        INSERT INTO org.portfolio_media (portfolio_id, position, kind, file_id, caption)
        SELECT v_id, x.ord::smallint, v_kinds[x.ord], x.file, v_captions[x.ord]
        FROM unnest(v_files) WITH ORDINALITY AS x (file, ord);
    END IF;

    -- Retire what this write stopped holding: a dropped item, a replaced or cleared cover.
    UPDATE files.items i SET deleted_at = now()
    WHERE i.id = ANY (array_remove(v_prev_files || v_prev_cover, NULL))
      AND NOT (i.id = ANY (array_remove(v_final || v_cover, NULL)))
      AND i.purpose = 'showcase'::files.asset_purpose
      AND i.deleted_at IS NULL;

    RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

-- Take ONE piece off the profile. Nothing is hard-deleted: the row is stamped `archived_at`, which
-- every read leaves out, and its renditions — the cover and every item (Decision #688) — are retired
-- (soft-deleted) so they leave every listing. The item rows stay with the archived piece.
CREATE OR REPLACE FUNCTION org.archive_portfolio_piece(p_owner_type text, p_owner_id uuid, p_piece_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_cover uuid;
BEGIN
    IF auth.uid () IS NULL OR NOT org.fn_profile_manages (p_owner_type, p_owner_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'owner: you cannot edit this profile';
    END IF;
    UPDATE org.portfolios pf SET archived_at = now()
    WHERE pf.id = p_piece_id AND p_owner_type = 'user' AND pf.user_id = p_owner_id AND pf.archived_at IS NULL
    RETURNING pf.cover_file_id INTO v_cover;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'piece: not one of your portfolio pieces';
    END IF;
    UPDATE files.items i SET deleted_at = now()
    WHERE (i.id = v_cover
           OR i.id IN (SELECT m.file_id FROM org.portfolio_media m WHERE m.portfolio_id = p_piece_id))
      AND i.purpose = 'showcase'::files.asset_purpose
      AND i.deleted_at IS NULL;
    RETURN jsonb_build_object('ok', true);
END;
$$;
-- #endregion

-- #region 6. The owner's own reach (Decision #680)

-- Who looked at the CALLER's own person profile over the last `p_days` days (clamped to 1..30), as
-- aggregates only: `viewers` is the distinct signed-in people whose latest view of it falls inside the
-- window; `returning_viewers` is how many of them had ALSO viewed it before the window opened, so
-- before their first view inside it. The subject is auth.uid()'s own profile, read under either entity
-- type it renders as (`freelancer` or `user`; a person who changed persona keeps one history), never a
-- parameter, and the caller's own views are left out. Below three distinct viewers the window is
-- `floored` and both figures are NULL: the floor search.trending_entities reads behind (00001400), so
-- no lone visit can be read back.
--
-- org.recent_views keeps ONE row per viewer and profile (the first view, the latest view, a count), so
-- these two figures are all it answers exactly: the views between a person's first and latest are not
-- recorded, so there is no per-day series to give. A viewer who cleared their history, a minor
-- (search.record_view records nothing for one) and the owner themselves are absent. Definer because the
-- table is read-own (00002010); only the counts leave it.
CREATE OR REPLACE FUNCTION org.get_my_profile_reach(p_days integer DEFAULT 30)
RETURNS TABLE (window_days integer, floored boolean, viewers integer, returning_viewers integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH win AS (
        SELECT d.days, pg_catalog.now() - pg_catalog.make_interval(days => d.days) AS since
          FROM (SELECT LEAST(GREATEST(COALESCE(p_days, 30), 1), 30) AS days) d
    ),
    seen AS (
        SELECT rv.user_id,
               pg_catalog.min(rv.first_viewed_at) AS first_at,
               pg_catalog.max(rv.viewed_at) AS last_at
          FROM org.recent_views rv
         WHERE rv.entity_type IN ('freelancer', 'user')
           AND rv.entity_id = auth.uid()
           AND rv.user_id <> auth.uid()
         GROUP BY rv.user_id
    ),
    counted AS (
        SELECT pg_catalog.count(*)::integer AS viewers,
               (pg_catalog.count(*) FILTER (WHERE s.first_at < w.since))::integer AS returning_viewers
          FROM seen s, win w
         WHERE s.last_at >= w.since
    )
    SELECT w.days,
           c.viewers < 3,
           CASE WHEN c.viewers >= 3 THEN c.viewers END,
           CASE WHEN c.viewers >= 3 THEN c.returning_viewers END
      FROM win w, counted c;
$$;

COMMENT ON FUNCTION org.get_my_profile_reach(integer) IS
'The caller''s own person profile over the last p_days (1..30): distinct signed-in viewers whose latest
view is in the window, and how many had viewed before it opened. Floored (both NULL) below three
viewers. Aggregates only; the subject is auth.uid(). Decision #680.';
-- #endregion
