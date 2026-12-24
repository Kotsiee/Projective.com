-- ============================================================================
-- 00001300 functions comms channels
-- Consolidated verbatim from: 0113_get_or_create_dm_thread.sql, 0311_e7_private_channels_pii_handover.sql
-- ============================================================================

-- Serialise every "find the pair's thread, else open one" for one unordered pair of people until the
-- caller's transaction ends (CAS M5). Both doors that open a pair's DM select-then-insert, so two
-- first messages racing each other each found nothing and each minted a thread — two records for one
-- pair, which unified messaging promises never exists. A transaction-scoped advisory lock keyed on the
-- ordered pair makes the second caller wait and then find the first one's thread; unrelated pairs
-- never contend. (UNIQUE (thread_id, user_id) on dm_participants is the row-level half: it cannot say
-- "one thread per pair", which spans rows.)
CREATE OR REPLACE FUNCTION comms.fn_lock_dm_pair(p_a uuid, p_b uuid)
RETURNS void
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
    SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'comms.dm_pair:' || LEAST(p_a, p_b)::text || ':' || GREATEST(p_a, p_b)::text, 0
    ));
$$;

-- `p_subject_listing` (Decision #217(g)): the listing a buyer pressed Contact on. A thread this call
-- OPENS then becomes a `service_inquiry` about that listing; an existing service inquiry without a
-- subject gains it. A thread already under way between the pair keeps its kind — unified messaging
-- keeps one record per pair, and a DM cannot carry a subject (`ck_dm_threads_subject_inquiry`).
--
-- Answers `{ thread_id, thread_ref }`: the thread and its `cht-` address (Decision #339, ruling N1),
-- so a caller builds the conversation's URL without a second read.
CREATE OR REPLACE FUNCTION comms.get_or_create_dm_thread(
    target_user_id uuid,
    p_subject_listing uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, org, auth
AS $$
DECLARE
    v_current_user_id uuid := auth.uid();
    v_thread_id uuid;
    v_ref text;
BEGIN
    IF v_current_user_id IS NULL THEN
        RAISE EXCEPTION 'get_or_create_dm_thread: no acting user' USING ERRCODE = '42501';
    END IF;
    -- A DM with oneself would be one participant row twice, which UNIQUE (thread_id, user_id) refuses.
    IF target_user_id IS NULL OR target_user_id = v_current_user_id THEN
        RAISE EXCEPTION 'recipient: invalid' USING ERRCODE = '22023';
    END IF;

    -- The subject must be a live listing the recipient sells; otherwise a thread could claim to be
    -- about a listing that has nothing to do with them.
    IF p_subject_listing IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM catalogue.listings l
         WHERE l.id = p_subject_listing
           AND l.owner_user_id = target_user_id
           AND l.status = 'published'::catalogue.listing_status
    ) THEN
        RAISE EXCEPTION 'That listing is not on sale from this person' USING ERRCODE = '22023';
    END IF;

    -- A GROUP that happens to contain both people is not their DM: the join alone would return
    -- it (nothing requires the thread to hold ONLY these two), so a "message this person" from a
    -- profile would land in a group chat everyone else can read. A service inquiry IS the pair's
    -- thread (unified messaging, one record per pair); a group and an entity channel are not. A dm
    -- or service_inquiry never holds a third person (comms.add_dm_thread_members, PRD-C27), which
    -- is what lets this join on the two people alone.
    PERFORM comms.fn_lock_dm_pair(v_current_user_id, target_user_id);
    SELECT t.id, t.ref INTO v_thread_id, v_ref
    FROM comms.dm_threads t
    JOIN comms.dm_participants p1 ON p1.thread_id = t.id AND p1.user_id = v_current_user_id
    JOIN comms.dm_participants p2 ON p2.thread_id = t.id AND p2.user_id = target_user_id
    WHERE t.kind IN ('dm', 'service_inquiry')
    ORDER BY t.created_at, t.id
    LIMIT 1;

    IF v_thread_id IS NOT NULL THEN
        IF p_subject_listing IS NOT NULL THEN
            UPDATE comms.dm_threads t
               SET subject_listing_id = p_subject_listing
             WHERE t.id = v_thread_id AND t.kind = 'service_inquiry' AND t.subject_listing_id IS NULL;
            -- A Contact on a live listing is a marketplace act: it re-arms the window between
            -- unconnected people (T&S P2b, #622 (C)). A plain Message from a profile does not.
            PERFORM comms.fn_rearm_dm_window(v_thread_id, v_current_user_id);
        END IF;
        -- Opening the pair's conversation again brings it back for the opener only, if they had deleted it
        -- for themselves (comms.set_dm_deleted, COMMS MS5); the other person's copy is theirs to keep.
        UPDATE comms.dm_participants p
           SET deleted_at = NULL
         WHERE p.thread_id = v_thread_id AND p.user_id = v_current_user_id AND p.deleted_at IS NOT NULL;
        RETURN jsonb_build_object('thread_id', v_thread_id, 'thread_ref', v_ref);
    END IF;

    -- A block between the two opens no conversation between them (Decision #749): PB403. One already
    -- open is still answered above, so each can read what was said; comms.trg_dm_block_shield refuses a
    -- new message in it.
    PERFORM org.fn_refuse_if_blocked(v_current_user_id, target_user_id, 'message');

    INSERT INTO comms.dm_threads (created_by_user_id, kind, subject_listing_id)
    VALUES (
        v_current_user_id,
        CASE WHEN p_subject_listing IS NULL THEN 'dm' ELSE 'service_inquiry' END::comms.conversation_kind,
        p_subject_listing
    )
    RETURNING id, ref INTO v_thread_id, v_ref;

    
    INSERT INTO comms.dm_participants (thread_id, user_id)
    VALUES (v_thread_id, v_current_user_id), (v_thread_id, target_user_id);

    RETURN jsonb_build_object('thread_id', v_thread_id, 'thread_ref', v_ref);
END;
$$;

-- Does the current user belong to a given (project, stage, visibility, team) scope? Single source of
-- truth reused by has_channel_access, the channel opener and the channel lister. `p_team_id` names the
-- team a `team_private` room belongs to (PROJECTS CH2): one room per hired team, read by that team's
-- active members only, so a second team or a solo freelancer on the same stage never reads it, and a
-- talent room with no team is nobody's.
CREATE OR REPLACE FUNCTION comms.can_access_scope(
    p_project_id uuid,
    p_stage_id uuid,
    p_visibility text,
    p_team_id uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, comms, projects, org, auth
AS $$
BEGIN
    -- Whole-project channels keep the broad project gate.
    IF p_stage_id IS NULL THEN
        RETURN projects.has_project_access(p_project_id);
    END IF;

    -- Every scoped stage room requires stage-room membership first.
    IF NOT projects.has_stage_access(p_stage_id) THEN
        RETURN false;
    END IF;

    IF p_visibility = 'business_private' THEN
        -- Client side only: owner or an active (verified) member of the paying business.
        RETURN projects.can_review_project(p_project_id);
    ELSIF p_visibility = 'team_private' THEN
        -- One team's room: an active member of THAT team, while it holds a live seat on the stage.
        RETURN p_team_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM projects.stage_assignments sa
            JOIN org.team_members tm ON tm.team_id = sa.team_id
            WHERE sa.project_stage_id = p_stage_id
                AND sa.assignee_type = 'team'
                AND sa.team_id = p_team_id
                AND tm.user_id = auth.uid()
                AND tm.status = 'active'
                AND sa.status NOT IN ('released', 'cancelled', 'declined')
        );
    ELSE
        -- 'stage_all' General room: everyone with stage access.
        RETURN true;
    END IF;
END;
$$;

-- Resolve a channel row to its scope and delegate. Used by every comms RLS policy below.
CREATE OR REPLACE FUNCTION comms.has_channel_access(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, comms, projects, org, auth
AS $$
DECLARE
    v_project uuid;
    v_stage uuid;
    v_vis text;
    v_team uuid;
BEGIN
    SELECT project_id, stage_id, visibility, team_id
        INTO v_project, v_stage, v_vis, v_team
    FROM comms.project_channels
    WHERE id = p_channel_id;

    IF v_project IS NULL THEN
        RETURN false;
    END IF;

    RETURN comms.can_access_scope(v_project, v_stage, v_vis, v_team);
END;
$$;

CREATE OR REPLACE FUNCTION comms.get_or_create_project_channel(
    p_project_id uuid,
    p_stage_id uuid,
    p_name text,
    p_visibility text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, projects, org, auth
AS $$
DECLARE
    v_channel_id uuid;
    v_visibility text;
BEGIN
    -- Default scope: stage rooms open the General ('stage_all') room; project-wide channels stay
    -- 'project_all'. Existing 3-arg callers resolve here with p_visibility = NULL.
    v_visibility := COALESCE(
        p_visibility,
        CASE WHEN p_stage_id IS NULL THEN 'project_all' ELSE 'stage_all' END
    );

    IF NOT comms.can_access_scope(p_project_id, p_stage_id, v_visibility) THEN
        RAISE EXCEPTION 'You do not have access to this % channel.', v_visibility
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT id INTO v_channel_id
    FROM comms.project_channels
    WHERE project_id = p_project_id
        AND stage_id IS NOT DISTINCT FROM p_stage_id
        AND visibility = v_visibility
    LIMIT 1;

    IF v_channel_id IS NOT NULL THEN
        RETURN v_channel_id;
    END IF;

    INSERT INTO comms.project_channels (project_id, stage_id, name, visibility)
    VALUES (p_project_id, p_stage_id, p_name, v_visibility)
    RETURNING id INTO v_channel_id;

    RETURN v_channel_id;
END;
$$;

-- Ensure the three scoped rooms exist for a stage and return them with a per-row access flag plus the
-- project's protected-phase status. Channel creation is system-level (definer) so the General room can
-- be provisioned even for a caller who only belongs to one scope; message access is still RLS-gated.
CREATE OR REPLACE FUNCTION comms.get_stage_channels(p_stage_id uuid)
RETURNS TABLE (
    id uuid,
    visibility text,
    name text,
    accessible boolean,
    protected_phase boolean,
    handover_unlocked_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, projects, org, auth
AS $$
DECLARE
    v_project uuid;
    v_stage_name text;
    v_scopes text[] := ARRAY['stage_all', 'team_private', 'business_private'];
BEGIN
    -- An archived stage (projects.sanitize_single_room_topology) is gone from the product.
    SELECT ps.project_id, ps.name INTO v_project, v_stage_name
    FROM projects.project_stages ps WHERE ps.id = p_stage_id AND ps.archived_at IS NULL;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Stage not found.' USING ERRCODE = 'no_data_found';
    END IF;

    IF NOT projects.has_stage_access(p_stage_id) THEN
        RAISE EXCEPTION 'You do not have access to this stage workspace.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- A Session presents one room, its project-wide Discussion, so its stages (its sessions) are never
    -- given rooms of their own — provisioning here would undo the sanitizer on the next open. The
    -- existence test below deliberately counts archived rooms, so an archived scope is not re-created.
    -- The private rooms are comms.open_private_rooms' (eager, from the seat and stage triggers); calling
    -- it here opens them for anything older than those triggers.
    IF NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.id = v_project AND p.format::text = 'session')
        AND NOT EXISTS (
            SELECT 1 FROM comms.project_channels pc
            WHERE pc.project_id = v_project AND pc.stage_id = p_stage_id AND pc.visibility = 'stage_all'
        ) THEN
        INSERT INTO comms.project_channels (project_id, stage_id, name, visibility)
        VALUES (v_project, p_stage_id, v_stage_name, 'stage_all');
    END IF;
    PERFORM comms.open_private_rooms(p_stage_id);

    RETURN QUERY
    SELECT
        pc.id,
        pc.visibility,
        pc.name,
        comms.can_access_scope(v_project, p_stage_id, pc.visibility, pc.team_id) AS accessible,
        projects.is_protected_phase(v_project) AS protected_phase,
        (SELECT p.handover_unlocked_at FROM projects.projects p WHERE p.id = v_project)
            AS handover_unlocked_at
    FROM comms.project_channels pc
    WHERE pc.project_id = v_project
        AND pc.stage_id = p_stage_id
        AND pc.archived_at IS NULL
        AND pc.visibility IN ('stage_all', 'team_private', 'business_private')
    ORDER BY array_position(v_scopes, pc.visibility), pc.created_at;
END;
$$;

-- Open a stage's private rooms (PROJECTS CH2): one `team_private` room for each team holding a live
-- seat on it, and one `business_private` room when a business is the project's client. A client with
-- no business, and a solo freelancer, get none. EAGER: the seat, stage and project triggers below
-- (00001820) call it in the transaction that makes a room due, so every door that seats a team (an
-- accepted application or invitation, a service purchase, a publish, the seed) opens its room without
-- knowing about it; comms.get_stage_channels calls it on open for anything older. Idempotent through
-- uq_project_channels_private_room, which counts archived rooms, so a retired room is never re-opened.
-- One-room engagements get none: a Session's stages have no rooms of their own, and a Task (one_off +
-- single_stage | single_task) presents one conversation (Decision #121), as the sanitizer keeps them.
-- No caller grant (#477): reached from triggers and definers only.
CREATE OR REPLACE FUNCTION comms.open_private_rooms(p_stage_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_name text;
    v_business uuid;
BEGIN
    SELECT ps.project_id, ps.name, p.client_business_id INTO v_project, v_name, v_business
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id
        AND ps.archived_at IS NULL
        AND p.format::text <> 'session'
        AND NOT (p.format::text = 'one_off' AND p.structure_variation::text IN ('single_stage', 'single_task'));

    IF v_project IS NULL THEN
        RETURN;
    END IF;

    INSERT INTO comms.project_channels (project_id, stage_id, name, visibility, team_id)
    SELECT DISTINCT v_project, p_stage_id, v_name || ' — Team', 'team_private', sa.team_id
    FROM projects.stage_assignments sa
    WHERE sa.project_stage_id = p_stage_id
        AND sa.assignee_type = 'team'
        AND sa.team_id IS NOT NULL
        AND sa.status IN ('assigned', 'accepted')
    ON CONFLICT DO NOTHING;

    IF v_business IS NOT NULL THEN
        INSERT INTO comms.project_channels (project_id, stage_id, name, visibility)
        VALUES (v_project, p_stage_id, v_name || ' — Business', 'business_private')
        ON CONFLICT DO NOTHING;
    END IF;
END;
$$;

-- The trigger body behind comms.open_private_rooms (00001820): a team seat going live opens its stage's
-- rooms, a new stage opens its business room, and a project re-pointed at a business opens one on each
-- of its stages.
CREATE OR REPLACE FUNCTION comms.trg_open_private_rooms()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_TABLE_NAME = 'projects' THEN
        PERFORM comms.open_private_rooms(ps.id) FROM projects.project_stages ps WHERE ps.project_id = NEW.id;
    ELSIF TG_TABLE_NAME = 'project_stages' THEN
        PERFORM comms.open_private_rooms(NEW.id);
    ELSE
        PERFORM comms.open_private_rooms(NEW.project_stage_id);
    END IF;
    RETURN NULL;
END;
$$;

-- #region [pii] The protected phase's contact filter (Tier 2; Decision #147; SEC L8, L9; T&S P1d)
-- One categoriser, written twice: here, and as `packages/types/comms/pii.ts`, which Tier 1
-- (`pii-detect.ts`, the send door's pre-filter) refuses with. Both run the same pipeline:
--   1. comms.fn_pii_normalize: NFKC; every format character (\p{Cf}: zero-width joiners, bidi marks,
--      the soft hyphen) stripped; Arabic-Indic digits and the ideographic full stop folded; the vendored
--      confusables subset (Cyrillic, Greek and Latin lookalikes) folded inside any token that carries
--      an ASCII letter, digit or `@`, so a Russian sentence keeps its letters while `pаypal.me` reads
--      as `paypal.me`; `at` / `dot` spellings collapsed into an address.
--   2. comms.fn_pii_scan: twelve passes in order (emails, payment links, messaging and social links,
--      a handle beside its platform, `$cashtags`, crypto addresses, IBANs by mod-97, cards by Luhn on
--      13-19 digits, phones of 9-15 digits once separators are stripped), each rewriting its matches
--      to its `[x hidden]` placeholder. A bank word inside a placeholder (`[bank details hidden]`,
--      `[iban hidden]`) is no bank word, so a placeholder never hides the number after it (PRD-D25).
--   3. Text with no match comes back exactly as written; text with one, normalised and masked.
-- Every pattern is ASCII and spelled out, never a POSIX class, `\s` or `\w`, whose meaning moves with
-- the locale (SEC L9); the functions are STABLE, not IMMUTABLE. `pii.ts` holds the same patterns
-- character for character, and the generated `supabase/probes/pii_corpus.sql` runs the shared corpus
-- (`pii.fixtures.ts`) against these functions to prove the two agree. No client executes any of
-- them (00002510): the database masks, it is not an oracle to test evasions against.

-- Step 1. The text the categories are read from.
CREATE OR REPLACE FUNCTION comms.fn_pii_normalize(p_text text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v text;
BEGIN
    IF p_text IS NULL OR p_text = '' THEN
        RETURN p_text;
    END IF;

    v := pg_catalog.regexp_replace(
        normalize(p_text, NFKC),
        '[­؀-؅؜۝܏࢐-࢑࣢᠎​-‏‪-‮⁠-⁤⁦-⁯﻿￹-￻\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F]',
        '', 'g');
    v := pg_catalog.translate(v, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹。', '01234567890123456789.');
    -- Most text carries none of the lookalikes, and then the fold would change nothing.
    IF v ~ '[аеорсухѕіјԁӏԛԝһАВЕКМНОРСТХЅІЈҮԚԜαονρυιϳΑΒΕΖΗΙΚΜΝΟΡΤΥΧıɑɡɩ]' THEN
        SELECT COALESCE(pg_catalog.string_agg(
                   CASE WHEN t.m[1] ~ '[A-Za-z0-9@]'
                        THEN pg_catalog.translate(t.m[1],
                            'аеорсухѕіјԁӏԛԝһАВЕКМНОРСТХЅІЈҮԚԜαονρυιϳΑΒΕΖΗΙΚΜΝΟΡΤΥΧıɑɡɩ',
                            'aeopcyxsijdlqwhABEKMHOPCTXSIJYQWaovpuijABEZHIKMNOPTYXiagi')
                        ELSE t.m[1] END,
                   '' ORDER BY t.ord), '')
          INTO v
          FROM pg_catalog.regexp_matches(v, '[ \t\n\r\f\v]+|[^ \t\n\r\f\v]+', 'g') WITH ORDINALITY AS t (m, ord);
    END IF;

    v := pg_catalog.regexp_replace(v, '[ \t\n\r\f\v]*[(\[{][ \t\n\r\f\v]*at[ \t\n\r\f\v]*[)\]}][ \t\n\r\f\v]*', '@', 'gi');
    v := pg_catalog.regexp_replace(v, '[ \t\n\r\f\v]*[(\[{][ \t\n\r\f\v]*dot[ \t\n\r\f\v]*[)\]}][ \t\n\r\f\v]*', '.', 'gi');
    v := pg_catalog.regexp_replace(v, '([A-Za-z0-9._%+-])[ \t]+@[ \t]+([A-Za-z0-9])', '\1@\2', 'gi');
    v := pg_catalog.regexp_replace(v, '([A-Za-z0-9._%+-]+)[ \t]+at[ \t]+([A-Za-z0-9-]+)[ \t]+dot[ \t]+([A-Za-z0-9-]+)[ \t]+dot[ \t]+(info|biz|com|net|org|edu|gov|app|dev|xyz|io|co|me|uk|us|ca|au|de|fr|es|it|nl|in|pk|ae|ru|ai)(?![A-Za-z0-9_])', '\1@\2.\3.\4', 'gi');
    v := pg_catalog.regexp_replace(v, '([A-Za-z0-9._%+-]+)[ \t]+at[ \t]+([A-Za-z0-9-]+)[ \t]+dot[ \t]+(info|biz|com|net|org|edu|gov|app|dev|xyz|io|co|me|uk|us|ca|au|de|fr|es|it|nl|in|pk|ae|ru|ai)(?![A-Za-z0-9_])', '\1@\2.\3', 'gi');
    v := pg_catalog.regexp_replace(v, '([A-Za-z0-9._%+-]+)[ \t]+at[ \t]+((googlemail|protonmail|hotmail|outlook|yandex|icloud|proton|gmail|yahoo|zoho|aol|gmx)\.[A-Za-z]{2,}(\.[A-Za-z]{2,})?)(?![A-Za-z0-9_])', '\1@\2', 'gi');
    v := pg_catalog.regexp_replace(v, '@([A-Za-z0-9-]+)[ \t]+dot[ \t]+([A-Za-z0-9-]+)[ \t]+dot[ \t]+(info|biz|com|net|org|edu|gov|app|dev|xyz|io|co|me|uk|us|ca|au|de|fr|es|it|nl|in|pk|ae|ru|ai)(?![A-Za-z0-9_])', '@\1.\2.\3', 'gi');
    v := pg_catalog.regexp_replace(v, '@([A-Za-z0-9-]+)[ \t]+dot[ \t]+(info|biz|com|net|org|edu|gov|app|dev|xyz|io|co|me|uk|us|ca|au|de|fr|es|it|nl|in|pk|ae|ru|ai)(?![A-Za-z0-9_])', '@\1.\2', 'gi');
    RETURN v;
END;
$$;

-- The Luhn checksum over a digit string (a card number's own check digit).
CREATE OR REPLACE FUNCTION comms.fn_pii_luhn_valid(p_digits text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_sum integer := 0;
    v_d integer;
    i integer;
BEGIN
    FOR i IN 0 .. pg_catalog.length(p_digits) - 1 LOOP
        v_d := pg_catalog.ascii(pg_catalog.substr(p_digits, pg_catalog.length(p_digits) - i, 1)) - 48;
        IF i % 2 = 1 THEN
            v_d := v_d * 2;
            IF v_d > 9 THEN
                v_d := v_d - 9;
            END IF;
        END IF;
        v_sum := v_sum + v_d;
    END LOOP;
    RETURN v_sum % 10 = 0;
END;
$$;

-- ISO 13616's mod-97 check over a compact, upper-case IBAN of 15-34 characters.
CREATE OR REPLACE FUNCTION comms.fn_pii_iban_valid(p_compact text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_rearranged text;
    v_value text;
    v_rest integer := 0;
    v_code integer;
    i integer;
    j integer;
BEGIN
    IF pg_catalog.length(p_compact) < 15 OR pg_catalog.length(p_compact) > 34 THEN
        RETURN false;
    END IF;
    v_rearranged := pg_catalog.substr(p_compact, 5) || pg_catalog.substr(p_compact, 1, 4);
    FOR i IN 1 .. pg_catalog.length(v_rearranged) LOOP
        v_code := pg_catalog.ascii(pg_catalog.substr(v_rearranged, i, 1));
        v_value := CASE WHEN v_code >= 65 THEN (v_code - 55)::text ELSE pg_catalog.chr(v_code) END;
        FOR j IN 1 .. pg_catalog.length(v_value) LOOP
            v_rest := (v_rest * 10 + pg_catalog.ascii(pg_catalog.substr(v_value, j, 1)) - 48) % 97;
        END LOOP;
    END LOOP;
    RETURN v_rest = 1;
END;
$$;

-- The part of a validating pass's match that is the contact detail, as {offset from 0, length}, or
-- NULL for none. `base58`: a crypto-address shape needs a digit and a letter. `iban` / `card`: the
-- longest run of leading groups that passes mod-97 / Luhn (13-19 digits), so a number written beside
-- more capitals or digits ("… 1111 12/28") is still found. `phone`: the run without a date at either
-- end ("2026-10-29 14" is a date and an hour), refused when what is left is a dotted IP, an amount or
-- a range ("15000-20000"), and kept when it holds 9-15 digits (E.164's ceiling; #147 (e)). `bank`: a
-- bank word's match is masked from its number's first digit to its end, so the word itself stays,
-- unless that number is a date with a four-digit year ("bank details updated on 01-12-2026"). `bic`:
-- a SWIFT word's match is masked only in its code, the last run of letters and digits (Decision #683).
CREATE OR REPLACE FUNCTION comms.fn_pii_span(p_check text, p_match text)
RETURNS integer[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_sep text;
    v_groups text[];
    v_compact text;
    v_end integer;
    v_seen integer;
    v_count integer;
    v_first integer;
    v_last integer;
    v_start integer;
    v_stop integer;
    v_core text;
    v_digits integer;
    k integer;
    c_date constant text := '^([0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}|[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4})$';
    c_not_phone constant text := '^([0-9]{1,3}(\.[0-9]{1,3}){3}|[0-9]+\.[0-9]{2}|[1-9][0-9]{2,6} ?- ?[1-9][0-9]{2,6})$';
    c_full_date constant text := '^([0-9]{4}[ -][0-9]{1,2}[ -][0-9]{1,2}|[0-9]{1,2}[ -][0-9]{1,2}[ -][0-9]{4})$';
BEGIN
    IF p_check = 'base58' THEN
        RETURN CASE WHEN p_match ~ '[0-9]' AND pg_catalog.substr(p_match, 2) ~ '[A-Za-z]'
                    THEN ARRAY[0, pg_catalog.length(p_match)] END;
    END IF;

    IF p_check = 'bank' THEN
        v_start := pg_catalog.strpos(pg_catalog.regexp_replace(p_match, '[0-9]', '#', 'g'), '#');
        IF v_start = 0 OR pg_catalog.substr(p_match, v_start) ~ c_full_date THEN
            RETURN NULL;
        END IF;
        RETURN ARRAY[v_start - 1, pg_catalog.length(p_match) - v_start + 1];
    END IF;

    IF p_check = 'bic' THEN
        v_start := pg_catalog.regexp_instr(p_match, '[A-Za-z0-9]+$');
        IF v_start = 0 THEN
            RETURN NULL;
        END IF;
        RETURN ARRAY[v_start - 1, pg_catalog.length(p_match) - v_start + 1];
    END IF;

    IF p_check IN ('iban', 'card') THEN
        v_sep := CASE p_check WHEN 'iban' THEN ' ' ELSE '[ -]' END;
        v_groups := pg_catalog.regexp_split_to_array(p_match, v_sep);
        FOR k IN REVERSE pg_catalog.cardinality(v_groups) .. 1 LOOP
            v_compact := pg_catalog.array_to_string(v_groups[1:k], '');
            IF (p_check = 'iban' AND comms.fn_pii_iban_valid(v_compact))
               OR (p_check = 'card' AND pg_catalog.length(v_compact) BETWEEN 13 AND 19
                   AND comms.fn_pii_luhn_valid(v_compact)) THEN
                v_end := 0;
                v_seen := 0;
                WHILE v_seen < pg_catalog.length(v_compact) LOOP
                    v_end := v_end + 1;
                    IF pg_catalog.substr(p_match, v_end, 1) !~ v_sep THEN
                        v_seen := v_seen + 1;
                    END IF;
                END LOOP;
                RETURN ARRAY[0, v_end];
            END IF;
        END LOOP;
        RETURN NULL;
    END IF;

    IF p_check = 'phone' THEN
        v_count := pg_catalog.regexp_count(p_match, '[^ ]+');
        v_first := 1;
        v_last := v_count;
        WHILE v_first <= v_last AND pg_catalog.regexp_substr(p_match, '[^ ]+', 1, v_first) ~ c_date LOOP
            v_first := v_first + 1;
        END LOOP;
        WHILE v_last >= v_first AND pg_catalog.regexp_substr(p_match, '[^ ]+', 1, v_last) ~ c_date LOOP
            v_last := v_last - 1;
        END LOOP;
        IF v_first > v_last THEN
            RETURN NULL;
        END IF;
        v_start := pg_catalog.regexp_instr(p_match, '[^ ]+', 1, v_first);
        v_stop := pg_catalog.regexp_instr(p_match, '[^ ]+', 1, v_last, 1);
        v_core := pg_catalog.substr(p_match, v_start, v_stop - v_start);
        IF v_core ~ c_not_phone THEN
            RETURN NULL;
        END IF;
        v_digits := pg_catalog.length(pg_catalog.regexp_replace(v_core, '[^0-9]', '', 'g'));
        RETURN CASE WHEN v_digits BETWEEN 9 AND 15 THEN ARRAY[v_start - 1, v_stop - v_start] END;
    END IF;

    RAISE EXCEPTION 'comms.fn_pii_span: unknown check %', p_check USING ERRCODE = '22023';
END;
$$;

-- One pass: every match of p_pattern (flags '' or 'i') becomes p_placeholder, or, with a check, every
-- match whose comms.fn_pii_span holds has that span replaced.
CREATE OR REPLACE FUNCTION comms.fn_pii_mask_pass(
    p_text text,
    p_pattern text,
    p_flags text,
    p_check text,
    p_placeholder text
) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_out text := '';
    v_cursor integer := 1;
    v_at integer;
    v_span integer[];
    i integer;
BEGIN
    IF p_check IS NULL THEN
        RETURN pg_catalog.regexp_replace(p_text, p_pattern, p_placeholder, 'g' || p_flags);
    END IF;
    FOR i IN 1 .. pg_catalog.regexp_count(p_text, p_pattern, 1, p_flags) LOOP
        v_span := comms.fn_pii_span(p_check, pg_catalog.regexp_substr(p_text, p_pattern, 1, i, p_flags));
        CONTINUE WHEN v_span IS NULL;
        v_at := pg_catalog.regexp_instr(p_text, p_pattern, 1, i, 0, p_flags) + v_span[1];
        v_out := v_out || pg_catalog.substr(p_text, v_cursor, v_at - v_cursor) || p_placeholder;
        v_cursor := v_at + v_span[2];
    END LOOP;
    RETURN v_out || pg_catalog.substr(p_text, v_cursor);
END;
$$;

-- Steps 2 and 3: the masked text and the categories that fired, in pass order, each once. With p_only,
-- only the passes of those categories run: outside the protected phase the message triggers ask for
-- the financial ones (comms.mask_pii_financial), which chat never unlocks (Decision #683).
CREATE OR REPLACE FUNCTION comms.fn_pii_scan(
    p_text text,
    p_only text[],
    OUT masked text,
    OUT categories text[]
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v text;
    v_next text;
    r record;
BEGIN
    masked := p_text;
    categories := '{}'::text[];
    IF p_text IS NULL OR p_text = '' THEN
        RETURN;
    END IF;

    v := comms.fn_pii_normalize(p_text);
    FOR r IN
        SELECT * FROM (VALUES
        (1, 'email', '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '', NULL, '[email hidden]'),
        (2, 'payment_link', '(?<![A-Za-z0-9.-])(https?://)?([A-Za-z0-9-]+\.)*((buymeacoffee|transferwise|zellepay|payoneer|cashapp|gumroad|patreon|revolut|paypal|skrill|ko-fi|venmo|zelle|monzo|kofi)(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}|(cash\.app|cash\.me|wise\.com))(?![A-Za-z0-9-])([/?#][^ \t\n\r\f\v]*)?', 'i', NULL, '[link hidden]'),
        (3, 'contact_link', '(?<![A-Za-z0-9.-])(https?://)?([A-Za-z0-9-]+\.)*((peopleperhour|instagram|messenger|whatsapp|telegram|facebook|linkedin|snapchat|calendly|discord|twitter|wechat|tiktok|signal|fiverr|upwork|toptal|skype|viber)(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}|(freelancer\.com|threads\.net|guru\.com|cal\.com|wa\.link|line\.me|wa\.me|fb\.me|ig\.me|t\.me|m\.me|x\.com))(?![A-Za-z0-9-])([/?#][^ \t\n\r\f\v]*)?', 'i', NULL, '[link hidden]'),
        (4, 'social_handle', '(?<![A-Za-z0-9_])@[A-Za-z0-9_]([A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?[ \t]+(on|via|at|in)[ \t]+(instagram|snapchat|whatsapp|telegram|linkedin|facebook|discord|twitter|threads|tiktok|signal|wechat|insta|skype|viber|snap|ig|tg|fb)(?![A-Za-z0-9_])', 'i', NULL, '[handle hidden]'),
        (5, 'social_handle', '(?<![A-Za-z0-9_])(instagram|snapchat|whatsapp|telegram|linkedin|facebook|discord|twitter|threads|tiktok|signal|wechat|insta|skype|viber|snap|ig|tg|fb)[ \t]*((handle|account|username|user|name|tag|id)[ \t]*)?([:=-]|is)?[ \t]*@[A-Za-z0-9_]([A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?', 'i', NULL, '[handle hidden]'),
        (6, 'social_handle', '(?<![A-Za-z0-9_])(instagram|snapchat|whatsapp|telegram|linkedin|facebook|discord|twitter|tiktok|wechat|insta|skype|viber|ig|fb)[ \t]*((handle|account|username|user|name|tag|id)[ \t]*)?([:=]|is)[ \t]*[A-Za-z][A-Za-z0-9_]{1,29}([_0-9]|\.[A-Za-z0-9_])[A-Za-z0-9_.]{0,29}(?![A-Za-z0-9_])', 'i', NULL, '[handle hidden]'),
        (7, 'handle', '(?<![A-Za-z0-9_])@[A-Za-z0-9_]([A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?[ \t]+(on|via|at|in)[ \t]+(payoneer|cashapp|revolut|paypal|skrill|venmo|zelle|monzo|ko-fi|kofi)(?![A-Za-z0-9_])', 'i', NULL, '[handle hidden]'),
        (8, 'handle', '(?<![A-Za-z0-9_])(payoneer|cashapp|revolut|paypal|skrill|venmo|zelle|monzo|ko-fi|kofi)[ \t]*((handle|account|username|user|name|tag|id)[ \t]*)?([:=-]|is)?[ \t]*@[A-Za-z0-9_]([A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?', 'i', NULL, '[handle hidden]'),
        (9, 'handle', '(?<![A-Za-z0-9_])(payoneer|cashapp|revolut|paypal|skrill|venmo|zelle|monzo|ko-fi|kofi)[ \t]*((handle|account|username|user|name|tag|id)[ \t]*)?([:=]|is)[ \t]*[A-Za-z][A-Za-z0-9_-]{1,29}([_0-9-]|\.[A-Za-z0-9_])[A-Za-z0-9_.-]{0,29}(?![A-Za-z0-9_])', 'i', NULL, '[handle hidden]'),
        (10, 'handle', '\$[A-Za-z][A-Za-z0-9_]{1,}', '', NULL, '[handle hidden]'),
        (11, 'crypto', '(?<![A-Za-z0-9])0x[0-9A-Fa-f]{40}(?![A-Za-z0-9])', '', NULL, '[wallet hidden]'),
        (12, 'crypto', '(?<![A-Za-z0-9])(bc1|ltc1)[ac-hj-np-z02-9]{11,71}(?![A-Za-z0-9])', '', NULL, '[wallet hidden]'),
        (13, 'crypto', '(?<![A-Za-z0-9])[13LMT][1-9A-HJ-NP-Za-km-z]{25,34}(?![A-Za-z0-9])', '', 'base58', '[wallet hidden]'),
        (14, 'iban', '(?<![A-Za-z0-9])[A-Z]{2}[0-9]{2}( ?[A-Z0-9]){11,30}(?![A-Za-z0-9])', '', 'iban', '[iban hidden]'),
        (15, 'bank_account', '(?<![0-9])[0-9]{2}[ -]?[0-9]{2}[ -]?[0-9]{2}[^0-9A-Za-z]{1,4}[0-9]{8}(?![0-9])', '', NULL, '[bank details hidden]'),
        (16, 'bank_account', '(?<![A-Za-z])(?:(?<!\[)|(?!(bank details hidden|iban hidden)\]))(bank[ \t]+(details|account|acc|info|number|no)|banking[ \t]+details|sort[ \t-]?codes?|account[ \t]*(number|num|no)|acct?[ \t]*(number|num|no)|routing([ \t]*(number|num|no))?|a/c|iban|aba|bsb)(?![A-Za-z])[^0-9]{0,24}[0-9]([ -]?[0-9]){5,16}(?![0-9])', 'i', 'bank', '[bank details hidden]'),
        (17, 'bank_account', '(?<![A-Za-z])(account|acct|acc)[ \t]*[:#=.]?[ \t]*[0-9]([ -]?[0-9]){5,16}(?![0-9])', 'i', 'bank', '[bank details hidden]'),
        (18, 'bank_account', '(?<![A-Za-z])([Ss][Ww][Ii][Ff][Tt]|[Bb][Ii][Cc])([ \t]*([Cc][Oo][Dd][Ee]|/[ \t]*[Bb][Ii][Cc]))?[ \t]*([:=-]|[Ii][Ss])?[ \t]*[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?(?![A-Za-z0-9])', '', 'bic', '[bank details hidden]'),
        (19, 'card', '(?<![0-9])[0-9]([ -]?[0-9]){12,18}(?![0-9])', '', 'card', '[card hidden]'),
        (20, 'phone', '[+(]?[0-9][0-9 ()./_-]*[0-9]', '', 'phone', '[phone hidden]')
        ) AS p (ord, category, pattern, flags, chk, placeholder)
        ORDER BY p.ord
    LOOP
        CONTINUE WHEN p_only IS NOT NULL AND NOT r.category = ANY (p_only);
        v_next := comms.fn_pii_mask_pass(v, r.pattern, r.flags, r.chk, r.placeholder);
        CONTINUE WHEN v_next = v;
        v := v_next;
        IF NOT r.category = ANY (categories) THEN
            categories := pg_catalog.array_append(categories, r.category);
        END IF;
    END LOOP;

    IF pg_catalog.cardinality(categories) > 0 THEN
        masked := v;
    END IF;
END;
$$;

-- Every pass: the scan the categoriser and the masker read.
CREATE OR REPLACE FUNCTION comms.fn_pii_scan(p_text text, OUT masked text, OUT categories text[])
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT s.masked, s.categories FROM comms.fn_pii_scan(p_text, NULL::text[]) s;
$$;

-- The shared categoriser: which categories a text carries, in pass order. P2a's public-copy refusal
-- reads it; Tier 1 (`detectPii`) is its TypeScript twin.
CREATE OR REPLACE FUNCTION comms.fn_pii_categories(p_text text)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT s.categories FROM comms.fn_pii_scan(p_text) s;
$$;

-- The masker every Tier 2 trigger and door calls: the text with every contact and financial detail
-- replaced, and the categories that fired. Text with none comes back exactly as written.
CREATE OR REPLACE FUNCTION comms.mask_pii(p_text text)
RETURNS TABLE (masked text, categories text[])
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT s.masked, s.categories FROM comms.fn_pii_scan(p_text) s;
$$;

-- The financial kind only (PII_FINANCIAL_CATEGORIES in pii.ts): what the message triggers mask outside
-- the protected phase, because chat never unlocks a bank or payment detail (Decision #683). The twin
-- is `maskPii(text, PII_FINANCIAL_CATEGORIES)`.
CREATE OR REPLACE FUNCTION comms.mask_pii_financial(p_text text)
RETURNS TABLE (masked text, categories text[])
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT s.masked, s.categories
      FROM comms.fn_pii_scan(
          p_text, ARRAY['payment_link', 'handle', 'crypto', 'iban', 'bank_account', 'card']::text[]
      ) s;
$$;
-- #endregion

-- #region [profanity] The pre-engagement profanity mask (Decision #683; PRODUCT_SPEC §Messaging 1.C)
-- The twin of packages/types/comms/profanity.ts#maskProfanity, held to it by the shared corpus
-- (supabase/probes/pii_corpus.sql). Every token (a run of ASCII letters, digits and @ $ ! |, its
-- trailing ! and | aside) is folded (lower case, the leet table, every run of one letter to one) and
-- matched whole against the word list; a match keeps its first character as written and the rest
-- becomes '*', so the length, the punctuation and every other word stay. Words, never parts of one:
-- "Scunthorpe" and "assess" pass. IMMUTABLE: the list is spelled here, not read from a table.
CREATE OR REPLACE FUNCTION comms.mask_profanity(p_text text, OUT masked text, OUT words integer)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    c_token constant text := '[A-Za-z0-9@$!|]+';
    c_words constant text := '^((mother|cluster)?fuck(a|ah|as|ed|er|ers|es|face|faces|head|heads|in|ing|ings|of|s|tard|tards|wit|wits|y)?|(fuk|fck|fcuk|fvck|phuck)(ed|er|ers|in|ing|s)?|shit(e|s|ed|er|ers|ing|y|head|heads|hole|holes|face|bag|show)?|(bul|horse|dip|chicken)shit(s)?|wank(er|ers|ing|ed|s|y|stain)?|cunt(s|y)?|twat(s)?|bolocks|bastard(s)?|bitch(es|ing|y)?|dickhead(s)?|cocksucker(s)?|(as|arse)hole(s)?|(dumb|jack|smart)as|belend(s)?|knobhead(s)?|toser(s)?|slut(s)?|whore(s)?)$';
    v_out text := '';
    v_cursor integer := 1;
    v_at integer;
    v_token text;
    v_core text;
    v_fold text;
    i integer;
BEGIN
    masked := p_text;
    words := 0;
    IF p_text IS NULL OR p_text = '' THEN
        RETURN;
    END IF;
    FOR i IN 1 .. pg_catalog.regexp_count(p_text, c_token) LOOP
        v_token := pg_catalog.regexp_substr(p_text, c_token, 1, i);
        v_core := pg_catalog.regexp_replace(v_token, '[!|]+$', '');
        CONTINUE WHEN v_core = '';
        v_fold := pg_catalog.translate(pg_catalog.lower(v_core), '@431!|0$57', 'aaeiiiosst');
        v_fold := pg_catalog.regexp_replace(v_fold, '([a-z])\1+', '\1', 'g');
        CONTINUE WHEN v_fold !~ c_words;
        v_at := pg_catalog.regexp_instr(p_text, c_token, 1, i);
        v_out := v_out || pg_catalog.substr(p_text, v_cursor, v_at - v_cursor)
              || pg_catalog.substr(v_core, 1, 1) || pg_catalog.repeat('*', pg_catalog.length(v_core) - 1);
        v_cursor := v_at + pg_catalog.length(v_core);
        words := words + 1;
    END LOOP;
    IF words > 0 THEN
        masked := v_out || pg_catalog.substr(p_text, v_cursor);
    END IF;
END;
$$;
-- #endregion

-- The plain text a stored Delta spells: its `ops` runs' `insert`s joined in order — the SQL twin of
-- `messageDeltaText` (packages/types/projects/message-rich.ts). NULL for anything that is not the
-- normalised shape `MessageDeltaSchema` admits: an `{ ops }` envelope and nothing else, each op an
-- object with a string `insert` and at most an `attributes` object of the four marks set to `true`.
-- Strict on purpose: a key the renderer ignores (a second `text`, a mark set to a string) is still
-- stored and still readable over PostgREST and realtime, so it is as good a hiding place for a
-- phone number as a run the body does not contain (SECURITY_MODERATION_AND_AI_GAPS L2).
CREATE OR REPLACE FUNCTION comms.fn_delta_text(p_delta jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_op jsonb;
    v_text text := '';
BEGIN
    IF p_delta IS NULL OR jsonb_typeof(p_delta) <> 'object'
       OR jsonb_typeof(p_delta -> 'ops') IS DISTINCT FROM 'array'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_delta) k WHERE k <> 'ops') THEN
        RETURN NULL;
    END IF;

    FOR v_op IN SELECT e.op FROM jsonb_array_elements(p_delta -> 'ops') WITH ORDINALITY AS e(op, ord) ORDER BY e.ord LOOP
        IF jsonb_typeof(v_op) <> 'object'
           OR jsonb_typeof(v_op -> 'insert') IS DISTINCT FROM 'string'
           OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_op) k WHERE k NOT IN ('insert', 'attributes')) THEN
            RETURN NULL;
        END IF;
        IF v_op ? 'attributes' THEN
            IF jsonb_typeof(v_op -> 'attributes') <> 'object'
               OR EXISTS (
                   SELECT 1 FROM jsonb_each(v_op -> 'attributes') a
                    WHERE a.key NOT IN ('bold', 'italic', 'underline', 'strike')
                       OR a.value <> 'true'::jsonb
               ) THEN
                RETURN NULL;
            END IF;
        END IF;
        v_text := v_text || (v_op ->> 'insert');
    END LOOP;

    RETURN NULLIF(v_text, '');
END;
$$;

-- A Delta respelt over a text of the length it spells (Decision #683): each op keeps its marks and
-- takes the next `length(insert)` characters of p_text in place of its own. The profanity mask keeps
-- every length and every word boundary, so a message it masks keeps its formatting this way, where a
-- contact or financial placeholder (a new length) drops the Delta instead. NULL for a NULL Delta, and
-- when the Delta does not spell a text of p_text's length. Callers have already held the Delta to the
-- body with comms.fn_delta_text.
CREATE OR REPLACE FUNCTION comms.fn_delta_respell(p_delta jsonb, p_text text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_op jsonb;
    v_ops jsonb := '[]'::jsonb;
    v_at integer := 1;
    v_len integer;
BEGIN
    IF p_delta IS NULL OR p_text IS NULL OR jsonb_typeof(p_delta -> 'ops') IS DISTINCT FROM 'array' THEN
        RETURN NULL;
    END IF;
    FOR v_op IN SELECT e.op FROM jsonb_array_elements(p_delta -> 'ops') WITH ORDINALITY AS e(op, ord) ORDER BY e.ord LOOP
        v_len := pg_catalog.length(v_op ->> 'insert');
        IF v_len IS NULL THEN
            RETURN NULL;
        END IF;
        v_ops := v_ops || pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_set(v_op, '{insert}', pg_catalog.to_jsonb(pg_catalog.substr(p_text, v_at, v_len)))
        );
        v_at := v_at + v_len;
    END LOOP;
    IF v_at - 1 <> pg_catalog.length(p_text) THEN
        RETURN NULL;
    END IF;
    RETURN pg_catalog.jsonb_build_object('ops', v_ops);
END;
$$;

-- BEFORE INSERT OR UPDATE gate: mask + flag the contact and financial details in a message sent while
-- the parent project is in its protected phase, and the financial ones (comms.mask_pii_financial) in
-- every other phase, since chat never unlocks a bank or payment detail (Decision #683). This is the
-- authoritative enforcement point — it fires for every insert path (service or direct) and for every
-- edit of `body` / `body_delta`, since the sender's column grant (00002520) lets them rewrite a stored
-- body. An edit's categories add to the row's, never replace them. Then, while the room is
-- pre-engagement (comms.fn_is_pre_engagement), profanity is masked (comms.mask_profanity); that mask
-- keeps every length, so the Delta is respelt over it (comms.fn_delta_respell) and keeps its marks.
--
-- A masked message also LOSES its formatting (`body_delta := NULL`). The Delta spells the ORIGINAL
-- words run by run, so leaving it in place would keep every address and number this trigger just
-- hid readable one column over. It is not masked op by op instead, because a contact detail can
-- straddle formatting runs — a bold area code, an italic domain — and the patterns match the JOINED
-- text: a per-run pass misses exactly the split ones, and mapping the masked text back onto the runs
-- would have to invent where each mark now begins and ends inside a placeholder. So the message
-- renders plain. Losing the bold on a sentence is the cheap failure here; a leaked phone number is
-- not. (The read side would also discard the stale Delta, which no longer spells the body — but the
-- original words must not be STORED, not merely go unrendered.)
--
-- The Delta must also AGREE with the body before the mask ever looks at it (Delta smuggling, SEC L2):
-- the mask reads only `body`, so `body: "hi"` beside a Delta that spells a phone number would pass
-- untouched, and an empty body skipped the gate entirely. A Delta that does not spell the stored body
-- exactly (comms.fn_delta_text) is dropped on every write, in every phase — every writer already
-- sends an agreeing one (`messageDeltaText(delta) === body`), and the read side discards a disagreeing
-- one anyway, so the only Delta this ever removes is one no reader would render.
CREATE OR REPLACE FUNCTION comms.tg_mask_message_pii()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, projects
AS $$
DECLARE
    v_project uuid;
    v_masked text;
    v_cats text[];
    v_words integer;
BEGIN
    IF NEW.body_delta IS NOT NULL
       AND (coalesce(NEW.body, '') = '' OR comms.fn_delta_text(NEW.body_delta) IS DISTINCT FROM NEW.body) THEN
        NEW.body_delta := NULL;
    END IF;

    IF NEW.body IS NULL OR NEW.body = '' THEN
        RETURN NEW;
    END IF;

    SELECT project_id INTO v_project FROM comms.project_channels WHERE id = NEW.channel_id;
    IF v_project IS NOT NULL AND projects.is_protected_phase(v_project) THEN
        SELECT m.masked, m.categories INTO v_masked, v_cats FROM comms.mask_pii(NEW.body) m;
    ELSE
        SELECT m.masked, m.categories INTO v_masked, v_cats FROM comms.mask_pii_financial(NEW.body) m;
    END IF;
    IF array_length(v_cats, 1) IS NOT NULL THEN
        NEW.body := v_masked;
        NEW.body_delta := NULL;
        NEW.pii_masked := true;
        NEW.pii_categories := CASE WHEN TG_OP = 'UPDATE'
            THEN ARRAY(SELECT DISTINCT c FROM unnest(coalesce(OLD.pii_categories, '{}') || v_cats) c)
            ELSE v_cats END;
    END IF;

    SELECT p.masked, p.words INTO v_masked, v_words FROM comms.mask_profanity(NEW.body) p;
    IF v_words > 0 AND comms.fn_is_pre_engagement('room', NEW.channel_id, NEW.sender_user_id) THEN
        NEW.body := v_masked;
        NEW.body_delta := comms.fn_delta_respell(NEW.body_delta, v_masked);
    END IF;

    RETURN NEW;
END;
$$;

-- #region The protected phase beyond an engagement (T&S P2b; Decision #340 ruling T1, #622 (B), (C))
-- A conversation is protected while its people are working together (comms.fn_dm_protected_project,
-- below) and in two more cases, read by the one predicate comms.fn_dm_is_protected:
--   the marketplace window  a conversation whose people were not connected when it opened, or that a
--                           marketplace act reopened between unconnected people, is protected for
--                           `protected_marketplace_window_days` (30) from that moment, closing early
--                           at the pair's first escrow funding after it (from then on the engagement
--                           holds until the Unlock);
--   the cooling-off         an application or invitation between them ended without the work going
--                           ahead inside `protected_cooling_off_days` (projects.fn_cooling_off_projects).
-- The database decides both from facts it holds, never from a client-supplied origin: the window is
-- stamped on comms.dm_threads by comms.tg_arm_dm_window when a person joins a conversation, and
-- re-armed by the openers that reuse a pair's thread for a marketplace reason
-- (comms.fn_rearm_dm_window). Clients cannot write either column (trg_dm_threads_derived).

-- The marketplace window, in days: security.platform_params `protected_marketplace_window_days`
-- (00005001), 30 when it is missing, not a whole number, or out of 1..9999. Internal.
CREATE OR REPLACE FUNCTION comms.fn_marketplace_window_days()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT (p.value #>> '{}')::integer
          FROM security.platform_params p
         WHERE p.key = 'protected_marketplace_window_days'
           AND (p.value #>> '{}') ~ '^[1-9][0-9]{0,3}$'
    ), 30);
$$;

-- Were two people connected at an instant (Decision #622 (C))? They share an active team, business or
-- enterprise (as a member or its owner), have completed a project together, or follow each other with
-- BOTH follows made at least `protected_marketplace_window_days` before that instant: a follow is two
-- clicks and could be made a second before the conversation to skip the window. Memberships and
-- projects are read as they stand. Internal.
CREATE OR REPLACE FUNCTION comms.fn_dm_pair_connected(
    p_a uuid,
    p_b uuid,
    p_at timestamptz DEFAULT pg_catalog.now()
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_a IS NOT NULL AND p_b IS NOT NULL AND p_a <> p_b AND (
        EXISTS (
            SELECT 1
              FROM (SELECT m.team_id FROM org.team_members m WHERE m.user_id = p_a AND m.status = 'active'
                    UNION SELECT t.id FROM org.teams t WHERE t.owner_user_id = p_a) x
             WHERE EXISTS (SELECT 1 FROM org.team_members m
                            WHERE m.team_id = x.team_id AND m.user_id = p_b AND m.status = 'active')
                OR EXISTS (SELECT 1 FROM org.teams t WHERE t.id = x.team_id AND t.owner_user_id = p_b)
        )
        OR EXISTS (
            SELECT 1
              FROM (SELECT m.business_id FROM org.business_members m WHERE m.user_id = p_a AND m.status = 'active'
                    UNION SELECT b.id FROM org.business_profiles b WHERE b.owner_user_id = p_a) x
             WHERE EXISTS (SELECT 1 FROM org.business_members m
                            WHERE m.business_id = x.business_id AND m.user_id = p_b AND m.status = 'active')
                OR EXISTS (SELECT 1 FROM org.business_profiles b WHERE b.id = x.business_id AND b.owner_user_id = p_b)
        )
        OR EXISTS (
            SELECT 1
              FROM (SELECT m.enterprise_id FROM org.enterprise_members m WHERE m.user_id = p_a AND m.status = 'active'
                    UNION SELECT e.id FROM org.enterprises e WHERE e.owner_user_id = p_a) x
             WHERE EXISTS (SELECT 1 FROM org.enterprise_members m
                            WHERE m.enterprise_id = x.enterprise_id AND m.user_id = p_b AND m.status = 'active')
                OR EXISTS (SELECT 1 FROM org.enterprises e WHERE e.id = x.enterprise_id AND e.owner_user_id = p_b)
        )
        OR EXISTS (
            SELECT 1
              FROM projects.projects p
             WHERE p.status = 'completed'::public.project_status
               AND p.id IN (SELECT e.project_id FROM projects.fn_engaged_projects(p_a) e)
               AND p.id IN (SELECT e.project_id FROM projects.fn_engaged_projects(p_b) e)
        )
        OR (
            EXISTS (SELECT 1 FROM org.profile_follows f
                     WHERE f.follower_user_id = p_a AND f.target_entity_type = 'user' AND f.target_entity_id = p_b
                       AND f.created_at <= p_at - pg_catalog.make_interval(days => comms.fn_marketplace_window_days()))
            AND EXISTS (SELECT 1 FROM org.profile_follows f
                         WHERE f.follower_user_id = p_b AND f.target_entity_type = 'user' AND f.target_entity_id = p_a
                           AND f.created_at <= p_at - pg_catalog.make_interval(days => comms.fn_marketplace_window_days()))
        )
    );
$$;

-- Is someone in this conversation, other than p_user, a person p_user was not connected to at p_at?
-- Internal.
CREATE OR REPLACE FUNCTION comms.fn_dm_has_unconnected(p_thread_id uuid, p_user uuid, p_at timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM comms.dm_participants o
         WHERE o.thread_id = p_thread_id
           AND o.user_id <> p_user
           AND NOT comms.fn_dm_pair_connected(p_user, o.user_id, p_at)
    );
$$;

-- Arm a conversation's marketplace window at p_at: `marketplace_window_armed_at` moves forward to it,
-- and `marketplace_window_until` to p_at + the window unless it already reaches further
-- (GREATEST(existing, p_at + dial), #622 (C)). Never an entity channel. Internal.
CREATE OR REPLACE FUNCTION comms.fn_arm_dm_window(p_thread_id uuid, p_at timestamptz)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE comms.dm_threads t
       SET marketplace_window_armed_at = GREATEST(COALESCE(t.marketplace_window_armed_at, p_at), p_at),
           marketplace_window_until = GREATEST(
               COALESCE(t.marketplace_window_until, p_at + pg_catalog.make_interval(days => comms.fn_marketplace_window_days())),
               p_at + pg_catalog.make_interval(days => comms.fn_marketplace_window_days())
           )
     WHERE t.id = p_thread_id
       AND t.kind <> 'entity_channel'::comms.conversation_kind;
$$;

-- AFTER INSERT on comms.dm_participants (00001840): a person joining a conversation, at their
-- `joined_at` (a seeded history keeps its own; a live join is now), arms its window when they and
-- someone already in it were not connected then. A DM's two rows, a new group's members and a member
-- added later all pass here, so no opener can skip it, and a group of strangers is held like a cold
-- DM. Once the window is armed at that instant, the rest of the statement's rows are not checked
-- again. Never an entity channel: its people are its workspace's members.
CREATE OR REPLACE FUNCTION comms.tg_arm_dm_window()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_kind comms.conversation_kind;
    v_armed timestamptz;
    v_at timestamptz := LEAST(COALESCE(NEW.joined_at, pg_catalog.now()), pg_catalog.now());
BEGIN
    SELECT t.kind, t.marketplace_window_armed_at INTO v_kind, v_armed
      FROM comms.dm_threads t WHERE t.id = NEW.thread_id;
    IF v_kind IS NULL OR v_kind = 'entity_channel'::comms.conversation_kind THEN
        RETURN NULL;
    END IF;
    IF v_armed IS NOT NULL AND v_armed >= v_at THEN
        RETURN NULL;
    END IF;
    IF comms.fn_dm_has_unconnected(NEW.thread_id, NEW.user_id, v_at) THEN
        PERFORM comms.fn_arm_dm_window(NEW.thread_id, v_at);
    END IF;
    RETURN NULL;
END;
$$;

-- An opener that REUSES a pair's conversation for a marketplace reason (a Contact on a live listing,
-- comms.send_request_message, a quote request) re-arms its window now when p_actor and someone in it
-- are not connected now (#622 (C)). A plain "Message" from a profile never calls it. Internal.
CREATE OR REPLACE FUNCTION comms.fn_rearm_dm_window(p_thread_id uuid, p_actor uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_actor IS NULL OR p_thread_id IS NULL THEN
        RETURN;
    END IF;
    IF comms.fn_dm_has_unconnected(p_thread_id, p_actor, pg_catalog.now()) THEN
        PERFORM comms.fn_arm_dm_window(p_thread_id, pg_catalog.now());
    END IF;
END;
$$;

-- Is a conversation inside its marketplace window for a message by p_sender? Until
-- `marketplace_window_until`, unless the sender and another person in it are both parties to a project
-- (projects.fn_engaged_projects) one of whose stages had an escrow funded after the window was last
-- armed: from that funding the engagement's own phase holds, until the Unlock (#622 (C), P2b step 3).
-- Internal.
CREATE OR REPLACE FUNCTION comms.fn_dm_window_open(p_thread_id uuid, p_sender uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT t.marketplace_window_until > pg_catalog.now()
               AND NOT EXISTS (
                   SELECT 1
                     FROM finance.escrows e
                     JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                    WHERE e.created_at > t.marketplace_window_armed_at
                      AND ps.project_id IN (SELECT x.project_id FROM projects.fn_engaged_projects(p_sender) x)
                      AND EXISTS (
                          SELECT 1
                            FROM comms.dm_participants o
                           CROSS JOIN LATERAL projects.fn_engaged_projects(o.user_id) y
                           WHERE o.thread_id = t.id AND o.user_id <> p_sender AND y.project_id = ps.project_id
                      )
               )
          FROM comms.dm_threads t
         WHERE t.id = p_thread_id
    ), false);
$$;

-- Is a conversation inside a cooling-off for a message by p_sender? An application or invitation
-- between the sender and another person in it ended without the work going ahead inside
-- `protected_cooling_off_days`: one of them made or received it (projects.fn_cooling_off_projects)
-- and the other is a party to its project. Never an entity channel. Internal.
CREATE OR REPLACE FUNCTION comms.fn_dm_cooling_off(p_thread_id uuid, p_sender uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM comms.dm_participants o
          JOIN comms.dm_threads t ON t.id = o.thread_id
         WHERE o.thread_id = p_thread_id
           AND o.user_id <> p_sender
           AND t.kind <> 'entity_channel'::comms.conversation_kind
           AND (
               EXISTS (SELECT 1 FROM projects.fn_cooling_off_projects(p_sender) c
                         JOIN projects.fn_engaged_projects(o.user_id) e ON e.project_id = c.project_id)
               OR EXISTS (SELECT 1 FROM projects.fn_engaged_projects(p_sender) e
                            JOIN projects.fn_cooling_off_projects(o.user_id) c ON c.project_id = e.project_id)
           )
    );
$$;
-- #endregion

-- The protected engagement a DM falls under, or NULL. The message's own `project_id` when that
-- project is still protected; otherwise a live, protected project the sender and another member of
-- the thread are BOTH party to. A client cannot opt a message out: omitting `project_id` only sends
-- the lookup to the derivation, and naming an unrelated project can only add masking.
--
-- "Protected" is projects.fn_dm_engagement_protected: the project's protected phase
-- (projects.is_protected_phase, which only the Unlock ends), save that a cancelled project lifts once
-- the cooling-off has run from its cancellation (T&S P2b, ruling T1). Cancelling never lifts it at
-- once: an owner may set `cancelled` at any time, and the people they were negotiating with stay
-- protected (SEC L4 (c)). Who counts as party to a project is
-- projects.fn_engaged_projects, which includes the client business's active members (L4 (a)).
CREATE OR REPLACE FUNCTION comms.fn_dm_protected_project(
    p_thread_id uuid,
    p_sender uuid,
    p_project_id uuid
) RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, comms, projects
AS $$
    SELECT COALESCE(
        (SELECT p.id FROM projects.projects p
          WHERE p.id = p_project_id AND projects.fn_dm_engagement_protected(p.id)),
        (SELECT p.id
           FROM projects.projects p
          WHERE projects.fn_dm_engagement_protected(p.id)
            AND p.id IN (SELECT e.project_id FROM projects.fn_engaged_projects(p_sender) e)
            AND p.id IN (
                SELECT e.project_id
                  FROM comms.dm_participants o
                  CROSS JOIN LATERAL projects.fn_engaged_projects(o.user_id) e
                 WHERE o.thread_id = p_thread_id AND o.user_id <> p_sender
            )
          LIMIT 1)
    );
$$;

-- THE protected-phase predicate for a direct message (T&S P2b step 5): the DM mask
-- (comms.tg_mask_dm_message_pii), the send door's phase question (comms.fn_send_is_protected, Tier 1)
-- and Tier 3's enqueue all read this one function, so Tier 1 refuses exactly where Tier 2 masks. A
-- message by p_sender in p_thread_id, filed under p_project_id (or NULL), is protected when its
-- people are working together on a protected engagement (comms.fn_dm_protected_project), when the
-- conversation is inside its marketplace window (comms.fn_dm_window_open), or inside a cooling-off
-- (comms.fn_dm_cooling_off). A stage room's phase is projects.is_protected_phase, unchanged. Internal.
CREATE OR REPLACE FUNCTION comms.fn_dm_is_protected(
    p_thread_id uuid,
    p_sender uuid,
    p_project_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT comms.fn_dm_protected_project(p_thread_id, p_sender, p_project_id) IS NOT NULL
        OR comms.fn_dm_window_open(p_thread_id, p_sender)
        OR comms.fn_dm_cooling_off(p_thread_id, p_sender);
$$;

-- #region [pre-engagement] Before a funded engagement (Decision #683; PRODUCT_SPEC §Messaging 1.C)
-- A conversation that is not yet a collaboration has its profanity masked: its sender and someone in
-- it were not connected (comms.fn_dm_pair_connected: a shared team, business or enterprise, a
-- completed project, or a long-standing mutual follow) and have never had an escrow on a project both
-- are party to. From the first funded stage between them, the engagement the platform exists for, the
-- words are their own. Never a personal project, never an entity channel. Both message masks read
-- comms.fn_is_pre_engagement; the send door asks comms.fn_send_is_pre_engagement, below. "Funded" is
-- any escrow row in any status, as comms.fn_dm_window_open reads it.

-- Has a project ever had an escrow? Internal.
CREATE OR REPLACE FUNCTION comms.fn_project_ever_funded(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id
    );
$$;

-- Have two people ever had an escrow on a project both are party to (projects.fn_engaged_projects)?
-- Internal.
CREATE OR REPLACE FUNCTION comms.fn_pair_ever_funded(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM projects.fn_engaged_projects(p_a) a
          JOIN projects.fn_engaged_projects(p_b) b ON b.project_id = a.project_id
         WHERE comms.fn_project_ever_funded(a.project_id)
    );
$$;

-- The people a project is shared with: projects.fn_engaged_projects turned around. Its owner and
-- client; the client business's owner and active members; freelancer participants, and the owners and
-- active members of business participants; freelancers assigned to a stage and the active members of
-- teams assigned to one; pending or accepted invitees and applicants. Internal.
CREATE OR REPLACE FUNCTION comms.fn_project_people(p_project_id uuid)
RETURNS TABLE (user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.owner_user_id FROM projects.projects p WHERE p.id = p_project_id
    UNION
    SELECT p.client_user_id FROM projects.projects p WHERE p.id = p_project_id
    UNION
    SELECT bp.owner_user_id FROM projects.projects p
      JOIN org.business_profiles bp ON bp.id = p.client_business_id
     WHERE p.id = p_project_id
    UNION
    SELECT bm.user_id FROM projects.projects p
      JOIN org.business_members bm ON bm.business_id = p.client_business_id
     WHERE p.id = p_project_id AND bm.status = 'active'
    UNION
    SELECT pp.profile_id FROM projects.project_participants pp
     WHERE pp.project_id = p_project_id AND pp.profile_type = 'freelancer'
    UNION
    SELECT bp.owner_user_id FROM projects.project_participants pp
      JOIN org.business_profiles bp ON bp.id = pp.profile_id
     WHERE pp.project_id = p_project_id AND pp.profile_type = 'business'
    UNION
    SELECT bm.user_id FROM projects.project_participants pp
      JOIN org.business_members bm ON bm.business_id = pp.profile_id
     WHERE pp.project_id = p_project_id AND pp.profile_type = 'business' AND bm.status = 'active'
    UNION
    SELECT sa.freelancer_profile_id FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
     WHERE ps.project_id = p_project_id AND sa.assignee_type = 'freelancer'
       AND sa.status NOT IN ('declined', 'cancelled', 'released')
    UNION
    SELECT tm.user_id FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
      JOIN org.team_members tm ON tm.team_id = sa.team_id
     WHERE ps.project_id = p_project_id AND sa.assignee_type = 'team' AND tm.status = 'active'
       AND sa.status NOT IN ('declined', 'cancelled', 'released')
    UNION
    SELECT i.target_user_id FROM projects.project_invitations i
     WHERE i.project_id = p_project_id AND i.status IN ('pending', 'accepted')
    UNION
    SELECT a.applicant_user_id FROM projects.project_applications a
     WHERE a.project_id = p_project_id AND a.status IN ('pending', 'accepted');
$$;

-- THE pre-engagement predicate. A message by p_sender into p_container is pre-engagement when:
--   'room'    p_container is a project channel whose project is not personal, has never had an
--             escrow, and is shared with someone (comms.fn_project_people) the sender is not
--             connected to;
--   'thread'  p_container is a conversation, never an entity channel, with someone the sender is not
--             connected to and has never had an escrow with (comms.fn_pair_ever_funded).
-- Connection is read as it stands now. Any other kind raises 22023. Internal.
CREATE OR REPLACE FUNCTION comms.fn_is_pre_engagement(p_kind text, p_container uuid, p_sender uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
BEGIN
    IF p_kind = 'room' THEN
        SELECT pc.project_id INTO v_project FROM comms.project_channels pc WHERE pc.id = p_container;
        RETURN v_project IS NOT NULL
           AND NOT COALESCE((SELECT p.is_personal FROM projects.projects p WHERE p.id = v_project), true)
           AND NOT comms.fn_project_ever_funded(v_project)
           AND EXISTS (
               SELECT 1 FROM comms.fn_project_people(v_project) x
                WHERE x.user_id IS NOT NULL
                  AND x.user_id <> p_sender
                  AND NOT comms.fn_dm_pair_connected(p_sender, x.user_id, pg_catalog.now())
           );
    END IF;

    IF p_kind = 'thread' THEN
        RETURN EXISTS (
            SELECT 1
              FROM comms.dm_participants o
              JOIN comms.dm_threads t ON t.id = o.thread_id
             WHERE o.thread_id = p_container
               AND o.user_id <> p_sender
               AND t.kind <> 'entity_channel'::comms.conversation_kind
               AND NOT comms.fn_dm_pair_connected(p_sender, o.user_id, pg_catalog.now())
               AND NOT comms.fn_pair_ever_funded(p_sender, o.user_id)
        );
    END IF;

    RAISE EXCEPTION 'Unknown conversation kind.' USING ERRCODE = '22023';
END;
$$;
-- #endregion

-- BEFORE INSERT OR UPDATE gate for direct messages: the same mask + flag comms.tg_mask_message_pii applies to
-- a stage room. Contact details are masked whenever comms.fn_dm_is_protected holds: a protected
-- engagement (a hiring request, an application, two parties already working together), the
-- conversation's marketplace window, or a cooling-off (T&S P2b); financial details in every phase
-- (Decision #683). A masked body drops its formatting for the reason stated on that function: the
-- Delta spells the unmasked words. A Delta that does not spell the body is dropped first, in every
-- phase, for the Delta-smuggling reason given there. Then profanity is masked while the conversation
-- is pre-engagement (comms.fn_is_pre_engagement), the Delta respelt over it as in a room.
CREATE OR REPLACE FUNCTION comms.tg_mask_dm_message_pii()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, projects
AS $$
DECLARE
    v_masked text;
    v_cats text[];
    v_words integer;
BEGIN
    IF NEW.body_delta IS NOT NULL
       AND (coalesce(NEW.body, '') = '' OR comms.fn_delta_text(NEW.body_delta) IS DISTINCT FROM NEW.body) THEN
        NEW.body_delta := NULL;
    END IF;

    IF NEW.body IS NULL OR NEW.body = '' THEN
        RETURN NEW;
    END IF;

    IF comms.fn_dm_is_protected(NEW.thread_id, NEW.sender_user_id, NEW.project_id) THEN
        SELECT m.masked, m.categories INTO v_masked, v_cats FROM comms.mask_pii(NEW.body) m;
    ELSE
        SELECT m.masked, m.categories INTO v_masked, v_cats FROM comms.mask_pii_financial(NEW.body) m;
    END IF;
    IF array_length(v_cats, 1) IS NOT NULL THEN
        NEW.body := v_masked;
        NEW.body_delta := NULL;
        NEW.pii_masked := true;
        NEW.pii_categories := CASE WHEN TG_OP = 'UPDATE'
            THEN ARRAY(SELECT DISTINCT c FROM unnest(coalesce(OLD.pii_categories, '{}') || v_cats) c)
            ELSE v_cats END;
    END IF;

    SELECT p.masked, p.words INTO v_masked, v_words FROM comms.mask_profanity(NEW.body) p;
    IF v_words > 0 AND comms.fn_is_pre_engagement('thread', NEW.thread_id, NEW.sender_user_id) THEN
        NEW.body := v_masked;
        NEW.body_delta := comms.fn_delta_respell(NEW.body_delta, v_masked);
    END IF;

    RETURN NEW;
END;
$$;

-- #region [tier3] Tier 3's enqueue (T&S SN6; Decision #340, ruling T2 with T2.2; SEC T3-1, T3-4)
-- AFTER INSERT OR UPDATE OF body on both message tables (00001840). A message with a body, sent where
-- the one protected predicate holds (a stage room: projects.is_protected_phase, the room mask's own
-- question; a direct message: comms.fn_dm_is_protected, PRODUCT_SPEC's whole protected phase, the
-- marketplace window and the cooling-off included), is queued for Tier 3 (ops.moderation_queue). Tier
-- 2 has already run (BEFORE), so a row it masked is queued as a 'near_miss' and any other as 'unmasked'
-- (T3-4). An edit that changes the body queues it again, from the start (T3-1). Nothing else is
-- written: the body stays in its table and the drain reads it there. Outside the phase, nothing.
CREATE OR REPLACE FUNCTION comms.tg_enqueue_tier3()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_protected boolean;
BEGIN
    IF NEW.body IS NULL OR NEW.body = '' OR NEW.deleted_at IS NOT NULL
       OR (TG_OP = 'UPDATE' AND NEW.body IS NOT DISTINCT FROM OLD.body) THEN
        RETURN NULL;
    END IF;
    IF TG_TABLE_NAME = 'project_messages' THEN
        SELECT c.project_id INTO v_project FROM comms.project_channels c WHERE c.id = NEW.channel_id;
        v_protected := v_project IS NOT NULL AND projects.is_protected_phase(v_project);
    ELSE
        v_protected := comms.fn_dm_is_protected(NEW.thread_id, NEW.sender_user_id, NEW.project_id);
    END IF;
    IF NOT COALESCE(v_protected, false) THEN
        RETURN NULL;
    END IF;
    INSERT INTO ops.moderation_queue (message_kind, message_id, reason)
    VALUES (CASE TG_TABLE_NAME WHEN 'project_messages' THEN 'project_message' ELSE 'dm_message' END,
            NEW.id,
            CASE WHEN COALESCE(NEW.pii_masked, false) THEN 'near_miss' ELSE 'unmasked' END)
    ON CONFLICT (message_kind, message_id) DO UPDATE
       SET reason = EXCLUDED.reason, enqueued_at = pg_catalog.now(), attempts = 0,
           leased_until = NULL, last_error = NULL;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.tg_enqueue_tier3() IS
'AFTER INSERT OR UPDATE OF body on comms.project_messages and comms.dm_messages: queues a protected-phase message with a body for Tier 3 (ops.moderation_queue), near_miss when Tier 2 masked it, unmasked otherwise; an edit re-queues it (T&S SN6, SEC T3-1, T3-4). Internal.';
-- #endregion

-- #region [protected-surfaces] Counterparty-visible text masked inside the phase (T&S P2c; SEC L7; Decision #340, ruling T2; Decision #742)
-- Every text one side of a protected engagement writes for the other to read is masked as its messages
-- are (PRODUCT_SPEC §Messaging 1.A: Tier 2 is the floor): a group conversation's name; a ticket's title,
-- description, checklist and due-date note; a submission's title, notes, description and review
-- feedback; a revision request's reason; an engagement's calendar entry's title and agenda, and the
-- sitting it mirrors; an entry on someone's own schedule, as the people seated on it read it (PRD-D19);
-- what the engagement around them carries (PRD-D21): a status change's
-- reason, the terms' addendum, a service's brief and intake answers, an application's cover note, an
-- invitation's note and answers (projects.tg_mask_invitation_message, 00001135), a sale request, a
-- quote and its offers, a discovery call's agenda and why it was cancelled, an entry's location, a
-- seat's note, a proposed time's note and the history line that repeats one; and the name of a file
-- shared into a protected conversation, ticket or submission, as anyone but its owner's side reads it.
-- A brief's stages, staffing roles, open seats and budget notes, and a cohort's name and curriculum,
-- are public copy, refused instead (P2a's floor, 00001895). One BEFORE trigger per table (00001820,
-- 00001840, 00001850, 00001860) runs comms.tg_mask_protected_surface, which asks what Tier 2 masks there
-- (comms.fn_surface_mask_scope): every contact and financial detail inside the phase (the one predicate,
-- comms.fn_surface_is_protected), and the financial ones in every other phase, the Unlock included
-- (Decision #742 (a), extending #683's "Financial always, contact unlocks" beyond chat). A file's name is
-- masked in its reader's projection instead (comms.attachment_names). Tier 1 (each surface's write
-- service) asks the same question through comms.fn_write_mask_scope, and Tier 3 queues every protected
-- surface row.
-- Not here: an entity channel (a team's own room is no engagement; a topic and an emoji exist only on
-- one, ck_dm_threads_entity_channel), reactions (one emoji set, COMMS MS5, #595), public copy (refused,
-- never masked: P2a, 00001001) and a personal project (one person, closed to anyone else, Decision #192).

-- Are two people inside the protected phase with each other, as a conversation between the two of them
-- alone would be (P2b's three arms, read for the pair; PRD-D19)? A protected engagement both are party
-- to (projects.fn_dm_engagement_protected over projects.fn_engaged_projects, never a personal project);
-- a cooling-off one of them owes the other's project (projects.fn_cooling_off_projects); or, when they
-- were not connected (comms.fn_dm_pair_connected), a conversation both are in that is inside its
-- marketplace window (comms.fn_dm_window_open). Internal.
CREATE OR REPLACE FUNCTION comms.fn_pair_is_protected(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_a IS NOT NULL AND p_b IS NOT NULL AND p_a <> p_b AND (
        EXISTS (
            SELECT 1
              FROM projects.fn_engaged_projects(p_a) a
              JOIN projects.fn_engaged_projects(p_b) b ON b.project_id = a.project_id
              JOIN projects.projects p ON p.id = a.project_id
             WHERE p.is_personal IS FALSE AND projects.fn_dm_engagement_protected(p.id)
        )
        OR EXISTS (SELECT 1 FROM projects.fn_cooling_off_projects(p_a) c
                     JOIN projects.fn_engaged_projects(p_b) e ON e.project_id = c.project_id)
        OR EXISTS (SELECT 1 FROM projects.fn_engaged_projects(p_a) e
                     JOIN projects.fn_cooling_off_projects(p_b) c ON c.project_id = e.project_id)
        OR (NOT comms.fn_dm_pair_connected(p_a, p_b)
            AND EXISTS (
                SELECT 1
                  FROM comms.dm_participants x
                  JOIN comms.dm_participants y ON y.thread_id = x.thread_id AND y.user_id = p_b
                  JOIN comms.dm_threads t ON t.id = x.thread_id
                 WHERE x.user_id = p_a
                   AND t.kind <> 'entity_channel'::comms.conversation_kind
                   AND comms.fn_dm_window_open(t.id, p_a)
            ))
    );
$$;

-- What Tier 2 masks in text p_actor writes for one reader, p_reader, outside any one engagement's
-- surfaces (PRD-D19, PRD-D21): 'all' while the pair is inside the protected phase
-- (comms.fn_pair_is_protected), and, for a marketplace act (p_marketplace: a quote and its offers, a
-- discovery call), whenever the two were never connected (comms.fn_dm_pair_connected), since such an
-- act is what opens their marketplace window (T&S P2b, #622 (C)); 'financial' while they are
-- counterparties anywhere, in a project that is not personal or in a conversation that is not an
-- entity channel, whose messages #683 masks so in every phase; 'none' otherwise, and for one person.
-- Internal.
CREATE OR REPLACE FUNCTION comms.fn_pair_mask_scope(p_actor uuid, p_reader uuid, p_marketplace boolean DEFAULT false)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_actor IS NULL OR p_reader IS NULL OR p_actor = p_reader THEN 'none'
        WHEN comms.fn_pair_is_protected(p_actor, p_reader) THEN 'all'
        WHEN COALESCE(p_marketplace, false) AND NOT comms.fn_dm_pair_connected(p_actor, p_reader) THEN 'all'
        WHEN EXISTS (
                 SELECT 1
                   FROM projects.fn_engaged_projects(p_actor) a
                   JOIN projects.fn_engaged_projects(p_reader) b ON b.project_id = a.project_id
                   JOIN projects.projects p ON p.id = a.project_id
                  WHERE p.is_personal IS FALSE)
          OR EXISTS (
                 SELECT 1
                   FROM comms.dm_participants x
                   JOIN comms.dm_participants y ON y.thread_id = x.thread_id AND y.user_id = p_reader
                   JOIN comms.dm_threads t ON t.id = x.thread_id
                  WHERE x.user_id = p_actor
                    AND t.kind <> 'entity_channel'::comms.conversation_kind)
            THEN 'financial'
        ELSE 'none'
    END;
$$;

-- THE predicate for a surface (T&S P2c step 2): is text written about p_project, or into conversation
-- p_thread by p_actor, read by a counterparty inside the protected phase? A conversation answers as its
-- messages do (comms.fn_dm_is_protected, P2b's one predicate), never an entity channel; a project as its
-- stage rooms do (projects.is_protected_phase: only the Unlock ends it), save a personal project, which
-- nobody else can join. Naming neither, text p_actor writes for one reader, p_reader (an entry on their
-- own schedule, read by someone seated on it: PRD-D19), answers as that pair does
-- (comms.fn_pair_is_protected). Naming none of them, false. Internal.
CREATE OR REPLACE FUNCTION comms.fn_surface_is_protected(
    p_project uuid,
    p_thread uuid,
    p_actor uuid,
    p_reader uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_thread IS NOT NULL THEN
            COALESCE((SELECT t.kind <> 'entity_channel'::comms.conversation_kind
                        FROM comms.dm_threads t WHERE t.id = p_thread), false)
            AND comms.fn_dm_is_protected(p_thread, p_actor, p_project)
        WHEN p_project IS NOT NULL THEN
            projects.is_protected_phase(p_project)
            AND NOT COALESCE((SELECT p.is_personal FROM projects.projects p WHERE p.id = p_project), false)
        WHEN p_reader IS NOT NULL THEN comms.fn_pair_is_protected(p_actor, p_reader)
        ELSE false
    END;
$$;

-- What Tier 2 masks in text written about p_project, or into conversation p_thread by p_actor
-- (Decision #742 (a), owner ruling 2026-12-11: "Yes, extend #683"):
--   'all'        every contact and financial category, while comms.fn_surface_is_protected holds;
--   'financial'  the financial ones (comms.mask_pii_financial) in every other phase, the Unlock included:
--                on an engagement's surfaces, as in its chat, they only ever serve to pay outside escrow
--                or to redirect someone else's payment;
--   'none'       where no counterparty reads it: a personal project (Decision #192), an entity channel,
--                naming neither. A conversation not yet stored (a group's name as it is created) is no
--                entity channel.
-- Naming neither, text p_actor writes for p_reader (an entry on their own schedule; PRD-D19) answers as
-- that pair does (comms.fn_pair_mask_scope). Internal.
CREATE OR REPLACE FUNCTION comms.fn_surface_mask_scope(
    p_project uuid,
    p_thread uuid,
    p_actor uuid,
    p_reader uuid DEFAULT NULL
)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN comms.fn_surface_is_protected(p_project, p_thread, p_actor, p_reader) THEN 'all'
        WHEN p_thread IS NOT NULL THEN
            CASE WHEN (SELECT t.kind FROM comms.dm_threads t WHERE t.id = p_thread)
                      IS DISTINCT FROM 'entity_channel'::comms.conversation_kind
                 THEN 'financial' ELSE 'none' END
        WHEN p_project IS NOT NULL THEN
            CASE WHEN (SELECT p.is_personal FROM projects.projects p WHERE p.id = p_project) IS FALSE
                 THEN 'financial' ELSE 'none' END
        WHEN p_reader IS NOT NULL THEN comms.fn_pair_mask_scope(p_actor, p_reader)
        ELSE 'none'
    END;
$$;

-- p_text masked as p_scope says (comms.fn_surface_mask_scope): by comms.mask_pii for 'all', by
-- comms.mask_pii_financial for 'financial', and exactly as written for anything else; with the
-- categories that fired. Internal.
CREATE OR REPLACE FUNCTION comms.fn_mask_scoped(p_text text, p_scope text)
RETURNS TABLE (masked text, categories text[])
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
    IF p_scope = 'all' THEN
        RETURN QUERY SELECT m.masked, m.categories FROM comms.mask_pii(p_text) m;
    ELSIF p_scope = 'financial' THEN
        RETURN QUERY SELECT m.masked, m.categories FROM comms.mask_pii_financial(p_text) m;
    ELSE
        RETURN QUERY SELECT p_text, '{}'::text[];
    END IF;
END;
$$;

-- p_text masked as Tier 2 masks it on that surface (comms.fn_surface_mask_scope; T&S P2c step 2,
-- Decision #742 (a)). Internal.
CREATE OR REPLACE FUNCTION comms.fn_mask_protected(p_project uuid, p_thread uuid, p_actor uuid, p_text text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_text IS NULL OR p_text = '' THEN
        RETURN p_text;
    END IF;
    RETURN (SELECT m.masked
              FROM comms.fn_mask_scoped(p_text, comms.fn_surface_mask_scope(p_project, p_thread, p_actor)) m);
END;
$$;

-- p_text masked as p_scope says (comms.fn_mask_scoped), the text alone, cut to p_max characters where
-- its column holds no more (a placeholder can be longer than what it hides). A text already over p_max
-- is left whole, for its column's CHECK to refuse. Internal.
CREATE OR REPLACE FUNCTION comms.fn_masked(p_text text, p_scope text, p_max integer DEFAULT NULL)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN p_text IS NULL OR p_text = '' OR p_scope IS NULL OR p_scope NOT IN ('all', 'financial')
                THEN p_text
                WHEN p_max IS NULL OR pg_catalog.char_length(p_text) > p_max THEN m.masked
                ELSE pg_catalog.left(m.masked, p_max) END
      FROM comms.fn_mask_scoped(p_text, p_scope) m;
$$;

-- What Tier 2 masks in text p_writer writes on calendar entry p_event (T&S P2c; PRD-D19, PRD-D21): an
-- engagement's entry (its project's, or its room's) as that project's surfaces are
-- (comms.fn_surface_mask_scope); an entry on someone's own schedule as the widest
-- comms.fn_pair_mask_scope between p_writer and everyone else on it, its host (who wrote it, else its
-- schedule's person) and each person seated. Its title, agenda and location, a seat's note, a proposed
-- time's note and the history line that repeats one. Internal.
CREATE OR REPLACE FUNCTION comms.fn_event_mask_scope(p_event scheduling.events, p_writer uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_host uuid;
    v_scopes text[];
BEGIN
    IF p_event.id IS NULL THEN
        RETURN 'none';
    END IF;
    v_project := COALESCE(p_event.project_id,
                          (SELECT c.project_id FROM comms.project_channels c WHERE c.id = p_event.channel_id));
    IF v_project IS NOT NULL THEN
        RETURN comms.fn_surface_mask_scope(v_project, NULL, p_writer);
    END IF;
    v_host := COALESCE(p_event.created_by,
                       (SELECT s.owner_id FROM scheduling.schedules s
                         WHERE s.id = p_event.schedule_id AND s.owner_type = 'user'::scheduling.owner_type));
    v_scopes := ARRAY(
        SELECT comms.fn_pair_mask_scope(p_writer, r.user_id)
          FROM (SELECT v_host AS user_id
                UNION
                SELECT a.user_id
                  FROM scheduling.event_attendees a
                 WHERE a.event_id = p_event.id AND a.archived_at IS NULL AND a.user_id IS NOT NULL) r
         WHERE r.user_id IS NOT NULL AND r.user_id IS DISTINCT FROM p_writer);
    RETURN CASE WHEN 'all' = ANY (v_scopes) THEN 'all'
                WHEN 'financial' = ANY (v_scopes) THEN 'financial'
                ELSE 'none' END;
END;
$$;

-- The text a markup string shows: a block's end read as a line break (so two paragraphs never run into
-- one word), then every tag removed and every character reference decoded, P2a's reading of markup "as
-- shown" (security.fn_public_copy_text). Internal.
CREATE OR REPLACE FUNCTION comms.fn_markup_shown_text(p_html text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT security.fn_public_copy_text(
        pg_catalog.regexp_replace(
            p_html, '<(br|/p|/div|/li|/h[1-6]|/blockquote|/pre)([ \t\r\n][^>]*)?/?>', E'\n', 'gi'));
$$;

-- One markup string masked (a rich-text description or agenda) as p_scope says ('all' unless named;
-- comms.fn_mask_scoped). The mask runs over the string as stored, which reaches a detail written whole,
-- in the text or in a link's address. If what the string
-- then shows, or an address it links to, still carries a category (a number split across formatting
-- runs, an address spelled in character references), its formatting cannot be kept: it becomes its
-- shown text masked and escaped, one paragraph a line. A lost bold is the cheap failure; a leaked number
-- is not (comms.tg_mask_message_pii's reasoning). A string with no category comes back as written.
-- Internal.
CREATE OR REPLACE FUNCTION comms.fn_mask_markup(p_html text, p_scope text DEFAULT 'all')
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v text;
    v_shown text;
    v_link text;
    v_left boolean;
BEGIN
    IF p_html IS NULL OR p_html = '' THEN
        RETURN p_html;
    END IF;
    SELECT m.masked INTO v FROM comms.fn_mask_scoped(p_html, p_scope) m;
    IF v !~ '[<&]' THEN
        RETURN v;
    END IF;
    v_shown := comms.fn_markup_shown_text(v);
    v_left := COALESCE(pg_catalog.cardinality(
        (SELECT s.categories FROM comms.fn_mask_scoped(v_shown, p_scope) s)), 0) > 0;
    IF NOT v_left THEN
        FOR v_link IN SELECT security.fn_public_copy_links(v) LOOP
            IF COALESCE(pg_catalog.cardinality(
                   (SELECT s.categories FROM comms.fn_mask_scoped(v_link, p_scope) s)), 0) > 0 THEN
                v_left := true;
                EXIT;
            END IF;
        END LOOP;
    END IF;
    IF NOT v_left THEN
        RETURN v;
    END IF;
    SELECT m.masked INTO v_shown FROM comms.fn_mask_scoped(v_shown, p_scope) m;
    RETURN COALESCE((
        SELECT pg_catalog.string_agg(
                   '<p>' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
                       t.line, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;') || '</p>',
                   '' ORDER BY t.n)
          FROM pg_catalog.regexp_split_to_table(v_shown, E'\n') WITH ORDINALITY AS t (line, n)
         WHERE pg_catalog.btrim(t.line) <> ''
    ), '');
END;
$$;

-- Is a jsonb key one that holds references rather than copy? `id`, `…Id`, `…_id`, a list of them, and
-- the people a list names (`…_by`, `…By`, such as a checklist item's `completed_by`). Its strings are
-- looked up, never shown (a ticket's checklist resolves `completed_by` to faces), and masking one would
-- break the reference: a random UUID reads as a phone number about one time in seven. Internal.
CREATE OR REPLACE FUNCTION comms.fn_jsonb_is_identifier(p_key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT COALESCE(p_key ~ '(^ids?$|Ids?$|_ids?$|_by$|By$)', false);
$$;

-- Every string of a jsonb value masked as p_scope says ('all' unless named), at any depth, its keys and
-- shape kept: a string under `html` as markup (comms.fn_mask_markup), any other as plain text
-- (comms.fn_mask_scoped), an identifier left alone (comms.fn_jsonb_is_identifier). p_key is the key the
-- value sits under. Internal.
CREATE OR REPLACE FUNCTION comms.fn_mask_jsonb(p_value jsonb, p_key text DEFAULT NULL, p_scope text DEFAULT 'all')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_type text := pg_catalog.jsonb_typeof(p_value);
    v_text text;
BEGIN
    IF v_type = 'object' THEN
        RETURN COALESCE((
            SELECT pg_catalog.jsonb_object_agg(e.key, comms.fn_mask_jsonb(e.value, e.key, p_scope))
              FROM pg_catalog.jsonb_each(p_value) e
        ), '{}'::jsonb);
    ELSIF v_type = 'array' THEN
        RETURN COALESCE((
            SELECT pg_catalog.jsonb_agg(comms.fn_mask_jsonb(a.value, p_key, p_scope) ORDER BY a.n)
              FROM pg_catalog.jsonb_array_elements(p_value) WITH ORDINALITY AS a (value, n)
        ), '[]'::jsonb);
    ELSIF v_type = 'string' THEN
        v_text := p_value #>> '{}';
        IF v_text = '' OR comms.fn_jsonb_is_identifier(p_key) THEN
            RETURN p_value;
        END IF;
        RETURN pg_catalog.to_jsonb(CASE WHEN p_key = 'html' THEN comms.fn_mask_markup(v_text, p_scope)
                                        ELSE (SELECT m.masked FROM comms.fn_mask_scoped(v_text, p_scope) m) END);
    END IF;
    RETURN p_value;
END;
$$;

-- The text a reader sees in a jsonb value, one string a line: every string at any depth but an
-- identifier, a string under `html` read as shown (comms.fn_markup_shown_text). What Tier 3 scores for a
-- ticket's description and checklist or a submission's description and feedback. Internal.
CREATE OR REPLACE FUNCTION comms.fn_jsonb_text(p_value jsonb)
RETURNS text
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
    SELECT pg_catalog.string_agg(
               CASE WHEN w.k = 'html' THEN comms.fn_markup_shown_text(w.v #>> '{}') ELSE w.v #>> '{}' END,
               E'\n')
      FROM walk w
     WHERE pg_catalog.jsonb_typeof(w.v) = 'string'
       AND (w.v #>> '{}') <> ''
       AND NOT comms.fn_jsonb_is_identifier(w.k);
$$;

-- Queue one protected surface row for Tier 3 (T&S P2c step 6; SEC T3-3), as comms.tg_enqueue_tier3
-- queues a message: 'near_miss' when Tier 2 masked part of it, 'unmasked' otherwise; queued again, from
-- the start, when it is edited. Only ids are kept; the drain reads the row through ops.tier3_window.
-- Internal.
CREATE OR REPLACE FUNCTION comms.fn_enqueue_tier3_surface(p_kind text, p_id uuid, p_masked boolean)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    INSERT INTO ops.moderation_queue (message_kind, message_id, reason)
    VALUES (p_kind, p_id, CASE WHEN p_masked THEN 'near_miss' ELSE 'unmasked' END)
    ON CONFLICT (message_kind, message_id) DO UPDATE
       SET reason = EXCLUDED.reason, enqueued_at = pg_catalog.now(), attempts = 0,
           leased_until = NULL, last_error = NULL;
$$;

-- BEFORE INSERT OR UPDATE OF the text columns of every surface (T&S P2c step 3): masks what a
-- counterparty will read as comms.fn_surface_mask_scope says (every contact and financial detail inside
-- the protected phase, the financial ones in every other phase, Decision #742 (a)), and inside the phase
-- queues it for Tier 3 (step 6), as a message is queued.
--   comms.dm_threads               a group's name (`title`), never an entity channel's; the actor is the
--                                  thread's creator, the only one who names a group
--                                  (comms.create_group_thread). A name is set before anyone is seated,
--                                  so trg_dm_participants_mask_title asks again once they are;
--   projects.tickets               title, text_description, description, tasks, due_date_proposed_note;
--   projects.stage_submissions     title, notes, description (the submitter's) and feedback (the
--                                  reviewer's), queued apart as 'stage_submission' and
--                                  'submission_feedback' because two people wrote them;
--   projects.stage_revision_requests  reason;
--   scheduling.events              an engagement's entry (its project, or its room's): title and its
--                                  agenda (`description`, markup). An entry on someone's own schedule
--                                  names no engagement, so it is asked about through the people seated
--                                  on it (PRD-D19): the widest comms.fn_surface_mask_scope of its host
--                                  (who wrote it, else its schedule's person) and each of them, so it is
--                                  masked once its host invites the other side of a protected
--                                  engagement; it is asked again whenever a seat is taken
--                                  (comms.tg_event_seat_mask_entry) and queued each time it is. With
--                                  nobody seated it is stored as written, as is anything of a personal
--                                  project or an entity channel;
--   projects.session_events        a cohort sitting's title (its cohort's project), which its calendar
--                                  entry mirrors; the entry is what Tier 3 queues.
-- What the engagement around them carries (PRD-D21) is masked by the same scope, and is not queued for
-- Tier 3, whose drain reads only the surfaces above (ops.fn_tier3_surface):
--   projects.project_status_history   reason;
--   projects.project_terms            contract_addendum;
--   projects.service_instantiations   brief and intake_answers, the buyer's, which the seller reads;
--   projects.project_applications     message, the applicant's cover note, on every path (the doors that
--                                     mask it themselves compose with this);
--   catalogue.sale_requests           title, note, scope_note and decision_note;
--   marketplace.quote_requests        scope, timeline, answers and decline_reason, and
--   marketplace.quote_offers          scope and deliverables: a marketplace pair's words
--                                     (comms.fn_pair_mask_scope), masked before trg_quote_offers_stamp
--                                     hashes the terms;
--   scheduling.discovery_calls        agenda and cancellation_reason, the same pair's;
--   scheduling.events                 location, beside the title and agenda;
--   scheduling.event_attendees        a seat's note, scheduling.reschedule_proposals a proposed time's
--                                     note and scheduling.event_history the line that repeats it, each
--                                     as its writer's words on that entry (comms.fn_event_mask_scope).
-- An edit queues the row again only when what the reader will see changed; a group's name is queued
-- whenever it is asked about again, since only that pass sets it to itself.
CREATE OR REPLACE FUNCTION comms.tg_mask_protected_surface()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project uuid;
    v_thread uuid;
    v_actor uuid := auth.uid();
    v_scope text;
    v_text text;
    v_json jsonb;
    v_note text;
    v_tasks jsonb;
    v_title text;
    v_masked boolean := false;
    v_masked_b boolean := false;
    v_fresh boolean;
    v_fresh_b boolean := false;
    v_event scheduling.events;
BEGIN
    IF TG_TABLE_NAME = 'dm_threads' THEN
        IF NEW.kind = 'entity_channel'::comms.conversation_kind OR COALESCE(NEW.title, '') = '' THEN
            RETURN NEW;
        END IF;
        v_thread := NEW.id;
        v_actor := NEW.created_by_user_id;
    ELSIF TG_TABLE_NAME = 'tickets' THEN
        v_project := NEW.project_id;
    ELSIF TG_TABLE_NAME IN ('stage_submissions', 'stage_revision_requests') THEN
        SELECT ps.project_id INTO v_project FROM projects.project_stages ps WHERE ps.id = NEW.project_stage_id;
    ELSIF TG_TABLE_NAME = 'session_events' THEN
        SELECT c.project_id INTO v_project FROM projects.cohorts c WHERE c.id = NEW.cohort_id;
    ELSIF TG_TABLE_NAME = 'events' THEN
        v_project := COALESCE(NEW.project_id,
                              (SELECT c.project_id FROM comms.project_channels c WHERE c.id = NEW.channel_id));
        IF v_project IS NULL THEN
            -- An entry on someone's own schedule: as its host and each person seated on it read it.
            v_actor := COALESCE(NEW.created_by,
                                (SELECT s.owner_id FROM scheduling.schedules s
                                  WHERE s.id = NEW.schedule_id AND s.owner_type = 'user'::scheduling.owner_type),
                                v_actor);
            v_scope := comms.fn_event_mask_scope(NEW, v_actor);
        END IF;
    ELSIF TG_TABLE_NAME IN ('project_status_history', 'project_terms', 'service_instantiations',
                            'project_applications', 'sale_requests') THEN
        v_project := NEW.project_id;
    ELSIF TG_TABLE_NAME = 'quote_requests' THEN
        v_scope := comms.fn_pair_mask_scope(NEW.requester_user_id, NEW.host_user_id, true);
    ELSIF TG_TABLE_NAME = 'quote_offers' THEN
        SELECT comms.fn_pair_mask_scope(q.requester_user_id, q.host_user_id, true) INTO v_scope
          FROM marketplace.quote_requests q WHERE q.id = NEW.quote_request_id;
    ELSIF TG_TABLE_NAME = 'discovery_calls' THEN
        v_scope := comms.fn_pair_mask_scope(NEW.requester_user_id, NEW.host_user_id, true);
    ELSIF TG_TABLE_NAME = 'event_attendees' THEN
        SELECT * INTO v_event FROM scheduling.events x WHERE x.id = NEW.event_id;
        v_scope := comms.fn_event_mask_scope(v_event, COALESCE(NEW.user_id, v_actor));
    ELSIF TG_TABLE_NAME = 'reschedule_proposals' THEN
        SELECT x.* INTO v_event
          FROM scheduling.event_reschedules r JOIN scheduling.events x ON x.id = r.event_id
         WHERE r.id = NEW.reschedule_id;
        v_scope := comms.fn_event_mask_scope(v_event, COALESCE(NEW.proposed_by_user_id, v_actor));
    ELSIF TG_TABLE_NAME = 'event_history' THEN
        SELECT * INTO v_event FROM scheduling.events x WHERE x.id = NEW.event_id;
        v_scope := comms.fn_event_mask_scope(v_event, COALESCE(NEW.actor_user_id, v_actor));
    ELSE
        RETURN NEW;
    END IF;

    v_scope := COALESCE(v_scope, comms.fn_surface_mask_scope(v_project, v_thread, v_actor));
    IF v_scope = 'none' THEN
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'dm_threads' THEN
        SELECT m.masked INTO v_title FROM comms.fn_mask_scoped(NEW.title, v_scope) m;
        v_masked := v_title IS DISTINCT FROM NEW.title;
        NEW.title := v_title;
        IF v_scope = 'all' THEN
            PERFORM comms.fn_enqueue_tier3_surface('conversation', NEW.id, v_masked);
        END IF;

    ELSIF TG_TABLE_NAME = 'tickets' THEN
        SELECT m.masked INTO v_title FROM comms.fn_mask_scoped(NEW.title, v_scope) m;
        SELECT m.masked INTO v_text FROM comms.fn_mask_scoped(NEW.text_description, v_scope) m;
        SELECT m.masked INTO v_note FROM comms.fn_mask_scoped(NEW.due_date_proposed_note, v_scope) m;
        v_json := comms.fn_mask_jsonb(NEW.description, NULL, v_scope);
        v_tasks := comms.fn_mask_jsonb(NEW.tasks, NULL, v_scope);
        v_masked := v_title IS DISTINCT FROM NEW.title OR v_text IS DISTINCT FROM NEW.text_description
            OR v_note IS DISTINCT FROM NEW.due_date_proposed_note OR v_json IS DISTINCT FROM NEW.description
            OR v_tasks IS DISTINCT FROM NEW.tasks;
        NEW.title := v_title;
        NEW.text_description := v_text;
        NEW.due_date_proposed_note := v_note;
        NEW.description := v_json;
        NEW.tasks := v_tasks;
        v_fresh := TG_OP = 'INSERT'
            OR NEW.title IS DISTINCT FROM OLD.title OR NEW.text_description IS DISTINCT FROM OLD.text_description
            OR NEW.due_date_proposed_note IS DISTINCT FROM OLD.due_date_proposed_note
            OR NEW.description IS DISTINCT FROM OLD.description OR NEW.tasks IS DISTINCT FROM OLD.tasks;
        IF v_fresh AND v_scope = 'all' THEN
            PERFORM comms.fn_enqueue_tier3_surface('ticket', NEW.id, v_masked);
        END IF;

    ELSIF TG_TABLE_NAME = 'stage_submissions' THEN
        SELECT m.masked INTO v_title FROM comms.fn_mask_scoped(NEW.title, v_scope) m;
        SELECT m.masked INTO v_note FROM comms.fn_mask_scoped(NEW.notes, v_scope) m;
        v_json := comms.fn_mask_jsonb(NEW.description, NULL, v_scope);
        v_masked := v_title IS DISTINCT FROM NEW.title OR v_note IS DISTINCT FROM NEW.notes
            OR v_json IS DISTINCT FROM NEW.description;
        NEW.title := v_title;
        NEW.notes := v_note;
        NEW.description := v_json;
        v_json := comms.fn_mask_jsonb(NEW.feedback, NULL, v_scope);
        v_masked_b := v_json IS DISTINCT FROM NEW.feedback;
        NEW.feedback := v_json;
        v_fresh := TG_OP = 'INSERT'
            OR NEW.title IS DISTINCT FROM OLD.title OR NEW.notes IS DISTINCT FROM OLD.notes
            OR NEW.description IS DISTINCT FROM OLD.description;
        v_fresh_b := NEW.feedback IS NOT NULL
            AND (TG_OP = 'INSERT' OR NEW.feedback IS DISTINCT FROM OLD.feedback);
        IF v_fresh AND v_scope = 'all' THEN
            PERFORM comms.fn_enqueue_tier3_surface('stage_submission', NEW.id, v_masked);
        END IF;
        IF v_fresh_b AND v_scope = 'all' THEN
            PERFORM comms.fn_enqueue_tier3_surface('submission_feedback', NEW.id, v_masked_b);
        END IF;

    ELSIF TG_TABLE_NAME = 'stage_revision_requests' THEN
        SELECT m.masked INTO v_text FROM comms.fn_mask_scoped(NEW.reason, v_scope) m;
        v_masked := v_text IS DISTINCT FROM NEW.reason;
        NEW.reason := v_text;
        IF v_scope = 'all' AND (TG_OP = 'INSERT' OR NEW.reason IS DISTINCT FROM OLD.reason) THEN
            PERFORM comms.fn_enqueue_tier3_surface('revision_request', NEW.id, v_masked);
        END IF;

    ELSIF TG_TABLE_NAME = 'events' THEN
        SELECT m.masked INTO v_title FROM comms.fn_mask_scoped(NEW.title, v_scope) m;
        v_text := comms.fn_mask_markup(NEW.description, v_scope);
        v_note := comms.fn_masked(NEW.location, v_scope);
        v_masked := v_title IS DISTINCT FROM NEW.title OR v_text IS DISTINCT FROM NEW.description
            OR v_note IS DISTINCT FROM NEW.location;
        NEW.title := v_title;
        NEW.description := v_text;
        NEW.location := v_note;
        IF v_scope = 'all' AND (TG_OP = 'INSERT' OR v_project IS NULL OR NEW.title IS DISTINCT FROM OLD.title
           OR NEW.description IS DISTINCT FROM OLD.description) THEN
            PERFORM comms.fn_enqueue_tier3_surface('scheduling_event', NEW.id, v_masked);
        END IF;

    ELSIF TG_TABLE_NAME = 'session_events' THEN
        SELECT m.masked INTO v_title FROM comms.fn_mask_scoped(NEW.title, v_scope) m;
        NEW.title := v_title;

    ELSIF TG_TABLE_NAME = 'project_status_history' THEN
        NEW.reason := comms.fn_masked(NEW.reason, v_scope);

    ELSIF TG_TABLE_NAME = 'project_terms' THEN
        NEW.contract_addendum := comms.fn_masked(NEW.contract_addendum, v_scope, 4000);

    ELSIF TG_TABLE_NAME = 'service_instantiations' THEN
        NEW.brief := comms.fn_masked(NEW.brief, v_scope, 8000);
        NEW.intake_answers := comms.fn_mask_jsonb(NEW.intake_answers, NULL, v_scope);

    ELSIF TG_TABLE_NAME = 'project_applications' THEN
        NEW.message := comms.fn_masked(NEW.message, v_scope);

    ELSIF TG_TABLE_NAME = 'sale_requests' THEN
        NEW.title := comms.fn_masked(NEW.title, v_scope, 200);
        NEW.note := comms.fn_masked(NEW.note, v_scope, 2000);
        NEW.scope_note := comms.fn_masked(NEW.scope_note, v_scope);
        NEW.decision_note := comms.fn_masked(NEW.decision_note, v_scope, 2000);

    ELSIF TG_TABLE_NAME = 'quote_requests' THEN
        NEW.scope := comms.fn_masked(NEW.scope, v_scope);
        NEW.timeline := comms.fn_masked(NEW.timeline, v_scope);
        NEW.answers := comms.fn_mask_jsonb(NEW.answers, NULL, v_scope);
        NEW.decline_reason := comms.fn_masked(NEW.decline_reason, v_scope, 280);

    ELSIF TG_TABLE_NAME = 'quote_offers' THEN
        NEW.scope := comms.fn_masked(NEW.scope, v_scope);
        NEW.deliverables := ARRAY(
            SELECT comms.fn_masked(u.d, v_scope)
              FROM pg_catalog.unnest(NEW.deliverables) WITH ORDINALITY AS u (d, n)
             ORDER BY u.n);

    ELSIF TG_TABLE_NAME = 'discovery_calls' THEN
        NEW.agenda := comms.fn_masked(NEW.agenda, v_scope);
        NEW.cancellation_reason := comms.fn_masked(NEW.cancellation_reason, v_scope);

    ELSIF TG_TABLE_NAME IN ('event_attendees', 'reschedule_proposals') THEN
        NEW.note := comms.fn_masked(NEW.note, v_scope, 280);

    ELSIF TG_TABLE_NAME = 'event_history' THEN
        NEW.detail := comms.fn_masked(NEW.detail, v_scope, 400);
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION comms.tg_mask_protected_surface() IS
'BEFORE INSERT OR UPDATE OF the text columns of comms.dm_threads (a group name), projects.tickets, projects.stage_submissions, projects.stage_revision_requests, scheduling.events (an engagement''s entry, or one on someone''s own schedule as the people seated on it read it, PRD-D19) and projects.session_events (a cohort sitting): masks what a counterparty reads as comms.fn_surface_mask_scope says (every contact and financial detail inside the protected phase, the financial ones in every other phase), and inside the phase queues the row for Tier 3 (T&S P2c, SEC L7, T3-3; Decision #742 (a)). Also, masked by the same scope and not queued (PRD-D21): a status change''s reason, the terms'' addendum, a service''s brief and intake answers, an application''s cover note, a sale request, a quote and its offers and a discovery call (a marketplace pair''s words, comms.fn_pair_mask_scope), an entry''s location, a seat''s note, a proposed time''s note and the history line that repeats one (comms.fn_event_mask_scope). Internal.';

-- AFTER INSERT on comms.dm_participants, once per statement: a group's name is written before anyone
-- is seated (comms.create_group_thread), so it is asked about again once they are, and whenever
-- somebody joins later, setting it to itself so comms.tg_mask_protected_surface masks it if the
-- conversation is now protected. Fires after comms.tg_arm_dm_window has armed the window (every row
-- trigger of a statement runs before its statement triggers). Internal.
CREATE OR REPLACE FUNCTION comms.tg_dm_participants_mask_title()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE comms.dm_threads t
       SET title = t.title
     WHERE t.id IN (SELECT DISTINCT a.thread_id FROM added a)
       AND t.kind <> 'entity_channel'::comms.conversation_kind
       AND COALESCE(t.title, '') <> '';
    RETURN NULL;
END;
$$;

-- AFTER INSERT OR UPDATE OF user_id, archived_at on scheduling.event_attendees (00001860; PRD-D19): an
-- entry on someone's own schedule is written before anyone is seated on it, so it is asked about again
-- whenever a seat is taken (an invitation, a guest claiming theirs with an account, a withdrawn
-- invitation restored). When its host and the seat's person are counterparties
-- (comms.fn_pair_mask_scope wider than 'none'), it sets the entry's title to itself, so
-- comms.tg_mask_protected_surface masks it as everyone seated reads it and queues it; the touch also
-- carries the masked title to every calendar copy (trg_event_mirrors). An engagement's entry was asked
-- about when it was written. Internal.
CREATE OR REPLACE FUNCTION comms.tg_event_seat_mask_entry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e scheduling.events;
    v_host uuid;
BEGIN
    SELECT * INTO e FROM scheduling.events x WHERE x.id = NEW.event_id;
    IF NOT FOUND OR e.project_id IS NOT NULL OR e.channel_id IS NOT NULL
       OR (COALESCE(e.title, '') = '' AND COALESCE(e.description, '') = '' AND COALESCE(e.location, '') = '') THEN
        RETURN NULL;
    END IF;
    v_host := COALESCE(e.created_by,
                       (SELECT s.owner_id FROM scheduling.schedules s
                         WHERE s.id = e.schedule_id AND s.owner_type = 'user'::scheduling.owner_type));
    IF v_host IS NULL OR v_host = NEW.user_id
       OR comms.fn_pair_mask_scope(v_host, NEW.user_id) = 'none' THEN
        RETURN NULL;
    END IF;
    UPDATE scheduling.events x SET title = x.title WHERE x.id = e.id;
    RETURN NULL;
END;
$$;

-- AFTER INSERT on comms.message_attachments, projects.ticket_attachments and projects.submission_files: a
-- file shared into a protected engagement joins Tier 3's queue as 'file' (T&S P2c step 6), scored on the
-- name its reader is shown, 'near_miss' when that name is masked. Internal.
CREATE OR REPLACE FUNCTION comms.tg_enqueue_tier3_file()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_file uuid;
    v_name text;
BEGIN
    IF TG_TABLE_NAME = 'message_attachments' THEN
        v_file := NEW.attachment_id;
    ELSE
        v_file := NEW.file_id;
    END IF;
    IF comms.fn_file_shared_scope(v_file) <> 'all' THEN
        RETURN NULL;
    END IF;
    SELECT i.display_name INTO v_name FROM files.items i WHERE i.id = v_file;
    IF COALESCE(v_name, '') = '' THEN
        RETURN NULL;
    END IF;
    PERFORM comms.fn_enqueue_tier3_surface('file', v_file, comms.fn_mask_file_name(v_name) IS DISTINCT FROM v_name);
    RETURN NULL;
END;
$$;

-- #region Attachment names (T&S P2c step 4)
-- A file shared into an engagement stays in its owner's library under the name they gave it; the person
-- it reached reads it through files.fn_can_read (a message's, a ticket's or a submission's arm). The
-- name is masked in what that reader is shown, never in the library row (its owner still finds
-- "Invoice for jo@x.com.pdf" as they named it): comms.attachment_names answers the chat's tiles, the
-- Files tabs, a ticket's attachments and a submission's files; comms.message_file_details reads
-- comms.fn_attachment_display_name.

-- What Tier 2 masks in a file's name as anyone but its owner's side reads it: the widest
-- comms.fn_surface_mask_scope of every place it was shared into. 'all' once it is attached to a message
-- (comms.message_attachments, either mode) in a stage room of a protected project or in a conversation
-- while comms.fn_dm_is_protected holds for its sender, or to a ticket (projects.ticket_attachments) or a
-- submission (projects.submission_files) of a protected project; 'financial' once it is shared into any
-- other engagement, in every phase (Decision #742 (a)); 'none' otherwise. Internal.
CREATE OR REPLACE FUNCTION comms.fn_file_shared_scope(p_file uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE WHEN 'all' = ANY (s.scopes) THEN 'all'
                WHEN 'financial' = ANY (s.scopes) THEN 'financial'
                ELSE 'none' END
      FROM (SELECT ARRAY(
                SELECT comms.fn_surface_mask_scope(c.project_id, NULL, NULL)
                  FROM comms.message_attachments ma
                  JOIN comms.project_messages m ON m.id = ma.message_id
                  JOIN comms.project_channels c ON c.id = m.channel_id
                 WHERE ma.attachment_id = p_file
                   AND ma.message_table = 'comms.project_messages'
                UNION ALL
                SELECT comms.fn_surface_mask_scope(m.project_id, m.thread_id, m.sender_user_id)
                  FROM comms.message_attachments ma
                  JOIN comms.dm_messages m ON m.id = ma.message_id
                 WHERE ma.attachment_id = p_file
                   AND ma.message_table = 'comms.dm_messages'
                UNION ALL
                SELECT comms.fn_surface_mask_scope(k.project_id, NULL, NULL)
                  FROM projects.ticket_attachments ta
                  JOIN projects.tickets k ON k.id = ta.ticket_id
                 WHERE ta.file_id = p_file
                UNION ALL
                SELECT comms.fn_surface_mask_scope(ps.project_id, NULL, NULL)
                  FROM projects.submission_files sf
                  JOIN projects.stage_submissions s ON s.id = sf.submission_id
                  JOIN projects.project_stages ps ON ps.id = s.project_stage_id
                 WHERE sf.file_id = p_file
            ) AS scopes) s;
$$;

-- A file name masked as p_scope says ('all' unless named; comms.fn_mask_scoped) with its extension
-- kept, so the reader still sees what kind of file it is: the stem is masked and the extension put back, unless the extension was part of what
-- carried the detail (`…@x.com`), in which case the whole name is masked. Internal.
CREATE OR REPLACE FUNCTION comms.fn_mask_file_name(p_name text, p_scope text DEFAULT 'all')
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_whole text;
    v_ext text;
    v_parts text;
BEGIN
    IF p_name IS NULL OR p_name = '' THEN
        RETURN p_name;
    END IF;
    SELECT m.masked INTO v_whole FROM comms.fn_mask_scoped(p_name, p_scope) m;
    IF v_whole = p_name THEN
        RETURN p_name;
    END IF;
    v_ext := pg_catalog.substring(p_name, '.(\.[A-Za-z0-9]{1,8})$');
    IF v_ext IS NULL THEN
        RETURN v_whole;
    END IF;
    SELECT m.masked || v_ext INTO v_parts
      FROM comms.fn_mask_scoped(
             pg_catalog.left(p_name, pg_catalog.length(p_name) - pg_catalog.length(v_ext)), p_scope) m;
    IF COALESCE(pg_catalog.cardinality(
           (SELECT s.categories FROM comms.fn_mask_scoped(v_parts, p_scope) s)), 0) > 0 THEN
        RETURN v_whole;
    END IF;
    RETURN v_parts;
END;
$$;

-- One file's name as auth.uid() may read it: as written to its owner's side (the person who filed it,
-- or an active member of the team, business or enterprise library it sits in, files.fn_owns_library),
-- and masked to anyone else as comms.fn_file_shared_scope says: every contact and financial detail once
-- it has been shared into a protected engagement, the financial ones once it has been shared into any
-- other (Decision #742 (a)). Internal: the two doors below answer only for readable files.
CREATE OR REPLACE FUNCTION comms.fn_reader_file_name(p_item files.items, p_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_name IS NULL OR p_name = ''
       OR p_item.owner_user_id = auth.uid()
       OR (p_item.owner_type <> 'user'::files.owner_kind
           AND files.fn_owns_library(p_item.owner_type, p_item.owner_entity_id)) THEN
        RETURN p_name;
    END IF;
    RETURN comms.fn_mask_file_name(p_name, comms.fn_file_shared_scope(p_item.id));
END;
$$;

-- The names of up to 200 files as the caller may read them (comms.fn_reader_file_name): `display_name`
-- and `original_name` each, for every file the caller can read (files.fn_can_read) and nothing for any
-- other. The chat's attachment tiles, the Files tabs, a ticket's attachments and a submission's files
-- overlay these on the rows they read (T&S P2c step 4). Granted to authenticated (00002510).
CREATE OR REPLACE FUNCTION comms.attachment_names(p_file_ids uuid[])
RETURNS TABLE (file_id uuid, display_name text, original_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT i.id,
           comms.fn_reader_file_name(i, i.display_name),
           comms.fn_reader_file_name(i, i.original_name)
      FROM files.items i
     WHERE i.id IN (SELECT DISTINCT x FROM pg_catalog.unnest(COALESCE(p_file_ids, '{}'::uuid[])) AS x LIMIT 200)
       AND files.fn_can_read(i.id);
$$;

-- One file's display name as the caller may read it, NULL for a file they cannot read; what
-- comms.message_file_details shows (00003002). Granted to authenticated (00002510).
CREATE OR REPLACE FUNCTION comms.fn_attachment_display_name(p_file uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT comms.fn_reader_file_name(i, i.display_name)
      FROM files.items i
     WHERE i.id = p_file AND files.fn_can_read(i.id);
$$;
-- #endregion

-- Tier 1's question at a surface's write service (T&S P2c step 5; Decision #742 (a)): what would Tier 2
-- mask in text the caller writes about this project or into this conversation? 'all', 'financial' or
-- 'none', as comms.fn_surface_mask_scope answers it. Asked only when the pre-filter found something,
-- so a clean write costs no round trip. Granted to authenticated (00002510); answers for auth.uid() only,
-- about a project the caller is party to (projects.has_project_access, projects.fn_engaged_projects) or
-- a conversation they are in, with comms.fn_surface_mask_scope, the surface triggers' own question.
-- p_container names the project the text is written about, or what leads to it:
--   'project'  the project itself;           'stage'    one of its stages (a submission, a review, a
--   'ticket'   one of its tickets (a due-date            revision request);
--              note);                         'cohort'   one of its cohorts (a new sitting);
--   'sitting'  one of its cohorts' sittings (a new title);
--   'thread'   a conversation the caller is in;
--   'person'   a person the caller writes to as a marketplace pair (a quote, its offer or its answer; a
--              discovery call): comms.fn_pair_mask_scope (PRD-D21);
--   'blueprint' a service the caller is buying (its brief and intake answers): a new engagement starts
--              inside its protected phase, so 'all';
--   'event'    a calendar entry the caller is on, hosts or reaches through its project (its title, agenda
--              and location, a seat's note, a proposed time's note): comms.fn_event_mask_scope.
-- A new group is asked inside comms.create_group_thread, once its people are seated. Refusals: 42501
-- (signed out, or a project or conversation the caller cannot reach), 22023 (an unknown kind).
CREATE OR REPLACE FUNCTION comms.fn_write_mask_scope(p_kind text, p_container uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_project uuid;
    v_event scheduling.events;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to write here.' USING ERRCODE = '42501';
    END IF;

    IF p_kind IN ('project', 'stage', 'ticket', 'cohort', 'sitting') THEN
        v_project := CASE p_kind
            WHEN 'project' THEN p_container
            WHEN 'stage' THEN (SELECT s.project_id FROM projects.project_stages s WHERE s.id = p_container)
            WHEN 'ticket' THEN (SELECT k.project_id FROM projects.tickets k WHERE k.id = p_container)
            WHEN 'cohort' THEN (SELECT c.project_id FROM projects.cohorts c WHERE c.id = p_container)
            ELSE (SELECT c.project_id FROM projects.session_events se
                    JOIN projects.cohorts c ON c.id = se.cohort_id WHERE se.id = p_container)
        END;
        IF v_project IS NULL OR NOT (
            projects.has_project_access(v_project)
            OR EXISTS (SELECT 1 FROM projects.fn_engaged_projects(v_uid) e WHERE e.project_id = v_project)
        ) THEN
            RAISE EXCEPTION 'No such project.' USING ERRCODE = '42501';
        END IF;
        RETURN comms.fn_surface_mask_scope(v_project, NULL, v_uid);
    END IF;

    IF p_kind = 'thread' THEN
        IF p_container IS NULL OR NOT comms.is_dm_participant(p_container) THEN
            RAISE EXCEPTION 'No such conversation.' USING ERRCODE = '42501';
        END IF;
        RETURN comms.fn_surface_mask_scope(NULL, p_container, v_uid);
    END IF;

    IF p_kind = 'person' THEN
        IF p_container IS NULL OR NOT EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = p_container) THEN
            RAISE EXCEPTION 'No such person.' USING ERRCODE = '42501';
        END IF;
        RETURN comms.fn_pair_mask_scope(v_uid, p_container, true);
    END IF;

    IF p_kind = 'blueprint' THEN
        IF p_container IS NULL
           OR NOT EXISTS (SELECT 1 FROM marketplace.service_blueprints b WHERE b.id = p_container) THEN
            RAISE EXCEPTION 'No such service.' USING ERRCODE = '42501';
        END IF;
        RETURN 'all';
    END IF;

    IF p_kind = 'event' THEN
        SELECT * INTO v_event FROM scheduling.events e WHERE e.id = p_container;
        v_project := COALESCE(v_event.project_id,
                              (SELECT c.project_id FROM comms.project_channels c WHERE c.id = v_event.channel_id));
        IF v_event.id IS NULL OR NOT (
            scheduling.fn_can_see_event_coordination(v_event.id)
            OR (v_project IS NOT NULL AND projects.has_project_access(v_project))
        ) THEN
            RAISE EXCEPTION 'No such entry.' USING ERRCODE = '42501';
        END IF;
        RETURN comms.fn_event_mask_scope(v_event, v_uid);
    END IF;

    RAISE EXCEPTION 'Unknown surface kind.' USING ERRCODE = '22023';
END;
$$;
-- #endregion

-- #region [pii] The send door's phase question (Tier 1; T&S P1d)
-- Tier 1 (`packages/backend/services/messaging/send-screen.ts`) refuses a contact detail only where
-- Tier 2 would mask it, and never derives the phase itself: it asks here. A definer granted to
-- `authenticated` (00002510), answering for auth.uid() only, and only about a conversation the caller
-- may send into:
--   'room'    p_container is a comms.project_channels id the caller can see (comms.has_channel_access):
--             protected while its project is (projects.is_protected_phase), the trigger
--             comms.tg_mask_message_pii's own question;
--   'thread'  p_container is a comms.dm_threads id the caller is an undeleted participant of, and
--             p_project the project the message is stamped with (or NULL): protected while
--             comms.fn_dm_is_protected holds for the project comms.tg_bind_dm_project would file it
--             under (comms.fn_dm_bound_project), the trigger comms.tg_mask_dm_message_pii's own
--             question;
--   'request' p_container is the project a hiring request is about: its intro is stored on the request
--             row and posted as the pair's opening DM, both masked while projects.is_protected_phase
--             holds. That predicate is already a client RPC, so this kind reveals nothing new.
-- Anything else raises (42501 for a conversation the caller cannot reach, 22023 for an unknown kind).
-- T&S P2b widened the DM predicate to the marketplace window and the cooling-off
-- (comms.fn_dm_is_protected); no caller changed.
CREATE OR REPLACE FUNCTION comms.fn_send_is_protected(
    p_kind text,
    p_container uuid,
    p_project uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_found boolean;
    v_project uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to send a message.' USING ERRCODE = '42501';
    END IF;

    IF p_kind = 'room' THEN
        SELECT true, pc.project_id INTO v_found, v_project
          FROM comms.project_channels pc WHERE pc.id = p_container;
        IF v_found IS NULL OR NOT comms.has_channel_access(p_container) THEN
            RAISE EXCEPTION 'No such room.' USING ERRCODE = '42501';
        END IF;
        RETURN v_project IS NOT NULL AND projects.is_protected_phase(v_project);
    END IF;

    IF p_kind = 'thread' THEN
        IF NOT comms.is_dm_participant(p_container) THEN
            RAISE EXCEPTION 'No such conversation.' USING ERRCODE = '42501';
        END IF;
        RETURN comms.fn_dm_is_protected(
            p_container, v_uid, comms.fn_dm_bound_project(p_container, v_uid, p_project)
        );
    END IF;

    IF p_kind = 'request' THEN
        IF NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.id = p_container) THEN
            RAISE EXCEPTION 'No such project.' USING ERRCODE = '42501';
        END IF;
        RETURN projects.is_protected_phase(p_container);
    END IF;

    RAISE EXCEPTION 'Unknown conversation kind.' USING ERRCODE = '22023';
END;
$$;

-- The send door's pre-engagement question (Decision #683). The door masks profanity before it stores
-- a message (with Sightengine's matches while hosted moderation is live, the word list otherwise) and
-- asks here, never deriving it. Granted to `authenticated` (00002510); answers for auth.uid() only,
-- about a room or thread the caller may send into (refused as comms.fn_send_is_protected refuses), with
-- comms.fn_is_pre_engagement, the two masks' own question. A hiring request's intro needs no kind of
-- its own: it reaches the other person as the pair's opening DM, which the thread mask covers.
CREATE OR REPLACE FUNCTION comms.fn_send_is_pre_engagement(p_kind text, p_container uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to send a message.' USING ERRCODE = '42501';
    END IF;

    IF p_kind = 'room' THEN
        IF NOT EXISTS (SELECT 1 FROM comms.project_channels pc WHERE pc.id = p_container)
           OR NOT comms.has_channel_access(p_container) THEN
            RAISE EXCEPTION 'No such room.' USING ERRCODE = '42501';
        END IF;
        RETURN comms.fn_is_pre_engagement('room', p_container, v_uid);
    END IF;

    IF p_kind = 'thread' THEN
        IF NOT comms.is_dm_participant(p_container) THEN
            RAISE EXCEPTION 'No such conversation.' USING ERRCODE = '42501';
        END IF;
        RETURN comms.fn_is_pre_engagement('thread', p_container, v_uid);
    END IF;

    RAISE EXCEPTION 'Unknown conversation kind.' USING ERRCODE = '22023';
END;
$$;

-- The send door's minor question (Decision #684; the owner's rule, 2026-12-03: explicit or suggestive
-- content is never shown to anyone under 18): whether a message the caller sends into the room or
-- thread p_container names is seen by somebody who is not provably 18, the caller included
-- (org.fn_is_minor, failing closed on an identity with no date of birth). While it holds, the
-- message's pictures and videos are screened for explicit and suggestive media in every phase and
-- every kind of conversation, a project room and an entity channel too. A caller who is the minor is
-- asked about too: sexual imagery a minor sends is never delivered either. It answers for
-- auth.uid() alone, after the same access check as comms.fn_send_is_pre_engagement, and names nobody:
-- the sender learns only that the media cannot be sent here.
CREATE OR REPLACE FUNCTION comms.fn_send_reaches_minor(p_kind text, p_container uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_project uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to send a message.' USING ERRCODE = '42501';
    END IF;

    IF p_kind = 'room' THEN
        SELECT pc.project_id INTO v_project FROM comms.project_channels pc WHERE pc.id = p_container;
        IF v_project IS NULL OR NOT comms.has_channel_access(p_container) THEN
            RAISE EXCEPTION 'No such room.' USING ERRCODE = '42501';
        END IF;
        RETURN org.fn_is_minor(v_uid) OR EXISTS (
            SELECT 1 FROM comms.fn_project_people(v_project) x
             WHERE x.user_id IS NOT NULL
               AND x.user_id <> v_uid
               AND org.fn_is_minor(x.user_id)
        );
    END IF;

    IF p_kind = 'thread' THEN
        IF NOT comms.is_dm_participant(p_container) THEN
            RAISE EXCEPTION 'No such conversation.' USING ERRCODE = '42501';
        END IF;
        RETURN org.fn_is_minor(v_uid) OR EXISTS (
            SELECT 1 FROM comms.dm_participants o
             WHERE o.thread_id = p_container
               AND o.user_id <> v_uid
               AND org.fn_is_minor(o.user_id)
        );
    END IF;

    RAISE EXCEPTION 'Unknown conversation kind.' USING ERRCODE = '22023';
END;
$$;
-- #endregion

-- #region Editing and deleting a message (PROJECTS CH1; CAS M11)
-- The owner's rule (2026-11-24): the author edits a message within `message_edit_window_minutes` (15)
-- of sending it, any number of times, and deletes it for everyone at any time. An edit is masked
-- again exactly as a send is (the BEFORE UPDATE OF body triggers, 00001840) and reads "edited"; a
-- delete leaves a "Message deleted" tombstone: the row keeps its place, its author and its time, and
-- loses its words. Nothing in an archived room or thread changes, nor in a room of a stage with a
-- live dispute, nor in the project's General room while any of its stages has one (the Evidence
-- Vault captures those rooms, PRODUCT_SPEC §Dispute Resolution 1). A pair DM stays editable: its
-- revisions are kept like any other.
--
-- Every replaced text is kept first, in comms.message_revisions (00000016), in the same transaction:
-- an edit keeps the words it replaces, a delete the words it removes. The client UPDATE path is
-- gone (no policy, no column grant, 00002012 / 00002520), so these two doors are the only writers of
-- a message's body after it is sent. Both are definers on search_path '' that answer as the room's
-- own access functions do: a message the caller cannot read is P0002, whoever sent it.
--
-- SQLSTATEs: P0002 no such message (or not readable) · 42501 not its author, or signed out ·
-- 22023 an empty or over-long body · PM409 already deleted, or a quote card (Decision #522, which
-- records a quote move and is never rewritten) · PM410 past the edit window · PM423 the room is frozen.

-- Why a room's messages may not change now, or NULL: `archived` (the room or thread is) or `dispute`.
-- p_message_table names the room's kind: a project room for comms.project_messages, a thread for
-- comms.dm_messages. A stage room freezes while a dispute on its stage is live; the project's General
-- room (no stage) while a dispute on any of its stages is. A dispute's stage is its own (a ticket
-- escrow's, EX2) or its escrow's; an order-line dispute has neither and freezes nothing. Internal: no
-- client grant (00002510); comms.message_edit_rules answers it for a reader.
CREATE OR REPLACE FUNCTION comms.fn_message_room_freeze(p_message_table text, p_room_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_message_table
        WHEN 'comms.project_messages' THEN (
            SELECT CASE
                WHEN c.archived_at IS NOT NULL THEN 'archived'
                WHEN EXISTS (
                    SELECT 1
                      FROM finance.disputes d
                      LEFT JOIN finance.escrows e ON e.id = d.escrow_id
                      JOIN projects.project_stages s ON s.id = COALESCE(d.stage_id, e.project_stage_id)
                     WHERE d.status IN ('open', 'awaiting_response', 'under_review')
                       AND s.project_id = c.project_id
                       AND (c.stage_id IS NULL OR s.id = c.stage_id)
                ) THEN 'dispute'
            END
              FROM comms.project_channels c
             WHERE c.id = p_room_id)
        WHEN 'comms.dm_messages' THEN (
            SELECT CASE WHEN t.archived_at IS NOT NULL THEN 'archived' END
              FROM comms.dm_threads t
             WHERE t.id = p_room_id)
    END;
$$;

-- The edit window in minutes: security.platform_params `message_edit_window_minutes` (00005001), 15
-- when unset. Mirrored in TS as MESSAGE_EDIT_WINDOW_MINUTES under a parity test.
CREATE OR REPLACE FUNCTION comms.fn_message_edit_window_minutes()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT (p.value #>> '{}')::integer FROM security.platform_params p
          WHERE p.key = 'message_edit_window_minutes'),
        15);
$$;

-- The message a door is about to change, locked, after every check the two doors share: it exists
-- and the caller reads it (else P0002), the caller sent it (42501), it is not deleted or a quote card
-- (PM409) and its room is not frozen (PM423). Returns what the revision keeps. Internal.
CREATE OR REPLACE FUNCTION comms.fn_message_for_change(
    p_message_id uuid,
    OUT message_table text,
    OUT room_id uuid,
    OUT body text,
    OUT body_delta jsonb,
    OUT pii_masked boolean,
    OUT created_at timestamptz,
    OUT authored_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_sender uuid;
    v_edited timestamptz;
    v_deleted timestamptz;
    v_quote uuid;
    v_readable boolean := false;
    v_frozen text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to change a message.' USING ERRCODE = '42501';
    END IF;

    SELECT 'comms.project_messages', m.channel_id, m.sender_user_id, m.body, m.body_delta, m.pii_masked,
           m.created_at, m.edited_at, m.deleted_at
      INTO message_table, room_id, v_sender, body, body_delta, pii_masked, created_at, v_edited, v_deleted
      FROM comms.project_messages m
     WHERE m.id = p_message_id
       FOR UPDATE;
    IF message_table IS NOT NULL THEN
        v_readable := comms.has_channel_access(room_id);
    ELSE
        SELECT 'comms.dm_messages', m.thread_id, m.sender_user_id, m.body, m.body_delta, m.pii_masked,
               m.created_at, m.edited_at, m.deleted_at, m.quote_event_id
          INTO message_table, room_id, v_sender, body, body_delta, pii_masked, created_at, v_edited,
               v_deleted, v_quote
          FROM comms.dm_messages m
         WHERE m.id = p_message_id
           FOR UPDATE;
        IF message_table IS NOT NULL THEN
            v_readable := comms.is_dm_participant(room_id);
        END IF;
    END IF;

    IF message_table IS NULL OR v_readable IS NOT TRUE THEN
        RAISE EXCEPTION 'No such message.' USING ERRCODE = 'P0002';
    END IF;
    IF v_sender IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Only the person who sent a message can change it.' USING ERRCODE = '42501';
    END IF;
    IF v_deleted IS NOT NULL THEN
        RAISE EXCEPTION 'This message was deleted.' USING ERRCODE = 'PM409';
    END IF;
    IF v_quote IS NOT NULL THEN
        RAISE EXCEPTION 'A quote card records the quote as it was sent, so it cannot be changed.'
            USING ERRCODE = 'PM409';
    END IF;

    v_frozen := comms.fn_message_room_freeze(message_table, room_id);
    IF v_frozen = 'archived' THEN
        RAISE EXCEPTION 'This conversation is archived, so its messages can no longer change.'
            USING ERRCODE = 'PM423';
    ELSIF v_frozen = 'dispute' THEN
        RAISE EXCEPTION 'A dispute is open on this work, so these messages stay as they are until it closes.'
            USING ERRCODE = 'PM423';
    END IF;

    authored_at := COALESCE(v_edited, created_at);
END;
$$;

-- What a door answers: the message's changeable state after the write, as the feed maps it.
CREATE OR REPLACE FUNCTION comms.fn_message_change_result(p_message_table text, p_message_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.jsonb_build_object(
        'id', m.id, 'body', m.body, 'body_delta', m.body_delta, 'pii_masked', m.pii_masked,
        'edited_at', m.edited_at, 'deleted_at', m.deleted_at)
      FROM comms.project_messages m
     WHERE p_message_table = 'comms.project_messages' AND m.id = p_message_id
    UNION ALL
    SELECT pg_catalog.jsonb_build_object(
        'id', m.id, 'body', m.body, 'body_delta', m.body_delta, 'pii_masked', m.pii_masked,
        'edited_at', m.edited_at, 'deleted_at', m.deleted_at)
      FROM comms.dm_messages m
     WHERE p_message_table = 'comms.dm_messages' AND m.id = p_message_id;
$$;

-- The author rewrites their message's words (and their formatting) inside the window. A Delta that
-- does not spell the new body is dropped here, as the mask trigger would drop it, so that an edit
-- which changes nothing is recognised as one: it writes no revision and no `edited_at`. The words it
-- replaces are kept as an `edit` revision; the mask runs again on the new ones (00001840).
CREATE OR REPLACE FUNCTION comms.edit_message(
    p_message_id uuid,
    p_body text,
    p_body_delta jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    m record;
    v_window integer := comms.fn_message_edit_window_minutes();
    v_delta jsonb := p_body_delta;
BEGIN
    IF p_body IS NULL OR pg_catalog.btrim(p_body) = '' THEN
        RAISE EXCEPTION 'A message needs words. To take it back, delete it instead.' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.char_length(p_body) > 8000 THEN
        RAISE EXCEPTION 'A message can be up to 8,000 characters.' USING ERRCODE = '22023';
    END IF;
    IF v_delta IS NOT NULL
       AND (pg_catalog.jsonb_typeof(v_delta) IS DISTINCT FROM 'object'
            OR comms.fn_delta_text(v_delta) IS DISTINCT FROM p_body) THEN
        v_delta := NULL;
    END IF;

    SELECT * INTO m FROM comms.fn_message_for_change(p_message_id);

    IF pg_catalog.now() > m.created_at + pg_catalog.make_interval(mins => v_window) THEN
        RAISE EXCEPTION 'A message can be edited for % minutes after it is sent.', v_window
            USING ERRCODE = 'PM410';
    END IF;

    IF m.body = p_body AND m.body_delta IS NOT DISTINCT FROM v_delta THEN
        RETURN comms.fn_message_change_result(m.message_table, p_message_id);
    END IF;

    INSERT INTO comms.message_revisions
        (message_table, message_id, action, body, body_delta, pii_masked, authored_at, revised_by)
    VALUES
        (m.message_table, p_message_id, 'edit', m.body, m.body_delta, m.pii_masked, m.authored_at, auth.uid());

    IF m.message_table = 'comms.project_messages' THEN
        UPDATE comms.project_messages
           SET body = p_body, body_delta = v_delta, edited_at = pg_catalog.now()
         WHERE id = p_message_id;
    ELSE
        UPDATE comms.dm_messages
           SET body = p_body, body_delta = v_delta, edited_at = pg_catalog.now()
         WHERE id = p_message_id;
    END IF;

    RETURN comms.fn_message_change_result(m.message_table, p_message_id);
END;
$$;

COMMENT ON FUNCTION comms.edit_message(uuid, text, jsonb) IS
'PROJECTS CH1: the author edits their room message or DM within message_edit_window_minutes of sending it. Keeps the replaced words in comms.message_revisions, re-masks the new ones, stamps edited_at. P0002 · 42501 · 22023 · PM409 · PM410 · PM423. Returns {id, body, body_delta, pii_masked, edited_at, deleted_at}.';

-- The author deletes their message for everyone, at any time while its room is live. The words it
-- removes are kept as a `delete` revision; the row becomes a tombstone (deleted_at, an empty body, no
-- Delta) so no reader, a direct PostgREST read included, sees them again. Its pins go with it: a
-- pinned tombstone points at nothing. Its attachment links stay as history; every read drops a
-- deleted message's files with its words.
CREATE OR REPLACE FUNCTION comms.delete_message(p_message_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    m record;
BEGIN
    SELECT * INTO m FROM comms.fn_message_for_change(p_message_id);

    INSERT INTO comms.message_revisions
        (message_table, message_id, action, body, body_delta, pii_masked, authored_at, revised_by)
    VALUES
        (m.message_table, p_message_id, 'delete', m.body, m.body_delta, m.pii_masked, m.authored_at, auth.uid());

    IF m.message_table = 'comms.project_messages' THEN
        UPDATE comms.project_messages
           SET body = '', body_delta = NULL, deleted_at = pg_catalog.now()
         WHERE id = p_message_id;
    ELSE
        UPDATE comms.dm_messages
           SET body = '', body_delta = NULL, deleted_at = pg_catalog.now()
         WHERE id = p_message_id;
    END IF;

    DELETE FROM comms.message_pins p
     WHERE p.message_table = m.message_table AND p.message_id = p_message_id;

    RETURN comms.fn_message_change_result(m.message_table, p_message_id);
END;
$$;

COMMENT ON FUNCTION comms.delete_message(uuid) IS
'PROJECTS CH1: the author deletes their room message or DM for everyone. Keeps the removed words in comms.message_revisions and leaves a tombstone (deleted_at, empty body, no Delta); unpins it. P0002 · 42501 · PM409 · PM423. Returns {id, body, body_delta, pii_masked, edited_at, deleted_at}.';

-- What a room's reader is told before offering Edit and Delete: the window, and whether the room is
-- frozen (`archived`, `dispute`, or null). p_room_id is a project room or a thread; a caller who
-- cannot read it is P0002. The doors re-check everything under their lock.
CREATE OR REPLACE FUNCTION comms.message_edit_rules(p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_table text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to read a conversation.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM comms.project_channels c WHERE c.id = p_room_id) THEN
        IF NOT comms.has_channel_access(p_room_id) THEN
            RAISE EXCEPTION 'No such conversation.' USING ERRCODE = 'P0002';
        END IF;
        v_table := 'comms.project_messages';
    ELSIF EXISTS (SELECT 1 FROM comms.dm_threads t WHERE t.id = p_room_id) THEN
        IF NOT comms.is_dm_participant(p_room_id) THEN
            RAISE EXCEPTION 'No such conversation.' USING ERRCODE = 'P0002';
        END IF;
        v_table := 'comms.dm_messages';
    ELSE
        RAISE EXCEPTION 'No such conversation.' USING ERRCODE = 'P0002';
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'frozen', comms.fn_message_room_freeze(v_table, p_room_id),
        'edit_window_minutes', comms.fn_message_edit_window_minutes());
END;
$$;

-- An operator reads a message's whole history: every revision in order, then its current text
-- (`current`) unless it was deleted, whose last revision holds the words. Operators only
-- (security.is_admin(), as the dispute queue, 00001260); the vault reads the table itself.
CREATE OR REPLACE FUNCTION comms.get_message_revisions(p_message_id uuid)
RETURNS TABLE (
    message_table text,
    action text,
    body text,
    body_delta jsonb,
    pii_masked boolean,
    authored_at timestamptz,
    revised_at timestamptz,
    revised_by uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'Only a platform operator can read a message''s revisions.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT h.message_table, h.action, h.body, h.body_delta, h.pii_masked, h.authored_at, h.revised_at,
           h.revised_by
      FROM (
          SELECT r.message_table, r.action, r.body, r.body_delta, r.pii_masked, r.authored_at,
                 r.revised_at, r.revised_by, 0 AS part, r.id
            FROM comms.message_revisions r
           WHERE r.message_id = p_message_id
          UNION ALL
          SELECT 'comms.project_messages', 'current', m.body, m.body_delta, m.pii_masked,
                 COALESCE(m.edited_at, m.created_at), NULL::timestamptz, NULL::uuid, 1, m.id
            FROM comms.project_messages m
           WHERE m.id = p_message_id AND m.deleted_at IS NULL
          UNION ALL
          SELECT 'comms.dm_messages', 'current', m.body, m.body_delta, m.pii_masked,
                 COALESCE(m.edited_at, m.created_at), NULL::timestamptz, NULL::uuid, 1, m.id
            FROM comms.dm_messages m
           WHERE m.id = p_message_id AND m.deleted_at IS NULL
      ) h
     ORDER BY h.part, h.revised_at, h.id;
END;
$$;

-- BEFORE UPDATE OR DELETE (each row) and BEFORE TRUNCATE (the statement) on comms.message_revisions:
-- a revision is evidence, written once by the doors above and never changed or removed, by anyone.
-- One change is allowed, deliberately (Decision #616, the owner's ruling on #562 flag (c)): an account
-- erasure empties the words of the erased person's own revisions outside a dispute hold. It runs only
-- while org.fn_erase_messages has set `org.erasure_subject` to that person for its transaction, and it
-- may only empty body and body_delta and clear pii_masked, on a revision of a message that person sent
-- that no dispute holds (org.fn_erasure_message_held). A retention purge, once counsel rules on one, is
-- another deliberate change to this function.
CREATE OR REPLACE FUNCTION comms.tg_message_revisions_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_subject text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        v_subject := COALESCE(pg_catalog.current_setting('org.erasure_subject', true), '');
        IF v_subject <> ''
           AND NEW.body = '' AND NEW.body_delta IS NULL AND NEW.pii_masked IS NOT TRUE
           AND (NEW.id, NEW.message_table, NEW.message_id, NEW.action, NEW.authored_at, NEW.revised_at,
                NEW.revised_by)
               IS NOT DISTINCT FROM
               (OLD.id, OLD.message_table, OLD.message_id, OLD.action, OLD.authored_at, OLD.revised_at,
                OLD.revised_by)
           AND ((OLD.message_table = 'comms.project_messages' AND EXISTS (
                    SELECT 1 FROM comms.project_messages m
                     WHERE m.id = OLD.message_id AND m.sender_user_id::text = v_subject))
             OR (OLD.message_table = 'comms.dm_messages' AND EXISTS (
                    SELECT 1 FROM comms.dm_messages m
                     WHERE m.id = OLD.message_id AND m.sender_user_id::text = v_subject)))
           AND NOT org.fn_erasure_message_held(OLD.message_table, OLD.message_id) THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'A message revision is evidence: it is never changed or removed.'
        USING ERRCODE = '42501';
END;
$$;
-- #endregion

-- =============================================================================
-- Replies stay inside their own conversation.
--
-- `reply_to_id` is a self-reference (00000016), so the foreign key already
-- guarantees the original EXISTS and is a message of the same table. What it
-- cannot say is that the original sits in the same CHANNEL (or, for a DM, the
-- same THREAD) as the reply. Without that, a member of two rooms could post a
-- reply in one whose quote is a message from the other — and every reader of the
-- first room would be shown words from a room they may not be allowed into. The
-- quote is rendered from the original, so this is a disclosure, not a cosmetic
-- mismatch.
--
-- BEFORE INSERT, and BEFORE UPDATE of the two columns that could break the rule
-- afterwards: `edit_own_messages` (00002012) lets a sender UPDATE their own
-- project message, and a guard that ran only on INSERT would be one PATCH away
-- from being bypassed. dm_messages has no client UPDATE policy today; the guard
-- covers it anyway so the rule does not depend on that staying true.
--
-- SECURITY DEFINER for the same reason as the PII gates above: the rule is
-- structural, so its lookup must not depend on what the inserting role's SELECT
-- policy happens to admit. That reveals nothing — the refusal is ONE sentence for
-- an original that is missing, in another room, or the row itself, so it cannot
-- be used to probe which ids exist where. The sentence is written for a reader
-- and raised as `check_violation`, which `refusalFrom` (projects/live-writes.ts)
-- matches by its words and reports as a 422 on the `replyToId` field. The fat
-- services refuse the same reply with the same words BEFORE inserting; this is
-- the backstop every other insert path (service role, a hand-rolled request)
-- cannot step around.
--
-- A soft-deleted original is NOT refused. It still exists and is still in the
-- room, the reply is a true statement about what it answered, and its quote
-- renders as unavailable — refusing would only punish somebody for a delete that
-- landed while they were typing.
-- =============================================================================
CREATE OR REPLACE FUNCTION comms.tg_guard_message_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms
AS $$
BEGIN
    IF NEW.reply_to_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.reply_to_id = NEW.id OR NOT EXISTS (
        SELECT 1 FROM comms.project_messages o
        WHERE o.id = NEW.reply_to_id
          AND o.channel_id = NEW.channel_id
    ) THEN
        RAISE EXCEPTION 'That message can''t be replied to here.'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

-- The DM twin of comms.tg_guard_message_reply: the original must sit in the reply's own thread.
CREATE OR REPLACE FUNCTION comms.tg_guard_dm_message_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms
AS $$
BEGIN
    IF NEW.reply_to_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.reply_to_id = NEW.id OR NOT EXISTS (
        SELECT 1 FROM comms.dm_messages o
        WHERE o.id = NEW.reply_to_id
          AND o.thread_id = NEW.thread_id
    ) THEN
        RAISE EXCEPTION 'That message can''t be replied to here.'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

-- BEFORE INSERT on comms.dm_messages: a reply accepts a request. When the SENDER's own copy of the
-- thread sits in their Requests folder, posting into it moves it to their Primary inbox. Every other
-- participant's folder is left alone, so a requester's follow-up can never pull a thread out of the
-- recipient's Requests — only the recipient answering does.
CREATE OR REPLACE FUNCTION comms.fn_promote_thread_on_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms
AS $$
BEGIN
    -- An automatic reply is not the person answering, so it never accepts a request; an entity
    -- channel never holds one.
    IF NEW.auto_response_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM comms.dm_threads t WHERE t.id = NEW.thread_id AND t.kind = 'entity_channel'
    ) THEN
        RETURN NEW;
    END IF;

    UPDATE comms.dm_participants p
    SET inbox_folder = 'primary'
    WHERE p.thread_id = NEW.thread_id
      AND p.user_id = NEW.sender_user_id
      AND p.inbox_folder = 'requests'
      AND p.deleted_at IS NULL;

    RETURN NEW;
END;
$$;

-- =============================================================================
-- DM thread membership — the predicate the /messages read policies are built on.
--
-- SECURITY DEFINER is not a convenience here, it is the whole point. The natural
-- way to write "may I read this thread" is an EXISTS over comms.dm_participants,
-- and the policy ON comms.dm_participants would then subquery its own table —
-- which re-enters the policy and fails at runtime with 42P17 (infinite recursion
-- detected in policy for relation "dm_participants"). A definer function runs as
-- the owner, so the lookup inside it is NOT re-filtered by RLS and the cycle is
-- broken. This is the same shape comms.has_channel_access already uses for the
-- project-channel side.
--
-- It answers membership ONLY. It grants nothing by itself: every caller is a
-- policy that has already narrowed to a specific row, and a bare `true` from
-- here still has to survive the policy it is embedded in.
--
-- `deleted_at IS NULL` is load-bearing. A participant row is soft-deleted when
-- that member deletes the conversation for themselves, and treating a deleted
-- participation as membership would resurrect a thread the user meant to be rid
-- of — for them alone, since everyone else's row is untouched.
-- =============================================================================
CREATE OR REPLACE FUNCTION comms.is_dm_participant(p_thread_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, comms, auth
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM comms.dm_participants p
        WHERE
            p.thread_id = p_thread_id
            AND p.user_id = auth.uid()
            AND p.deleted_at IS NULL
    );
$$;

COMMENT ON FUNCTION comms.is_dm_participant(uuid) IS
'True when the calling user has an undeleted participant row in the given DM thread. SECURITY DEFINER so the RLS policies on comms.dm_participants can use it without recursing into themselves.';

-- =============================================================================
-- Where the caller's history in a thread begins (PRD-C33, Decision #509).
--
-- Being in a thread is not the same as reading all of it. Someone added to a GROUP reads its
-- messages from the moment they joined (their own `joined_at`), never what was said before they
-- arrived: the people already there wrote for one another (owner ruling, Decision #482 (b)). That
-- holds for a DM their arrival turns into a group too, whose two founders keep everything because
-- they joined when the DM was opened. Every other kind reads whole: an entity channel is its
-- workspace's record, so a member who joins it reads its history (its participants are synced in
-- when they join the entity, after the channel's messages); a DM and a service inquiry hold only
-- their two founding people (#482 (a)), so a bound would have nothing to cut.
--
-- Returns the earliest `created_at` the caller may read: `joined_at` in a group, `-infinity`
-- elsewhere, NULL when the caller is not an undeleted participant. NULL is what makes
-- `created_at >= comms.dm_readable_from(thread_id)` a complete read predicate on its own: a
-- comparison with NULL is never true, so a non-member reads nothing and membership needs no
-- second call. A message written at the instant someone joins is theirs (`>=`; `now()` is the
-- transaction's start, so the two can be equal).
--
-- Restoring a member who deleted the conversation for themselves (comms.add_dm_thread_members)
-- clears `deleted_at` and keeps `joined_at`, so their history starts where it first did.
--
-- SECURITY DEFINER for the reason comms.is_dm_participant is: the RLS policies on dm_messages,
-- message_attachments, channel_files and storage.objects call it, and it reads dm_participants and
-- dm_threads, whose own policies would re-enter.
-- =============================================================================
CREATE OR REPLACE FUNCTION comms.dm_readable_from(p_thread_id uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE WHEN t.kind = 'group'::comms.conversation_kind
                THEN p.joined_at
                ELSE '-infinity'::timestamptz
           END
      FROM comms.dm_participants p
      JOIN comms.dm_threads t ON t.id = p.thread_id
     WHERE p.thread_id = p_thread_id
       AND p.user_id = auth.uid()
       AND p.deleted_at IS NULL;
$$;

COMMENT ON FUNCTION comms.dm_readable_from(uuid) IS
'The earliest message created_at the calling user may read in the thread: their own joined_at in a group (a newcomer reads from joining), -infinity in a dm, service_inquiry or entity_channel (read whole), NULL when they are not an undeleted participant. `created_at >= comms.dm_readable_from(thread_id)` is the whole DM read predicate (PRD-C33, Decision #509).';

-- =============================================================================
-- DM thread roster — identity WITHOUT per-viewer state.
--
-- The inbox needs to know who else is in a thread: to title a DM after its
-- counterparty and to draw a group's roster. It does NOT need to know whether
-- those people muted, archived, deleted or last read the conversation, and the
-- policy on comms.dm_participants deliberately will not tell it (see 00002012) —
-- RLS is row-level, so admitting a co-participant's row admits every private
-- column on it.
--
-- This function is the narrow answer: three columns, and none of them is state.
-- SECURITY DEFINER so it can read past that own-row-only policy, with the
-- membership check done here instead: a caller only ever receives rosters for
-- threads they are themselves an undeleted participant of.
--
-- Note what is NOT filtered: a co-participant whose own `deleted_at` is set is
-- still returned. They are still in the conversation as far as everyone else is
-- concerned — deleting it for yourself is not leaving it — and omitting them
-- would silently rewrite a group's roster for the remaining members.
-- =============================================================================
CREATE OR REPLACE FUNCTION comms.dm_thread_roster(p_thread_ids uuid[])
RETURNS TABLE (thread_id uuid, user_id uuid, joined_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, comms, auth
AS $$
    SELECT p.thread_id, p.user_id, p.joined_at
    FROM comms.dm_participants p
    WHERE
        p.thread_id = ANY (p_thread_ids)
        AND EXISTS (
            SELECT 1
            FROM comms.dm_participants mine
            WHERE
                mine.thread_id = p.thread_id
                AND mine.user_id = auth.uid()
                AND mine.deleted_at IS NULL
        );
$$;

COMMENT ON FUNCTION comms.dm_thread_roster(uuid[]) IS
'Thread membership as identity only (thread_id, user_id, joined_at) for threads the caller participates in. Exists so the inbox can draw a roster without the own-row-only SELECT policy on comms.dm_participants having to disclose other members private per-viewer state.';

-- =============================================================================
-- Message readability — the one predicate behind reactions, pins and favourites.
--
-- comms.message_reactions, message_pins, message_favorites and message_attachments
-- are all POLYMORPHIC on (message_table, message_id): Postgres cannot point one
-- column at two parents, so there is no foreign key and no join a policy can
-- lean on. Each therefore needs the same question answered — "may the caller read
-- the message this row hangs off?" — and answering it four times in four policies
-- is four places for the project half and the DM half to drift apart.
--
-- SECURITY DEFINER for the same reason comms.is_dm_participant is: the lookups
-- inside reach comms.project_messages and comms.dm_messages, both of which carry
-- their own SELECT policies, and a policy that re-enters another policy is at best
-- a performance cliff and at worst a recursion error. Running as owner makes the
-- inner reads plain table reads and the authority decision explicit, right here.
--
-- The discriminator vocabulary is the SCHEMA-QUALIFIED pair
-- ('comms.project_messages' / 'comms.dm_messages') that the CHECK constraints on
-- those four tables use — NOT the bare 'project'/'dm' pair comms.channel_files
-- uses for the same concept. Two vocabularies for one idea inside one schema;
-- matching the wrong one returns false rather than erroring, which is why this is
-- written once.
--
-- An unrecognised discriminator returns FALSE, not NULL: a policy treats NULL as
-- "no", but returning it explicitly means a future third message table fails
-- closed and visibly rather than by accident.
-- =============================================================================
CREATE OR REPLACE FUNCTION comms.can_read_message(
    p_message_table text,
    p_message_id uuid
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, comms, projects, org, auth
AS $$
DECLARE
    v_channel uuid;
    v_thread  uuid;
    v_at      timestamptz;
BEGIN
    IF p_message_id IS NULL THEN
        RETURN false;
    END IF;

    IF p_message_table = 'comms.project_messages' THEN
        SELECT channel_id INTO v_channel
        FROM comms.project_messages
        WHERE id = p_message_id AND deleted_at IS NULL;

        IF v_channel IS NULL THEN
            RETURN false;
        END IF;
        RETURN comms.has_channel_access(v_channel);
    END IF;

    -- A DM message is readable from where the caller's history in its thread begins: anywhere for a
    -- member of a DM, inquiry or channel, from their own joined_at for a group newcomer (PRD-C33).
    IF p_message_table = 'comms.dm_messages' THEN
        SELECT thread_id, created_at INTO v_thread, v_at
        FROM comms.dm_messages
        WHERE id = p_message_id AND deleted_at IS NULL;

        IF v_thread IS NULL THEN
            RETURN false;
        END IF;
        RETURN COALESCE(v_at >= comms.dm_readable_from(v_thread), false);
    END IF;

    RETURN false;
END;
$$;

COMMENT ON FUNCTION comms.can_read_message(text, uuid) IS
'True when the calling user may read the message identified by the polymorphic (message_table, message_id) pair — channel access for a project message; for a DM, thread participation from where the caller''s history begins (comms.dm_readable_from: a group newcomer reads from their joined_at, PRD-C33). SECURITY DEFINER so the policies on the interaction tables do not re-enter the policies on the message tables.';

-- =============================================================================
-- Group conversations — minting one, and adding people to an existing thread.
--
-- The write policies on comms.dm_threads / dm_participants are deliberately
-- ABSENT (00002012): who may open a thread and who may join one is decided
-- here, once, as SECURITY DEFINER, exactly as comms.get_or_create_dm_thread
-- already decides it for a DM. A client INSERT policy on dm_participants would
-- have to admit "a participant may add a row for somebody else", which is the
-- shape that lets anyone be added to anything; a definer function can check
-- the caller's membership first and then write the rows the policy could not.
--
-- Both refuse an anonymous caller explicitly. auth.uid() is NULL for anon, and
-- without the guard the NOT NULL on created_by_user_id would refuse the insert
-- anyway — but by constraint violation, which is the wrong sentence and, for
-- add_dm_thread_members, no refusal at all (nothing is NOT NULL there).
-- =============================================================================

-- A new group thread with the caller plus the given people. Members are
-- de-duplicated, the caller is never listed twice, and an id that names no
-- org.users_public row is dropped rather than left to fail the FK — the picker
-- offers only real people, so a phantom id is a stale client, not a request.
CREATE OR REPLACE FUNCTION comms.create_group_thread(
    p_title text,
    p_member_ids uuid[]
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, org, auth
AS $$
DECLARE
    v_me      uuid := auth.uid();
    v_thread  uuid;
    v_members uuid[];
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'create_group_thread: no acting user' USING ERRCODE = '42501';
    END IF;

    SELECT array_agg(DISTINCT m) INTO v_members
    FROM unnest(p_member_ids) AS m
    WHERE m IS NOT NULL
      AND m <> v_me
      AND EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = m);

    IF v_members IS NULL OR array_length(v_members, 1) < 1 THEN
        RAISE EXCEPTION 'A group needs at least one other person' USING ERRCODE = '22023';
    END IF;

    INSERT INTO comms.dm_threads (kind, title, created_by_user_id)
    VALUES ('group', NULLIF(btrim(p_title), ''), v_me)
    RETURNING id INTO v_thread;

    INSERT INTO comms.dm_participants (thread_id, user_id)
    SELECT v_thread, m FROM unnest(v_members || v_me) AS m;

    -- Tier 1 for a group's name (T&S P2c step 5; Decision #742 (a)): the name was masked as
    -- comms.fn_surface_mask_scope says (its financial details in any phase, its contact details once
    -- seating its people made the conversation protected, trg_dm_participants_mask_title). A name the mask
    -- changed is refused rather than stored masked, so its author can choose another; the categories the
    -- mask took ride in the DETAIL, never the name, and the messaging service counts the refusal.
    IF NULLIF(btrim(p_title), '') IS NOT NULL
       AND (SELECT t.title FROM comms.dm_threads t WHERE t.id = v_thread)
           IS DISTINCT FROM NULLIF(btrim(p_title), '') THEN
        RAISE EXCEPTION 'title: a group''s name can''t carry contact or payment details here.'
            USING ERRCODE = '22023', HINT = 'protected_copy',
                  DETAIL = array_to_string((SELECT s.categories FROM comms.fn_mask_scoped(
                      btrim(p_title), comms.fn_surface_mask_scope(NULL, v_thread, v_me)) s), ',');
    END IF;

    RETURN v_thread;
END;
$$;

COMMENT ON FUNCTION comms.create_group_thread(text, uuid[]) IS
'Mint a group thread (kind = group) containing the caller and the given users, in one transaction. SECURITY DEFINER because dm_threads/dm_participants carry no client INSERT policy on purpose; the membership decision is made here. A NULL/blank title is stored as NULL (a group may be unnamed). A name that the surface mask would change (a financial detail in any phase, a contact detail while the group is protected) is refused, 22023 with HINT protected_copy and the categories in DETAIL (T&S P2c; Decision #742 (a)).';

-- Add people to a thread the caller is an undeleted participant of. Returns
-- how many were actually added: already-present members are skipped, and a
-- member who had deleted the conversation for themselves is RESTORED rather
-- than duplicated — being added back by somebody is the one event that should
-- bring a conversation back into a person's inbox. A plain DM that gains a
-- third person becomes a group, because that is what the kind column exists to
-- record.
--
-- A service inquiry takes nobody (PRD-C27, Decision #482). It is its buyer's and its seller's pair
-- thread, and it cannot become a group, which carries no listing (ck_dm_threads_subject_inquiry).
-- Widened in place it stayed a pair thread, and the pair lookups (get_or_create_dm_thread,
-- send_request_message) join on two people only — so after a stranger added C to their inquiry,
-- the seller's and C's "message this person" and hiring requests landed where the stranger reads
-- them. So every `dm` and `service_inquiry` holds exactly its two people, and to bring somebody
-- else in, a member starts a group.
CREATE OR REPLACE FUNCTION comms.add_dm_thread_members(
    p_thread_id uuid,
    p_member_ids uuid[]
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me       uuid := auth.uid();
    v_kind     comms.conversation_kind;
    v_added    integer := 0;
    v_restored integer := 0;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'add_dm_thread_members: no acting user' USING ERRCODE = '42501';
    END IF;

    IF NOT comms.is_dm_participant(p_thread_id) THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;

    SELECT t.kind INTO v_kind FROM comms.dm_threads t WHERE t.id = p_thread_id;

    -- An entity channel's people are the entity's active members (comms.fn_sync_channel_member);
    -- joining the entity is the only way in.
    IF v_kind = 'entity_channel'::comms.conversation_kind THEN
        RAISE EXCEPTION 'A channel''s members are its workspace''s members' USING ERRCODE = '22023';
    END IF;
    IF v_kind = 'service_inquiry'::comms.conversation_kind THEN
        RAISE EXCEPTION 'An inquiry is only between its buyer and its seller. Start a group to bring someone else in.'
            USING ERRCODE = '22023';
    END IF;

    UPDATE comms.dm_participants p
    SET deleted_at = NULL
    WHERE p.thread_id = p_thread_id
      AND p.user_id = ANY (p_member_ids)
      AND p.user_id <> v_me
      AND p.deleted_at IS NOT NULL;
    GET DIAGNOSTICS v_restored = ROW_COUNT;

    INSERT INTO comms.dm_participants (thread_id, user_id)
    SELECT DISTINCT p_thread_id, m
    FROM pg_catalog.unnest(p_member_ids) AS m
    WHERE m IS NOT NULL
      AND m <> v_me
      AND EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = m)
      AND NOT EXISTS (
          SELECT 1 FROM comms.dm_participants p
          WHERE p.thread_id = p_thread_id AND p.user_id = m
      );
    GET DIAGNOSTICS v_added = ROW_COUNT;

    IF v_added + v_restored > 0 THEN
        UPDATE comms.dm_threads t
        SET kind = 'group'::comms.conversation_kind
        WHERE t.id = p_thread_id
          AND t.kind = 'dm'::comms.conversation_kind
          AND (SELECT pg_catalog.count(*) FROM comms.dm_participants p WHERE p.thread_id = p_thread_id) > 2;
    END IF;

    RETURN v_added + v_restored;
END;
$$;

-- Set (or, with NULL, clear) a GROUP's photo. Any participant may: a group's picture is shared
-- furniture, like its name. The file must be a processed public profile-style rendition the CALLER
-- owns (the server cut it from the caller's own library, in the `avatars` bucket) — the same proof
-- org.set_profile_avatar demands, so a client cannot point a thread at somebody else's file. The
-- photo it replaces is soft-deleted, exactly as a replaced profile photo is.
CREATE OR REPLACE FUNCTION comms.set_group_photo(
    p_thread_id uuid,
    p_file_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me   uuid := auth.uid();
    v_kind comms.conversation_kind;
    v_prev uuid;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'set_group_photo: no acting user' USING ERRCODE = '42501';
    END IF;

    IF NOT comms.is_dm_participant(p_thread_id) THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;

    SELECT t.kind, t.photo_file_id INTO v_kind, v_prev
    FROM comms.dm_threads t WHERE t.id = p_thread_id
    FOR UPDATE;

    IF v_kind IS DISTINCT FROM 'group'::comms.conversation_kind
       AND v_kind IS DISTINCT FROM 'entity_channel'::comms.conversation_kind THEN
        RAISE EXCEPTION 'Only a group conversation or a channel has its own photo' USING ERRCODE = '22023';
    END IF;

    -- A channel's photo is part of its identity, so it follows the edit right (Decision #308) rather
    -- than a group's any-participant rule.
    IF v_kind = 'entity_channel'::comms.conversation_kind
       AND NOT comms.fn_can_manage_entity_channel(p_thread_id, v_me) THEN
        RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'channel: only the person who added it, or someone who manages settings, can change it';
    END IF;

    IF p_file_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM files.items i
        WHERE i.id = p_file_id
          AND i.purpose = 'avatar'::files.asset_purpose
          AND i.bucket_id = 'avatars'
          AND i.visibility = 'public'::files.file_visibility
          AND i.status = 'uploaded'::files.file_status
          AND i.deleted_at IS NULL
          AND i.owner_type = 'user'::files.owner_kind
          AND i.owner_user_id = v_me
    ) THEN
        RAISE EXCEPTION 'file: not a processed photo of yours' USING ERRCODE = '22023';
    END IF;

    UPDATE comms.dm_threads SET photo_file_id = p_file_id WHERE id = p_thread_id;

    IF v_prev IS NOT NULL AND v_prev IS DISTINCT FROM p_file_id THEN
        UPDATE files.items SET deleted_at = now()
        WHERE id = v_prev AND purpose = 'avatar'::files.asset_purpose AND deleted_at IS NULL;
    END IF;

    RETURN jsonb_build_object('ok', true, 'file_id', p_file_id, 'previous', v_prev);
END;
$$;

COMMENT ON FUNCTION comms.set_group_photo(uuid, uuid) IS
'Set or clear (NULL) a group conversation''s or an entity channel''s photo. Any undeleted participant of a group may; a channel''s creator or a manage_settings holder for a channel (Decision #308); the file must be a processed public avatars-bucket rendition owned by the caller. SECURITY DEFINER because dm_threads carries no client UPDATE policy; the previous photo is soft-deleted.';

COMMENT ON FUNCTION comms.add_dm_thread_members(uuid, uuid[]) IS
'Add users to a thread the caller participates in; returns the number added (restored self-deletions included). Converts a plain DM with a third participant into a group; refuses a service inquiry and an entity channel (22023), so a dm or service_inquiry always holds exactly its pair (PRD-C27, Decision #482). SECURITY DEFINER for the same reason as create_group_thread.';

-- =============================================================================
-- Inbox folders and hiring requests.
--
-- `comms.dm_participants.inbox_folder` is per-participant state with no client UPDATE policy, for the
-- reason the SELECT policy is own-row-only: a policy wide enough to write it would also reach
-- `last_read_at` and `deleted_at`. The two doors below each touch exactly one thing.
-- =============================================================================

-- Move a conversation between the caller's own folders (Primary · Requests · Archived). Refusals use
-- the '<field>: <reason>' 22023 / 42501 shape the fat service maps to 422 / 403.
CREATE OR REPLACE FUNCTION comms.set_dm_inbox_folder(
    p_thread_id uuid,
    p_folder text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, auth
AS $$
DECLARE
    v_me uuid := auth.uid();
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'set_dm_inbox_folder: no acting user' USING ERRCODE = '42501';
    END IF;
    IF p_folder IS NULL OR p_folder NOT IN ('primary', 'requests', 'archived') THEN
        RAISE EXCEPTION 'folder: not_a_folder' USING ERRCODE = '22023';
    END IF;

    UPDATE comms.dm_participants p
    SET inbox_folder = p_folder
    WHERE p.thread_id = p_thread_id
      AND p.user_id = v_me
      AND p.deleted_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;

    RETURN p_folder;
END;
$$;

COMMENT ON FUNCTION comms.set_dm_inbox_folder(uuid, text) IS
'Set the caller''s own inbox folder (primary | requests | archived) for a thread they are an undeleted participant of. SECURITY DEFINER because dm_participants carries no client UPDATE policy.';

-- Star or unstar a conversation for the caller only (the /saved system, Decision #180). Idempotent:
-- setting the state it already has succeeds.
CREATE OR REPLACE FUNCTION comms.set_dm_starred(
    p_thread_id uuid,
    p_starred boolean
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, auth
AS $$
DECLARE
    v_me uuid := auth.uid();
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'set_dm_starred: no acting user' USING ERRCODE = '42501';
    END IF;
    IF p_starred IS NULL THEN
        RAISE EXCEPTION 'starred: required' USING ERRCODE = '22023';
    END IF;

    UPDATE comms.dm_participants p
    SET is_starred = p_starred,
        -- A repeat star keeps its original time; un-starring clears it.
        starred_at = CASE WHEN NOT p_starred THEN NULL WHEN p.is_starred THEN p.starred_at ELSE now() END
    WHERE p.thread_id = p_thread_id
      AND p.user_id = v_me
      AND p.deleted_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;

    RETURN p_starred;
END;
$$;

COMMENT ON FUNCTION comms.set_dm_starred(uuid, boolean) IS
'Set the caller''s own star on a thread they are an undeleted participant of. SECURITY DEFINER because dm_participants carries no client UPDATE policy.';

-- Mute or unmute a conversation for the caller only (Decision #308): the participant row's `is_muted`,
-- which the inbox and the channel header read. Idempotent, as set_dm_starred is.
CREATE OR REPLACE FUNCTION comms.set_dm_muted(
    p_thread_id uuid,
    p_muted boolean
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, auth
AS $$
DECLARE
    v_me uuid := auth.uid();
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'set_dm_muted: no acting user' USING ERRCODE = '42501';
    END IF;
    IF p_muted IS NULL THEN
        RAISE EXCEPTION 'muted: required' USING ERRCODE = '22023';
    END IF;

    UPDATE comms.dm_participants p
    SET is_muted = p_muted
    WHERE p.thread_id = p_thread_id
      AND p.user_id = v_me
      AND p.deleted_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;

    RETURN p_muted;
END;
$$;

COMMENT ON FUNCTION comms.set_dm_muted(uuid, boolean) IS
'Set the caller''s own mute on a thread they are an undeleted participant of (Decision #308). SECURITY DEFINER because dm_participants carries no client UPDATE policy.';

-- Delete a conversation for the caller only, or take that back (COMMS MS5; CAS M12): the participant
-- row's `deleted_at`, the twin of set_dm_muted. Nothing is hard-deleted and nobody else's copy changes.
-- `deleted_at` also ends access (it is how a departed member loses a channel), so coming back is narrow
-- (PRODUCT_SPEC §Messaging E):
--   * a one-to-one conversation (dm, service_inquiry) comes back with the other person's next message
--     (comms.tg_dm_thread_summary), when its deleter opens it again (comms.get_or_create_dm_thread), or
--     through p_deleted = false;
--   * a group comes back only when a member adds its member back (comms.add_dm_thread_members), so
--     p_deleted = false on a group is refused (22023);
--   * an entity channel is never deleted or restored here (22023): leaving a channel means leaving its
--     team or business (Decision #306), and its membership is comms.fn_sync_channel_member's alone.
-- Idempotent: deleting twice keeps the first deletion's time. Answers whether the conversation is now
-- deleted for the caller. A caller with no participant row in the thread, deleted or not, is refused
-- (42501), as the other folder doors refuse.
CREATE OR REPLACE FUNCTION comms.set_dm_deleted(
    p_thread_id uuid,
    p_deleted boolean
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid();
    v_kind comms.conversation_kind;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'set_dm_deleted: no acting user' USING ERRCODE = '42501';
    END IF;
    IF p_deleted IS NULL THEN
        RAISE EXCEPTION 'deleted: required' USING ERRCODE = '22023';
    END IF;

    SELECT t.kind INTO v_kind
      FROM comms.dm_threads t
      JOIN comms.dm_participants p ON p.thread_id = t.id AND p.user_id = v_me
     WHERE t.id = p_thread_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;
    IF v_kind = 'entity_channel'::comms.conversation_kind THEN
        RAISE EXCEPTION 'A channel is left by leaving its team or business, not deleted.' USING ERRCODE = '22023';
    END IF;

    IF p_deleted THEN
        UPDATE comms.dm_participants p
           SET deleted_at = pg_catalog.now()
         WHERE p.thread_id = p_thread_id AND p.user_id = v_me AND p.deleted_at IS NULL;
        RETURN true;
    END IF;

    IF v_kind = 'group'::comms.conversation_kind THEN
        RAISE EXCEPTION 'A group comes back when one of its members adds you back.' USING ERRCODE = '22023';
    END IF;
    UPDATE comms.dm_participants p
       SET deleted_at = NULL
     WHERE p.thread_id = p_thread_id AND p.user_id = v_me AND p.deleted_at IS NOT NULL;
    RETURN false;
END;
$$;

COMMENT ON FUNCTION comms.set_dm_deleted(uuid, boolean) IS
'Delete a conversation for the caller only (true: their own participant deleted_at = now(), idempotent) or restore a one-to-one one (false: NULL). Refuses an entity channel and restoring a group (22023: a group comes back only through comms.add_dm_thread_members), and a caller with no participant row (42501). COMMS MS5. SECURITY DEFINER because dm_participants carries no client UPDATE policy.';

-- Reading a conversation reads what the engine said about it (Decision #803): the person's unread
-- message.new for it, and the message.mention and message.reaction notices about messages in it, which
-- name the message and so are matched through it. The rest of the `messages` category is not about what
-- was said there (an invitation to a channel, a conversation brought into a project) and stays unread.
-- Seen as well as read, as comms.mark_notifications_read has it; a later message inside the collapse
-- window makes the same row unread again (comms.fn_notify). SECURITY INVOKER: it runs as whichever of
-- the two doors below calls it, once that door has checked the caller. No client grant, because it takes
-- the person as an argument.
CREATE OR REPLACE FUNCTION comms.fn_read_message_notices(
    p_user_id uuid,
    p_conversation_table text,
    p_conversation uuid
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    UPDATE comms.notifications n
       SET read_at = pg_catalog.now(),
           seen_at = COALESCE(n.seen_at, pg_catalog.now())
     WHERE n.user_id = p_user_id
       AND n.category = 'messages'
       AND n.read_at IS NULL
       AND n.archived_at IS NULL
       AND CASE
               WHEN n.type = 'message.new' THEN
                   n.entity_table = p_conversation_table AND n.entity_id = p_conversation
               WHEN n.type NOT IN ('message.mention', 'message.reaction') THEN false
               WHEN n.entity_table = 'comms.dm_messages' AND p_conversation_table = 'comms.dm_threads' THEN
                   EXISTS (SELECT 1 FROM comms.dm_messages m
                            WHERE m.id = n.entity_id AND m.thread_id = p_conversation)
               WHEN n.entity_table = 'comms.project_messages' AND p_conversation_table = 'comms.project_channels' THEN
                   EXISTS (SELECT 1 FROM comms.project_messages m
                            WHERE m.id = n.entity_id AND m.channel_id = p_conversation)
               ELSE false
           END;
END;
$$;

COMMENT ON FUNCTION comms.fn_read_message_notices(uuid, text, uuid) IS
'Marks read (and seen) one person''s unread message.new, message.mention and message.reaction notices about one conversation (comms.dm_threads) or project room (comms.project_channels), so reading it clears the Messages dot. Called by comms.mark_dm_read and comms.mark_room_read, as them. No client grant.';

-- Mark a conversation read for the caller only (CAS M10): the participant row's `last_read_at`, the
-- watermark the inbox compares the latest message against. Before this door the column had no writer,
-- so every live thread with a message in it was unread forever. The watermark moves only when there is
-- something to read past it — never opened, or a message newer than the mark — so opening a read
-- thread writes nothing. The caller's unread message notices about the thread are read with it, moved or
-- not: a reaction lands without a new message, and a notice can outlive the mark. Returns whether the
-- watermark moved, which is what tells the caller its cached inbox is stale. Refuses a caller who is not
-- an undeleted participant, in the shape of the folder doors.
CREATE OR REPLACE FUNCTION comms.mark_dm_read(p_thread_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid();
    v_moved boolean;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'mark_dm_read: no acting user' USING ERRCODE = '42501';
    END IF;
    IF NOT comms.is_dm_participant(p_thread_id) THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;

    UPDATE comms.dm_participants p
    SET last_read_at = pg_catalog.now()
    WHERE p.thread_id = p_thread_id
      AND p.user_id = v_me
      AND p.deleted_at IS NULL
      AND (p.last_read_at IS NULL OR EXISTS (
          SELECT 1 FROM comms.dm_messages m
           WHERE m.thread_id = p_thread_id AND m.created_at > p.last_read_at
      ));
    v_moved := FOUND;

    PERFORM comms.fn_read_message_notices(v_me, 'comms.dm_threads', p_thread_id);
    RETURN v_moved;
END;
$$;

COMMENT ON FUNCTION comms.mark_dm_read(uuid) IS
'Advance the caller''s own read watermark (dm_participants.last_read_at) on a thread they are an undeleted participant of; true when it moved. Reads the caller''s message notices about the thread too (comms.fn_read_message_notices). SECURITY DEFINER because dm_participants carries no client UPDATE policy.';

-- #region Room read marks and the project's Private Messages (PROJECTS CH3; PRD-E13, PRD-E17)
-- A project room's read watermark (comms.project_channel_reads): the room twin of mark_dm_read
-- above, sent by the same read POST the chat island makes once a page has painted in a visible tab
-- (CAS M10, PRD-C11; a GET writes nothing). The mark moves only when there is something to read past
-- it — never opened, or a message newer than the mark — so re-opening a read room writes nothing, and
-- the answer says whether it moved, which is what tells the caller its cached project tree is stale.
-- The caller's message notices about the room are read with it, as on a thread. A caller who cannot read the room is refused 42501, in the shape of mark_dm_read. SECURITY DEFINER
-- because the table carries no client write policy or grant: this is its one writer.
CREATE OR REPLACE FUNCTION comms.mark_room_read(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid();
    v_moved boolean;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'mark_room_read: no acting user' USING ERRCODE = '42501';
    END IF;
    IF NOT comms.has_channel_access(p_channel_id) THEN
        RAISE EXCEPTION 'Not a member of this room' USING ERRCODE = '42501';
    END IF;

    INSERT INTO comms.project_channel_reads AS r (channel_id, user_id, last_read_at)
    VALUES (p_channel_id, v_me, pg_catalog.now())
    ON CONFLICT (channel_id, user_id) DO UPDATE
        SET last_read_at = EXCLUDED.last_read_at
        WHERE EXISTS (
            SELECT 1 FROM comms.project_messages m
             WHERE m.channel_id = p_channel_id AND m.created_at > r.last_read_at
        );
    v_moved := FOUND;

    PERFORM comms.fn_read_message_notices(v_me, 'comms.project_channels', p_channel_id);
    RETURN v_moved;
END;
$$;

COMMENT ON FUNCTION comms.mark_room_read(uuid) IS
'Advance the caller''s own read watermark in a project room they can read (comms.project_channel_reads); true when it moved. The room twin of mark_dm_read, reading the caller''s message notices about the room too. SECURITY DEFINER because the table carries no client write policy or grant.';

-- The rooms of one project the caller can read that hold news for them: a message by somebody else,
-- not deleted, newer than their mark in the room, or, in a room they never opened, newer than their
-- first lane mark on the engagement. That baseline is projects.get_nav_activity's (00001145): a
-- person who has just arrived is told about what happens from here, not shown every room's history,
-- and a caller with no lane mark on the project has no news yet. The project tree's per-room unread
-- dot (live-detail.ts). SECURITY INVOKER: the room, message and mark read policies are the guard, so
-- a room the caller cannot read never answers and an archived room is never listed.
CREATE OR REPLACE FUNCTION comms.unread_rooms(p_project_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH me AS (
        SELECT auth.uid() AS uid,
               (SELECT pg_catalog.min(v.seen_at) FROM projects.view_reads v
                 WHERE v.user_id = auth.uid() AND v.project_id = p_project_id) AS baseline
    )
    SELECT c.id
      FROM comms.project_channels c
      CROSS JOIN me
      LEFT JOIN comms.project_channel_reads r ON r.channel_id = c.id AND r.user_id = me.uid
     WHERE c.project_id = p_project_id
       AND me.uid IS NOT NULL
       AND COALESCE(r.last_read_at, me.baseline) IS NOT NULL
       AND EXISTS (
           SELECT 1 FROM comms.project_messages m
            WHERE m.channel_id = c.id
              AND m.sender_user_id <> me.uid
              AND m.deleted_at IS NULL
              AND m.created_at > COALESCE(r.last_read_at, me.baseline)
       );
$$;

COMMENT ON FUNCTION comms.unread_rooms(uuid) IS
'The project rooms the caller can read holding an undeleted message by somebody else newer than the caller''s mark in the room, else newer than their first lane mark on the engagement (projects.view_reads); none without a lane mark. SECURITY INVOKER: RLS is the guard.';

-- The project's Private Messages group (Decision #339 ruling N1; #508 (e), (f), (g)): every thread of
-- the caller's that holds an undeleted message stamped with this project or that either participant
-- brought into it (comms.dm_thread_projects), and that nobody has taken out since, one row per thread
-- with its newest stamped (or brought-in) instant, newest first. A DM, a service inquiry or a group,
-- never an entity channel (comms.tg_bind_dm_project never stamps one). A thread the caller deleted for
-- themselves stays out, as it does the inbox. Read thread by thread from the caller's own participant
-- rows, each one index probe (idx_dm_messages_project), where the scan it replaces read at most 500
-- stamped messages and let one busy thread crowd the others out. SECURITY INVOKER: the participant,
-- thread, message and link read policies are the guard.
CREATE OR REPLACE FUNCTION comms.project_dm_threads(p_project_id uuid)
RETURNS TABLE (
    thread_id uuid,
    ref text,
    kind comms.conversation_kind,
    title text,
    last_stamped_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT t.id, t.ref, t.kind, t.title, GREATEST(s.created_at, l.brought_in_at)
      FROM comms.dm_participants p
      JOIN comms.dm_threads t ON t.id = p.thread_id
      LEFT JOIN comms.dm_thread_projects l ON l.thread_id = t.id AND l.project_id = p_project_id
      LEFT JOIN LATERAL (
          SELECT m.created_at FROM comms.dm_messages m
           WHERE m.project_id = p_project_id AND m.thread_id = t.id AND m.deleted_at IS NULL
           ORDER BY m.created_at DESC
           LIMIT 1
      ) s ON true
     WHERE p.user_id = auth.uid()
       AND p.deleted_at IS NULL
       AND t.kind IN ('dm', 'service_inquiry', 'group')
       AND l.taken_out_at IS NULL
       AND (s.created_at IS NOT NULL OR l.brought_in_at IS NOT NULL)
     ORDER BY 5 DESC, t.id;
$$;

COMMENT ON FUNCTION comms.project_dm_threads(uuid) IS
'The caller''s undeleted threads (dm, service_inquiry, group) holding an undeleted message stamped with the project or brought into it, and not taken out (comms.dm_thread_projects), one row each with its newest stamped or brought-in instant, newest first. SECURITY INVOKER: RLS is the guard.';

-- Whether one thread is in one project's Private Messages group right now: a stamped undeleted
-- message or a bring-in, and no take-out. The one rule the two doors below share with
-- comms.project_dm_threads above. SECURITY DEFINER so the doors can ask it for a thread whatever the
-- caller's own message reads; no client EXECUTE.
CREATE OR REPLACE FUNCTION comms.fn_dm_in_project(p_thread_id uuid, p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT NOT EXISTS (
               SELECT 1 FROM comms.dm_thread_projects l
                WHERE l.thread_id = p_thread_id AND l.project_id = p_project_id AND l.taken_out_at IS NOT NULL
           )
       AND (
           EXISTS (
               SELECT 1 FROM comms.dm_thread_projects l
                WHERE l.thread_id = p_thread_id AND l.project_id = p_project_id AND l.brought_in_at IS NOT NULL
           )
           OR EXISTS (
               SELECT 1 FROM comms.dm_messages m
                WHERE m.thread_id = p_thread_id AND m.project_id = p_project_id AND m.deleted_at IS NULL
           )
       );
$$;

COMMENT ON FUNCTION comms.fn_dm_in_project(uuid, uuid) IS
'Whether the thread is in the project''s Private Messages group: an undeleted stamped message or a bring-in, and no take-out (comms.dm_thread_projects). No client EXECUTE.';

-- Bring the caller's one-to-one conversation with another person into a project (PROJECTS CH3; the
-- owner's ruling on stop 23, Decision #560): either participant may, while both are parties to the
-- project, and the other is told. The pair's thread is found or opened by comms.get_or_create_dm_thread,
-- so the DM opener's every rule holds (the pair lock, the DM shield, no self-DM); a DM the caller had
-- deleted for themselves comes back for them, since opening it is their own act on it and the project
-- would otherwise open a thread they cannot see; then the thread joins the project's Private Messages
-- group (comms.dm_thread_projects), clearing a past take-out. Answers
-- { thread_id, thread_ref, moved }: `moved` is false when it was already in the group, and then nobody
-- is told again. A caller who is not a party to the project is refused 42501, as if it did not exist;
-- the other not being one is CH409, in a sentence the roster shows.
CREATE OR REPLACE FUNCTION comms.bring_dm_into_project(p_project_id uuid, p_target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid();
    v_opened jsonb;
    v_thread uuid;
    v_ref text;
    v_project record;
    v_name text;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'bring_dm_into_project: no acting user' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.fn_engaged_projects(v_me) e WHERE e.project_id = p_project_id) THEN
        RAISE EXCEPTION 'No such project' USING ERRCODE = '42501';
    END IF;
    IF p_target_user_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM projects.fn_engaged_projects(p_target_user_id) e WHERE e.project_id = p_project_id
    ) THEN
        RAISE EXCEPTION 'They are not on this project, so your conversation cannot be brought into it.'
            USING ERRCODE = 'CH409';
    END IF;

    v_opened := comms.get_or_create_dm_thread(p_target_user_id);
    v_thread := (v_opened ->> 'thread_id')::uuid;
    v_ref := v_opened ->> 'thread_ref';

    UPDATE comms.dm_participants p
       SET deleted_at = NULL
     WHERE p.thread_id = v_thread AND p.user_id = v_me AND p.deleted_at IS NOT NULL;

    IF comms.fn_dm_in_project(v_thread, p_project_id) THEN
        RETURN pg_catalog.jsonb_build_object('thread_id', v_thread, 'thread_ref', v_ref, 'moved', false);
    END IF;

    INSERT INTO comms.dm_thread_projects AS l (thread_id, project_id, brought_in_by, brought_in_at)
    VALUES (v_thread, p_project_id, v_me, pg_catalog.now())
    ON CONFLICT (thread_id, project_id) DO UPDATE
        SET brought_in_by = EXCLUDED.brought_in_by,
            brought_in_at = EXCLUDED.brought_in_at,
            taken_out_by = NULL,
            taken_out_at = NULL;

    SELECT p.slug, p.title INTO v_project FROM projects.projects p WHERE p.id = p_project_id;
    SELECT NULLIF(pg_catalog.btrim(COALESCE(up.first_name, '') || ' ' || COALESCE(up.last_name, '')), '')
      INTO v_name
      FROM org.users_public up WHERE up.user_id = v_me;

    PERFORM comms.fn_notify(
        p_target_user_id,
        'message.brought_into_project',
        pg_catalog.format('%s brought your conversation into %s', COALESCE(v_name, 'Someone'), v_project.title),
        'It now opens inside the project too, with the same history.',
        'comms.dm_threads',
        v_thread,
        pg_catalog.jsonb_build_object('project_slug', v_project.slug, 'project_title', v_project.title,
                                      'thread_ref', v_ref),
        v_me,
        'project',
        p_project_id,
        NULL,
        '/projects/' || v_project.slug || '/' || v_ref
    );

    RETURN pg_catalog.jsonb_build_object('thread_id', v_thread, 'thread_ref', v_ref, 'moved', true);
END;
$$;

COMMENT ON FUNCTION comms.bring_dm_into_project(uuid, uuid) IS
'Either participant brings their one-to-one conversation with another party to the project into its Private Messages group (Decision #560, stop 23 as ruled); the thread is found or opened by get_or_create_dm_thread, a past take-out is cleared, and the other is told (message.brought_into_project). Returns { thread_id, thread_ref, moved }. 42501 for a caller not on the project; CH409 when the other is not.';

-- Take a one-to-one conversation out of a project's Private Messages group (Decision #560, stop 23 as
-- ruled): either participant may. It leaves the group for both people, and every stamp stays as
-- evidence; bringing it back (above) restores it. True when it left the group, false when it was not
-- in it. A caller who is not a participant is refused 42501; a group thread is 22023, because a group
-- cannot be brought back by the pair door and would be lost to the project.
CREATE OR REPLACE FUNCTION comms.take_dm_out_of_project(p_thread_id uuid, p_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_me uuid := auth.uid();
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'take_dm_out_of_project: no acting user' USING ERRCODE = '42501';
    END IF;
    IF NOT comms.is_dm_participant(p_thread_id) THEN
        RAISE EXCEPTION 'Not a participant of this conversation' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM comms.dm_threads t WHERE t.id = p_thread_id AND t.kind IN ('dm', 'service_inquiry')
    ) THEN
        RAISE EXCEPTION 'Only a one-to-one conversation can be taken out of a project.' USING ERRCODE = '22023';
    END IF;
    IF NOT comms.fn_dm_in_project(p_thread_id, p_project_id) THEN
        RETURN false;
    END IF;

    INSERT INTO comms.dm_thread_projects AS l (thread_id, project_id, taken_out_by, taken_out_at)
    VALUES (p_thread_id, p_project_id, v_me, pg_catalog.now())
    ON CONFLICT (thread_id, project_id) DO UPDATE
        SET taken_out_by = EXCLUDED.taken_out_by,
            taken_out_at = EXCLUDED.taken_out_at;

    RETURN true;
END;
$$;

COMMENT ON FUNCTION comms.take_dm_out_of_project(uuid, uuid) IS
'Either participant takes their one-to-one conversation out of the project''s Private Messages group for both people (Decision #560, stop 23 as ruled); stamps are never touched. True when it left the group. 42501 for a non-participant; 22023 for a group.';
-- #endregion

-- Post the opening message of a hiring request into the pair's DM, opening the thread if there is
-- none. The caller must hold an OPEN engagement with the recipient on `p_project_id` — a pending
-- invitation they issued, or a pending application of theirs to the recipient's project — so the
-- Requests folder cannot be used to file arbitrary messages into a stranger's inbox.
--
-- Routing applies only to a thread this request effectively OPENS (created now, holding no message
-- yet, or restored from the recipient's own deletion): the sender keeps it in Primary and the
-- recipient gets it in Requests unless the two follow each other. A conversation already under way
-- is never re-filed. The message carries `p_project_id`, so comms.tg_mask_dm_message_pii masks it
-- while that project is protected.
CREATE OR REPLACE FUNCTION comms.send_request_message(
    p_recipient uuid,
    p_body text,
    p_project_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, comms, projects, org, auth
AS $$
DECLARE
    v_me       uuid := auth.uid();
    v_body     text := btrim(COALESCE(p_body, ''));
    v_thread   uuid;
    v_ref      text;
    v_opens    boolean := false;
    v_restored integer := 0;
    v_mutual   boolean;
    v_routed   text;
    v_message  uuid;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION 'send_request_message: no acting user' USING ERRCODE = '42501';
    END IF;
    IF p_recipient IS NULL OR p_recipient = v_me THEN
        RAISE EXCEPTION 'recipient: invalid' USING ERRCODE = '22023';
    END IF;
    IF v_body = '' THEN
        RAISE EXCEPTION 'message: required' USING ERRCODE = '22023';
    END IF;
    IF char_length(v_body) > 4000 THEN
        RAISE EXCEPTION 'message: too_long' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM projects.project_invitations i
         WHERE i.project_id = p_project_id
           AND i.inviter_user_id = v_me
           AND i.target_user_id = p_recipient
           AND i.status = 'pending'
    ) AND NOT EXISTS (
        SELECT 1 FROM projects.project_applications a
          JOIN projects.projects p ON p.id = a.project_id
         WHERE a.project_id = p_project_id
           AND a.applicant_user_id = v_me
           AND p.owner_user_id = p_recipient
           AND a.status = 'pending'
    ) THEN
        RAISE EXCEPTION 'No open request to this person on that project' USING ERRCODE = '42501';
    END IF;

    -- The same pair lock as comms.get_or_create_dm_thread: the two doors open the same thread.
    PERFORM comms.fn_lock_dm_pair(v_me, p_recipient);
    SELECT t.id, t.ref INTO v_thread, v_ref
    FROM comms.dm_threads t
    JOIN comms.dm_participants p1 ON p1.thread_id = t.id AND p1.user_id = v_me
    JOIN comms.dm_participants p2 ON p2.thread_id = t.id AND p2.user_id = p_recipient
    WHERE t.kind IN ('dm', 'service_inquiry')
    ORDER BY t.created_at, t.id
    LIMIT 1;

    IF v_thread IS NULL THEN
        INSERT INTO comms.dm_threads (created_by_user_id)
        VALUES (v_me)
        RETURNING id, ref INTO v_thread, v_ref;

        INSERT INTO comms.dm_participants (thread_id, user_id)
        VALUES (v_thread, v_me), (v_thread, p_recipient);
        v_opens := true;
    ELSE
        -- A new request is the one event that should bring a conversation somebody deleted for
        -- themselves back into their inbox (the add_dm_thread_members rule).
        UPDATE comms.dm_participants p
        SET deleted_at = NULL
        WHERE p.thread_id = v_thread
          AND p.user_id = p_recipient
          AND p.deleted_at IS NOT NULL;
        GET DIAGNOSTICS v_restored = ROW_COUNT;

        UPDATE comms.dm_participants p
        SET deleted_at = NULL
        WHERE p.thread_id = v_thread
          AND p.user_id = v_me
          AND p.deleted_at IS NOT NULL;

        v_opens := v_restored > 0 OR NOT EXISTS (
            SELECT 1 FROM comms.dm_messages m
             WHERE m.thread_id = v_thread AND m.deleted_at IS NULL
        );

        -- A hiring request is a marketplace act: it re-arms the window between unconnected people
        -- (T&S P2b, #622 (C)). A thread it opens was armed as its people joined (comms.tg_arm_dm_window).
        PERFORM comms.fn_rearm_dm_window(v_thread, v_me);
    END IF;

    IF v_opens THEN
        v_mutual := EXISTS (
            SELECT 1 FROM org.profile_follows f
             WHERE f.follower_user_id = v_me
               AND f.target_entity_type = 'user'
               AND f.target_entity_id = p_recipient
        ) AND EXISTS (
            SELECT 1 FROM org.profile_follows f
             WHERE f.follower_user_id = p_recipient
               AND f.target_entity_type = 'user'
               AND f.target_entity_id = v_me
        );
        v_routed := CASE WHEN v_mutual THEN 'primary' ELSE 'requests' END;

        UPDATE comms.dm_participants p
        SET inbox_folder = v_routed
        WHERE p.thread_id = v_thread AND p.user_id = p_recipient;

        UPDATE comms.dm_participants p
        SET inbox_folder = 'primary'
        WHERE p.thread_id = v_thread AND p.user_id = v_me;
    END IF;

    INSERT INTO comms.dm_messages (thread_id, sender_user_id, project_id, body)
    VALUES (v_thread, v_me, p_project_id, v_body)
    RETURNING id INTO v_message;

    RETURN jsonb_build_object(
        'thread_id', v_thread,
        'thread_ref', v_ref,
        'message_id', v_message,
        'opened', v_opens,
        'routed_to', v_routed
    );
END;
$$;

COMMENT ON FUNCTION comms.send_request_message(uuid, text, uuid) IS
'Post a hiring request''s opening message (an invitation''s intro or an application''s cover note) into the pair''s DM, opening it if needed. A thread the request opens is filed in the recipient''s Requests folder unless the two follow each other; the sender keeps it in Primary. Requires an open invitation or application between the two on p_project_id.';

-- #region Auto-replies (Settings → Messaging)
-- Is a person in a status an auto-reply answers during? Every condition is DERIVED from what the
-- person already keeps, never asserted (Decision #149(C) — there is no hand-set presence):
--   away         notifications are paused (comms.notification_prefs.muted_until)
--   busy         inside a calendar event or a blackout on their own schedule
--   out_of_hours outside their published weekly working hours (no published hours, never matches)
--   holiday      the rule's own dates, which the caller's window test has already applied
-- PL/pgSQL, not SQL: the scheduling predicates it reads are created later (00001510), and a SQL body
-- is resolved at CREATE time while a PL/pgSQL one is resolved when it runs.
CREATE OR REPLACE FUNCTION comms.fn_auto_reply_status(p_user uuid, p_status text, p_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN CASE p_status
        WHEN 'away' THEN EXISTS (
            SELECT 1 FROM comms.notification_prefs np
             WHERE np.user_id = p_user AND np.muted_until > p_at
        )
        WHEN 'busy' THEN EXISTS (
            SELECT 1 FROM scheduling.schedules s
             WHERE s.owner_id = p_user AND s.owner_type IN ('user', 'freelancer')
               AND (scheduling.fn_has_conflicting_event(s.id, p_at, p_at + interval '1 minute')
                 OR scheduling.fn_is_blacked_out(s.id, p_at, p_at + interval '1 minute'))
        )
        WHEN 'out_of_hours' THEN EXISTS (
            SELECT 1 FROM scheduling.schedules s
             WHERE s.owner_id = p_user AND s.owner_type IN ('user', 'freelancer') AND s.is_published
               AND EXISTS (
                   SELECT 1 FROM scheduling.availability_rules r
                    WHERE r.schedule_id = s.id AND r.kind = 'working_hours' AND r.is_active
               )
               AND NOT scheduling.fn_band_covers(
                   s.id, 'working_hours'::scheduling.availability_kind, p_at, p_at + interval '1 minute')
        )
        WHEN 'holiday' THEN true
        ELSE false
    END;
END;
$$;

-- AFTER INSERT on comms.dm_messages: answer a human message in a one-to-one thread with the
-- recipient's best matching rule. Most specific first — a keyword, a named service, a hiring
-- invitation, any service request, a status, then a first-contact greeting — and each rule at most
-- once per thread per day. A product rule matches nothing yet: an inquiry carries no product.
--
-- Best effort by design: the person's own message has already been written, and an auto-reply that
-- cannot be sent must never take it down with it, so a failure is reported as a WARNING (server log)
-- and the insert stands.
CREATE OR REPLACE FUNCTION comms.tg_dm_auto_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_kind comms.conversation_kind;
    v_recipient uuid;
    v_invite boolean;
    v_first boolean;
    v_rule comms.auto_responses;
    v_now timestamptz := now();
BEGIN
    IF NEW.auto_response_id IS NOT NULL OR NEW.quote_event_id IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
        RETURN NULL;
    END IF;

    BEGIN
        SELECT t.kind INTO v_kind FROM comms.dm_threads t WHERE t.id = NEW.thread_id;
        IF NOT FOUND OR v_kind NOT IN ('dm', 'service_inquiry') THEN
            RETURN NULL;
        END IF;
        IF (SELECT count(*) FROM comms.dm_participants p WHERE p.thread_id = NEW.thread_id) <> 2 THEN
            RETURN NULL;
        END IF;
        SELECT p.user_id INTO v_recipient
          FROM comms.dm_participants p
         WHERE p.thread_id = NEW.thread_id AND p.user_id <> NEW.sender_user_id
         LIMIT 1;
        IF v_recipient IS NULL OR NOT EXISTS (
            SELECT 1 FROM comms.notification_prefs np
             WHERE np.user_id = v_recipient AND np.auto_responses_enabled
        ) THEN
            RETURN NULL;
        END IF;

        v_invite := NEW.project_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM projects.project_invitations i
             WHERE i.project_id = NEW.project_id AND i.inviter_user_id = NEW.sender_user_id
               AND i.target_user_id = v_recipient AND i.status = 'pending'
        );
        v_first := NOT EXISTS (
            SELECT 1 FROM comms.dm_messages m
             WHERE m.thread_id = NEW.thread_id AND m.sender_user_id = v_recipient
               AND m.auto_response_id IS NULL AND m.deleted_at IS NULL
        );

        SELECT r.* INTO v_rule
          FROM comms.auto_responses r
         WHERE r.user_id = v_recipient AND r.enabled AND btrim(r.message) <> ''
           AND (r.starts_at IS NULL OR r.starts_at <= v_now)
           AND (r.ends_at IS NULL OR r.ends_at > v_now)
           AND CASE r.trigger
               WHEN 'keyword' THEN strpos(lower(NEW.body), lower(r.keyword)) > 0
               WHEN 'service' THEN (NEW.service_id IS NOT NULL OR v_kind = 'service_inquiry')
                   AND (r.service_id IS NULL OR r.service_id = NEW.service_id)
               WHEN 'project_invitation' THEN v_invite
               WHEN 'status' THEN comms.fn_auto_reply_status(v_recipient, r.status_condition, v_now)
               WHEN 'any' THEN v_first
               ELSE false
           END
           AND NOT EXISTS (
               SELECT 1 FROM comms.dm_messages m
                WHERE m.thread_id = NEW.thread_id AND m.auto_response_id = r.id
                  AND m.created_at > v_now - interval '24 hours'
           )
         ORDER BY CASE
               WHEN r.trigger = 'keyword' THEN 0
               WHEN r.trigger = 'service' AND r.service_id IS NOT NULL THEN 1
               WHEN r.trigger = 'project_invitation' THEN 2
               WHEN r.trigger = 'service' THEN 3
               WHEN r.trigger = 'status' THEN 4
               ELSE 5
           END, r.created_at, r.id
         LIMIT 1;
        IF NOT FOUND THEN
            RETURN NULL;
        END IF;

        -- The rule's formatting rides along (Decision #691); the DM mask trigger keeps it only while it
        -- still spells the body.
        INSERT INTO comms.dm_messages (thread_id, sender_user_id, body, body_delta, auto_response_id)
        VALUES (NEW.thread_id, v_recipient, v_rule.message, v_rule.message_delta, v_rule.id);
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'comms.tg_dm_auto_reply: thread % — % (%)', NEW.thread_id, SQLERRM, SQLSTATE;
    END;
    RETURN NULL;
END;
$$;
-- #endregion

-- #region Direct-message shielding for under-18 accounts (Decision #208)
-- UK Children's Code: a restricted (13–17) account is not messaged by — and does not message —
-- arbitrary people. A direct thread that includes a minor holds only people who follow each other.
-- Two triggers enforce it on every path: a participant row may join a thread only if it is allowed
-- with every participant already there (get_or_create_dm_thread, create_group_thread,
-- add_dm_thread_members, send_request_message all write participants), and a message may be sent
-- only while its sender is still allowed with every other participant (an unfollow ends it).
-- Project and stage channels are a separate table and unaffected; a minor is never on anyone
-- else's project anyway.
CREATE OR REPLACE FUNCTION comms.fn_is_mutual_follow(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM org.profile_follows f
         WHERE f.follower_user_id = p_a AND f.target_entity_type = 'user' AND f.target_entity_id = p_b
    ) AND EXISTS (
        SELECT 1 FROM org.profile_follows f
         WHERE f.follower_user_id = p_b AND f.target_entity_type = 'user' AND f.target_entity_id = p_a
    );
$$;

-- Whether two people may share a direct thread: always, unless one is a minor — then only when they
-- follow each other.
CREATE OR REPLACE FUNCTION comms.fn_dm_allowed(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_a = p_b
        OR NOT (org.fn_is_minor(p_a) OR org.fn_is_minor(p_b))
        OR comms.fn_is_mutual_follow(p_a, p_b);
$$;

CREATE OR REPLACE FUNCTION comms.trg_dm_shield()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_person uuid := (pg_catalog.to_jsonb(NEW) ->> CASE WHEN TG_TABLE_NAME = 'dm_messages' THEN 'sender_user_id' ELSE 'user_id' END)::uuid;
BEGIN
    -- An entity channel is not a direct thread: who is in it is the entity's roster, decided when they
    -- joined the entity, not a contact one person opened with another.
    IF EXISTS (SELECT 1 FROM comms.dm_threads t WHERE t.id = NEW.thread_id AND t.kind = 'entity_channel') THEN
        RETURN NEW;
    END IF;
    IF EXISTS (
        SELECT 1 FROM comms.dm_participants p
         WHERE p.thread_id = NEW.thread_id AND p.user_id <> v_person
           AND NOT comms.fn_dm_allowed(v_person, p.user_id)
    ) THEN
        RAISE EXCEPTION 'messages: people under 18 can message only people they follow who follow them back'
            USING ERRCODE = 'PM403';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region A block closes a one-to-one conversation (Decision #749)
-- While a block stands between the two people in a DM or a service inquiry, neither can write in it,
-- on every path: comms.send_message, comms.send_request_message and any direct insert. What a contract
-- writes there is the contract's record and is never refused: a quote's move (`quote_event_id`), and
-- an away reply (`auto_response_id`), which only ever follows a message this let through. A group, a
-- project room and an entity channel are never touched: the people in them are a roster, and a project
-- room is the engagement's record (#749 (B)). Reading what was said stays open to both.
CREATE OR REPLACE FUNCTION comms.trg_dm_block_shield()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_other uuid;
BEGIN
    IF NEW.quote_event_id IS NOT NULL OR NEW.auto_response_id IS NOT NULL THEN
        RETURN NEW;
    END IF;
    SELECT p.user_id INTO v_other
      FROM comms.dm_threads t
      JOIN comms.dm_participants p ON p.thread_id = t.id AND p.user_id <> NEW.sender_user_id
     WHERE t.id = NEW.thread_id
       AND t.kind IN ('dm'::comms.conversation_kind, 'service_inquiry'::comms.conversation_kind)
     LIMIT 1;
    IF v_other IS NOT NULL THEN
        PERFORM org.fn_refuse_if_blocked(NEW.sender_user_id, v_other, 'message');
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region Entity channels (Decision #306)
-- A team's or a business's named rooms (`# general`, `# delivery-sync`). A channel is a comms.dm_threads
-- row of kind `entity_channel`, so the /messages chat stack — the feed, the send path, read state,
-- attachments, reactions and every policy built on comms.is_dm_participant — serves it unchanged. What
-- differs is who is in it: never somebody a person added, always the owner's ACTIVE members, kept in
-- step by the triggers in 00001840. Leaving soft-deletes the participation (`deleted_at`), so the
-- history stays and the access ends; rejoining restores it on every live channel.
--
-- The two doors are SECURITY DEFINER for the reason create_group_thread is: dm_threads and
-- dm_participants carry no client write policy on purpose (00002012), and a channel's participant rows
-- are written for OTHER people (every member), which no INSERT policy may admit. Each re-checks the
-- caller's active membership itself. Refusals follow the workspace doors' '<field>: <reason>'
-- convention (packages/backend/services/workspace/live-support.ts refusalFrom).

-- The name a person typed, as a channel slug: trimmed, a leading `#` dropped, lowercased. The TS twin is
-- channelSlugOf (@projective/types/workspace channels.ts).
CREATE OR REPLACE FUNCTION comms.fn_channel_slug(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT lower(regexp_replace(btrim(COALESCE(p_name, '')), '^#+\s*', ''));
$$;

-- The user ids of an entity's active members who can hold a participant row (org.users_public).
CREATE OR REPLACE FUNCTION comms.fn_entity_member_ids(p_kind text, p_entity uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT m.user_id FROM org.team_members m
     WHERE p_kind = 'team' AND m.team_id = p_entity AND m.status = 'active'
       AND EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = m.user_id)
    UNION
    SELECT m.user_id FROM org.business_members m
     WHERE p_kind = 'business' AND m.business_id = p_entity AND m.status = 'active'
       AND EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = m.user_id);
$$;

-- Whether a person may edit or archive an entity channel (Decision #308): an active member who added it,
-- or one holding `manage_settings`. FALSE for anything that is not a live channel. Internal.
CREATE OR REPLACE FUNCTION comms.fn_can_manage_entity_channel(p_channel_id uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT EXISTS (SELECT 1 FROM org.fn_member_seat(t.owner_type, t.owner_entity_id, p_user))
           AND (t.created_by_user_id = p_user
                OR 'manage_settings'::org.workspace_capability
                   = ANY (org.fn_member_capabilities(t.owner_type, t.owner_entity_id, p_user)))
          FROM comms.dm_threads t
         WHERE t.id = p_channel_id AND t.kind = 'entity_channel' AND t.archived_at IS NULL
    ), false);
$$;

-- An entity's live channels as the console lists them for one viewer: the default first, then by slug,
-- each with the viewer's unread count (other people's messages after their read watermark; a NULL
-- watermark is "never opened", so every one) and the newest message's time, its display name, emoji and
-- photo, the viewer's own star and mute, and whether the viewer may edit it (Decision #308). Internal —
-- read by org.get_workspace_detail, which has already decided the viewer is an active member.
CREATE OR REPLACE FUNCTION comms.fn_entity_channel_list(p_kind text, p_entity uuid, p_viewer uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'id', t.id,
            'slug', t.slug,
            'name', t.title,
            'topic', t.topic,
            'emoji', t.emoji,
            'photo_file_id', t.photo_file_id,
            'starred', COALESCE(me.is_starred, false),
            'muted', COALESCE(me.is_muted, false),
            'can_manage', comms.fn_can_manage_entity_channel(t.id, p_viewer),
            'is_default', t.is_default,
            'unread', (SELECT count(*) FROM comms.dm_messages m
                        WHERE m.thread_id = t.id AND m.deleted_at IS NULL
                          AND m.sender_user_id <> p_viewer
                          AND (me.last_read_at IS NULL OR m.created_at > me.last_read_at)),
            'last_activity_at', (SELECT max(m.created_at) FROM comms.dm_messages m
                                  WHERE m.thread_id = t.id AND m.deleted_at IS NULL)
        ) ORDER BY t.is_default DESC, t.slug), '[]'::jsonb)
      FROM comms.dm_threads t
      LEFT JOIN comms.dm_participants me
             ON me.thread_id = t.id AND me.user_id = p_viewer AND me.deleted_at IS NULL
     WHERE t.kind = 'entity_channel' AND t.owner_type = p_kind AND t.owner_entity_id = p_entity
       AND t.archived_at IS NULL;
$$;

-- The entity's default `general` channel, created when it is missing; its id either way. NULL when the
-- creator has no org.users_public row to stand as the thread's author (the entity is still created).
CREATE OR REPLACE FUNCTION comms.fn_ensure_default_channel(p_kind text, p_entity uuid, p_creator uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
BEGIN
    SELECT t.id INTO v_id FROM comms.dm_threads t
     WHERE t.kind = 'entity_channel' AND t.owner_type = p_kind AND t.owner_entity_id = p_entity
       AND t.is_default;
    IF v_id IS NOT NULL THEN
        RETURN v_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = p_creator) THEN
        RETURN NULL;
    END IF;
    INSERT INTO comms.dm_threads (kind, owner_type, owner_entity_id, slug, is_default, created_by_user_id)
    VALUES ('entity_channel', p_kind, p_entity, 'general', true, p_creator)
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

-- Put one person into, or take them out of, every channel of an entity. Joining restores a participation
-- they had and adds the rest, on LIVE channels only; leaving soft-deletes it on every channel, archived
-- ones included, so no channel of an entity they left stays readable.
CREATE OR REPLACE FUNCTION comms.fn_sync_channel_member(
    p_kind text,
    p_entity uuid,
    p_user uuid,
    p_active boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_active THEN
        UPDATE comms.dm_participants p
           SET deleted_at = NULL
          FROM comms.dm_threads t
         WHERE p.thread_id = t.id AND p.user_id = p_user AND p.deleted_at IS NOT NULL
           AND t.kind = 'entity_channel' AND t.owner_type = p_kind AND t.owner_entity_id = p_entity
           AND t.archived_at IS NULL;
        INSERT INTO comms.dm_participants (thread_id, user_id)
        SELECT t.id, p_user FROM comms.dm_threads t
         WHERE t.kind = 'entity_channel' AND t.owner_type = p_kind AND t.owner_entity_id = p_entity
           AND t.archived_at IS NULL
           AND EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = p_user)
           AND NOT EXISTS (
               SELECT 1 FROM comms.dm_participants p WHERE p.thread_id = t.id AND p.user_id = p_user
           );
    ELSE
        UPDATE comms.dm_participants p
           SET deleted_at = now()
          FROM comms.dm_threads t
         WHERE p.thread_id = t.id AND p.user_id = p_user AND p.deleted_at IS NULL
           AND t.kind = 'entity_channel' AND t.owner_type = p_kind AND t.owner_entity_id = p_entity;
    END IF;
END;
$$;

-- AFTER INSERT on comms.dm_threads, entity channels only: every active member of the owner joins.
CREATE OR REPLACE FUNCTION comms.tg_entity_channel_seed_members()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO comms.dm_participants (thread_id, user_id)
    SELECT NEW.id, m.user_id
      FROM comms.fn_entity_member_ids(NEW.owner_type, NEW.owner_entity_id) AS m(user_id)
     WHERE NOT EXISTS (
         SELECT 1 FROM comms.dm_participants p WHERE p.thread_id = NEW.id AND p.user_id = m.user_id
     );
    RETURN NULL;
END;
$$;

-- AFTER INSERT OR UPDATE OF status on org.team_members / org.business_members (TG_ARGV[0] = the kind):
-- a membership that becomes active joins the entity's channels, one that stops being active leaves them.
CREATE OR REPLACE FUNCTION comms.tg_entity_member_channels()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_kind text := TG_ARGV[0];
    v_entity uuid := (to_jsonb(NEW) ->> CASE WHEN TG_ARGV[0] = 'team' THEN 'team_id' ELSE 'business_id' END)::uuid;
    v_was boolean := false;
    v_is boolean := NEW.status = 'active';
BEGIN
    IF TG_OP = 'UPDATE' THEN
        v_was := OLD.status = 'active';
    END IF;
    IF v_is IS DISTINCT FROM v_was THEN
        PERFORM comms.fn_sync_channel_member(v_kind, v_entity, NEW.user_id, v_is);
    END IF;
    RETURN NULL;
END;
$$;

-- AFTER INSERT on org.teams / org.business_profiles (TG_ARGV[0] = the kind): the entity's `general`.
CREATE OR REPLACE FUNCTION comms.tg_entity_default_channel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM comms.fn_ensure_default_channel(TG_ARGV[0], NEW.id, NEW.owner_user_id);
    RETURN NULL;
END;
$$;

-- A new channel, by an active member of a team or business that is not archived. Returns the channel as
-- the console lists it. Caps an entity at 30 live channels (CHANNEL_LIVE_CAP); the count and the insert
-- run under a per-entity advisory lock so two concurrent creates cannot both take the last place.
CREATE OR REPLACE FUNCTION comms.create_entity_channel(
    p_entity_type text,
    p_entity_id uuid,
    p_name text,
    p_topic text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_status text;
    v_slug text := comms.fn_channel_slug(p_name);
    v_topic text := NULLIF(btrim(COALESCE(p_topic, '')), '');
    v_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_entity_type IS NULL OR p_entity_type NOT IN ('team', 'business') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'kind: choose a team or a business';
    END IF;
    v_status := CASE p_entity_type
        WHEN 'team' THEN (SELECT t.status FROM org.teams t WHERE t.id = p_entity_id)
        ELSE (SELECT b.status FROM org.business_profiles b WHERE b.id = p_entity_id) END;
    IF v_status IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'workspace: not found';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.fn_member_seat(p_entity_type, p_entity_id, v_uid)) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workspace: only its members can add a channel';
    END IF;
    IF v_status = 'archived' THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'workspace: restore it before adding a channel';
    END IF;
    IF char_length(v_slug) < 2 OR char_length(v_slug) > 40 OR v_slug !~ '^[a-z0-9][a-z0-9-]*[a-z0-9]$' THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = 'name: use 2 to 40 lowercase letters, numbers or hyphens, starting and ending with a letter or number';
    END IF;
    IF v_topic IS NOT NULL AND char_length(v_topic) > 200 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'topic: keep it to 200 characters';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('comms.entity_channels:' || p_entity_id::text));
    IF EXISTS (
        SELECT 1 FROM comms.dm_threads t
         WHERE t.kind = 'entity_channel' AND t.owner_type = p_entity_type AND t.owner_entity_id = p_entity_id
           AND t.archived_at IS NULL AND t.slug = v_slug
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'name: there is already a #' || v_slug || ' channel';
    END IF;
    IF (SELECT count(*) FROM comms.dm_threads t
         WHERE t.kind = 'entity_channel' AND t.owner_type = p_entity_type AND t.owner_entity_id = p_entity_id
           AND t.archived_at IS NULL) >= 30 THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = 'channel: a workspace holds at most 30 channels — archive one to make room';
    END IF;

    INSERT INTO comms.dm_threads (kind, owner_type, owner_entity_id, slug, topic, created_by_user_id)
    VALUES ('entity_channel', p_entity_type, p_entity_id, v_slug, v_topic, v_uid)
    RETURNING id INTO v_id;

    RETURN jsonb_build_object(
        'id', v_id,
        'slug', v_slug,
        'name', NULL,
        'topic', v_topic,
        'emoji', NULL,
        'photo_file_id', NULL,
        'starred', false,
        'muted', false,
        'can_manage', true,
        'is_default', false,
        'unread', 0,
        'last_activity_at', NULL
    );
END;
$$;

-- Archive a channel: its creator, or a member holding `manage_settings`. The default channel never is.
-- A channel the caller cannot see (not an active member, already archived, not a channel at all) is one
-- answer — not found — so the door cannot be used to probe ids.
CREATE OR REPLACE FUNCTION comms.archive_entity_channel(p_channel_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_t record;
    v_at timestamptz := now();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    SELECT t.id, t.owner_type, t.owner_entity_id, t.is_default, t.created_by_user_id, t.archived_at
      INTO v_t
      FROM comms.dm_threads t
     WHERE t.id = p_channel_id AND t.kind = 'entity_channel'
       FOR UPDATE;
    IF v_t.id IS NULL OR v_t.archived_at IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM org.fn_member_seat(v_t.owner_type, v_t.owner_entity_id, v_uid)) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'channel: not found';
    END IF;
    IF v_t.is_default THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'channel: the default channel stays — every member is in it';
    END IF;
    IF v_t.created_by_user_id <> v_uid
       AND NOT ('manage_settings'::org.workspace_capability
                = ANY (org.fn_member_capabilities(v_t.owner_type, v_t.owner_entity_id, v_uid))) THEN
        RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'channel: only the person who added it, or someone who manages settings, can archive it';
    END IF;

    UPDATE comms.dm_threads SET archived_at = v_at WHERE id = v_t.id;

    RETURN jsonb_build_object(
        'id', v_t.id,
        'owner_type', v_t.owner_type,
        'owner_entity_id', v_t.owner_entity_id,
        'archived_at', v_at
    );
END;
$$;

-- Edit a channel's display name, topic and emoji (Decision #308): its creator, or a member holding
-- `manage_settings`, on an entity that is not archived. Every field is replaced — NULL or blank clears
-- it — and the slug is never touched, so the channel keeps its address. The default channel may be
-- renamed like any other. A channel the caller cannot see is one answer, not found, as on archive.
CREATE OR REPLACE FUNCTION comms.update_entity_channel(
    p_channel_id uuid,
    p_name text,
    p_topic text,
    p_emoji text
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_t record;
    v_status text;
    v_name text := NULLIF(btrim(COALESCE(p_name, '')), '');
    v_topic text := NULLIF(btrim(COALESCE(p_topic, '')), '');
    v_emoji text := NULLIF(btrim(COALESCE(p_emoji, '')), '');
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    SELECT t.id, t.owner_type, t.owner_entity_id, t.slug, t.archived_at
      INTO v_t
      FROM comms.dm_threads t
     WHERE t.id = p_channel_id AND t.kind = 'entity_channel'
       FOR UPDATE;
    IF v_t.id IS NULL OR v_t.archived_at IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM org.fn_member_seat(v_t.owner_type, v_t.owner_entity_id, v_uid)) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'channel: not found';
    END IF;
    IF NOT comms.fn_can_manage_entity_channel(v_t.id, v_uid) THEN
        RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'channel: only the person who added it, or someone who manages settings, can edit it';
    END IF;
    v_status := CASE v_t.owner_type
        WHEN 'team' THEN (SELECT e.status FROM org.teams e WHERE e.id = v_t.owner_entity_id)
        ELSE (SELECT e.status FROM org.business_profiles e WHERE e.id = v_t.owner_entity_id) END;
    IF v_status = 'archived' THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'workspace: restore it before editing a channel';
    END IF;
    IF v_name IS NOT NULL AND char_length(v_name) > 60 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: keep it to 60 characters';
    END IF;
    IF v_topic IS NOT NULL AND char_length(v_topic) > 200 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'topic: keep it to 200 characters';
    END IF;
    IF v_emoji IS NOT NULL AND char_length(v_emoji) > 16 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'emoji: choose a single emoji';
    END IF;

    UPDATE comms.dm_threads
       SET title = v_name, topic = v_topic, emoji = v_emoji
     WHERE id = v_t.id;

    RETURN jsonb_build_object(
        'id', v_t.id,
        'slug', v_t.slug,
        'name', v_name,
        'topic', v_topic,
        'emoji', v_emoji
    );
END;
$$;

COMMENT ON FUNCTION comms.update_entity_channel(uuid, text, text, text) IS
'Replace an entity channel''s display name (title, <= 60), topic (<= 200) and emoji (<= 16); blank clears. The creator or a manage_settings holder on a non-archived entity; the slug never changes. A channel the caller cannot see is P0002. SECURITY DEFINER because dm_threads carries no client UPDATE policy (Decision #308).';

COMMENT ON FUNCTION comms.fn_can_manage_entity_channel(uuid, uuid) IS
'Whether a user may edit or archive a live entity channel: an active member who created it, or one holding manage_settings (Decision #308). Internal.';

COMMENT ON FUNCTION comms.create_entity_channel(text, uuid, text, text) IS
'Create a channel (kind entity_channel) on a team or business the caller is an active member of. Name normalised by comms.fn_channel_slug and held to 2-40 of [a-z0-9-]; a duplicate live slug is 23505, more than 30 live channels 55000, an archived entity 55000. Participants are seeded by trigger. SECURITY DEFINER because dm_threads/dm_participants carry no client write policy (Decision #306).';

COMMENT ON FUNCTION comms.archive_entity_channel(uuid) IS
'Archive an entity channel (archived_at; never deleted). The creator or a manage_settings holder; the default channel is refused (55000); a channel the caller cannot see is P0002. SECURITY DEFINER because dm_threads carries no client UPDATE policy (Decision #306).';
-- #endregion

-- #region The inbox read model and project-stamped DMs (Decision #339, ruling N1)
-- One conversation per pair, drawn the same in the inbox and in its project (CAS §6.1). The two message
-- stores stay separate; what unifies them is the thread's `cht-` address (dm_threads.ref, 00001890), a
-- summary of each thread's newest message that the inbox reads instead of every thread's messages,
-- and the project a DM is about, written on the message itself.

-- AFTER INSERT on comms.dm_messages: point the thread's summary at this message when it is newer than
-- the one recorded, by (created_at, id), the order every reader of a thread sorts by, so a seed or any
-- out-of-order insert never moves it back. A message inserted already deleted is never a tail.
-- SECURITY DEFINER because the sender's role holds no UPDATE on comms.dm_threads (00002520) and
-- trg_dm_threads_derived refuses it these columns; the owner passes both.
CREATE OR REPLACE FUNCTION comms.tg_dm_thread_summary()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.deleted_at IS NULL THEN
        UPDATE comms.dm_threads t
           SET last_message_at = NEW.created_at,
               last_message_id = NEW.id
         WHERE t.id = NEW.thread_id
           AND (t.last_message_at IS NULL
                OR (NEW.created_at, NEW.id) > (t.last_message_at, t.last_message_id));

        -- A one-to-one conversation deleted for oneself comes back with the next message the other person
        -- sends (comms.set_dm_deleted, COMMS MS5; PRODUCT_SPEC §Messaging E). Never a group (a member
        -- comes back by being added back) nor an entity channel (deleted_at is how a departed member
        -- loses it), and never for a backdated message: a seed or an import of history is not something
        -- said now. This trigger sorts before trg_dm_messages_zz_notify, so the restored person is told.
        IF NEW.created_at >= pg_catalog.now() THEN
            UPDATE comms.dm_participants p
               SET deleted_at = NULL
              FROM comms.dm_threads t
             WHERE t.id = NEW.thread_id
               AND t.kind IN ('dm'::comms.conversation_kind, 'service_inquiry'::comms.conversation_kind)
               AND p.thread_id = NEW.thread_id
               AND p.user_id <> NEW.sender_user_id
               AND p.deleted_at IS NOT NULL;
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.tg_dm_thread_summary() IS
'AFTER INSERT trigger on comms.dm_messages: advances comms.dm_threads.last_message_at / last_message_id to the new message when (created_at, id) is newer than the recorded pair, never backwards, and restores the other participants of a dm or service_inquiry who had deleted it for themselves (a group and an entity channel never; a backdated message never). Skips a message inserted already deleted.';

-- The project a DM by p_sender in p_thread_id is filed under, as comms.tg_bind_dm_project settles it
-- on insert: none for an entity channel's message; the supplied project when the sender and every
-- other undeleted participant are parties to it (projects.fn_engaged_projects, the predicate
-- comms.fn_dm_protected_project derives with); otherwise a protected project the sender and another
-- member share, or NULL. The trigger and the send door's phase question
-- (comms.fn_send_is_protected) both read it, so the door asks about exactly the project the mask
-- will read.
CREATE OR REPLACE FUNCTION comms.fn_dm_bound_project(
    p_thread_id uuid,
    p_sender uuid,
    p_project_id uuid
) RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM comms.dm_threads t
         WHERE t.id = p_thread_id AND t.kind = 'entity_channel'
    ) THEN
        RETURN NULL;
    END IF;

    IF p_project_id IS NOT NULL
       AND EXISTS (
           SELECT 1 FROM projects.fn_engaged_projects(p_sender) e
            WHERE e.project_id = p_project_id
       )
       AND EXISTS (
           SELECT 1 FROM comms.dm_participants o
            WHERE o.thread_id = p_thread_id
              AND o.user_id <> p_sender
              AND o.deleted_at IS NULL
       )
       AND NOT EXISTS (
           SELECT 1 FROM comms.dm_participants o
            WHERE o.thread_id = p_thread_id
              AND o.user_id <> p_sender
              AND o.deleted_at IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM projects.fn_engaged_projects(o.user_id) e
                   WHERE e.project_id = p_project_id
              )
       ) THEN
        RETURN p_project_id;
    END IF;

    RETURN comms.fn_dm_protected_project(p_thread_id, p_sender, NULL);
END;
$$;

-- BEFORE INSERT on comms.dm_messages: the project a DM is about, so the project's Private Messages
-- group draws the same thread the inbox opens (CAS M1). A supplied project_id is kept only when the
-- sender and every other undeleted participant are parties to it (projects.fn_engaged_projects, the
-- predicate comms.fn_dm_protected_project derives with). Otherwise it is derived, a protected project
-- the sender and another member share, or left NULL, so no client can file a DM under a project it
-- is not on. An entity channel is its entity's room, never a project's conversation, and carries
-- none. The rule is comms.fn_dm_bound_project's, which the send door's phase question reads too. Its
-- trigger sorts before trg_dm_messages_mask_pii (00001840), so the mask reads the project settled here.
CREATE OR REPLACE FUNCTION comms.tg_bind_dm_project()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.project_id := comms.fn_dm_bound_project(NEW.thread_id, NEW.sender_user_id, NEW.project_id);
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION comms.tg_bind_dm_project() IS
'BEFORE INSERT trigger on comms.dm_messages: keeps a supplied project_id only when the sender and every other undeleted participant are parties to that project, else derives one with comms.fn_dm_protected_project(thread, sender, NULL), else NULL. An entity-channel message carries none. Fires before trg_dm_messages_mask_pii.';

-- The inbox's previews in one round trip (RED D-04, CAS §6.1.1): the newest p_k messages of each listed
-- thread, newest first, threads in the order given. SECURITY INVOKER, so the dm_threads and dm_messages
-- read policies are the guard and a thread the caller is not in returns nothing. k = 1 reads through
-- the thread summary (dm_threads.last_message_id), falling back to the thread's own newest message
-- when that one has been deleted since; k > 1 walks idx_dm_messages_thread_recent. p_k is held to
-- 1..20, the list to its first 200 ids, and a repeated id is read once. The summary is the thread's,
-- not the reader's: for a group newcomer it can name a message from before they joined, which the
-- message policy hides (PRD-C33), so the same fallback reads their newest readable message instead,
-- or none.
CREATE OR REPLACE FUNCTION comms.inbox_tails(p_thread_ids uuid[], p_k integer DEFAULT 1)
RETURNS TABLE (
    thread_id uuid,
    id uuid,
    sender_user_id uuid,
    body text,
    has_attachments boolean,
    is_audio boolean,
    created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_k integer := LEAST(GREATEST(COALESCE(p_k, 1), 1), 20);
    v_ids uuid[];
BEGIN
    v_ids := ARRAY(
        SELECT u.tid
          FROM unnest(p_thread_ids[1:200]) WITH ORDINALITY AS u(tid, ord)
         WHERE u.tid IS NOT NULL
         GROUP BY u.tid
         ORDER BY min(u.ord)
    );

    IF v_k = 1 THEN
        RETURN QUERY
        SELECT tail.thread_id, tail.id, tail.sender_user_id, tail.body, tail.has_attachments,
               tail.is_audio, tail.created_at
          FROM unnest(v_ids) WITH ORDINALITY AS u(tid, ord)
          JOIN comms.dm_threads t ON t.id = u.tid
          CROSS JOIN LATERAL (
              SELECT m.thread_id, m.id, m.sender_user_id, m.body, m.has_attachments, m.is_audio,
                     m.created_at
                FROM comms.dm_messages m
               WHERE m.id = t.last_message_id AND m.deleted_at IS NULL
              UNION ALL
              SELECT f.thread_id, f.id, f.sender_user_id, f.body, f.has_attachments, f.is_audio,
                     f.created_at
                FROM (
                    SELECT m.thread_id, m.id, m.sender_user_id, m.body, m.has_attachments,
                           m.is_audio, m.created_at
                      FROM comms.dm_messages m
                     WHERE m.thread_id = t.id AND m.deleted_at IS NULL
                     ORDER BY m.created_at DESC, m.id DESC
                     LIMIT 1
                ) f
               WHERE NOT EXISTS (
                   SELECT 1 FROM comms.dm_messages p
                    WHERE p.id = t.last_message_id AND p.deleted_at IS NULL
               )
          ) tail
         ORDER BY u.ord;
        RETURN;
    END IF;

    RETURN QUERY
    SELECT m.thread_id, m.id, m.sender_user_id, m.body, m.has_attachments, m.is_audio, m.created_at
      FROM unnest(v_ids) WITH ORDINALITY AS u(tid, ord)
      CROSS JOIN LATERAL (
          SELECT d.thread_id, d.id, d.sender_user_id, d.body, d.has_attachments, d.is_audio,
                 d.created_at
            FROM comms.dm_messages d
           WHERE d.thread_id = u.tid AND d.deleted_at IS NULL
           ORDER BY d.created_at DESC, d.id DESC
           LIMIT v_k
      ) m
     ORDER BY u.ord, m.created_at DESC, m.id DESC;
END;
$$;

COMMENT ON FUNCTION comms.inbox_tails(uuid[], integer) IS
'The newest p_k (1..20) undeleted messages of each listed thread (first 200 ids), newest first, threads in the order given. SECURITY INVOKER: RLS on dm_threads / dm_messages is the guard, so a non-participant gets no rows. k = 1 reads through dm_threads.last_message_id.';
-- #endregion

-- #region The send: a message and its files in one transaction (CAS M15, M18; PROJECTS CH4)
-- MessagingBackendService.sendMessage, the one send door (#508), used to write a message as three
-- PostgREST calls: the message row, then its comms.message_attachments links, then its
-- comms.channel_files rows, never reading the answer of the second or third. A link the database
-- refused (a file the sender cannot read, one deleted meanwhile) left a message that said "see
-- attached" with nothing attached, already delivered, and the door reported it sent. This is that
-- write as one statement of one transaction: every row lands, or none does.
--
-- SECURITY INVOKER on purpose. It adds no authority: the INSERT policies of the four tables
-- (00002012), the column grants (00002520), the reply guards, the DM shield and the PII mask
-- (00001840) all run exactly as they did for the separate inserts, as the caller. It cannot write a
-- message the caller could not already write.
--
-- p_kind 'room' writes comms.project_messages into the room p_target_id; 'dm' writes
-- comms.dm_messages into the thread p_target_id, with p_project_id when the thread was opened inside
-- a project (comms.tg_bind_dm_project decides whether it is kept). p_copies are the files sent as
-- copies and p_links the sender's own files shared as links (Decision #401), both files.items ids
-- in the order the sender attached them; the links are written in that order, a microsecond apart,
-- so the feed's (created_at, id) order is the attach order rather than a uuid shuffle.
--
-- p_audio is the voice memo, or NULL: {"attachmentId": uuid, "durationMs": int, "peaks": [0..1]}.
-- Its file must be one of p_copies. Its facts land on that one link row (audio_duration_ms,
-- audio_peaks), which is what the feed rebuilds the player from after a reload. A malformed memo is
-- refused 22023 before anything is written. Any refused link raises PA422 with one sentence the
-- send door answers in its own words, the cause in DETAIL. Returns the new message id.
CREATE OR REPLACE FUNCTION comms.send_message(
    p_kind text,
    p_target_id uuid,
    p_body text,
    p_body_delta jsonb DEFAULT NULL,
    p_reply_to_id uuid DEFAULT NULL,
    p_project_id uuid DEFAULT NULL,
    p_copies uuid[] DEFAULT '{}'::uuid[],
    p_links uuid[] DEFAULT '{}'::uuid[],
    p_audio jsonb DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_copies   uuid[] := COALESCE(p_copies, '{}'::uuid[]);
    v_links    uuid[] := COALESCE(p_links, '{}'::uuid[]);
    v_has_files boolean;
    v_table    text;
    v_channel  text;
    v_id       uuid;
    v_memo     uuid;
    v_duration integer;
    v_peaks    real[];
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to send a message.' USING ERRCODE = '42501';
    END IF;
    IF p_kind IS NULL OR p_kind NOT IN ('room', 'dm') THEN
        RAISE EXCEPTION 'send_message: p_kind must be room or dm.' USING ERRCODE = '22023';
    END IF;
    IF array_position(v_copies, NULL) IS NOT NULL OR array_position(v_links, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'send_message: a file id is missing.' USING ERRCODE = '22023';
    END IF;
    v_has_files := cardinality(v_copies) + cardinality(v_links) > 0;

    -- #region The memo, checked before anything is written
    IF p_audio IS NOT NULL THEN
        IF pg_catalog.jsonb_typeof(p_audio) IS DISTINCT FROM 'object'
           OR pg_catalog.jsonb_typeof(p_audio -> 'durationMs') IS DISTINCT FROM 'number'
           OR pg_catalog.jsonb_typeof(p_audio -> 'peaks') IS DISTINCT FROM 'array'
           OR COALESCE(p_audio ->> 'attachmentId', '')
              !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN
            RAISE EXCEPTION 'audio: The voice memo is incomplete.' USING ERRCODE = '22023';
        END IF;
        v_memo := (p_audio ->> 'attachmentId')::uuid;
        IF NOT (v_memo = ANY (v_copies)) THEN
            RAISE EXCEPTION 'audio: The voice memo must be one of this message''s own uploads.'
                USING ERRCODE = '22023';
        END IF;
        IF (p_audio ->> 'durationMs')::numeric <> trunc((p_audio ->> 'durationMs')::numeric)
           OR (p_audio ->> 'durationMs')::numeric NOT BETWEEN 0 AND 2147483647
        THEN
            RAISE EXCEPTION 'audio: The voice memo has no valid length.' USING ERRCODE = '22023';
        END IF;
        v_duration := (p_audio ->> 'durationMs')::integer;
        IF pg_catalog.jsonb_array_length(p_audio -> 'peaks') > 512
           OR EXISTS (
               SELECT 1 FROM pg_catalog.jsonb_array_elements(p_audio -> 'peaks') AS e(v)
                WHERE CASE WHEN pg_catalog.jsonb_typeof(e.v) = 'number'
                           THEN (e.v #>> '{}')::numeric NOT BETWEEN 0 AND 1
                           ELSE true END
           )
        THEN
            RAISE EXCEPTION 'audio: The voice memo''s waveform is not valid.' USING ERRCODE = '22023';
        END IF;
        v_peaks := ARRAY(
            SELECT (e.v #>> '{}')::real
              FROM pg_catalog.jsonb_array_elements(p_audio -> 'peaks') WITH ORDINALITY AS e(v, ord)
             ORDER BY e.ord
        );
    END IF;
    -- #endregion

    -- #region The message, as the caller
    IF p_kind = 'room' THEN
        v_table := 'comms.project_messages';
        v_channel := 'project';
        INSERT INTO comms.project_messages
            (channel_id, sender_user_id, body, body_delta, reply_to_id, has_attachments, is_audio)
        VALUES
            (p_target_id, auth.uid(), p_body, p_body_delta, p_reply_to_id, v_has_files, p_audio IS NOT NULL)
        RETURNING id INTO v_id;
    ELSE
        v_table := 'comms.dm_messages';
        v_channel := 'dm';
        INSERT INTO comms.dm_messages
            (thread_id, sender_user_id, project_id, body, body_delta, reply_to_id, has_attachments, is_audio)
        VALUES
            (p_target_id, auth.uid(), p_project_id, p_body, p_body_delta, p_reply_to_id, v_has_files,
             p_audio IS NOT NULL)
        RETURNING id INTO v_id;
    END IF;
    -- #endregion

    -- #region Its files: every link lands, or the message does not
    IF v_has_files THEN
        BEGIN
            INSERT INTO comms.message_attachments
                (message_table, message_id, attachment_id, mode, created_at, audio_duration_ms, audio_peaks)
            SELECT v_table, v_id, f.id, f.mode::comms.attachment_mode,
                   pg_catalog.now() + pg_catalog.make_interval(secs => f.ord / 1000000.0),
                   CASE WHEN f.mode = 'copy' AND f.id = v_memo THEN v_duration END,
                   CASE WHEN f.mode = 'copy' AND f.id = v_memo THEN v_peaks END
              FROM (
                  SELECT c.id, 'copy'::text AS mode, c.ord
                    FROM unnest(v_copies) WITH ORDINALITY AS c(id, ord)
                  UNION ALL
                  SELECT l.id, 'link'::text, cardinality(v_copies) + l.ord
                    FROM unnest(v_links) WITH ORDINALITY AS l(id, ord)
              ) f
             ORDER BY f.ord;

            INSERT INTO comms.channel_files (channel_type, channel_id, attachment_id)
            SELECT v_channel, p_target_id, f.id
              FROM (
                  SELECT c.id, c.ord FROM unnest(v_copies) WITH ORDINALITY AS c(id, ord)
                  UNION ALL
                  SELECT l.id, cardinality(v_copies) + l.ord FROM unnest(v_links) WITH ORDINALITY AS l(id, ord)
              ) f
             ORDER BY f.ord;
        EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'A file could not be attached to this message, so nothing was sent.'
                USING ERRCODE = 'PA422', DETAIL = SQLSTATE || ' ' || SQLERRM;
        END;
    END IF;
    -- #endregion

    RETURN v_id;
END;
$$;

COMMENT ON FUNCTION comms.send_message(text, uuid, text, jsonb, uuid, uuid, uuid[], uuid[], jsonb) IS
'The send door write (CAS M15, M18; PROJECTS CH4): one message (room: comms.project_messages; dm: comms.dm_messages) and every comms.message_attachments and comms.channel_files row for its files, in one transaction, as the caller (SECURITY INVOKER: every table policy, column grant and trigger applies). A voice memo (p_audio) is checked first (22023) and its duration and waveform land on its own link row. Any refused link fails the whole send with PA422. Returns the message id.';
-- #endregion

-- #region Message notices (COMMS MS4; CAS §2.1, N7, D1; Decision #339, ruling N3 (d))
-- A message tells the people who can read it, through the notification engine and its rules: the
-- catalog's `message.new` (collapsed per conversation) or, for a person it @mentions, `message.mention`
-- instead. Muting a conversation (comms.set_dm_muted) silences it for that person on every device; the
-- Messaging switches are the engine's own per-type mutes and category toggles, which fn_notify applies.
-- A notice never carries the message: its title names the sender, its body is empty (owner ruling,
-- 2026-11-27: comms.notifications.body is NOT NULL, so "no text" is ''), its payload is empty, and its
-- link is the conversation's address (EPI §3.5 rule 4).

-- Everyone who may read a project room: the set-returning twin of comms.has_channel_access, which judges
-- only the CURRENT user. It applies the same rules to every person — comms.can_access_scope over
-- projects.has_project_access, projects.has_stage_access and projects.can_review_project — and
-- supabase/probes/message_notifications.sql pins the two together on every seeded room and person, so a
-- rule added to one and not the other fails there. No client grant (00002510): it names a room's
-- readers, which no caller may list.
CREATE OR REPLACE FUNCTION comms.fn_channel_reader_ids(p_channel uuid)
RETURNS TABLE (user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH room AS (
        SELECT c.project_id, c.stage_id, c.visibility, c.team_id, s.project_id AS stage_project_id
          FROM comms.project_channels c
          LEFT JOIN projects.project_stages s ON s.id = c.stage_id
         WHERE c.id = p_channel
    ),
    -- projects.can_review_project, for a project: the client person, or an active member of the paying
    -- business.
    reviewers AS (
        SELECT p.id AS project_id, COALESCE(p.client_user_id, p.owner_user_id) AS user_id
          FROM projects.projects p
         WHERE p.id IN (SELECT r.project_id FROM room r UNION SELECT r.stage_project_id FROM room r)
        UNION
        SELECT p.id, bm.user_id
          FROM projects.projects p
          JOIN org.business_members bm ON bm.business_id = p.client_business_id AND bm.status = 'active'
         WHERE p.id IN (SELECT r.project_id FROM room r UNION SELECT r.stage_project_id FROM room r)
    ),
    -- projects.has_project_access: a whole-project room's readers.
    project_readers AS (
        SELECT p.owner_user_id AS user_id FROM projects.projects p JOIN room r ON r.project_id = p.id
        UNION
        SELECT p.client_user_id FROM projects.projects p JOIN room r ON r.project_id = p.id
        UNION
        SELECT fp.user_id
          FROM projects.project_participants pp
          JOIN org.freelancer_profiles fp ON fp.user_id = pp.profile_id
          JOIN room r ON r.project_id = pp.project_id
         WHERE pp.profile_type = 'freelancer'
        UNION
        SELECT bp.owner_user_id
          FROM projects.project_participants pp
          JOIN org.business_profiles bp ON bp.id = pp.profile_id
          JOIN room r ON r.project_id = pp.project_id
         WHERE pp.profile_type = 'business'
        UNION
        SELECT fp.user_id
          FROM projects.stage_assignments sa
          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
          JOIN org.freelancer_profiles fp ON fp.user_id = sa.freelancer_profile_id
          JOIN room r ON r.project_id = ps.project_id
         WHERE sa.assignee_type = 'freelancer'
           AND sa.status NOT IN ('declined', 'cancelled', 'released')
        UNION
        SELECT tm.user_id
          FROM projects.stage_assignments sa
          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
          JOIN org.team_members tm ON tm.team_id = sa.team_id
          JOIN room r ON r.project_id = ps.project_id
         WHERE sa.assignee_type = 'team'
           AND tm.status = 'active'
           AND sa.status NOT IN ('declined', 'cancelled', 'released')
        UNION
        SELECT cm.user_id
          FROM projects.cohort_memberships cm
          JOIN projects.cohorts co ON co.id = cm.cohort_id
          JOIN room r ON r.project_id = co.project_id
         WHERE cm.status <> 'cancelled'
    ),
    -- projects.has_stage_access: the paying side of the stage's project, and its live seats.
    stage_readers AS (
        SELECT rv.user_id FROM reviewers rv JOIN room r ON rv.project_id = r.stage_project_id
        UNION
        SELECT sa.freelancer_profile_id
          FROM projects.stage_assignments sa JOIN room r ON sa.project_stage_id = r.stage_id
         WHERE sa.assignee_type = 'freelancer'
           AND sa.status NOT IN ('released', 'cancelled', 'declined')
        UNION
        SELECT tm.user_id
          FROM projects.stage_assignments sa
          JOIN room r ON sa.project_stage_id = r.stage_id
          JOIN org.team_members tm ON tm.team_id = sa.team_id
         WHERE sa.assignee_type = 'team'
           AND tm.status = 'active'
           AND sa.status NOT IN ('released', 'cancelled', 'declined')
    )
    -- comms.can_access_scope.
    SELECT pr.user_id
      FROM project_readers pr, room r
     WHERE r.stage_id IS NULL AND pr.user_id IS NOT NULL
    UNION
    SELECT sr.user_id
      FROM stage_readers sr, room r
     WHERE r.stage_id IS NOT NULL
       AND r.stage_project_id IS NOT NULL
       AND sr.user_id IS NOT NULL
       AND CASE r.visibility
           WHEN 'business_private' THEN EXISTS (
               SELECT 1 FROM reviewers rv WHERE rv.project_id = r.project_id AND rv.user_id = sr.user_id
           )
           WHEN 'team_private' THEN r.team_id IS NOT NULL AND EXISTS (
               SELECT 1
                 FROM projects.stage_assignments sa
                 JOIN org.team_members tm ON tm.team_id = sa.team_id
                WHERE sa.project_stage_id = r.stage_id
                  AND sa.assignee_type = 'team'
                  AND sa.team_id = r.team_id
                  AND tm.user_id = sr.user_id
                  AND tm.status = 'active'
                  AND sa.status NOT IN ('released', 'cancelled', 'declined')
           )
           ELSE true
       END;
$$;

COMMENT ON FUNCTION comms.fn_channel_reader_ids(uuid) IS
'Every person who may read a project room: comms.has_channel_access applied to each person instead of the current user (the rules of comms.can_access_scope over projects.has_project_access, has_stage_access and can_review_project), pinned to it by supabase/probes/message_notifications.sql. The recipients of a room message notice (comms.tg_notify_message). No client grant.';

-- A project room's chat address, the one ROUTING.md §Conversations gives it: the engagement's discussion
-- by the word `discussion` (a Task's root stage room, else the earliest project-wide room: the rule
-- projects.get_nav_activity counts the Discussion's unread by, 00001145), a stage's shared room by the
-- stage's `stg-` slug, and a private team or business room, or a second project-wide room, by its own
-- id (the exception flagged on Decision #162 (h)). NULL for an unknown room.
CREATE OR REPLACE FUNCTION comms.fn_room_chat_path(p_channel uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT '/projects/' || p.slug || '/' || CASE
               WHEN c.id = COALESCE(
                   (SELECT d.id
                      FROM comms.project_channels d
                      JOIN projects.project_stages s ON s.id = d.stage_id
                     WHERE p.format = 'one_off'
                       AND p.structure_variation IN ('single_stage', 'single_task')
                       AND d.project_id = p.id
                       AND s.archived_at IS NULL
                       AND d.visibility NOT IN ('team_private', 'business_private')
                     ORDER BY s.sort_order, d.created_at
                     LIMIT 1),
                   (SELECT d.id
                      FROM comms.project_channels d
                     WHERE d.project_id = p.id AND d.stage_id IS NULL
                     ORDER BY d.created_at
                     LIMIT 1)
               ) THEN 'discussion'
               WHEN c.stage_id IS NOT NULL
                AND c.visibility NOT IN ('team_private', 'business_private')
                AND st.slug IS NOT NULL THEN st.slug
               ELSE c.id::text
           END
      FROM comms.project_channels c
      JOIN projects.projects p ON p.id = c.project_id
      LEFT JOIN projects.project_stages st ON st.id = c.stage_id
     WHERE c.id = p_channel;
$$;

COMMENT ON FUNCTION comms.fn_room_chat_path(uuid) IS
'The chat address of a project room (ROUTING.md §Conversations): /projects/{prj-}/discussion for the engagement''s discussion (a Task''s root stage room, else the earliest project-wide room), /projects/{prj-}/{stg-} for a stage''s shared room, /projects/{prj-}/{room id} for a private team or business room or a second project-wide room. NULL for an unknown room. Read by comms.tg_notify_message. No client grant.';

-- One message notice to one person: the engine's writer with the message kept out of it. Its body is
-- empty and its payload is `{}`, so nothing a person wrote can reach a push, an email or an SMS, and
-- its link is the conversation's address. Every message-born notice goes through here: the new-message
-- and mention notices below, and any later one (a reaction) passes its own type, title and group key.
-- Never raises, because comms.fn_notify never does. PL/pgSQL rather than SQL: a SQL body is resolved
-- when it is created, and comms.fn_notify is created after this file (00001310).
CREATE OR REPLACE FUNCTION comms.fn_message_notice(
    p_user_id uuid,
    p_type text,
    p_title text,
    p_actor_user_id uuid,
    p_entity_table text,
    p_entity_id uuid,
    p_context_type text,
    p_context_id uuid,
    p_group_key text,
    p_action_url text
) RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN comms.fn_notify(
        p_user_id, p_type, p_title, '', p_entity_table, p_entity_id,
        '{}'::jsonb, p_actor_user_id, p_context_type, p_context_id, p_group_key, p_action_url
    );
END;
$$;

COMMENT ON FUNCTION comms.fn_message_notice(uuid, text, text, uuid, text, uuid, text, uuid, text, text) IS
'Writes one message-born notice through comms.fn_notify with an empty body and an empty payload, so no message text reaches any transport (EPI §3.5 rule 4); the caller supplies the type, the title, the conversation''s link and the collapse key. Never raises. No client grant.';

-- Where a notice about a conversation or a project room points (ROUTING.md §Conversations), and what it
-- is about: a thread's `cht-` ref is its chat key, and it links /messages/{cht-} about the conversation;
-- an entity channel links its console channel (/teams/{slug}/channels/{name}, the business twin) about
-- its team or business; a room's id is its chat key, and it links comms.fn_room_chat_path about its
-- project. NULLs for a conversation that does not exist. Shared by the message notices
-- (comms.tg_notify_message) and the reaction notice (comms.tg_notify_reaction, COMMS MS5), so every
-- message-born notice links the same address. No client grant.
CREATE OR REPLACE FUNCTION comms.fn_chat_notice_route(
    p_conversation_table text,
    p_conversation uuid,
    OUT chat_key text,
    OUT context_type text,
    OUT context_id uuid,
    OUT action_url text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_thread comms.dm_threads;
BEGIN
    IF p_conversation_table = 'comms.dm_threads' THEN
        SELECT * INTO v_thread FROM comms.dm_threads t WHERE t.id = p_conversation;
        IF NOT FOUND THEN
            RETURN;
        END IF;
        chat_key := v_thread.ref;
        IF v_thread.kind = 'entity_channel' THEN
            context_type := v_thread.owner_type;
            context_id := v_thread.owner_entity_id;
            action_url := CASE v_thread.owner_type
                WHEN 'team' THEN (SELECT '/teams/' || tm.slug FROM org.teams tm WHERE tm.id = v_thread.owner_entity_id)
                ELSE (SELECT '/businesses/' || b.slug FROM org.business_profiles b WHERE b.id = v_thread.owner_entity_id)
            END || '/channels/' || v_thread.slug;
        ELSE
            context_type := 'conversation';
            context_id := v_thread.id;
            action_url := '/messages/' || v_thread.ref;
        END IF;
    ELSIF p_conversation_table = 'comms.project_channels' THEN
        chat_key := p_conversation::text;
        context_type := 'project';
        SELECT c.project_id INTO context_id FROM comms.project_channels c WHERE c.id = p_conversation;
        action_url := comms.fn_room_chat_path(p_conversation);
    END IF;
END;
$$;

COMMENT ON FUNCTION comms.fn_chat_notice_route(text, uuid) IS
'The chat key, context and link of a message-born notice about a conversation (comms.dm_threads: its cht- ref, /messages/{cht-} or an entity channel''s console address) or a project room (comms.project_channels: its id, comms.fn_room_chat_path). Read by comms.tg_notify_message and comms.tg_notify_reaction. No client grant.';

-- AFTER INSERT on comms.dm_messages and comms.project_messages. Who is told:
--   * a conversation (DM, group, service inquiry, entity channel): its undeleted participants but the
--     sender, minus anyone who muted it (dm_participants.is_muted, ruling N3 (d));
--   * a project room: its readers (comms.fn_channel_reader_ids) but the sender; a room has no mute.
-- Each gets `message.new`, collapsed per conversation (group key `chat:` and the conversation's `cht-`
-- ref, or `chat:` and the room's id, inside the catalog's 5-minute window), or `message.mention` instead
-- when the body names their @handle as a whole token — case-insensitively, the handle neither inside a
-- word or an email address before it nor running on after it — under the message's own group key.
-- Links: `/messages/{cht-}` for a conversation, the console channel (`/teams/{slug}/channels/{name}`,
-- the business twin) for an entity channel, and comms.fn_room_chat_path for a room.
-- A service inquiry's first message to its seller is a `message.new` like any other: the catalog has
-- no inquiry type. An auto-reply notifies like any message. Not told: a quote card (its quote.* notice
-- already went), a message inserted deleted, and a message written with a past `created_at` — a seed
-- or an import of history, not something said now (a send's `created_at` is the transaction's now()).
-- Never raises: one handler logs a WARNING with the message id and SQLSTATE and the insert stands.
CREATE OR REPLACE FUNCTION comms.tg_notify_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_name text;
    v_table text := 'comms.' || TG_TABLE_NAME;
    v_conversation_table text;
    v_conversation uuid;
    v_route record;
    v_context_type text;
    v_context_id uuid;
    v_group text;
    v_url text;
    v_notice_type text;
    r record;
BEGIN
    IF NEW.deleted_at IS NOT NULL OR NEW.created_at < pg_catalog.now() THEN
        RETURN NULL;
    END IF;

    BEGIN
        SELECT COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''), u.username)
          INTO v_name
          FROM org.users_public u
         WHERE u.user_id = NEW.sender_user_id;

        IF TG_TABLE_NAME = 'dm_messages' THEN
            IF NEW.quote_event_id IS NOT NULL THEN
                RETURN NULL;
            END IF;
            v_conversation_table := 'comms.dm_threads';
            v_conversation := NEW.thread_id;
        ELSE
            v_conversation_table := 'comms.project_channels';
            v_conversation := NEW.channel_id;
        END IF;
        SELECT * INTO v_route FROM comms.fn_chat_notice_route(v_conversation_table, v_conversation);
        v_group := 'chat:' || v_route.chat_key;
        v_context_type := v_route.context_type;
        v_context_id := v_route.context_id;
        v_url := v_route.action_url;

        FOR r IN
            SELECT u.user_id, u.username
              FROM comms.dm_participants p
              JOIN org.users_public u ON u.user_id = p.user_id
             WHERE v_conversation_table = 'comms.dm_threads'
               AND p.thread_id = v_conversation
               AND p.user_id <> NEW.sender_user_id
               AND p.deleted_at IS NULL
               AND NOT p.is_muted
            UNION
            SELECT u.user_id, u.username
              FROM comms.fn_channel_reader_ids(v_conversation) x
              JOIN org.users_public u ON u.user_id = x.user_id
             WHERE v_conversation_table = 'comms.project_channels'
               AND x.user_id <> NEW.sender_user_id
        LOOP
            IF NEW.body ~* ('(?<![[:alnum:]._@-])@' || pg_catalog.replace(r.username, '.', '\.')
                            || '(?![[:alnum:]_-]|\.[[:alnum:]_-])') THEN
                v_notice_type := 'message.mention';
                PERFORM comms.fn_message_notice(
                    r.user_id, v_notice_type, v_name || ' mentioned you', NEW.sender_user_id,
                    v_table, NEW.id, v_context_type, v_context_id, 'mention:' || NEW.id, v_url
                );
            ELSE
                v_notice_type := 'message.new';
                PERFORM comms.fn_message_notice(
                    r.user_id, v_notice_type, 'New message from ' || v_name, NEW.sender_user_id,
                    v_conversation_table, v_conversation, v_context_type, v_context_id, v_group, v_url
                );
            END IF;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'comms.tg_notify_message: message % not told (SQLSTATE %)', NEW.id, SQLSTATE;
    END;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.tg_notify_message() IS
'AFTER INSERT trigger on comms.dm_messages and comms.project_messages (COMMS MS4): tells each reader but the sender — a conversation''s undeleted, unmuted participants, a room''s comms.fn_channel_reader_ids — with message.new collapsed per conversation (group key chat:{ref | room id}), or message.mention for a recipient whose @handle the body names as a whole token. Title only, empty body and payload, the conversation''s own address as the link (comms.fn_chat_notice_route, comms.fn_message_notice). Skips a quote card, a message inserted deleted and a backdated one. Never raises.';

-- AFTER INSERT on comms.message_reactions (COMMS MS5; CAS M16): tells the message's author that someone
-- reacted, with `message.reaction` — in-app only, collapsed per message (group key `reaction:` and the
-- message id, inside the catalog's 15-minute window). The title names the reactor and the emoji, one of
-- REACTION_EMOJI (message_reactions_emoji_set) and never anything typed; the body and payload stay empty
-- (EPI §3.5 rule 4), and the link is the conversation's own (comms.fn_chat_notice_route). Not told: the
-- reactor about their own message, an author who can no longer read the conversation (deleted it for
-- themselves, left the room), an author who muted it (ruling N3 (d)), a deleted or system message, and a
-- backdated reaction (a seed). Never raises: one handler logs a WARNING and the reaction stands.
CREATE OR REPLACE FUNCTION comms.tg_notify_reaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_author uuid;
    v_conversation_table text;
    v_conversation uuid;
    v_route record;
    v_name text;
BEGIN
    IF NEW.created_at < pg_catalog.now() THEN
        RETURN NULL;
    END IF;

    BEGIN
        IF NEW.message_table = 'comms.dm_messages' THEN
            SELECT m.sender_user_id, m.thread_id INTO v_author, v_conversation
              FROM comms.dm_messages m
             WHERE m.id = NEW.message_id AND m.deleted_at IS NULL;
            v_conversation_table := 'comms.dm_threads';
            IF v_author IS NULL OR v_author = NEW.user_id OR NOT EXISTS (
                SELECT 1 FROM comms.dm_participants p
                 WHERE p.thread_id = v_conversation AND p.user_id = v_author
                   AND p.deleted_at IS NULL AND NOT p.is_muted
            ) THEN
                RETURN NULL;
            END IF;
        ELSE
            SELECT m.sender_user_id, m.channel_id INTO v_author, v_conversation
              FROM comms.project_messages m
             WHERE m.id = NEW.message_id AND m.deleted_at IS NULL;
            v_conversation_table := 'comms.project_channels';
            IF v_author IS NULL OR v_author = NEW.user_id OR NOT EXISTS (
                SELECT 1 FROM comms.fn_channel_reader_ids(v_conversation) x WHERE x.user_id = v_author
            ) THEN
                RETURN NULL;
            END IF;
        END IF;

        SELECT COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''), u.username)
          INTO v_name
          FROM org.users_public u
         WHERE u.user_id = NEW.user_id;
        SELECT * INTO v_route FROM comms.fn_chat_notice_route(v_conversation_table, v_conversation);

        PERFORM comms.fn_message_notice(
            v_author, 'message.reaction', v_name || ' reacted ' || NEW.emoji || ' to your message', NEW.user_id,
            NEW.message_table, NEW.message_id, v_route.context_type, v_route.context_id,
            'reaction:' || NEW.message_id, v_route.action_url
        );
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'comms.tg_notify_reaction: reaction % not told (SQLSTATE %)', NEW.id, SQLSTATE;
    END;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.tg_notify_reaction() IS
'AFTER INSERT trigger on comms.message_reactions (COMMS MS5): tells the message''s author with message.reaction (in-app, collapsed per message by group key reaction:{message id}), titled with the reactor and the emoji, an empty body and payload, linked to the conversation (comms.fn_chat_notice_route). Not for one''s own message, an author who cannot read or muted the conversation, a deleted or system message, or a backdated reaction. Never raises.';

-- AFTER INSERT OR DELETE on comms.message_reactions (PRD-E20): stamps the message's reactions as changed
-- in comms.message_reaction_changes, so the live-update long-poll carries the message's reaction counts
-- to every reader with the chat open — a removal too, which leaves no reaction row to read. The stamp is
-- the transaction's now(), never the row's created_at (a client may write that, and a future one would
-- hold every reader's mark past the changes that follow), and it never moves back. A reaction whose
-- message is gone is not stamped. Never raises: one handler logs a WARNING and the reaction stands.
CREATE OR REPLACE FUNCTION comms.tg_stamp_reaction_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row comms.message_reactions;
    v_chat uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_row := OLD;
    ELSE
        v_row := NEW;
    END IF;

    BEGIN
        IF v_row.message_table = 'comms.dm_messages' THEN
            SELECT m.thread_id INTO v_chat FROM comms.dm_messages m WHERE m.id = v_row.message_id;
        ELSE
            SELECT m.channel_id INTO v_chat FROM comms.project_messages m WHERE m.id = v_row.message_id;
        END IF;
        IF v_chat IS NULL THEN
            RETURN NULL;
        END IF;
        INSERT INTO comms.message_reaction_changes AS c (message_table, message_id, chat_id, changed_at)
        VALUES (v_row.message_table, v_row.message_id, v_chat, pg_catalog.now())
        ON CONFLICT (message_table, message_id)
        DO UPDATE SET changed_at = GREATEST(c.changed_at, EXCLUDED.changed_at), chat_id = EXCLUDED.chat_id;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'comms.tg_stamp_reaction_change: message % not stamped (SQLSTATE %)', v_row.message_id, SQLSTATE;
    END;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.tg_stamp_reaction_change() IS
'AFTER INSERT OR DELETE trigger on comms.message_reactions (PRD-E20): upserts the message''s row of comms.message_reaction_changes (its chat, changed_at = the transaction''s now(), never moved back), which the live-update long-poll reads reaction changes by, a removal included. Skips a message that no longer exists. Never raises.';
-- #endregion

-- #region The send throttle (T&S P2d, SEC G6; #508 (h))
-- The send door limits a sender to thirty messages a minute (MESSAGE_SEND_RULE), but per process, and
-- a client holding its own JWT can insert into either message table over PostgREST without passing
-- the door at all. So the database bounds a sender too: at most `message_rate_per_minute` messages in
-- any 60 seconds, room messages and DMs counted together. The count is the sender's own rows of the
-- last minute (idx_project_messages_sender_recent, idx_dm_messages_sender_recent, 00004006) rather
-- than a token bucket in a table of its own: it needs no person-keyed store for an account erasure
-- to classify and reach (#616), and it is exact for every window, not an approximation of one.

-- Messages one sender may send in any 60 seconds: security.platform_params `message_rate_per_minute`
-- (00005001), 60 when it is missing, not a whole number, or out of 1..999999. Internal.
CREATE OR REPLACE FUNCTION comms.fn_message_rate_per_minute()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT (p.value #>> '{}')::integer
          FROM security.platform_params p
         WHERE p.key = 'message_rate_per_minute'
           AND (p.value #>> '{}') ~ '^[1-9][0-9]{0,5}$'
    ), 60);
$$;

-- BEFORE INSERT on comms.project_messages and comms.dm_messages (00001840). A message a signed-in
-- client sends as itself, directly or through a door it called (comms.send_message, a quote door),
-- is refused PR429 once its sender already has `message_rate_per_minute` messages in the last 60
-- seconds; DETAIL carries the instant the oldest of them leaves the window, which the send door
-- returns as `retryAt`. The executing role tells a client from the platform: a definer keeps the
-- session's `role` (`authenticated` for a PostgREST request) while it runs as its owner, so a seed, a
-- migration, a scheduled job or the service role (`none`, `service_role`) is never held to it, and an
-- auto-reply (sent as the recipient, not by the caller) neither is held to it nor counts. A per-sender
-- transaction lock makes two concurrent sends by one person count each other.
CREATE OR REPLACE FUNCTION comms.tg_limit_send_rate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_limit integer;
    v_sent integer;
    v_oldest timestamptz;
BEGIN
    IF COALESCE(pg_catalog.current_setting('role', true), 'none') NOT IN ('authenticated', 'anon')
       OR NEW.sender_user_id IS DISTINCT FROM auth.uid() THEN
        RETURN NEW;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('comms.send_rate:' || NEW.sender_user_id::text, 0));

    v_limit := comms.fn_message_rate_per_minute();
    SELECT pg_catalog.count(*)::integer, pg_catalog.min(w.created_at) INTO v_sent, v_oldest
      FROM (
          SELECT m.created_at FROM comms.project_messages m
           WHERE m.sender_user_id = NEW.sender_user_id
             AND m.created_at > pg_catalog.now() - interval '1 minute'
          UNION ALL
          SELECT m.created_at FROM comms.dm_messages m
           WHERE m.sender_user_id = NEW.sender_user_id
             AND m.created_at > pg_catalog.now() - interval '1 minute'
             AND m.auto_response_id IS NULL
      ) w;

    IF v_sent >= v_limit THEN
        RAISE EXCEPTION 'You''re sending messages too quickly. Wait a moment, then try again.'
            USING ERRCODE = 'PR429',
                  DETAIL = pg_catalog.to_char((v_oldest + interval '1 minute') AT TIME ZONE 'UTC',
                                              'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion
