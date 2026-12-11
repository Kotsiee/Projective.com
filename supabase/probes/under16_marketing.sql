-- =============================================================================================
-- Probe: under 16, no marketing on any channel and no newsletter (Decision #336, ruling I4;
-- IDENTITY MIN1; findings K9 / F8 (ii)).
--
--   1. The router: a 15-year-old with every Marketing switch on gets no channel for
--      marketing.product_update, and fn_notify writes the row with no channel and no delivery of any
--      kind; a Marketing type can never be mandatory (the catalog's CHECK), so nothing outranks the
--      bar. A 17-year-old with
--      the same switches gets in_app and email, as their switches say, and nothing once their
--      Marketing row is gone (Marketing stays opt-in).
--   2. The time-based half: an unread high Marketing event is escalated to the 17-year-old's email
--      and never to the 15-year-old's; the daily digest rolls up the 17-year-old's Marketing event and
--      never the 15-year-old's; a digest that already holds one drops it at the claim (no_items).
--   3. comms.fn_marketing_barred fails closed (an id with no profile is barred) and lifts on the 16th
--      birthday, counted in the person's own zone.
--   4. The newsletter: subscribe_newsletter, as the service role, refuses the 15-year-old's verified
--      address (any case) with PM403 and records nothing; the 17-year-old's address is recorded with
--      its mail due. An address of the 15-year-old's already on the list is suppressed, so it is
--      never mailed nor pushed to the provider.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Fixtures: the first two seeded
-- people with notification preferences and a primary verified address; their dates of birth move
-- inside the transaction, because no seeded person is under 16.
-- Run with `deno task test:probes under16_marketing`.
-- =============================================================================================

BEGIN;

-- #region Helpers and fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

-- kid = 15, teen = 17: the first two people with preferences, a profile and a deliverable address.
CREATE TEMP TABLE probe_people ON COMMIT DROP AS
SELECT pg_catalog.row_number() OVER (ORDER BY p.user_id) AS n, p.user_id, lower(ue.email) AS email
  FROM comms.notification_prefs p
  JOIN org.users_public u ON u.user_id = p.user_id
  JOIN org.user_emails ue ON ue.user_id = p.user_id AND ue.is_primary AND ue.verified_at IS NOT NULL
 WHERE NOT comms.fn_is_suppressed('email', ue.email, 'marketing')
 ORDER BY p.user_id
 LIMIT 2;

CREATE FUNCTION pg_temp.person(p_n int) RETURNS uuid LANGUAGE sql AS $$
    SELECT user_id FROM probe_people WHERE n = p_n;
$$;

DO $$
DECLARE
    v_kid uuid := pg_temp.person(1);
    v_teen uuid := pg_temp.person(2);
BEGIN
    PERFORM pg_temp.ok(v_kid IS NOT NULL AND v_teen IS NOT NULL,
        'fixture: two seeded people with preferences and a primary verified address');

    -- Ages counted in each person's own zone, two months clear of a birthday.
    UPDATE org.users_public
       SET dob = (org.fn_today_in(timezone) - interval '15 years 2 months')::date
     WHERE user_id = v_kid;
    UPDATE org.users_public
       SET dob = (org.fn_today_in(timezone) - interval '17 years 2 months')::date
     WHERE user_id = v_teen;
    PERFORM pg_temp.ok(
        (SELECT org.fn_age_years(dob, timezone) FROM org.users_public WHERE user_id = v_kid) = 15
        AND (SELECT org.fn_age_years(dob, timezone) FROM org.users_public WHERE user_id = v_teen) = 17,
        'fixture: one person is 15 and the other 17');

    -- Every switch on, no quiet hours, no snooze, no digest, every Marketing switch turned on.
    UPDATE comms.notification_prefs
       SET in_app = true, email = true, push = true, sms = true, quiet_hours_enabled = false,
           quiet_hours = NULL, muted_until = NULL, digest_frequency = 'off', timezone = 'UTC',
           escalate_after = interval '15 minutes'
     WHERE user_id IN (v_kid, v_teen);
    DELETE FROM comms.notification_category_prefs WHERE user_id IN (v_kid, v_teen);
    DELETE FROM comms.notification_type_mutes WHERE user_id IN (v_kid, v_teen);
    INSERT INTO comms.notification_category_prefs (user_id, category, in_app, push, email, sms)
    VALUES (v_kid, 'marketing', true, true, true, true),
           (v_teen, 'marketing', true, true, true, true);
END $$;

INSERT INTO comms.notification_types (key, category, urgency, default_channels, mandatory, digestible)
VALUES ('probe.marketing_urgent', 'marketing', 'high', '{in_app}', false, false),
       ('probe.marketing_digest', 'marketing', 'low', '{in_app,email}', false, true);
-- #endregion

-- #region 1. The router — no Marketing channel under 16, whatever the switches say
DO $$
DECLARE
    v_kid uuid := pg_temp.person(1);
    v_teen uuid := pg_temp.person(2);
    v_id uuid;
BEGIN
    PERFORM pg_temp.ok(comms.fn_resolve_channels(v_kid, 'marketing.product_update') = '{}',
        'a 15-year-old with every Marketing switch on gets no channel for marketing.product_update');
    v_id := comms.fn_notify(v_kid, 'marketing.product_update', 'Probe', 'Probe body');
    PERFORM pg_temp.ok(v_id IS NOT NULL
        AND (SELECT channels FROM comms.notifications WHERE id = v_id) = '{}'
        AND NOT EXISTS (SELECT 1 FROM comms.notification_deliveries WHERE notification_id = v_id),
        'fn_notify records the 15-year-old''s Marketing row with no channel and no delivery of any kind');
    BEGIN
        INSERT INTO comms.notification_types (key, category, urgency, default_channels, mandatory)
        VALUES ('probe.marketing_mandatory', 'marketing', 'high', '{in_app,email}', true);
        RAISE EXCEPTION 'PROBE FAIL: a Marketing type was accepted as mandatory';
    EXCEPTION WHEN check_violation THEN
        PERFORM pg_temp.ok(true, 'a Marketing type can never be mandatory, so nothing outranks the bar');
    END;

    PERFORM pg_temp.ok(comms.fn_resolve_channels(v_teen, 'marketing.product_update') = '{in_app,email}',
        'a 17-year-old with the same switches gets in_app and email');
    v_id := comms.fn_notify(v_teen, 'marketing.product_update', 'Probe', 'Probe body');
    PERFORM pg_temp.ok((SELECT channels FROM comms.notifications WHERE id = v_id) = '{in_app,email}'
        AND EXISTS (SELECT 1 FROM comms.notification_deliveries WHERE notification_id = v_id AND channel = 'email'),
        'fn_notify delivers the 17-year-old''s Marketing row as their switches say');

    DELETE FROM comms.notification_category_prefs WHERE user_id = v_teen AND category = 'marketing';
    PERFORM pg_temp.ok(comms.fn_resolve_channels(v_teen, 'marketing.product_update') = '{}',
        'Marketing stays opt-in: with no Marketing row the 17-year-old gets nothing');
    INSERT INTO comms.notification_category_prefs (user_id, category, in_app, push, email, sms)
    VALUES (v_teen, 'marketing', true, true, true, true);
END $$;
-- #endregion

-- #region 2. Escalation and digests — the time-based half never mails Marketing under 16
DO $$
DECLARE
    v_kid uuid := pg_temp.person(1);
    v_teen uuid := pg_temp.person(2);
    v_end timestamptz := date_trunc('hour', now());
    v_urgent uuid[];
    v_digest uuid[];
    v_built uuid;
    d comms.notification_digests%ROWTYPE;
    c record;
BEGIN
    -- Escalation: an unread high event 20 minutes old, never sent by email.
    v_urgent := ARRAY[
        comms.fn_notify(v_kid, 'probe.marketing_urgent', 'Probe', 'Probe body'),
        comms.fn_notify(v_teen, 'probe.marketing_urgent', 'Probe', 'Probe body')
    ];
    PERFORM pg_temp.ok(array_position(v_urgent, NULL) IS NULL, 'fixture: two unread high Marketing events');
    UPDATE comms.notifications SET created_at = now() - interval '20 minutes' WHERE id = ANY (v_urgent);
    PERFORM comms.fn_escalate_unread(100000);
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM comms.notification_deliveries
                                WHERE notification_id = v_urgent[2] AND channel = 'email' AND provider = 'escalation'),
        'escalation: the 17-year-old''s unread Marketing event falls back to email');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.notification_deliveries
                                    WHERE notification_id = v_urgent[1] AND channel = 'email')
        AND (SELECT NOT ('email' = ANY (channels)) FROM comms.notifications WHERE id = v_urgent[1]),
        'escalation: never to the 15-year-old''s email');

    -- Digests: both on a daily digest due this hour.
    UPDATE comms.notification_prefs
       SET digest_frequency = 'daily', digest_hour = EXTRACT(HOUR FROM now() AT TIME ZONE 'UTC')::smallint
     WHERE user_id IN (v_kid, v_teen);
    DELETE FROM comms.notification_digests WHERE user_id IN (v_kid, v_teen);
    v_digest := ARRAY[
        comms.fn_notify(v_kid, 'probe.marketing_digest', 'Probe', 'Probe body'),
        comms.fn_notify(v_teen, 'probe.marketing_digest', 'Probe', 'Probe body')
    ];
    PERFORM pg_temp.ok(array_position(v_digest, NULL) IS NULL, 'fixture: two digestible Marketing events');
    UPDATE comms.notifications SET created_at = v_end - interval '30 minutes' WHERE id = ANY (v_digest);
    PERFORM comms.fn_build_digests('daily');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM comms.notification_digests
                                WHERE user_id = v_teen AND v_digest[2] = ANY (notification_ids)),
        'digest: the 17-year-old''s Marketing event is rolled up');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.notification_digests
                                    WHERE user_id = v_kid AND v_digest[1] = ANY (notification_ids)),
        'digest: the 15-year-old''s Marketing event never is');

    -- The claim decides again: a digest built before (here by hand) loses the Marketing item.
    INSERT INTO security.feature_flags (key, enabled)
    VALUES ('comms.dispatch_webhook', true)
    ON CONFLICT (key) DO UPDATE SET enabled = true;
    INSERT INTO comms.notification_digests (user_id, period, window_start, window_end, status, notification_ids, item_count, summary)
    VALUES (v_kid, 'weekly', v_end - interval '7 days', v_end, 'pending', ARRAY[v_digest[1]], 1, '{"marketing": 1}')
    RETURNING id INTO v_built;
    FOR c IN SELECT * FROM comms.fn_claim_digests(500) LOOP
        IF c.digest_id = v_built THEN
            PERFORM pg_temp.ok(c.status = 'skipped' AND c.reason = 'no_items',
                format('claim: a built digest holding only the 15-year-old''s Marketing item closes no_items (%s, %s)', c.status, c.reason));
        END IF;
    END LOOP;
    SELECT * INTO d FROM comms.notification_digests WHERE id = v_built;
    PERFORM pg_temp.ok(d.status = 'skipped' AND d.skipped_reason = 'no_items',
        'claim: the digest row is closed, never leased for a send');
