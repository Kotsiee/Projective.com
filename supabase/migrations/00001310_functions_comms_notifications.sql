-- ============================================================================
-- 00001310 functions comms notifications
-- Consolidated verbatim from: 20260724090000_comms_notification_catalog.sql, 20260724091000_comms_notification_preferences.sql, 20260724093000_comms_notification_dispatch.sql, 20260724094000_comms_notification_rls_jobs.sql
-- ============================================================================

-- #endregion

-- #region 6. Type resolution — canonical key from any registered alias
-- Pure and total: an unknown key resolves to itself so a caller is never blocked. Used by
-- `comms.fn_notify` (migration 4/5) to translate the legacy underscored keys emitted by the escrow
-- RPCs (0305 / 0311) into their canonical dotted form without editing those functions.
CREATE OR REPLACE FUNCTION comms.fn_resolve_type_key(p_key text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = comms, public
AS $$
    SELECT COALESCE(
        (SELECT nt.key FROM comms.notification_types nt WHERE nt.key = p_key),
        (SELECT nt.key FROM comms.notification_types nt WHERE p_key = ANY (nt.aliases) ORDER BY nt.key LIMIT 1),
        p_key
    );
$$;

COMMENT ON FUNCTION comms.fn_resolve_type_key(text) IS
    'Maps a notification type key (canonical or legacy alias) to its canonical catalog key. Total — an unregistered key resolves to itself so an emit site can never fail.';

-- Keeps `updated_at` honest on the catalog.
CREATE OR REPLACE FUNCTION comms.fn_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

-- #endregion

-- #region 5. Preference provisioning — seed on signup
-- Mirrors org.seed_user_preferences (Decision #47): a focused AFTER INSERT trigger on
-- org.users_public rather than re-declaring either provisioning routine. A SEPARATE trigger name is
-- used — `on_users_public_created` already exists and is not touched. The row starts in the person's
-- zone and supported locale (Decision #207); every other column keeps its default (in_app + email on,
-- push off, digest off, no quiet hours).

-- Seed a person's notification prefs; a row that already exists is never touched. The zone is the
-- profile's, else the sign-up hint, and only one Postgres resolves — quiet hours and digests run
-- `AT TIME ZONE` it — otherwise the `UTC` default. An unsupported locale leaves `locale` NULL.
CREATE OR REPLACE FUNCTION comms.fn_seed_notification_prefs(p_user_id uuid, p_meta jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_candidate text;
    v_zone text;
BEGIN
    INSERT INTO comms.notification_prefs (user_id)
    VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    FOREACH v_candidate IN ARRAY ARRAY[
        (SELECT u.timezone FROM org.users_public u WHERE u.user_id = p_user_id),
        pg_catalog.btrim(p_meta ->> 'timezone')
    ] LOOP
        CONTINUE WHEN NULLIF(v_candidate, '') IS NULL;
        BEGIN
            PERFORM pg_catalog.now() AT TIME ZONE v_candidate;
            v_zone := v_candidate;
            EXIT;
        EXCEPTION
            WHEN invalid_parameter_value THEN
                CONTINUE;
        END;
    END LOOP;

    UPDATE comms.notification_prefs
       SET timezone = COALESCE(v_zone, timezone),
           locale = org.fn_supported_locale(p_meta ->> 'locale')
     WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION comms.seed_notification_prefs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM comms.fn_seed_notification_prefs(NEW.user_id, org.fn_signup_meta(NEW.user_id));
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION comms.seed_notification_prefs() IS
    'Seeds comms.notification_prefs when a public profile is created (email + OAuth signup paths), in the person''s zone and supported locale. Idempotent. Companion to org.seed_user_preferences (Decisions #47, #207).';

-- Callable ensure-helper for any path that needs prefs to exist right now (the API's
-- read-then-write settings flow, the digest builder).
CREATE OR REPLACE FUNCTION comms.fn_ensure_notification_prefs(p_user_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = comms, public
AS $$
    INSERT INTO comms.notification_prefs (user_id)
    VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;
$$;

-- =============================================================================================
-- 20260724093000_comms_notification_dispatch.sql
-- Notification engine foundation (4/5) — the router, the writer, the inbox RPCs & read models.
--
-- ADDITIVE ONLY in effect. One pre-existing function is REPLACED BY A SUPERSET:
-- `comms.fn_notify(uuid, text, text, text, text, uuid)` (migration 0305) is dropped and recreated
-- with the SAME six leading parameters plus eight DEFAULTed ones. Every existing six-argument call
-- site (migrations 0305 / 0311) therefore resolves to the new function unchanged — this is a
-- compatible supersede, not a removal. It is done as DROP + CREATE rather than CREATE OR REPLACE
-- because adding parameters changes the signature, and leaving both in place would make a
-- six-argument call ambiguous ("function is not unique").
--
-- Authored, NOT applied to any live database.
--
-- THE ROUTING CONTRACT, in one place:
--   1. A notification ROW IS ALWAYS WRITTEN (unless the recipient is NULL). It is the ledger.
--   2. `comms.notifications.channels` records what the router decided to deliver over. An empty
--      array means "recorded, delivered nowhere" — the user muted it.
--   3. The in-app inbox shows a row only when `in_app` is among its channels (see
--      `comms.notification_feed`). Realtime already streams the table (migration 0206).
--   4. `mandatory` catalog types ignore every user preference and the global snooze. Security,
--      money-movement, legal and moderation events are not suppressible.
--   5. `critical` urgency pierces a global snooze. Quiet hours hold back push and SMS for every type,
--      mandatory ones included, unless the type sets `overrides_quiet_hours` (Decision #339, ruling
--      N3 (a)).
--   6. NOTHING IN HERE EVER RAISES. `fn_notify` is called from inside escrow and stage RPCs — a
--      notification problem must never roll back a money movement. A handler logs a WARNING with
--      the type key and the SQLSTATE, never the payload.
-- =============================================================================================

-- #region 1. Quiet hours — the recurring, timezone-aware predicate
CREATE OR REPLACE FUNCTION comms.fn_is_quiet_hours(p_user_id uuid, p_at timestamptz DEFAULT now())
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_prefs comms.notification_prefs%ROWTYPE;
    v_local time;
BEGIN
    SELECT * INTO v_prefs FROM comms.notification_prefs WHERE user_id = p_user_id;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    -- Legacy absolute window (migration 0008). Retained under the Additive Rule; an existing row
    -- that set it keeps working alongside the recurring columns.
    IF v_prefs.quiet_hours IS NOT NULL AND v_prefs.quiet_hours @> p_at THEN
        RETURN true;
    END IF;

    IF NOT v_prefs.quiet_hours_enabled
       OR v_prefs.quiet_hours_start IS NULL
       OR v_prefs.quiet_hours_end IS NULL THEN
        RETURN false;
    END IF;

    -- An invalid/unknown IANA zone must not break a money-movement RPC — fall back to UTC.
    BEGIN
        v_local := (p_at AT TIME ZONE COALESCE(NULLIF(v_prefs.timezone, ''), 'UTC'))::time;
    EXCEPTION WHEN OTHERS THEN
        v_local := (p_at AT TIME ZONE 'UTC')::time;
    END;

    IF v_prefs.quiet_hours_start <= v_prefs.quiet_hours_end THEN
        -- Same-day window, e.g. 13:00 → 14:00.
        RETURN v_local >= v_prefs.quiet_hours_start AND v_local < v_prefs.quiet_hours_end;
    END IF;

    -- Window crosses midnight, e.g. 22:00 → 07:00.
    RETURN v_local >= v_prefs.quiet_hours_start OR v_local < v_prefs.quiet_hours_end;
END;
$$;

COMMENT ON FUNCTION comms.fn_is_quiet_hours(uuid, timestamptz) IS
    'TRUE when the instant falls inside the recipient''s recurring local quiet-hours window (timezone-aware, midnight-crossing aware) or the legacy absolute quiet_hours range. Never raises.';

-- #endregion

-- #region 2. Suppression check — is this destination contactable?
CREATE OR REPLACE FUNCTION comms.fn_is_suppressed(
    p_channel comms.notification_channel,
    p_destination text,
    p_category comms.notification_category DEFAULT 'system'
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = comms, public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM comms.channel_suppressions cs
        WHERE cs.channel = p_channel
          AND lower(cs.destination) = lower(p_destination)
          AND cs.lifted_at IS NULL
          -- A marketing-only suppression (an unsubscribe) never blocks a transactional send.
          AND (NOT cs.marketing_only OR p_category = 'marketing')
    );
$$;

COMMENT ON FUNCTION comms.fn_is_suppressed(comms.notification_channel, text, comms.notification_category) IS
    'TRUE when a destination is on the suppression list for a channel. A marketing_only suppression blocks only the marketing category, so an unsubscribe can never silence a security or money-movement email.';

-- #endregion

-- #region 2b. Opt-in — whether a category lets a channel through (CK5, Decision #492)
-- Read by the router, the unread escalation and the digests (owner ruling: Marketing is opt-in, fixed
-- at the root). A category's own value wins; with none, the channel's master toggle decides —
-- except Marketing, which stays off until the person turns it on, so no default and no master
-- toggle ever opts anyone in.
CREATE OR REPLACE FUNCTION comms.fn_category_channel_on(
    p_category comms.notification_category,
    p_category_value boolean,
    p_master boolean
) RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT COALESCE(
        p_category_value,
        CASE WHEN p_category = 'marketing'::comms.notification_category THEN false ELSE p_master END,
        false
    );
$$;

COMMENT ON FUNCTION comms.fn_category_channel_on(comms.notification_category, boolean, boolean) IS
    'Whether one category lets one channel through: the category''s own value, else the channel''s master toggle — except Marketing, which is opt-in and is off without an explicit yes (CK5). Read by fn_resolve_channels, fn_escalate_unread and fn_build_digests; Settings → Notifications mirrors it (categoryChannelOn).';
-- #endregion

-- #region 2c. Age — no Marketing under 16 (Decision #336, ruling I4; IDENTITY MIN1)
-- One global rule on a non-consent lawful basis: nobody under 16 receives the Marketing category on
-- any channel, whatever their switches say. The router, the unread escalation and both digest steps
-- read this one predicate, so no sender reaches a person under 16 with Marketing by a path of its
-- own. Age is counted on today's date in the person's own zone (org.fn_age_years), as every age gate
-- counts it. It fails closed: a person whose age cannot be shown (no profile row, so no date of birth)
-- is barred too. No client holds EXECUTE: only the engine's definers call it.
CREATE OR REPLACE FUNCTION comms.fn_marketing_barred(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT NOT COALESCE(
        (SELECT org.fn_age_years(u.dob, u.timezone) >= 16
           FROM org.users_public u
          WHERE u.user_id = p_user_id),
        false
    );
$$;

COMMENT ON FUNCTION comms.fn_marketing_barred(uuid) IS
    'TRUE when the person may not receive the Marketing category on any channel: under 16 by their date of birth, counted in their own zone (org.fn_age_years), or of no provable age (no profile row). Decision #336, ruling I4. Read by fn_resolve_channels, fn_escalate_unread, fn_build_digests and fn_claim_digests, and per address by community.fn_newsletter_age_barred. No client grant.';
-- #endregion

-- #region 3. The router — resolve the channel fan-out for one (recipient, event)
-- Precedence, highest first:
--   Marketing under 16 (no channel at all, ruling I4)  >  catalog.mandatory (quiet hours still
--   apply)  >  global snooze (unless critical)  >  per-type mute  >  per-category toggles  >
--   global toggles  >  quiet hours  >  digest deferral
CREATE OR REPLACE FUNCTION comms.fn_resolve_channels(p_user_id uuid, p_type_key text)
RETURNS comms.notification_channel[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_type comms.notification_types%ROWTYPE;
    v_prefs comms.notification_prefs%ROWTYPE;
    v_cat comms.notification_category_prefs%ROWTYPE;
    v_mute comms.notification_type_mutes%ROWTYPE;
    v_out comms.notification_channel[] := '{}';
    v_ch comms.notification_channel;
    v_allowed boolean;
    v_digest comms.digest_frequency;
    v_quiet boolean;
BEGIN
    SELECT * INTO v_type FROM comms.notification_types WHERE key = comms.fn_resolve_type_key(p_type_key);

    -- An unregistered event still reaches the inbox. Never block on catalog data.
    IF NOT FOUND THEN
        RETURN ARRAY['in_app']::comms.notification_channel[];
    END IF;

    IF NOT v_type.enabled THEN
        RETURN '{}'::comms.notification_channel[];
    END IF;

    -- (0) Under 16, the Marketing category reaches no channel: no switch turns it on (Decision #336,
    -- ruling I4), and a Marketing type is never mandatory (notification_types_marketing_never_mandatory).
    -- The row is still written.
    IF v_type.category = 'marketing' AND comms.fn_marketing_barred(p_user_id) THEN
        RETURN '{}'::comms.notification_channel[];
    END IF;

    -- (1) Mandatory events ignore every preference and the snooze, but not quiet hours: push and SMS
    -- wait unless the type overrides them (Decision #339, ruling N3 (a)).
    IF v_type.mandatory THEN
        IF NOT v_type.overrides_quiet_hours AND comms.fn_is_quiet_hours(p_user_id) THEN
            RETURN array_remove(array_remove(v_type.default_channels, 'push'), 'sms');
        END IF;
        RETURN v_type.default_channels;
    END IF;

    SELECT * INTO v_prefs FROM comms.notification_prefs WHERE user_id = p_user_id;
    IF NOT FOUND THEN
        -- No prefs row yet (should not happen — see the seed trigger) — behave like the defaults.
        RETURN ARRAY['in_app']::comms.notification_channel[];
    END IF;

    -- (2) Global snooze. Only `critical` gets through.
    IF v_prefs.muted_until IS NOT NULL
       AND v_prefs.muted_until > now()
       AND v_type.urgency <> 'critical' THEN
        RETURN '{}'::comms.notification_channel[];
    END IF;

    -- (3) Per-type mute. A lapsed mute (muted_until in the past) is ignored, not deleted.
    SELECT * INTO v_mute
    FROM comms.notification_type_mutes
    WHERE user_id = p_user_id
      AND type_key = v_type.key
      AND (muted_until IS NULL OR muted_until > now());

    IF FOUND AND (v_mute.channels IS NULL OR array_length(v_mute.channels, 1) IS NULL) THEN
        -- Muted across every transport.
        RETURN '{}'::comms.notification_channel[];
    END IF;

    SELECT * INTO v_cat
    FROM comms.notification_category_prefs
    WHERE user_id = p_user_id AND category = v_type.category;

    v_quiet := comms.fn_is_quiet_hours(p_user_id);
    v_digest := COALESCE(v_cat.digest_frequency, v_prefs.digest_frequency, 'off');

    FOREACH v_ch IN ARRAY v_type.default_channels LOOP
        -- (3b) Transport-scoped mute.
        IF v_mute.user_id IS NOT NULL AND v_ch = ANY (COALESCE(v_mute.channels, '{}'::comms.notification_channel[])) THEN
            CONTINUE;
        END IF;

        -- (4) + (5) Category override, else the global toggle — except Marketing, which is opt-in and
        -- has no global toggle to fall back on (comms.fn_category_channel_on).
        v_allowed := CASE v_ch
            WHEN 'in_app'  THEN comms.fn_category_channel_on(v_type.category, v_cat.in_app, v_prefs.in_app)
            WHEN 'push'    THEN comms.fn_category_channel_on(v_type.category, v_cat.push,   v_prefs.push)
            WHEN 'email'   THEN comms.fn_category_channel_on(v_type.category, v_cat.email,  v_prefs.email)
            WHEN 'sms'     THEN comms.fn_category_channel_on(v_type.category, v_cat.sms,    v_prefs.sms)
            -- `webhook` is an integration, not a user preference — always allowed if the catalog
            -- asked for it.
            WHEN 'webhook' THEN true
        END;

        IF NOT COALESCE(v_allowed, false) THEN
            CONTINUE;
        END IF;

        -- (6) Quiet hours mute the intrusive transports only. The inbox and email still land.
        IF v_quiet AND NOT v_type.overrides_quiet_hours AND v_ch IN ('push', 'sms') THEN
            CONTINUE;
        END IF;

        -- (7) Digest deferral: a digestible, non-urgent event's EMAIL is rolled up instead of sent
        -- individually. The in-app row is unaffected — the inbox is always real time.
        IF v_ch = 'email'
           AND v_digest <> 'off'
           AND v_type.digestible
           AND v_type.urgency IN ('low', 'medium') THEN
            CONTINUE;
        END IF;

        v_out := array_append(v_out, v_ch);
    END LOOP;

    RETURN v_out;
END;
$$;

COMMENT ON FUNCTION comms.fn_resolve_channels(uuid, text) IS
    'Resolves the delivery fan-out for one (recipient, event key) by intersecting the catalog default_channels with the recipient''s global, per-category and per-type preferences, quiet hours and digest cadence. A Marketing type reaches no channel for a recipient under 16 (comms.fn_marketing_barred, Decision #336 ruling I4), before anything else. Mandatory types bypass the preferences and the snooze; quiet hours still hold back their push and SMS unless the type overrides them. Never raises.';

-- #endregion

-- #region 4. Deep-link resolution
CREATE OR REPLACE FUNCTION comms.fn_resolve_action_url(
    p_template text,
    p_notification_id uuid,
    p_entity_id uuid,
    p_context_id uuid
) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v text := p_template;
BEGIN
    IF v IS NULL THEN
        RETURN NULL;
    END IF;

    -- A placeholder whose value is NULL cannot be substituted. Substituting an empty string would
    -- mint a broken link (`/projects/{context_id}` with no context becomes `/projects/`), so bail
    -- out and let the row render as non-clickable instead.
    IF position('{id}' IN v) > 0 THEN
        IF p_notification_id IS NULL THEN RETURN NULL; END IF;
        v := replace(v, '{id}', p_notification_id::text);
    END IF;
    IF position('{entity_id}' IN v) > 0 THEN
        IF p_entity_id IS NULL THEN RETURN NULL; END IF;
        v := replace(v, '{entity_id}', p_entity_id::text);
    END IF;
    IF position('{context_id}' IN v) > 0 THEN
        IF p_context_id IS NULL THEN RETURN NULL; END IF;
        v := replace(v, '{context_id}', p_context_id::text);
    END IF;

    -- Any placeholder left over (e.g. `{handle}`, which the database cannot resolve) means the same
    -- thing: better no link than a 404. The client may build its own from `payload`.
    IF position('{' IN v) > 0 THEN
        RETURN NULL;
    END IF;
    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION comms.fn_notify(
    -- The original six parameters, in the original order, with the original meaning.
    p_user_id uuid,
    p_type text,
    p_title text,
    p_body text,
    p_entity_table text DEFAULT NULL,
    p_entity_id uuid DEFAULT NULL,
    -- Everything below is new and optional.
    p_payload jsonb DEFAULT '{}'::jsonb,
    p_actor_user_id uuid DEFAULT NULL,
    p_context_type text DEFAULT NULL,
    p_context_id uuid DEFAULT NULL,
    p_group_key text DEFAULT NULL,
    p_action_url text DEFAULT NULL,
    p_urgency comms.notification_urgency DEFAULT NULL,
    p_expires_at timestamptz DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, org, security, public
AS $$
DECLARE
    v_key text;
    v_type comms.notification_types%ROWTYPE;
    v_id uuid;
    v_existing uuid;
    v_channels comms.notification_channel[];
    v_urgency comms.notification_urgency;
    v_category comms.notification_category;
    v_action_url text;
    v_ch comms.notification_channel;
    v_device record;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN NULL;
    END IF;

    v_key := comms.fn_resolve_type_key(p_type);
    SELECT * INTO v_type FROM comms.notification_types WHERE key = v_key;

    -- Auto-register an unknown event so the catalog converges on reality instead of silently
    -- dropping policy. Wrapped: the key-format CHECK rejects a dotless legacy key, and that must
    -- not abort the caller's transaction.
    IF NOT FOUND THEN
        BEGIN
            INSERT INTO comms.notification_types (key, category, urgency, description)
            VALUES (v_key, 'system', 'medium', 'Auto-registered on first use by comms.fn_notify.')
            ON CONFLICT (key) DO NOTHING;
            SELECT * INTO v_type FROM comms.notification_types WHERE key = v_key;
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'comms.fn_notify: % not auto-registered (SQLSTATE %)', v_key, SQLSTATE;
            v_type := NULL;
        END;
    END IF;

    v_category := COALESCE(v_type.category, 'system');
    v_urgency := COALESCE(p_urgency, v_type.urgency, 'medium');
    v_channels := comms.fn_resolve_channels(p_user_id, v_key);

    -- ── Collapse. A second event with the same (recipient, group_key) inside the catalog's window
    -- refreshes the existing row rather than adding another line to the inbox. The lock, held to the
    -- end of the caller's transaction, makes a concurrent same-group event wait and then collapse.
    IF p_group_key IS NOT NULL AND v_type.group_window IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || p_group_key, 0));

        SELECT n.id INTO v_existing
        FROM comms.notifications n
        WHERE n.user_id = p_user_id
          AND n.group_key = p_group_key
          AND n.archived_at IS NULL
          AND n.created_at > now() - v_type.group_window
        ORDER BY n.created_at DESC
        LIMIT 1;

        IF v_existing IS NOT NULL THEN
            UPDATE comms.notifications
            SET title = p_title,
                body = p_body,
                payload = COALESCE(p_payload, '{}'::jsonb),
                -- A given link follows the newest event, as the title and body do.
                action_url = COALESCE(p_action_url, action_url),
                group_count = group_count + 1,
                -- Resurface: a collapsed event is new information, so it becomes unread again.
                read_at = NULL,
                seen_at = NULL,
                created_at = now()
            WHERE id = v_existing;
            RETURN v_existing;
        END IF;
    END IF;

    INSERT INTO comms.notifications (
        user_id, type, title, body, entity_table, entity_id,
        category, urgency, actor_user_id, context_type, context_id,
        payload, group_key, channels, expires_at
    ) VALUES (
        p_user_id, v_key, p_title, p_body, p_entity_table, p_entity_id,
        v_category, v_urgency, p_actor_user_id, p_context_type, p_context_id,
        COALESCE(p_payload, '{}'::jsonb), p_group_key, v_channels, p_expires_at
    ) RETURNING id INTO v_id;

    -- Deep link: an explicit argument wins, otherwise resolve the catalog template.
    v_action_url := COALESCE(
        p_action_url,
        comms.fn_resolve_action_url(v_type.action_url_template, v_id, p_entity_id, p_context_id)
    );
    IF v_action_url IS NOT NULL THEN
        UPDATE comms.notifications SET action_url = v_action_url WHERE id = v_id;
    END IF;

    -- ── Delivery rows. `in_app` is already delivered the moment the row exists (Realtime streams
    -- comms.notifications, migration 0206); the rest wait `pending` for the dispatcher
    -- (POST /api/comms/dispatch, which claims them through comms.fn_claim_deliveries).
    FOREACH v_ch IN ARRAY COALESCE(v_channels, '{}'::comms.notification_channel[]) LOOP
        IF v_ch = 'push' THEN
            -- One row per live device, so a per-device failure can retire exactly that token.
            FOR v_device IN
                SELECT id FROM comms.device_tokens
                WHERE user_id = p_user_id AND revoked_at IS NULL
            LOOP
                INSERT INTO comms.notification_deliveries (notification_id, user_id, channel, device_token_id, status)
                VALUES (v_id, p_user_id, 'push', v_device.id, 'pending')
                ON CONFLICT DO NOTHING;
            END LOOP;

            -- Nothing registered: record the miss instead of leaving a silent gap.
            IF NOT EXISTS (
                SELECT 1 FROM comms.device_tokens WHERE user_id = p_user_id AND revoked_at IS NULL
            ) THEN
                INSERT INTO comms.notification_deliveries (notification_id, user_id, channel, status, suppressed_reason)
                VALUES (v_id, p_user_id, 'push', 'skipped', 'no_target')
                ON CONFLICT DO NOTHING;
            END IF;
        ELSE
            INSERT INTO comms.notification_deliveries (notification_id, user_id, channel, status, delivered_at)
            VALUES (
                v_id, p_user_id, v_ch,
                CASE WHEN v_ch = 'in_app' THEN 'delivered'::comms.delivery_status ELSE 'pending'::comms.delivery_status END,
                CASE WHEN v_ch = 'in_app' THEN now() ELSE NULL END
            )
            ON CONFLICT DO NOTHING;
        END IF;
    END LOOP;

    -- ── Immutable audit trail for financial, security and moderation events. security.audit_logs
    -- has no `authenticated` grant, so this can only happen in a definer context — which is exactly
    -- where we are (see migrations 0107 / 0304 / 0313 for the same pattern).
    IF COALESCE(v_type.audit, false) THEN
        BEGIN
            INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
            VALUES (
                p_user_id,
                'notification.' || v_key,
                COALESCE(p_entity_table, 'comms.notifications'),
                COALESCE(p_entity_id, v_id),
                jsonb_build_object(
                    'notification_id', v_id,
                    'category', v_category,
                    'urgency', v_urgency,
                    'channels', v_channels,
                    'actor_user_id', p_actor_user_id
                )
            );
        EXCEPTION WHEN OTHERS THEN
            -- An audit-write problem must never roll back the money movement that emitted this.
            RAISE WARNING 'comms.fn_notify: % audit row not written (SQLSTATE %)', v_key, SQLSTATE;
        END;
    END IF;

    RETURN v_id;
EXCEPTION WHEN OTHERS THEN
    -- Rule 6: nothing in the notification engine may abort its caller.
    RAISE WARNING 'comms.fn_notify: % not written (SQLSTATE %)', COALESCE(v_key, p_type), SQLSTATE;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.fn_notify IS
    'Writes one notification: resolves the catalog key (aliases included), collapses into a recent same-group row when the catalog defines a window (under a per-recipient, per-group transaction lock), resolves the channel fan-out against the recipient''s preferences, materialises per-channel delivery rows, and audits when the catalog says so. Compatible superset of the six-argument 0305 signature. Never raises — a failure logs a WARNING with the type key and SQLSTATE and returns NULL, so it never rolls back an escrow or stage transition.';

-- #endregion

-- #region 6. Fan-out helper — one event, many recipients
CREATE OR REPLACE FUNCTION comms.fn_notify_many(
    p_user_ids uuid[],
    p_type text,
    p_title text,
    p_body text,
    p_entity_table text DEFAULT NULL,
    p_entity_id uuid DEFAULT NULL,
    p_payload jsonb DEFAULT '{}'::jsonb,
    p_actor_user_id uuid DEFAULT NULL,
    p_context_type text DEFAULT NULL,
    p_context_id uuid DEFAULT NULL,
    p_group_key text DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_uid uuid;
    v_count integer := 0;
BEGIN
    -- DISTINCT so a user who is both (say) stage lead and team member is told once. The actor is
    -- never notified about their own action. Ordered, so two fan-outs over one group_key take
    -- fn_notify's collapse locks in the same order and cannot deadlock.
    FOR v_uid IN
        SELECT DISTINCT u FROM unnest(COALESCE(p_user_ids, '{}'::uuid[])) AS u
        WHERE u IS NOT NULL AND (p_actor_user_id IS NULL OR u <> p_actor_user_id)
        ORDER BY u
    LOOP
        IF comms.fn_notify(
            v_uid, p_type, p_title, p_body, p_entity_table, p_entity_id,
            p_payload, p_actor_user_id, p_context_type, p_context_id, p_group_key
        ) IS NOT NULL THEN
            v_count := v_count + 1;
        END IF;
    END LOOP;
    RETURN v_count;
END;
$$;

-- #endregion

-- #region 7. Scheduling — enqueue, cancel, and materialise
CREATE OR REPLACE FUNCTION comms.fn_enqueue(
    p_user_id uuid,
    p_type text,
    p_title text,
    p_body text,
    p_scheduled_for timestamptz,
    p_dedupe_key text DEFAULT NULL,
    p_entity_table text DEFAULT NULL,
    p_entity_id uuid DEFAULT NULL,
    p_payload jsonb DEFAULT '{}'::jsonb,
    p_context_type text DEFAULT NULL,
    p_context_id uuid DEFAULT NULL,
    p_actor_user_id uuid DEFAULT NULL,
    p_group_key text DEFAULT NULL,
    p_reason text DEFAULT 'scheduled'
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_id uuid;
BEGIN
    IF p_user_id IS NULL OR p_scheduled_for IS NULL THEN
        RETURN NULL;
    END IF;

    -- Re-scheduling the same promise (a session moved) updates in place thanks to the partial
    -- unique index on live dedupe keys.
    INSERT INTO comms.notification_queue (
        user_id, type, title, body, scheduled_for, dedupe_key,
        entity_table, entity_id, payload, context_type, context_id,
        actor_user_id, group_key, reason
    ) VALUES (
        p_user_id, comms.fn_resolve_type_key(p_type), p_title, p_body, p_scheduled_for, p_dedupe_key,
        p_entity_table, p_entity_id, COALESCE(p_payload, '{}'::jsonb), p_context_type, p_context_id,
        p_actor_user_id, p_group_key, p_reason
    )
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('scheduled', 'processing')
    DO UPDATE SET
        scheduled_for = EXCLUDED.scheduled_for,
        title = EXCLUDED.title,
        body = EXCLUDED.body,
        payload = EXCLUDED.payload
    RETURNING id INTO v_id;

    RETURN v_id;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'comms.fn_enqueue: % not queued (SQLSTATE %)', p_type, SQLSTATE;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.fn_enqueue IS
    'Schedules a future notification. A deterministic dedupe_key makes re-running a scheduler a no-op and lets the event that invalidates the reminder cancel it by key.';

-- Cancel by key (the session was cancelled) or by entity (the whole project ended).
CREATE OR REPLACE FUNCTION comms.fn_cancel_queued(
    p_dedupe_key text DEFAULT NULL,
    p_entity_table text DEFAULT NULL,
    p_entity_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.notification_queue
    SET status = 'cancelled'
    WHERE status = 'scheduled'
      AND (
            (p_dedupe_key IS NOT NULL AND dedupe_key = p_dedupe_key)
         OR (p_entity_table IS NOT NULL AND p_entity_id IS NOT NULL
             AND entity_table = p_entity_table AND entity_id = p_entity_id)
      );
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- The cron worker: claim due rows and turn each into a real notification.
CREATE OR REPLACE FUNCTION comms.fn_process_queue(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_row record;
    v_id uuid;
    v_count integer := 0;
BEGIN
    FOR v_row IN
        SELECT * FROM comms.notification_queue
        WHERE status = 'scheduled' AND scheduled_for <= now()
        ORDER BY scheduled_for
        LIMIT GREATEST(p_limit, 0)
        -- Two overlapping cron ticks must not both send the same reminder.
        FOR UPDATE SKIP LOCKED
    LOOP
        v_id := comms.fn_notify(
            v_row.user_id, v_row.type, v_row.title, v_row.body,
            v_row.entity_table, v_row.entity_id, v_row.payload,
            v_row.actor_user_id, v_row.context_type, v_row.context_id,
            v_row.group_key
        );

        IF v_id IS NOT NULL THEN
            UPDATE comms.notification_queue
            SET status = 'sent', notification_id = v_id, attempts = attempts + 1
            WHERE id = v_row.id;
            v_count := v_count + 1;
        ELSE
            UPDATE comms.notification_queue
            SET status = CASE WHEN attempts + 1 >= 3 THEN 'failed'::comms.queue_status ELSE 'scheduled'::comms.queue_status END,
                attempts = attempts + 1,
                -- Linear backoff; three strikes and the row is parked for inspection.
                scheduled_for = now() + (interval '5 minutes' * (attempts + 1)),
                last_error = 'fn_notify returned NULL'
            WHERE id = v_row.id;
        END IF;
    END LOOP;

    RETURN v_count;
END;
$$;

-- #endregion

-- #region 8. Inbox RPCs (SECURITY INVOKER — RLS is the guard, not a WHERE clause I wrote)
-- These run as the caller, so the RLS policies in migration 5/5 are what actually restrict them.
-- The explicit `auth.uid()` predicates are belt-and-braces, not the security boundary.

CREATE OR REPLACE FUNCTION comms.mark_notifications_read(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.notifications
    SET read_at = now(), seen_at = COALESCE(seen_at, now())
    WHERE id = ANY (COALESCE(p_ids, '{}'::uuid[]))
      AND user_id = auth.uid()
      AND read_at IS NULL;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION comms.mark_all_notifications_read(p_category comms.notification_category DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.notifications
    SET read_at = now(), seen_at = COALESCE(seen_at, now())
    WHERE user_id = auth.uid()
      AND read_at IS NULL
      AND archived_at IS NULL
      AND (p_category IS NULL OR category = p_category);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Clears the badge without marking anything read — what opening the notifications drawer does.
CREATE OR REPLACE FUNCTION comms.mark_notifications_seen()
RETURNS integer
LANGUAGE plpgsql
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.notifications
    SET seen_at = now()
    WHERE user_id = auth.uid() AND seen_at IS NULL AND archived_at IS NULL;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Dismiss = archive. Nothing is hard-deleted (root CLAUDE.md §5).
CREATE OR REPLACE FUNCTION comms.archive_notifications(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.notifications
    SET archived_at = now()
    WHERE id = ANY (COALESCE(p_ids, '{}'::uuid[]))
      AND user_id = auth.uid()
      AND archived_at IS NULL;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- The shell badge: total unread plus a per-category breakdown, in one round trip.
CREATE OR REPLACE FUNCTION comms.get_notification_summary()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = comms, public
AS $$
    SELECT jsonb_build_object(
        'unread', COALESCE(SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END), 0),
        'unseen', COALESCE(SUM(CASE WHEN seen_at IS NULL THEN 1 ELSE 0 END), 0),
        'total', COUNT(*),
        'by_category', COALESCE(
            (SELECT jsonb_object_agg(category::text, cnt)
             FROM (
                SELECT category, COUNT(*) AS cnt
                FROM comms.notifications
                WHERE user_id = auth.uid()
                  AND read_at IS NULL
                  AND archived_at IS NULL
                  AND (expires_at IS NULL OR expires_at > now())
                  AND 'in_app' = ANY (channels)
                GROUP BY category
             ) c),
            '{}'::jsonb
        )
    )
    FROM comms.notifications
    WHERE user_id = auth.uid()
      AND archived_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())
      AND 'in_app' = ANY (channels);
$$;

-- #endregion

-- #region 9. Device registration RPCs
CREATE OR REPLACE FUNCTION comms.register_device(
    p_token text,
    p_platform comms.device_platform DEFAULT 'web',
    p_provider text DEFAULT 'web_push',
    p_endpoint text DEFAULT NULL,
    p_p256dh text DEFAULT NULL,
    p_auth_key text DEFAULT NULL,
    p_label text DEFAULT NULL,
    p_user_agent text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
-- A definer for one reason only: a browser belongs to the account that last turned alerts on in it
-- (COMMS NT4). Another person's live row for the same token is invisible under RLS, so the release
-- below needs the owner's rights. Everything else is pinned to the caller (auth.uid()).
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := auth.uid();
    v_id uuid;
BEGIN
    IF v_user IS NULL OR p_token IS NULL OR p_token = '' THEN
        RETURN NULL;
    END IF;
    -- A Web Push device is its endpoint: an https URL, stored as the token too. The app checks the
    -- push-service allowlist first (PushDeviceBackendService); this holds the shape for a direct call.
    IF p_provider = 'web_push'
       AND (p_endpoint IS DISTINCT FROM p_token OR p_endpoint NOT LIKE 'https://%') THEN
        RETURN NULL;
    END IF;

    -- A shared browser: whoever turned alerts on here before stops receiving them here, so their
    -- notification titles never reach the next person (the keys go with the row, as in revoke_device).
    UPDATE comms.device_tokens
    SET revoked_at = pg_catalog.now(),
        revoked_reason = 'reassigned',
        auth_key = NULL,
        p256dh = NULL
    WHERE token = p_token AND user_id <> v_user AND revoked_at IS NULL;

    -- Re-registering the same browser refreshes its live row instead of accumulating duplicates that
    -- each cost a push request. A revoked row stays revoked: registering again inserts a new live row.
    INSERT INTO comms.device_tokens AS d (
        user_id, token, platform, provider, endpoint, p256dh, auth_key, label, user_agent, last_seen_at
    ) VALUES (
        v_user, p_token, p_platform, p_provider, p_endpoint, p_p256dh, p_auth_key, p_label, p_user_agent, pg_catalog.now()
    )
    ON CONFLICT (user_id, token) WHERE revoked_at IS NULL
    DO UPDATE SET
        platform = EXCLUDED.platform,
        provider = EXCLUDED.provider,
        endpoint = EXCLUDED.endpoint,
        p256dh = EXCLUDED.p256dh,
        auth_key = EXCLUDED.auth_key,
        label = COALESCE(EXCLUDED.label, d.label),
        user_agent = EXCLUDED.user_agent,
        last_seen_at = pg_catalog.now(),
        failure_count = 0,
        failing_since = NULL
    RETURNING d.id INTO v_id;

    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION comms.revoke_device(p_id uuid, p_reason text DEFAULT 'user_revoked')
RETURNS boolean
LANGUAGE plpgsql
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.device_tokens
    SET revoked_at = now(),
        revoked_reason = p_reason,
        -- Drop the transport credentials the moment they stop being needed.
        auth_key = NULL,
        p256dh = NULL
    WHERE id = p_id AND user_id = auth.uid() AND revoked_at IS NULL;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count > 0;
END;
$$;

-- #endregion

-- #region 9. Scheduled jobs — the time-based half of the routing matrix
-- Each is idempotent and bounded, so a missed tick self-heals and an overlapping tick cannot
-- double-send.

-- (a) Unread escalation: "still unread after the user's escalate_after window → fall back to email".
-- Only for urgent, non-digestible events that were pushed but not read, and only where the person's
-- email channel for that type is on as the router resolves it: the snooze (a critical event pierces
-- it), then a live mute covering email, then the category toggle, then the global one (Marketing:
-- its own yes only, comms.fn_category_channel_on), and never Marketing to a person under 16
-- (comms.fn_marketing_barred). The
-- `NOT EXISTS` guard on an existing email delivery row is what stops every cron tick sending another
-- copy.
CREATE OR REPLACE FUNCTION comms.fn_escalate_unread(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_row record;
    v_count integer := 0;
BEGIN
    FOR v_row IN
        SELECT n.id, n.user_id, n.category
        FROM comms.notifications n
        JOIN comms.notification_prefs p ON p.user_id = n.user_id
        LEFT JOIN comms.notification_category_prefs c ON c.user_id = n.user_id AND c.category = n.category
        LEFT JOIN comms.notification_types t ON t.key = n.type
        WHERE n.read_at IS NULL
          AND n.archived_at IS NULL
          AND n.urgency IN ('critical', 'high')
          AND (p.muted_until IS NULL OR p.muted_until <= now() OR n.urgency = 'critical')
          AND NOT EXISTS (
              SELECT 1 FROM comms.notification_type_mutes m
              WHERE m.user_id = n.user_id
                AND m.type_key = n.type
                AND (m.muted_until IS NULL OR m.muted_until > now())
                AND (COALESCE(cardinality(m.channels), 0) = 0 OR 'email' = ANY (m.channels))
          )
          AND comms.fn_category_channel_on(n.category, c.email, p.email)
          AND (n.category <> 'marketing' OR NOT comms.fn_marketing_barred(n.user_id))
          AND p.escalate_after IS NOT NULL
          AND n.created_at <= now() - p.escalate_after
          -- Bounded window: an unread notification from last month is not escalated today.
          AND n.created_at > now() - interval '24 hours'
          AND 'email'::comms.notification_channel <> ALL (n.channels)
          AND (t.key IS NULL OR NOT t.digestible OR t.urgency = 'critical')
          AND NOT EXISTS (
              SELECT 1 FROM comms.notification_deliveries d
              WHERE d.notification_id = n.id AND d.channel = 'email'
          )
        ORDER BY n.created_at
        LIMIT GREATEST(p_limit, 0)
    LOOP
        INSERT INTO comms.notification_deliveries (notification_id, user_id, channel, status, provider)
        VALUES (v_row.id, v_row.user_id, 'email', 'pending', 'escalation')
        ON CONFLICT DO NOTHING;

        -- Record the escalation on the notification itself so the channel audit stays truthful.
        UPDATE comms.notifications
        SET channels = array_append(channels, 'email'::comms.notification_channel)
        WHERE id = v_row.id AND 'email'::comms.notification_channel <> ALL (channels);

        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END;
$$;

-- (b0) Safe local-clock helper. A bad IANA zone must degrade to UTC, not abort the digest run for
-- every other user. Kept as its own function so the digest loop needs no exception block (PL/pgSQL
-- will not let CONTINUE cross out of one).
CREATE OR REPLACE FUNCTION comms.fn_local_now(p_timezone text, p_at timestamptz DEFAULT now())
RETURNS timestamp
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN p_at AT TIME ZONE COALESCE(NULLIF(p_timezone, ''), 'UTC');
EXCEPTION WHEN OTHERS THEN
    RETURN p_at AT TIME ZONE 'UTC';
END;
$$;

-- (b) Digest builder. Run hourly; picks the users whose LOCAL clock has just reached their
-- digest hour (and, for weekly, their digest weekday), and rolls up only the categories whose cadence
-- (the category row's, else the global one — the router's COALESCE) is this period and whose email
-- is on, never Marketing for a person under 16 (comms.fn_marketing_barred). The unique index on
-- (user_id, period, window_start) makes a double tick a no-op.
CREATE OR REPLACE FUNCTION comms.fn_build_digests(p_period comms.digest_frequency)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_user record;
    v_start timestamptz;
    v_end timestamptz := date_trunc('hour', now());
    v_ids uuid[];
    v_summary jsonb;
    v_count integer := 0;
BEGIN
    IF p_period NOT IN ('daily', 'weekly') THEN
        RETURN 0;
    END IF;

    v_start := CASE p_period WHEN 'daily' THEN v_end - interval '1 day' ELSE v_end - interval '7 days' END;

    -- The local-clock gate lives in the WHERE clause (via the safe helper) so the loop body is
    -- reached only for users who are actually due right now.
    FOR v_user IN
        SELECT p.user_id, array_agg(k.category) AS categories
        FROM comms.notification_prefs p
        CROSS JOIN unnest(enum_range(NULL::comms.notification_category)) AS k(category)
        LEFT JOIN comms.notification_category_prefs c ON c.user_id = p.user_id AND c.category = k.category
        WHERE (
                p.digest_frequency = p_period
                OR p.user_id IN (
                    SELECT c2.user_id FROM comms.notification_category_prefs c2 WHERE c2.digest_frequency = p_period
                )
          )
          AND EXTRACT(HOUR FROM comms.fn_local_now(p.timezone))::int = p.digest_hour
          AND (
                p_period <> 'weekly'
                OR EXTRACT(ISODOW FROM comms.fn_local_now(p.timezone))::int = COALESCE(p.digest_weekday, 1)
          )
          AND COALESCE(c.digest_frequency, p.digest_frequency) = p_period
          AND comms.fn_category_channel_on(k.category, c.email, p.email)
          AND (k.category <> 'marketing' OR NOT comms.fn_marketing_barred(p.user_id))
        GROUP BY p.user_id
    LOOP
        SELECT array_agg(n.id ORDER BY n.created_at DESC),
               jsonb_object_agg(n.category::text, n.cnt)
        INTO v_ids, v_summary
        FROM (
            SELECT n2.id, n2.category, n2.created_at, COUNT(*) OVER (PARTITION BY n2.category) AS cnt
            FROM comms.notifications n2
            LEFT JOIN comms.notification_types t ON t.key = n2.type
            WHERE n2.user_id = v_user.user_id
              AND n2.category = ANY (v_user.categories)
              AND n2.created_at >= v_start
              AND n2.created_at < v_end
              AND n2.archived_at IS NULL
              AND COALESCE(t.digestible, true)
        ) n;

        INSERT INTO comms.notification_digests (
            user_id, period, window_start, window_end, status, notification_ids, item_count, summary
        ) VALUES (
            v_user.user_id, p_period, v_start, v_end,
            CASE WHEN COALESCE(array_length(v_ids, 1), 0) = 0 THEN 'skipped' ELSE 'pending' END,
            COALESCE(v_ids, '{}'::uuid[]),
            COALESCE(array_length(v_ids, 1), 0),
            COALESCE(v_summary, '{}'::jsonb)
        )
        ON CONFLICT (user_id, period, window_start) DO NOTHING;

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

-- (b1) The digest claim (PROJECTS NO2; PRD-E15). (b) builds a digest; this hands each pending one to
-- exactly one sender (FOR UPDATE SKIP LOCKED) while comms.dispatch_webhook is on and leases it for 15
-- minutes (attempts + 1); DigestMailService mails it and records the outcome through (b2). The person
-- may have changed something since the build, so each digest is decided again here. It closes skipped
-- when it is more than a day old (expired), has no primary verified address (no_target), its address
-- is blocked by a hard bounce (suppressed_destination, ruling N3 (b)), its person is snoozed
-- (snoozed), or nothing is left of it (no_items) once these drop out: each notice since archived, of a
-- category whose email is now off (fn_category_channel_on), of a type now muted for email, and of
-- Marketing for an address that unsubscribed or a person now under 16 (fn_marketing_barred). Quiet
-- hours do not hold it: they withhold push and SMS
-- only (PRODUCT_SPEC rule 2). A lease that lapses at the fifth attempt closes it failed (lease_lapsed).
-- A leased digest comes back with its address (for the send and nothing else), its counts by category
-- and up to 50 items, each a title, a same-origin path and a category; never a body or a payload.
CREATE OR REPLACE FUNCTION comms.fn_claim_digests(p_limit integer DEFAULT 50)
RETURNS TABLE (
    digest_id uuid,
    user_id uuid,
    period comms.digest_frequency,
    window_start timestamptz,
    window_end timestamptz,
    status text,
    reason text,
    attempts smallint,
    address text,
    total integer,
    counts jsonb,
    items jsonb,
    marketing boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    g comms.notification_digests%ROWTYPE;
    v_prefs comms.notification_prefs%ROWTYPE;
    v_address text;
    v_reason text;
    v_status text;
    v_kept uuid[];
BEGIN
    IF NOT comms.fn_dispatch_enabled() OR COALESCE(p_limit, 0) < 1 THEN
        RETURN;
    END IF;

    FOR g IN
        SELECT d.*
          FROM comms.notification_digests d
         WHERE d.status = 'pending'
           AND (d.claimed_until IS NULL OR d.claimed_until <= pg_catalog.now())
         ORDER BY d.created_at, d.id
         LIMIT LEAST(p_limit, 500)
           FOR UPDATE SKIP LOCKED
    LOOP
        v_reason := NULL;
        v_address := NULL;
        v_kept := '{}';
        SELECT * INTO v_prefs FROM comms.notification_prefs np WHERE np.user_id = g.user_id;
        SELECT ue.email INTO v_address
          FROM org.user_emails ue
         WHERE ue.user_id = g.user_id AND ue.is_primary AND ue.verified_at IS NOT NULL;

        IF g.attempts >= 5 THEN
            v_reason := 'lease_lapsed';
        ELSIF g.created_at <= pg_catalog.now() - interval '24 hours' THEN
            v_reason := 'expired';
        ELSIF v_address IS NULL THEN
            v_reason := 'no_target';
        ELSIF comms.fn_is_suppressed('email', v_address, 'system') THEN
            v_reason := 'suppressed_destination';
        ELSIF v_prefs.muted_until > pg_catalog.now() THEN
            v_reason := 'snoozed';
        ELSE
            SELECT COALESCE(pg_catalog.array_agg(n.id ORDER BY n.created_at DESC, n.id), '{}')
              INTO v_kept
              FROM comms.notifications n
              LEFT JOIN comms.notification_category_prefs c ON c.user_id = n.user_id AND c.category = n.category
             WHERE n.id = ANY (g.notification_ids)
               AND n.user_id = g.user_id
               AND n.archived_at IS NULL
               AND comms.fn_category_channel_on(n.category, c.email, v_prefs.email)
               AND NOT EXISTS (
                   SELECT 1 FROM comms.notification_type_mutes m
                    WHERE m.user_id = n.user_id
                      AND m.type_key = n.type
                      AND (m.muted_until IS NULL OR m.muted_until > pg_catalog.now())
                      AND (COALESCE(pg_catalog.cardinality(m.channels), 0) = 0 OR 'email' = ANY (m.channels))
               )
               AND (n.category <> 'marketing' OR NOT comms.fn_is_suppressed('email', v_address, 'marketing'))
               AND (n.category <> 'marketing' OR NOT comms.fn_marketing_barred(n.user_id));
            IF pg_catalog.cardinality(v_kept) = 0 THEN
                v_reason := 'no_items';
            END IF;
        END IF;

        digest_id := g.id;
        user_id := g.user_id;
        period := g.period;
        window_start := g.window_start;
        window_end := g.window_end;
        reason := v_reason;
        address := NULL;
        total := NULL;
        counts := NULL;
        items := NULL;
        marketing := NULL;

        IF v_reason IS NULL THEN
            UPDATE comms.notification_digests d
               SET claimed_until = pg_catalog.now() + interval '15 minutes', attempts = d.attempts + 1
             WHERE d.id = g.id;
            status := 'pending';
            attempts := g.attempts + 1;
            address := v_address;
            total := pg_catalog.cardinality(v_kept);
            SELECT pg_catalog.jsonb_object_agg(x.category, x.cnt), pg_catalog.bool_or(x.category = 'marketing')
              INTO counts, marketing
              FROM (SELECT n.category::text AS category, pg_catalog.count(*) AS cnt
                      FROM comms.notifications n
                     WHERE n.id = ANY (v_kept)
                     GROUP BY n.category) x;
            SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'title', y.title, 'action_url', y.action_url, 'category', y.category) ORDER BY y.ord), '[]'::jsonb)
              INTO items
              FROM (SELECT n.title, n.action_url, n.category, k.ord
                      FROM pg_catalog.unnest(v_kept) WITH ORDINALITY AS k(id, ord)
                      JOIN comms.notifications n ON n.id = k.id
                     ORDER BY k.ord
                     LIMIT 50) y;
        ELSE
            v_status := CASE WHEN v_reason = 'lease_lapsed' THEN 'failed' ELSE 'skipped' END;
            UPDATE comms.notification_digests d
               SET status = v_status,
                   skipped_reason = CASE WHEN v_status = 'skipped' THEN v_reason END,
                   last_error = CASE WHEN v_status = 'failed' THEN v_reason ELSE d.last_error END,
                   claimed_until = NULL
             WHERE d.id = g.id;
            status := v_status;
            attempts := g.attempts;
        END IF;
        RETURN NEXT;
    END LOOP;
END;
$$;

COMMENT ON FUNCTION comms.fn_claim_digests(integer) IS
    'Claims up to p_limit (at most 500) pending notification digests with FOR UPDATE SKIP LOCKED while comms.dispatch_webhook is on, and decides each again: skipped when older than 24 hours (expired), with no primary verified address (no_target), with a hard-bounced address (suppressed_destination), while snoozed (snoozed), or when nothing is left (no_items) once archived notices, categories whose email is now off, types muted for email and, for an unsubscribed address or a person under 16, Marketing drop out; failed when a lease lapsed at the fifth attempt (lease_lapsed); otherwise leased for 15 minutes (attempts + 1) and returned with its address, counts by category and up to 50 items of title, action_url and category, never a body. Quiet hours do not hold an email. PROJECTS NO2. Service role only.';

-- (b2) One digest send's outcome (PROJECTS NO2). Only a leased digest moves (pending, tried at least
-- once): a send marks it sent with Resend's message id; a failure keeps it pending with the error's
-- code (at most 200 characters, never an address) and holds it for 2^attempts minutes, and the fifth
-- failure closes it failed. Either way the lease is released. Anything else (sent, skipped, failed,
-- never claimed, unknown) answers false and changes nothing, so a retried record never re-opens a
-- digest.
CREATE OR REPLACE FUNCTION comms.fn_record_digest_result(
    p_digest uuid,
    p_ok boolean,
    p_provider_ref text DEFAULT NULL,
    p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    g comms.notification_digests%ROWTYPE;
    v_error text := pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(p_error), ''), 'send_failed'), 200);
BEGIN
    SELECT * INTO g FROM comms.notification_digests d WHERE d.id = p_digest FOR UPDATE;
    IF NOT FOUND OR g.status <> 'pending' OR g.attempts = 0 THEN
        RETURN false;
    END IF;

    IF p_ok THEN
        UPDATE comms.notification_digests d
           SET status = 'sent', sent_at = pg_catalog.now(), provider_ref = p_provider_ref,
               claimed_until = NULL, last_error = NULL
         WHERE d.id = g.id;
    ELSIF g.attempts >= 5 THEN
        UPDATE comms.notification_digests d
           SET status = 'failed', claimed_until = NULL, last_error = v_error
         WHERE d.id = g.id;
    ELSE
        UPDATE comms.notification_digests d
           SET claimed_until = pg_catalog.now() + pg_catalog.make_interval(mins => (2 ^ g.attempts)::integer),
               last_error = v_error
         WHERE d.id = g.id;
    END IF;
    RETURN true;
END;
$$;

COMMENT ON FUNCTION comms.fn_record_digest_result(uuid, boolean, text, text) IS
    'Records one digest send: p_ok marks a leased digest sent (sent_at, Resend''s message id); a failure keeps it pending with its error code and holds it 2^attempts minutes, and the fifth failure closes it failed. Releases the lease. Answers false and changes nothing for a digest that is not leased (sent, skipped, failed, never claimed or unknown). PROJECTS NO2. Service role only.';

-- (c) Expiry sweep: a reminder that has come and gone stops cluttering the inbox. Archives, never
-- deletes (root CLAUDE.md §5).
CREATE OR REPLACE FUNCTION comms.fn_sweep_expired()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.notifications
    SET archived_at = now()
    WHERE archived_at IS NULL
      AND expires_at IS NOT NULL
      AND expires_at <= now();
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- (d) Dead-device reaper: a token that keeps failing, or that nothing has reached for six months,
-- costs a gateway request per notification forever. Soft-revoke it. Ruled #567: p_failure_threshold
-- consecutive failures whose first is at least 24 hours old (one outage's retries never qualify);
-- a 404 or 410 needs no reaper, since fn_record_delivery_result revokes on that answer.
CREATE OR REPLACE FUNCTION comms.fn_reap_dead_devices(p_failure_threshold smallint DEFAULT 5)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.device_tokens t
    SET revoked_at = pg_catalog.now(),
        revoked_reason = CASE
            WHEN t.failure_count >= p_failure_threshold
             AND t.failing_since <= pg_catalog.now() - interval '24 hours' THEN 'gateway_failures'
            ELSE 'stale'
        END,
        auth_key = NULL,
        p256dh = NULL
    WHERE t.revoked_at IS NULL
      AND ((t.failure_count >= p_failure_threshold AND t.failing_since <= pg_catalog.now() - interval '24 hours')
           OR t.last_seen_at < pg_catalog.now() - interval '180 days');
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- (e) Callback compaction: keep the delivery-event ROW (it is the idempotency key and must never
-- disappear) but drop its raw provider body once it is no longer useful for debugging.
CREATE OR REPLACE FUNCTION comms.fn_compact_delivery_events(p_older_than interval DEFAULT '30 days')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = comms, public
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE comms.delivery_events
    SET raw = '{}'::jsonb
    WHERE created_at < now() - p_older_than
      AND raw <> '{}'::jsonb;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- #endregion

-- #region 10. Outbound dispatch — the signed webhook, the claim and the result (Decision #344 (a))
-- The dispatcher is a Fresh route, POST /api/comms/dispatch, thin over NotificationDispatchService
-- (Decision #344 flag (a), owner ruling 2026-11-18; ruling C4 (a) of #343 for the runtime). The
-- trigger below posts each new notification to it with a Vault-held bearer (Decision #339, ruling
-- N3 (c)); the comms-dispatch-sweep http job (00005060) re-drives whatever that post missed and
-- every failure due a retry. Both doors end in comms.fn_claim_deliveries, so one switch,
-- `comms.dispatch_webhook`, turns outbound delivery on and off for both.

-- (a) The switch. The trigger, the claim and the app's channel liveness all read this one predicate.
CREATE OR REPLACE FUNCTION comms.fn_dispatch_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT f.enabled FROM security.feature_flags f WHERE f.key = 'comms.dispatch_webhook'),
        false
    );
$$;

COMMENT ON FUNCTION comms.fn_dispatch_enabled() IS
    'Whether outbound notification delivery (email, push, SMS) is switched on: the comms.dispatch_webhook feature flag, false when the row is missing. Read by fn_dispatch_notification, fn_claim_deliveries and the app''s channel liveness. Service role only.';

-- (b) The trigger. pg_net queues the POST and sends it when the emitting transaction commits, so the
-- dispatcher always finds the delivery rows fn_notify wrote after this row. The bearer and the origin
-- are read from Vault exactly as ops.fn_dispatch_http_job reads them (00001650 §3).
CREATE OR REPLACE FUNCTION comms.fn_dispatch_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_base text;
    v_bearer text;
BEGIN
    -- The default path: one indexed read, then out.
    IF NOT comms.fn_dispatch_enabled() THEN
        RETURN NEW;
    END IF;

    -- Nothing leaves Projective: the in-app row is the whole delivery.
    IF NEW.channels IS NULL
       OR NOT (NEW.channels && ARRAY['push', 'email', 'sms']::comms.notification_channel[]) THEN
        RETURN NEW;
    END IF;

    -- Each skip below leaves the deliveries pending for comms-dispatch-sweep, and logs in the
    -- scheduler's style: a WARNING every time, one ops.log_entries row per reason a day.
    IF pg_catalog.to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
        PERFORM ops.fn_log_scheduler_event('comms-dispatch', 'pg_net_unavailable', 'warn',
            'pg_net is not installed, so a new notification was not posted to the dispatcher; comms-dispatch-sweep sends it.',
            '{}'::jsonb, true);
        RETURN NEW;
    END IF;
    IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NULL THEN
        PERFORM ops.fn_log_scheduler_event('comms-dispatch', 'vault_unavailable', 'warn',
            'Supabase Vault is not installed, so the dispatcher has no bearer and a new notification was not posted.',
            '{}'::jsonb, true);
        RETURN NEW;
    END IF;

    SELECT s.decrypted_secret INTO v_base FROM vault.decrypted_secrets s WHERE s.name = 'CRON_APP_URL';
    IF v_base IS NULL OR v_base !~ '^https?://[^/\s]+' THEN
        PERFORM ops.fn_log_scheduler_event('comms-dispatch', 'app_url_missing', 'warn',
            'Vault secret CRON_APP_URL is not an http(s) origin, so a new notification was not posted to the dispatcher.',
            '{}'::jsonb, true);
        RETURN NEW;
    END IF;

    SELECT s.decrypted_secret INTO v_bearer FROM vault.decrypted_secrets s WHERE s.name = 'COMMS_DISPATCH_SECRET';
    IF v_bearer IS NULL OR pg_catalog.length(v_bearer) < 32 THEN
        PERFORM ops.fn_log_scheduler_event('comms-dispatch', 'secret_missing', 'warn',
            'Vault secret COMMS_DISPATCH_SECRET is missing or shorter than 32 characters, so a new notification was not posted to the dispatcher.',
            pg_catalog.jsonb_build_object('secret_name', 'COMMS_DISPATCH_SECRET'), true);
        RETURN NEW;
    END IF;

    -- The body is the id alone: the dispatcher reads everything else under the service role, and a
    -- title or recipient never sits in pg_net's request log.
    PERFORM net.http_post(
        url := pg_catalog.rtrim(v_base, '/') || '/api/comms/dispatch',
        body := pg_catalog.jsonb_build_object('notification_id', NEW.id),
        headers := pg_catalog.jsonb_build_object(
            'Authorization', 'Bearer ' || v_bearer,
            'Content-Type', 'application/json'
        ),
        timeout_milliseconds := 30000
    );
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    -- Rule 6: nothing in the notification engine may abort its caller. The deliveries stay pending
    -- and the sweep sends them.
    RAISE WARNING 'comms.fn_dispatch_notification: % not posted (SQLSTATE %)', NEW.id, SQLSTATE;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION comms.fn_dispatch_notification() IS
    'AFTER INSERT on comms.notifications: while comms.dispatch_webhook is on, POSTs {notification_id} to <CRON_APP_URL>/api/comms/dispatch with Authorization: Bearer <COMMS_DISPATCH_SECRET>, both read from Vault, for a notification with an email, push or SMS channel. A missing pg_net, Vault, origin or bearer logs a warning (ops.fn_log_scheduler_event, once a day per reason) and posts nothing; comms-dispatch-sweep then sends the deliveries. Never raises, so it can never roll back the transaction that emitted the notification.';

-- (c) The claim. A row is offered to exactly one dispatcher (FOR UPDATE SKIP LOCKED) and only for a
-- channel that dispatcher can send: a row of any other channel stays pending, untouched, so no attempt
-- is burned on a transport that is not configured yet, and a provider turned on later sends what is
-- still inside the window. Due rows are pending ones, failed ones whose backoff (2^attempts minutes)
-- has run with attempts < 5, and queued ones whose 15-minute lease lapsed (a dispatcher that died
-- mid-send). Only rows from the last 24 hours are sent: a notification is not news a day later, and
-- the in-app row is the record, so an older pending row is closed as skipped ('expired'). The
-- destination is resolved here and returned once; it never leaves the service and is never logged.
CREATE OR REPLACE FUNCTION comms.fn_claim_deliveries(
    p_channels comms.notification_channel[],
    p_notification uuid DEFAULT NULL,
    p_limit integer DEFAULT 200
) RETURNS TABLE (
    delivery_id uuid,
    notification_id uuid,
    user_id uuid,
    channel comms.notification_channel,
    status comms.delivery_status,
    attempts smallint,
    suppressed_reason text,
    destination jsonb,
    title text,
    action_url text,
    type text,
    category comms.notification_category,
    -- Push reads these two (COMMS NT4): the Urgency header and the Topic (collapse key).
    urgency comms.notification_urgency,
    group_key text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    IF NOT comms.fn_dispatch_enabled() OR COALESCE(cardinality(p_channels), 0) = 0 OR COALESCE(p_limit, 0) < 1 THEN
        RETURN;
    END IF;

    UPDATE comms.notification_deliveries d
       SET status = 'skipped', suppressed_reason = 'expired'
     WHERE d.id IN (
         SELECT e.id
           FROM comms.notification_deliveries e
          WHERE e.channel = ANY (p_channels)
            AND (p_notification IS NULL OR e.notification_id = p_notification)
            AND e.status = 'pending'
            AND e.created_at <= pg_catalog.now() - interval '24 hours'
          LIMIT p_limit
            FOR UPDATE SKIP LOCKED
     );

    RETURN QUERY
    WITH due AS MATERIALIZED (
        SELECT d.id
          FROM comms.notification_deliveries d
         WHERE d.channel = ANY (p_channels)
           AND (p_notification IS NULL OR d.notification_id = p_notification)
           AND d.created_at > pg_catalog.now() - interval '24 hours'
           AND (
                d.status = 'pending'
                OR (d.status = 'failed' AND d.attempts < 5
                    AND d.updated_at <= pg_catalog.now() - pg_catalog.make_interval(mins => (2 ^ d.attempts)::integer))
                OR (d.status = 'queued' AND d.attempts < 5
                    AND d.queued_at <= pg_catalog.now() - interval '15 minutes')
           )
         ORDER BY d.created_at
         LIMIT p_limit
           FOR UPDATE OF d SKIP LOCKED
    ),
    resolved AS (
        SELECT d.id,
               d.channel,
               n.category,
               CASE d.channel
                   WHEN 'email' THEN (
                       SELECT pg_catalog.jsonb_build_object('address', ue.email)
                         FROM org.user_emails ue
                        WHERE ue.user_id = d.user_id AND ue.is_primary AND ue.verified_at IS NOT NULL
                   )
                   WHEN 'sms' THEN (
                       SELECT pg_catalog.jsonb_build_object('phone', u.phone)
                         FROM auth.users u
                        WHERE u.id = d.user_id
                          AND COALESCE(u.phone, '') <> ''
                          AND u.phone_confirmed_at IS NOT NULL
                   )
                   WHEN 'push' THEN (
                       SELECT pg_catalog.jsonb_build_object(
                                  'device_id', t.id, 'provider', t.provider, 'token', t.token,
                                  'endpoint', t.endpoint, 'p256dh', t.p256dh, 'auth', t.auth_key)
                         FROM comms.device_tokens t
                        WHERE t.id = d.device_token_id AND t.revoked_at IS NULL
                   )
               END AS destination
          FROM due
          JOIN comms.notification_deliveries d ON d.id = due.id
          JOIN comms.notifications n ON n.id = d.notification_id
    ),
    decided AS (
        SELECT r.id,
               r.destination,
               CASE
                   WHEN r.destination IS NULL THEN 'skipped'::comms.delivery_status
                   -- CAS N8: a hard bounce blocks every category, an unsubscribe Marketing only.
                   WHEN comms.fn_is_suppressed(
                       r.channel,
                       COALESCE(r.destination ->> 'address', r.destination ->> 'phone',
                                r.destination ->> 'endpoint', r.destination ->> 'token'),
                       r.category
                   ) THEN 'suppressed'::comms.delivery_status
                   ELSE 'queued'::comms.delivery_status
               END AS next_status
          FROM resolved r
    ),
    claimed AS (
        UPDATE comms.notification_deliveries d
           SET status = x.next_status,
               attempts = CASE WHEN x.next_status = 'queued' THEN d.attempts + 1 ELSE d.attempts END,
               queued_at = CASE WHEN x.next_status = 'queued' THEN pg_catalog.now() ELSE d.queued_at END,
               suppressed_reason = CASE x.next_status
                   WHEN 'skipped' THEN 'no_target'
                   WHEN 'suppressed' THEN 'suppressed_destination'
               END
          FROM decided x
         WHERE d.id = x.id
        RETURNING d.id, d.notification_id, d.user_id, d.channel, d.status, d.attempts,
                  d.suppressed_reason, x.destination
    )
    SELECT c.id, c.notification_id, c.user_id, c.channel, c.status, c.attempts, c.suppressed_reason,
           CASE WHEN c.status = 'queued' THEN c.destination END,
           n.title, n.action_url, n.type, n.category, n.urgency, n.group_key
      FROM claimed c
      JOIN comms.notifications n ON n.id = c.notification_id;
END;
$$;

COMMENT ON FUNCTION comms.fn_claim_deliveries(comms.notification_channel[], uuid, integer) IS
    'Claims up to p_limit due outbound deliveries of p_channels (one notification''s, or any) with FOR UPDATE SKIP LOCKED, while comms.dispatch_webhook is on. A due row is pending, failed with attempts < 5 past its 2^attempts-minute backoff, or queued past a 15-minute lease, and younger than 24 hours (an older pending row is closed skipped/expired). Each is resolved to its destination (the primary verified org.user_emails address, the confirmed auth phone, or the unrevoked device) and marked queued (attempts + 1), skipped (no_target) or suppressed (suppressed_destination, through fn_is_suppressed). Returns every claimed row with its status, its notification''s urgency and group_key (push''s Urgency and Topic); the destination only on a queued one. Service role only.';

-- (d) The result of one send. Monotonic: a result moves a row only forward (queued → sent →
-- delivered; queued or sent → failed), so a late or replayed answer cannot undo a later one.
CREATE OR REPLACE FUNCTION comms.fn_record_delivery_result(
    p_delivery uuid,
    p_status comms.delivery_status,
    p_provider text DEFAULT NULL,
    p_provider_ref text DEFAULT NULL,
    p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row comms.notification_deliveries%ROWTYPE;
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('sent', 'delivered', 'failed') THEN
        RAISE EXCEPTION 'A delivery result is sent, delivered or failed, not %', p_status
            USING ERRCODE = '22023';
    END IF;

    UPDATE comms.notification_deliveries d
       SET status = p_status,
           provider = COALESCE(p_provider, d.provider),
           provider_ref = COALESCE(p_provider_ref, d.provider_ref),
           error = CASE WHEN p_status = 'failed' THEN pg_catalog.left(p_error, 500) ELSE NULL END,
           sent_at = CASE WHEN p_status IN ('sent', 'delivered') THEN COALESCE(d.sent_at, pg_catalog.now()) ELSE d.sent_at END,
           delivered_at = CASE WHEN p_status = 'delivered' THEN pg_catalog.now() ELSE d.delivered_at END,
           failed_at = CASE WHEN p_status = 'failed' THEN pg_catalog.now() ELSE d.failed_at END
     WHERE d.id = p_delivery
       AND CASE p_status
               WHEN 'sent' THEN d.status = 'queued'
               ELSE d.status IN ('queued', 'sent')
           END
    RETURNING d.* INTO v_row;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    -- A push gateway's answer is also news about the device (comms.revoke_device's semantics).
    IF v_row.channel = 'push' AND v_row.device_token_id IS NOT NULL THEN
        IF p_status = 'failed' AND p_error = 'gone' THEN
            -- The subscription no longer exists: retire the device and drop its keys. The row's next
            -- claim finds no target and closes it as skipped.
            UPDATE comms.device_tokens t
               SET revoked_at = pg_catalog.now(), revoked_reason = 'gone', auth_key = NULL, p256dh = NULL
             WHERE t.id = v_row.device_token_id AND t.revoked_at IS NULL;
        ELSIF p_status = 'failed' THEN
            -- Counted, and the streak's start kept, so fn_reap_dead_devices can wait out an outage.
            UPDATE comms.device_tokens t
               SET failure_count = LEAST(t.failure_count + 1, 32767),
                   failing_since = COALESCE(t.failing_since, pg_catalog.now())
             WHERE t.id = v_row.device_token_id AND t.revoked_at IS NULL;
        ELSE
            -- It reached the browser: the streak ends, and the stale reap counts from now (#567 (b)).
            UPDATE comms.device_tokens t
               SET failure_count = 0, failing_since = NULL, last_seen_at = pg_catalog.now()
             WHERE t.id = v_row.device_token_id AND t.revoked_at IS NULL;
        END IF;
    END IF;

    RETURN true;
END;
$$;

COMMENT ON FUNCTION comms.fn_record_delivery_result(uuid, comms.delivery_status, text, text, text) IS
    'Records one send''s outcome on a claimed delivery: sent (sent_at), delivered (delivered_at) or failed (failed_at, the error cut to 500 characters), with the provider and its message id. Moves a row only forward (sent needs queued; delivered and failed need queued or sent) and returns whether it moved. For push, p_error = ''gone'' revokes the device and clears its keys, another failure counts against it (starting its failing_since streak), and a success resets the count and the streak and refreshes last_seen_at. Service role only.';
-- #endregion

-- #region 11. Provider callbacks and the account unsubscribe (COMMS NT3; Decision #339, ruling N3 (b))
-- One active suppression per (channel, address) (idx_channel_suppressions_active), so every write
-- below takes a per-address transaction lock first, then inserts, widens or leaves the one row.

-- (a) One verified provider event (the Svix-signed Resend webhook). The (provider, provider_event_id)
-- claim and every effect commit together, so a replay is a no-op (EPI §3.3):
--   email.delivered            → the delivery is delivered (forward only, fn_record_delivery_result);
--   email.bounced, permanent   → the delivery fails for good, the ADDRESS is suppressed for email in
--                                every category (marketing_only = false, ruling N3 (b)), and, the first
--                                time, its owner receives the mandatory account.email_undeliverable;
--   email.complained           → the address is suppressed for Marketing only (a complaint is not a
--                                bounce: the address works and the person objects);
--   email.failed / suppressed  → the delivery fails (the provider refused or skipped the send);
--   anything else              → recorded only (a temporary bounce, delivery_delayed, sent, opened).
-- The address arrives from the provider and is stored only on the suppression row; the event row
-- keeps no payload beyond the bounce kind.
CREATE OR REPLACE FUNCTION comms.fn_record_delivery_event(
    p_provider text,
    p_provider_event_id text,
    p_event_type text,
    p_provider_ref text DEFAULT NULL,
    p_recipient text DEFAULT NULL,
    p_bounce_kind text DEFAULT NULL,
    p_occurred_at timestamptz DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_event uuid;
    v_delivery comms.notification_deliveries%ROWTYPE;
    v_address text := lower(btrim(COALESCE(p_recipient, '')));
    v_owner uuid;
    v_owner_email uuid;
    v_active comms.channel_suppressions%ROWTYPE;
    v_widened boolean := false;
    v_guest text;
BEGIN
    IF COALESCE(btrim(p_provider), '') = '' OR COALESCE(btrim(p_provider_event_id), '') = ''
       OR COALESCE(btrim(p_event_type), '') = '' THEN
        RAISE EXCEPTION 'A delivery event needs a provider, an event id and a type' USING ERRCODE = '22023';
    END IF;

    IF COALESCE(p_provider_ref, '') <> '' THEN
        SELECT * INTO v_delivery
          FROM comms.notification_deliveries d
         WHERE d.provider = p_provider AND d.provider_ref = p_provider_ref
         ORDER BY d.created_at DESC
         LIMIT 1
           FOR UPDATE;
    END IF;

    INSERT INTO comms.delivery_events (provider, provider_event_id, delivery_id, event_type, occurred_at, raw, processed_at)
    VALUES (
        p_provider, p_provider_event_id, v_delivery.id, p_event_type,
        COALESCE(p_occurred_at, pg_catalog.now()),
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('bounce', lower(p_bounce_kind))),
        pg_catalog.now()
    )
    ON CONFLICT (provider, provider_event_id) DO NOTHING
    RETURNING id INTO v_event;
    IF v_event IS NULL THEN
        RETURN 'replayed';
    END IF;

    IF p_event_type = 'email.delivered' THEN
        IF v_delivery.id IS NOT NULL THEN
            PERFORM comms.fn_record_delivery_result(v_delivery.id, 'delivered');
        END IF;
        RETURN 'delivered';
    END IF;

    IF p_event_type IN ('email.failed', 'email.suppressed') THEN
        IF v_delivery.id IS NOT NULL THEN
            PERFORM comms.fn_record_delivery_result(v_delivery.id, 'failed', NULL, NULL, p_event_type);
        END IF;
        RETURN 'failed';
    END IF;

    IF p_event_type = 'email.bounced' AND lower(COALESCE(p_bounce_kind, '')) = 'permanent' THEN
        -- The delivery is final: an address that bounced hard is not retried. A bounce may follow a
        -- `delivered` (the receiving server accepted, then refused), and the bounce is the truth.
        IF v_delivery.id IS NOT NULL THEN
            UPDATE comms.notification_deliveries d
               SET status = 'failed', failed_at = pg_catalog.now(), error = 'hard_bounce',
                   attempts = GREATEST(d.attempts, 5)
             WHERE d.id = v_delivery.id AND d.status IN ('queued', 'sent', 'delivered');
        ELSIF COALESCE(p_provider_ref, '') <> '' THEN
            -- A calendar guest's message carries the same id (Decision #391 (o)): it never arrived,
            -- so its host is told, and its seat names the address when the event does not.
            UPDATE scheduling.guest_mail m
               SET failed_at = COALESCE(m.failed_at, pg_catalog.now())
              FROM scheduling.event_attendees a
             WHERE m.provider_ref = p_provider_ref AND a.id = m.attendee_id
            RETURNING lower(a.email) INTO v_guest;
            v_address := COALESCE(NULLIF(v_address, ''), v_guest, '');
        END IF;
        IF v_address = '' THEN
            RETURN 'hard_bounce';
        END IF;

        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('comms-suppression:email:' || v_address));
        SELECT ue.user_id, ue.id INTO v_owner, v_owner_email
          FROM org.user_emails ue
         WHERE lower(ue.email) = v_address AND ue.verified_at IS NOT NULL
         ORDER BY (ue.user_id = v_delivery.user_id) DESC NULLS LAST, ue.is_primary DESC, ue.created_at
         LIMIT 1;
        -- The delivery's person is the owner; their address row is linked only if it is theirs.
        IF v_delivery.user_id IS NOT NULL AND v_owner IS DISTINCT FROM v_delivery.user_id THEN
            v_owner := v_delivery.user_id;
            v_owner_email := NULL;
        END IF;

        SELECT * INTO v_active
          FROM comms.channel_suppressions s
         WHERE s.channel = 'email' AND lower(s.destination) = v_address AND s.lifted_at IS NULL
           FOR UPDATE;
        IF NOT FOUND THEN
            INSERT INTO comms.channel_suppressions (channel, destination, user_id, reason, marketing_only, source_event_id)
            VALUES ('email', v_address, v_owner, 'hard_bounce', false, v_event);
            v_widened := true;
        ELSIF v_active.marketing_only THEN
            -- An unsubscribe or a complaint is widened: the address no longer receives anything.
            UPDATE comms.channel_suppressions s
               SET marketing_only = false, reason = 'hard_bounce', source_event_id = v_event,
                   user_id = COALESCE(s.user_id, v_owner)
             WHERE s.id = v_active.id;
            v_widened := true;
        END IF;

        IF v_widened AND v_owner IS NOT NULL THEN
            PERFORM comms.fn_notify(
                v_owner,
                'account.email_undeliverable',
                'We can''t deliver email to your address',
                pg_catalog.format('Mail to %s bounced, so Projective has stopped sending to it. Change your email address, or confirm it again, in Settings.', v_address),
                'org.user_emails',
                v_owner_email
            );
        END IF;
        RETURN 'hard_bounce';
    END IF;

    IF p_event_type = 'email.complained' THEN
        IF v_address <> '' THEN
            PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('comms-suppression:email:' || v_address));
            IF NOT EXISTS (
                SELECT 1 FROM comms.channel_suppressions s
                 WHERE s.channel = 'email' AND lower(s.destination) = v_address AND s.lifted_at IS NULL
            ) THEN
                INSERT INTO comms.channel_suppressions (channel, destination, user_id, reason, marketing_only, source_event_id)
                VALUES ('email', v_address, v_delivery.user_id, 'complaint', true, v_event);
            END IF;
        END IF;
        RETURN 'complaint';
    END IF;

    RETURN 'recorded';
END;
$$;

COMMENT ON FUNCTION comms.fn_record_delivery_event(text, text, text, text, text, text, timestamptz) IS
    'Applies one verified provider event in one transaction with its (provider, provider_event_id) claim, so a replay returns ''replayed'' and changes nothing. email.delivered marks the delivery delivered; a permanent email.bounced fails the delivery for good (or, by the same provider id, a calendar guest''s scheduling.guest_mail row, whose seat names the address when the event does not), suppresses the address for email in every category (widening a marketing-only row) and, the first time, sends its owner the mandatory account.email_undeliverable; email.complained suppresses the address for Marketing only; email.failed and email.suppressed fail the delivery; anything else is only recorded. Returns delivered | hard_bounce | complaint | failed | recorded | replayed. Service role only.';

-- (b) The account's one-click marketing unsubscribe (RFC 8058, POST /api/comms/unsubscribe). The
-- signed link names the person, never an address: their primary verified address is suppressed for
-- Marketing only, so a security or money notice still reaches it (#339 ruling N3 (b)). The person's
-- Marketing email switch is turned off as well (PRD-E16), so Settings → Notifications shows what the
-- click did, and turning the switch back on there is what lifts the suppression ((c) below).
CREATE OR REPLACE FUNCTION comms.fn_unsubscribe_marketing(p_user uuid)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_address text;
BEGIN
    -- The person's own choice first, whatever their address: Marketing email off. Not for an account
    -- that is gone (a signed link outlives it).
    INSERT INTO comms.notification_category_prefs AS cp (user_id, category, email)
    SELECT p_user, 'marketing', false
     WHERE EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = p_user)
    ON CONFLICT (user_id, category) DO UPDATE SET email = false
     WHERE cp.email IS DISTINCT FROM false;

    SELECT lower(ue.email) INTO v_address
      FROM org.user_emails ue
     WHERE ue.user_id = p_user AND ue.is_primary AND ue.verified_at IS NOT NULL;
    IF v_address IS NULL THEN
        RETURN 'no_address';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('comms-suppression:email:' || v_address));
    IF EXISTS (
        SELECT 1 FROM comms.channel_suppressions s
         WHERE s.channel = 'email' AND lower(s.destination) = v_address AND s.lifted_at IS NULL
    ) THEN
        RETURN 'already';
    END IF;
    INSERT INTO comms.channel_suppressions (channel, destination, user_id, reason, marketing_only)
    VALUES ('email', v_address, p_user, 'unsubscribe', true);
    RETURN 'unsubscribed';
END;
$$;

COMMENT ON FUNCTION comms.fn_unsubscribe_marketing(uuid) IS
    'One-click marketing unsubscribe for an account: turns the person''s Marketing email preference off (comms.notification_category_prefs), then suppresses their primary verified address for email, Marketing only. Returns unsubscribed, already (an active suppression covers it) or no_address (the preference is still turned off). Service role only (the route verifies the signed link).';

-- (c) Turning Marketing email back on lifts a one-click unsubscribe (PRD-E16). AFTER INSERT OR UPDATE OF
-- email on comms.notification_category_prefs, when the row leaves Marketing email on: the person, signed
-- in, has just asked for Marketing again, so an unsubscribe on their primary verified address is lifted
-- (lifted_at, lifted_reason 'resubscribed'; the row is kept, never deleted). Only an unsubscribe: a
-- complaint was made to the mailbox provider and a hard bounce means the address cannot receive mail
-- (Confirm again lifts that), so both stay. A master toggle clears every category's value to NULL, so it
-- never fires this: Marketing is opt-in (Decision #492). Takes the per-address lock every suppression
-- writer takes.
CREATE OR REPLACE FUNCTION comms.tg_lift_marketing_unsubscribe()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_address text;
BEGIN
    SELECT lower(ue.email) INTO v_address
      FROM org.user_emails ue
     WHERE ue.user_id = NEW.user_id AND ue.is_primary AND ue.verified_at IS NOT NULL;
    IF v_address IS NULL THEN
        RETURN NULL;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('comms-suppression:email:' || v_address));
    UPDATE comms.channel_suppressions s
       SET lifted_at = pg_catalog.now(), lifted_reason = 'resubscribed'
     WHERE s.channel = 'email' AND lower(s.destination) = v_address AND s.lifted_at IS NULL
       AND s.marketing_only AND s.reason = 'unsubscribe';
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION comms.tg_lift_marketing_unsubscribe() IS
    'AFTER INSERT OR UPDATE OF email trigger on comms.notification_category_prefs, for a marketing row left with email on (PRD-E16): lifts an active one-click unsubscribe (reason unsubscribe, marketing_only) on the person''s primary verified address with lifted_reason resubscribed. A complaint and a hard bounce stay.';
-- #endregion

-- #region 12. The abandoned-basket nudge (CK5; owner ruling A: it is Marketing)
-- The daily finder behind comms-basket-nudges (00005060). A PERSONAL DEFAULT basket qualifies when it
-- holds a live line (not removed, not bought, not saved for later), nothing in it — the basket or any
-- line — has been touched for the catalogue row's lead time, its owner has placed no order since that
-- touch, and it has not been nudged since that touch nor inside the row's group window: one reminder
-- per idle spell, never two inside a window. Only an adult (org.fn_is_minor fails closed) who can be
-- reached is queued: the router's answer for basket.abandoned — Marketing is opt-in, so nobody who has
-- not turned Marketing on — less email when the primary verified address is missing or suppressed for
-- Marketing (an unsubscribe or a complaint). The notice names the lines and never a price: a price may
-- have moved, and the link opens /checkout, which reprices every line. Off until counsel confirms the
-- consent basis (security.feature_flags 'comms.basket_nudge'); while off it queues nothing.
CREATE OR REPLACE FUNCTION comms.fn_enqueue_basket_nudges(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type comms.notification_types%ROWTYPE;
    v_row record;
    v_first text;
    v_body text;
    v_count integer := 0;
BEGIN
    IF NOT COALESCE(
        (SELECT f.enabled FROM security.feature_flags f WHERE f.key = 'comms.basket_nudge'), false
    ) THEN
        RETURN 0;
    END IF;

    SELECT * INTO v_type FROM comms.notification_types t WHERE t.key = 'basket.abandoned';
    IF NOT FOUND OR NOT v_type.enabled OR v_type.default_lead_time IS NULL THEN
        RETURN 0;
    END IF;

    FOR v_row IN
        SELECT s.basket_id, s.owner_id, s.lines, s.line_count
          FROM (
            SELECT b.id AS basket_id,
                   b.owner_id,
                   GREATEST(b.updated_at, max(i.updated_at)) AS touched_at,
                   array_agg(i.title ORDER BY i.position, i.created_at, i.id) FILTER (
                       WHERE i.removed_at IS NULL AND i.purchased_at IS NULL AND NOT i.saved_for_later
                   ) AS lines,
                   count(*) FILTER (
                       WHERE i.removed_at IS NULL AND i.purchased_at IS NULL AND NOT i.saved_for_later
                   ) AS line_count
              FROM finance.baskets b
              JOIN finance.basket_items i ON i.basket_id = b.id
             WHERE b.owner_type = 'user' AND b.is_default
             GROUP BY b.id, b.owner_id, b.updated_at
          ) s
          JOIN org.users_public u ON u.user_id = s.owner_id
          LEFT JOIN org.user_emails ue
                 ON ue.user_id = s.owner_id AND ue.is_primary AND ue.verified_at IS NOT NULL
          CROSS JOIN LATERAL (
            SELECT comms.fn_resolve_channels(s.owner_id, v_type.key) AS channels
          ) r
         WHERE s.line_count > 0
           AND s.touched_at <= pg_catalog.now() - v_type.default_lead_time
           AND NOT org.fn_is_minor(s.owner_id)
           AND NOT EXISTS (
               SELECT 1 FROM finance.orders o
                WHERE o.owner_type = 'user' AND o.owner_id = s.owner_id AND o.placed_at >= s.touched_at
           )
           AND NOT EXISTS (
               SELECT 1 FROM comms.notification_queue q
                WHERE q.type = v_type.key
                  AND q.entity_table = 'finance.baskets'
                  AND q.entity_id = s.basket_id
                  AND q.status IN ('scheduled', 'processing', 'sent')
                  AND (q.created_at >= s.touched_at
                       OR q.created_at > pg_catalog.now() - COALESCE(v_type.group_window, v_type.default_lead_time))
           )
           AND (
               COALESCE(pg_catalog.cardinality(
                   pg_catalog.array_remove(r.channels, 'email'::comms.notification_channel)), 0) > 0
               OR ('email'::comms.notification_channel = ANY (r.channels)
                   AND ue.email IS NOT NULL
                   AND NOT comms.fn_is_suppressed('email', lower(ue.email), 'marketing'))
           )
         ORDER BY s.touched_at, s.basket_id
         LIMIT GREATEST(COALESCE(p_limit, 500), 0)
    LOOP
        v_first := CASE WHEN pg_catalog.length(v_row.lines[1]) > 80
                        THEN pg_catalog.left(v_row.lines[1], 79) || '…'
                        ELSE v_row.lines[1] END;
        v_body := CASE WHEN v_row.line_count = 1
                       THEN pg_catalog.format('%s is still in your basket.', v_first)
                       ELSE pg_catalog.format('%s and %s more are still in your basket.', v_first, v_row.line_count - 1)
                  END || ' Prices are checked again at checkout.';

        IF comms.fn_enqueue(
            v_row.owner_id,
            v_type.key,
            'Your basket is waiting',
            v_body,
            pg_catalog.now(),
            'basket.abandoned:' || v_row.basket_id::text,
            'finance.baskets',
            v_row.basket_id,
            pg_catalog.jsonb_build_object(
                'lines', pg_catalog.to_jsonb(v_row.lines[1:5]),
                'line_count', v_row.line_count
            ),
            NULL,
            NULL,
            NULL,
            'basket.abandoned:' || v_row.basket_id::text,
            'basket_idle'
        ) IS NOT NULL THEN
            v_count := v_count + 1;
        END IF;
    END LOOP;

    RETURN v_count;
END;
$$;

COMMENT ON FUNCTION comms.fn_enqueue_basket_nudges(integer) IS
    'The daily abandoned-basket finder (CK5): queues one basket.abandoned (Marketing, email) for each personal default basket holding a live line, untouched for the catalogue lead time, whose adult owner has not ordered since, has not been nudged since that touch nor inside the group window, opted into Marketing and can be reached (a primary verified address not suppressed for Marketing). Names the lines, never a price; the link opens /checkout. Returns how many it queued. Queues nothing while security.feature_flags comms.basket_nudge is off. Service role only.';
-- #endregion

-- #region 13. Invitation mail: the stop and the wrong-recipient report (PJ-17, Decision #753)
-- Mail a person on Projective causes to be sent to an address no account holds (a project or stage
-- invitation; a buyer's seat link) goes out on the owner's ruling only because every message says why
-- it came and carries two signed links: Stop these emails, and Not meant for you. Either one puts the
-- address on comms.invite_mail_opt_outs (by hash), and from then on no invitation mail reaches it,
-- from anybody. The owning queue's service-role door resolves its own row to the address and calls
-- the writer below; the web service verifies each link's signature before any door is called, so a
-- forged link reaches no row at all.

-- The address as the list keeps it: sha256 of the trimmed, lowercased address, in hex. The same digest
-- scheduling.fn_guest_hash takes of a guest's (already lowercased) address, so the two lists agree.
CREATE OR REPLACE FUNCTION comms.fn_invite_mail_hash(p_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.encode(
        pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.lower(pg_catalog.btrim(p_email)), 'UTF8')),
        'hex'
    );
$$;

COMMENT ON FUNCTION comms.fn_invite_mail_hash(text) IS
    'sha256 (hex) of the trimmed, lowercased address: how comms.invite_mail_opt_outs keeps an address without keeping it (PJ-17, Decision #753). Equal to scheduling.fn_guest_hash of a lowercased guest address.';

-- Whether invitation mail may not go to this address: a suppression that blocks transactional mail (a
-- hard bounce; an unsubscribe is Marketing only and never does), an invitation-mail opt-out, or a
-- calendar guest's "no more invitations, from anybody" (scheduling.guest_mail_opt_outs, #391). Asked
-- when an invitation mail is queued and again when it is claimed for sending. A definer, so a queue's
-- door needs nothing of either list but this boolean.
CREATE OR REPLACE FUNCTION comms.fn_invite_mail_blocked(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT comms.fn_is_suppressed('email'::comms.notification_channel, p_email, 'work'::comms.notification_category)
        OR EXISTS (SELECT 1 FROM comms.invite_mail_opt_outs o WHERE o.email_hash = comms.fn_invite_mail_hash(p_email))
        OR EXISTS (SELECT 1 FROM scheduling.guest_mail_opt_outs g WHERE g.email_hash = comms.fn_invite_mail_hash(p_email));
$$;

COMMENT ON FUNCTION comms.fn_invite_mail_blocked(text) IS
    'TRUE when invitation mail (an email a person caused to be sent to an address no account holds) may not go to this address: suppressed for transactional email (comms.fn_is_suppressed), opted out of invitation mail (comms.invite_mail_opt_outs) or of calendar guest mail (scheduling.guest_mail_opt_outs). Read at queue and at claim (PJ-17, Decision #753). Definer doors only.';

-- The list's one writer, by the address's hash (comms.fn_invite_mail_hash): for a queue that keeps only
-- the hash once its mail has gone (MK-61's seat-link mail, projects.cohort_seat_mail; Decision #752).
-- Idempotent per (kind, mail, reason); answers whether this press was the first.
CREATE OR REPLACE FUNCTION comms.fn_record_invite_mail_opt_out_hash(
    p_email_hash text,
    p_reason     text,
    p_kind       text,
    p_mail_id    uuid
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
BEGIN
    IF COALESCE(p_email_hash, '') !~ '^[0-9a-f]{64}$' OR p_mail_id IS NULL THEN
        RAISE EXCEPTION 'An opt-out needs the address''s hash and the mail it came from.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO comms.invite_mail_opt_outs (email_hash, reason, mail_kind, mail_id)
    VALUES (p_email_hash, p_reason, p_kind, p_mail_id)
    ON CONFLICT (mail_kind, mail_id, reason) DO NOTHING
    RETURNING id INTO v_id;
    RETURN v_id IS NOT NULL;
END;
$$;

COMMENT ON FUNCTION comms.fn_record_invite_mail_opt_out_hash(text, text, text, uuid) IS
    'Puts an address on the invitation-mail opt-out list by its hash (comms.fn_invite_mail_hash), for a queue that keeps only the hash once its mail has gone (MK-61''s seat-link mail; Decisions #752, #753). The list''s one writer; idempotent per (kind, mail, reason); TRUE only for the first press of that link. Definer doors only.';

-- Records one press of a mailed link: the address (hashed here, never stored) against the queue row
-- that carried the link. Idempotent per (kind, mail, reason); answers whether this press was the first.
CREATE OR REPLACE FUNCTION comms.fn_record_invite_mail_opt_out(
    p_email   text,
    p_reason  text,
    p_kind    text,
    p_mail_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF COALESCE(pg_catalog.btrim(p_email), '') = '' OR p_mail_id IS NULL THEN
        RAISE EXCEPTION 'An opt-out needs the address and the mail it came from.' USING ERRCODE = '22023';
    END IF;
    RETURN comms.fn_record_invite_mail_opt_out_hash(comms.fn_invite_mail_hash(p_email), p_reason, p_kind, p_mail_id);
END;
$$;

COMMENT ON FUNCTION comms.fn_record_invite_mail_opt_out(text, text, text, uuid) IS
    'Puts an address on the invitation-mail opt-out list (by hash) for one press of a mailed link: reason stop or wrong_recipient, from the queue row (mail_kind, mail_id) that carried it. Idempotent; TRUE only for the first press of that link. Called by a queue''s own service-role door after the web service verified the link (PJ-17, Decision #753). Definer doors only.';
-- #endregion