END $$;
-- #endregion

-- #region 3. The predicate — fails closed, lifts on the 16th birthday
DO $$
DECLARE
    v_kid uuid := pg_temp.person(1);
BEGIN
    PERFORM pg_temp.ok(comms.fn_marketing_barred(gen_random_uuid()),
        'an id with no profile (no date of birth) is barred');
    UPDATE org.users_public
       SET dob = (org.fn_today_in(timezone) - interval '16 years' + interval '1 day')::date
     WHERE user_id = v_kid;
    PERFORM pg_temp.ok(comms.fn_marketing_barred(v_kid), 'the day before the 16th birthday: barred');
    UPDATE org.users_public
       SET dob = (org.fn_today_in(timezone) - interval '16 years')::date
     WHERE user_id = v_kid;
    PERFORM pg_temp.ok(NOT comms.fn_marketing_barred(v_kid)
        AND comms.fn_resolve_channels(v_kid, 'probe.marketing_urgent') = '{in_app}',
        'on the 16th birthday the person''s own switches decide (a high, undigested type)');
    UPDATE org.users_public
       SET dob = (org.fn_today_in(timezone) - interval '15 years 2 months')::date
     WHERE user_id = v_kid;
END $$;
-- #endregion

-- #region 4. The newsletter — an address a person under 16 holds is refused
DO $$
BEGIN
    PERFORM pg_catalog.set_config('probe.kid_email', (SELECT email FROM probe_people WHERE n = 1), true);
    PERFORM pg_catalog.set_config('probe.teen_email', (SELECT email FROM probe_people WHERE n = 2), true);
    DELETE FROM community.newsletter_subscriptions
     WHERE email IN (current_setting('probe.kid_email'), current_setting('probe.teen_email'));
END $$;

-- As the service role, as NewsletterBackendService calls it. The answers are handed back through
-- settings, because the probe's helpers are postgres's and the service role may not run them.
SET LOCAL ROLE service_role;
DO $$
DECLARE
    v_out jsonb;
    v_refused int := 0;
    v_email text;
BEGIN
    FOREACH v_email IN ARRAY ARRAY[current_setting('probe.kid_email'), upper(current_setting('probe.kid_email'))] LOOP
        BEGIN
            v_out := community.subscribe_newsletter(v_email, 'footer', 'general');
        EXCEPTION WHEN SQLSTATE 'PM403' THEN
            v_refused := v_refused + 1;
        END;
    END LOOP;
    PERFORM pg_catalog.set_config('probe.kid_refused', v_refused::text, true);
    v_out := community.subscribe_newsletter(current_setting('probe.teen_email'), 'footer', 'general');
    PERFORM pg_catalog.set_config('probe.teen_answer', v_out::text, true);
END $$;
RESET ROLE;

DO $$
BEGIN
    PERFORM pg_temp.ok(current_setting('probe.kid_refused') = '2',
        'subscribe_newsletter refuses the 15-year-old''s verified address, in any case, with PM403');
    PERFORM pg_temp.ok(current_setting('probe.teen_answer')::jsonb->>'outcome' = 'created'
        AND (current_setting('probe.teen_answer')::jsonb->>'confirmation_due')::boolean,
        'the 17-year-old''s address is recorded with its mail due');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM community.newsletter_subscriptions
                                    WHERE email = current_setting('probe.kid_email')),
        'nothing was recorded for the 15-year-old''s address');
    -- An address on the list from before its holder's account (or before this rule).
    INSERT INTO community.newsletter_subscriptions (email, confirmed_at)
    VALUES (current_setting('probe.kid_email'), now());
    PERFORM pg_temp.ok(community.fn_newsletter_suppressed(current_setting('probe.kid_email'))
        AND NOT community.fn_newsletter_suppressed(current_setting('probe.teen_email')),
        'a listed address the 15-year-old holds is suppressed (never mailed, never pushed to the provider); the 17-year-old''s is not');
END $$;
-- #endregion

ROLLBACK;
