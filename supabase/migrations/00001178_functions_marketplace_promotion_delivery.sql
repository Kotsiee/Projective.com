-- ============================================================================
-- 00001178 functions marketplace — serving and measuring promoted placements (Decision #770)
--
-- The seller's doors are 00001176; the money is 00001280. Here:
--   * what the server reads to fill a slot: `promotion_board` (every flight that could show, and the dials)
--     and `promotion_viewer_state` (what one person must not be shown);
--   * what it writes back: `record_promotion_events` and `record_promotion_slots`;
--   * `fn_attributed_click`, which checkout stamps on an order line;
--   * the jobs: the hourly click-rate scan, the daily rollup and the weekly price;
--   * the operator's report.
-- Everything but the report is service role only: the choice is made and the token signed on the server
-- (`packages/backend/services/promotions/`), so a browser can neither read who is competing nor record a
-- view it was not shown. Probe: `supabase/probes/promotion_delivery.sql`.
-- ============================================================================

-- #region What fills a slot
-- Every live flight, with the dials that decide between them, in one read the server caches for seconds.
--   `need`    how far behind even delivery the flight is, 0.25 to 4: its share of the rotation rises with
--             it. A flight aims to finish within promo_target_days.
--   `turn`    0 in the ordinary rotation; 1 past promo_share_cap of its niche's clicks this week; 2 a
--             sale_share flight. A higher turn takes only a slot no lower one wants.
--   `held`    at its daily ceiling (promo_pace_ceiling x an even day, at least one click).
-- Left out: a seller below promo_quality_floor, a listing no longer published, and a paid flight whose pot
-- a recovery has shrunk.
CREATE OR REPLACE FUNCTION marketplace.promotion_board()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_target numeric := GREATEST(marketplace.fn_promotion_dial('promo_target_days', 7), 1);
    v_floor numeric := marketplace.fn_promotion_dial('promo_quality_floor', 0.40);
    v_share numeric := marketplace.fn_promotion_dial('promo_share_cap', 0.15);
    v_ceiling numeric := marketplace.fn_promotion_dial('promo_pace_ceiling', 1.5);
    v_today timestamp with time zone := pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC');
    v_flights jsonb;
BEGIN
    WITH live AS (
        SELECT pp.*, l.owner_team_id, l.owner_user_id,
               marketplace.fn_promotion_reliability(l.owner_team_id, l.owner_user_id) AS reliability,
               EXTRACT(EPOCH FROM pg_catalog.now() - pp.starts_at) / 86400 AS days
          FROM marketplace.promoted_placements pp
          JOIN catalogue.listings l
            ON l.kind::text = pp.entity_type AND COALESCE(l.service_blueprint_id, l.product_id) = pp.entity_id
          LEFT JOIN finance.wallet_pots pot ON pot.id = pp.pot_id
         WHERE marketplace.fn_promotion_state(pp) = 'live' AND l.status::text = 'published'
           AND (pp.pot_id IS NULL OR pot.balance_cents >= pp.budget_cents - pp.spend_cents)
    ), clicks AS (
        SELECT e.placement_id,
               COALESCE(pg_catalog.sum(e.counted), 0) AS week,
               COALESCE(pg_catalog.sum(e.counted) FILTER (WHERE e.occurred_at >= v_today), 0) AS today
          FROM marketplace.promotion_events e
         WHERE e.kind = 'click' AND e.counted > 0 AND e.reversed_at IS NULL
           AND e.occurred_at > pg_catalog.now() - interval '7 days'
         GROUP BY e.placement_id
    ), niches AS (
        SELECT pp.niche, pg_catalog.sum(c.week) AS week
          FROM clicks c JOIN marketplace.promoted_placements pp ON pp.id = c.placement_id
         GROUP BY pp.niche
    )
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', f.id,
               'entity_type', f.entity_type,
               'entity_id', f.entity_id,
               'surface', f.surface,
               'niche', f.niche,
               'owner', CASE WHEN f.owner_team_id IS NULL THEN 'user:' || f.owner_user_id ELSE 'team:' || f.owner_team_id END,
               'reliability', f.reliability,
               'need', CASE WHEN f.clicks_quota IS NULL THEN 1 ELSE pg_catalog.round(LEAST(4, GREATEST(0.25,
                   (f.clicks_quota - f.clicks_delivered) / (GREATEST(1 - f.days / v_target, 0.02) * f.clicks_quota))), 4) END,
               'turn', CASE WHEN f.allocation = 'sale_share' THEN 2
                            WHEN COALESCE(c.week, 0) > v_share * COALESCE(n.week, 0) + 1 THEN 1 ELSE 0 END,
               'held', f.clicks_quota IS NOT NULL
                   AND COALESCE(c.today, 0) >= GREATEST(pg_catalog.ceil(f.clicks_quota / v_target * v_ceiling), 1)
           ) ORDER BY f.starts_at, f.id), '[]'::jsonb)
      INTO v_flights
      FROM live f
      LEFT JOIN clicks c ON c.placement_id = f.id
      LEFT JOIN niches n ON n.niche = f.niche
     WHERE f.reliability >= v_floor;

    RETURN pg_catalog.jsonb_build_object(
        'dials', pg_catalog.jsonb_build_object(
            'slots_per_rail', marketplace.fn_promotion_dial('promo_slots_per_rail', 1)::integer,
            'match_min', marketplace.fn_promotion_dial('promo_t1_min_similarity', 0.34),
            'related_min', marketplace.fn_promotion_dial('promo_t2_min_similarity', 0.30),
            'related_relative', marketplace.fn_promotion_dial('promo_t2_relative', 0.80),
            'personal', marketplace.fn_promotion_switch('promo_personal_enabled'),
            'personal_top_share', marketplace.fn_promotion_dial('promo_personal_top_share', 0.10)),
        'flights', v_flights);
END;
$$;

COMMENT ON FUNCTION marketplace.promotion_board() IS
'Every promoted flight that may show now, and the dials that choose between them (Decision #770). Service
role only: the server caches it for seconds and never sends it to a browser.';

-- What one signed-in person must not be shown as promoted: a flight at promo_cap_day views in 24 hours or
-- promo_cap_week in 7 days, a listing they clicked, hid, or bought within promo_mute_purchase_days, and
-- anything they or their teams sell. `restricted` (13 to 17, the Children's Code) is everything.
-- `personal` is whether their Explore Home slots may follow what they have looked at.
CREATE OR REPLACE FUNCTION marketplace.promotion_viewer_state(p_viewer uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_viewer IS NULL OR org.fn_is_minor(p_viewer) THEN
        RETURN pg_catalog.jsonb_build_object('restricted', p_viewer IS NOT NULL, 'personal', false,
            'capped', '[]'::jsonb, 'muted', '[]'::jsonb, 'owners', '[]'::jsonb);
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'restricted', false,
        'personal', COALESCE((SELECT p.personalised_promotions FROM org.user_preferences p WHERE p.user_id = p_viewer), true),
        'capped', COALESCE((
            SELECT pg_catalog.jsonb_agg(v.placement_id)
              FROM (SELECT e.placement_id FROM marketplace.promotion_events e
                     WHERE e.viewer_user_id = p_viewer AND e.kind = 'view'
                       AND e.occurred_at > pg_catalog.now() - interval '7 days'
                     GROUP BY e.placement_id
                    HAVING pg_catalog.count(*) >= marketplace.fn_promotion_dial('promo_cap_week', 5)
                        OR pg_catalog.count(*) FILTER (WHERE e.occurred_at > pg_catalog.now() - interval '1 day')
                           >= marketplace.fn_promotion_dial('promo_cap_day', 2)) v), '[]'::jsonb),
        'muted', COALESCE((
            SELECT pg_catalog.jsonb_agg(DISTINCT m.entity_id)
              FROM (SELECT x.entity_id FROM marketplace.promotion_mutes x
                     WHERE x.viewer_user_id = p_viewer AND x.muted_until > pg_catalog.now()
                    UNION ALL
                    -- What they bought: each line of an order they own, and each service they engaged.
                    SELECT ol.item_id FROM finance.orders o JOIN finance.order_lines ol ON ol.order_id = o.id
                     WHERE o.owner_id = p_viewer AND o.owner_type IN ('user', 'freelancer')
                       AND o.placed_at > pg_catalog.now() - b.bought
                    UNION ALL
                    SELECT pr.source_blueprint_id FROM projects.projects pr
                     WHERE COALESCE(pr.client_user_id, pr.owner_user_id) = p_viewer
                       AND pr.source_blueprint_id IS NOT NULL AND pr.created_at > pg_catalog.now() - b.bought) m),
            '[]'::jsonb),
        'owners', (
            SELECT pg_catalog.jsonb_agg(o.owner)
              FROM (SELECT 'user:' || p_viewer AS owner
                    UNION
                    SELECT 'team:' || tm.team_id FROM org.team_members tm
                     WHERE tm.user_id = p_viewer AND tm.status = 'active') o))
      FROM (SELECT pg_catalog.make_interval(days => marketplace.fn_promotion_dial('promo_mute_purchase_days', 30)::integer) AS bought) b;
END;
$$;

COMMENT ON FUNCTION marketplace.promotion_viewer_state(uuid) IS
'What one viewer must not be shown as promoted: their capped flights, muted and bought listings, and their
own and their teams'' listings; everything, for a 13-17 account (Decision #770). Service role only.';
-- #endregion

-- #region What came of it
-- Write a batch of 1 to 20 shown, clicked or hidden cards for one visitor. The server has verified each
-- card's signed token and passes its claims; `p_viewer` is the verified person, NULL for a guest. One
-- token gives a visitor one view and one click. A click counts towards the flight, and is charged to a
-- paid one, only when the flight is live and the visitor is a signed-in adult, is not the seller or on the
-- seller's team, and has no counted click on this flight in promo_mute_click_days; a click on a related
-- search counts promo_t2_price_factor. Any other click is kept with the reason. A signed-in click or hide
-- mutes the listing. Nothing about a 13-17 account is written. The flight's row is locked for a click, so
-- two last clicks can never both fit. Returns `{stored, counted, muted}`.
CREATE OR REPLACE FUNCTION marketplace.record_promotion_events(p_viewer uuid, p_session text, p_events jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e record;
    v_flight marketplace.promoted_placements;
    v_repeat interval := pg_catalog.make_interval(days => marketplace.fn_promotion_dial('promo_mute_click_days', 7)::integer);
    v_hide interval := pg_catalog.make_interval(days => marketplace.fn_promotion_dial('promo_mute_hide_days', 90)::integer);
    v_own boolean;
    v_state text;
    v_reason text;
    v_counted numeric;
    v_charge bigint;
    v_id uuid;
    v_stored integer := 0;
    v_total numeric := 0;
    v_muted integer := 0;
BEGIN
    IF p_events IS NULL OR pg_catalog.jsonb_typeof(p_events) <> 'array'
       OR pg_catalog.jsonb_array_length(p_events) NOT BETWEEN 1 AND 20
       OR (p_viewer IS NULL AND p_session IS NULL) THEN
        RAISE EXCEPTION 'marketplace.record_promotion_events: 1 to 20 events from a known visitor' USING ERRCODE = '22023';
    END IF;
    IF p_viewer IS NOT NULL AND org.fn_is_minor(p_viewer) THEN
        RETURN pg_catalog.jsonb_build_object('stored', 0, 'counted', 0, 'muted', 0);
    END IF;

    -- One placement order for every caller, so two batches never lock two flights the other way round.
    FOR e IN
        SELECT x.* FROM pg_catalog.jsonb_array_elements(p_events) r
         CROSS JOIN LATERAL pg_catalog.jsonb_to_record(r.value) AS x(
               placement_id uuid, kind text, tier text, surface text, niche text, similarity numeric,
               "position" smallint, nonce text)
         ORDER BY x.placement_id, CASE x.kind WHEN 'view' THEN 0 WHEN 'click' THEN 1 ELSE 2 END
    LOOP
        IF e.kind = 'click' THEN
            SELECT * INTO v_flight FROM marketplace.promoted_placements WHERE id = e.placement_id FOR UPDATE;
        ELSE
            SELECT * INTO v_flight FROM marketplace.promoted_placements WHERE id = e.placement_id;
        END IF;
        CONTINUE WHEN NOT FOUND;
        v_own := p_viewer IS NOT NULL AND EXISTS (
            SELECT 1 FROM catalogue.listings l
             WHERE l.kind::text = v_flight.entity_type
               AND COALESCE(l.service_blueprint_id, l.product_id) = v_flight.entity_id
               AND (l.owner_user_id = p_viewer
                    OR EXISTS (SELECT 1 FROM org.team_members tm
                                WHERE tm.team_id = l.owner_team_id AND tm.user_id = p_viewer AND tm.status = 'active')));
        CONTINUE WHEN v_own AND e.kind <> 'click';

        v_reason := NULL;
        v_counted := 0;
        v_charge := 0;
        IF e.kind = 'click' THEN
            v_state := marketplace.fn_promotion_state(v_flight);
            v_reason := CASE
                WHEN v_own THEN 'own'
                WHEN v_state = 'paused' THEN 'paused'
                WHEN v_state <> 'live' THEN 'ended'
                WHEN p_viewer IS NULL THEN 'guest'
                WHEN EXISTS (SELECT 1 FROM marketplace.promotion_events c
                              WHERE c.placement_id = v_flight.id AND c.viewer_user_id = p_viewer AND c.kind = 'click'
                                AND c.counted > 0 AND c.occurred_at > pg_catalog.now() - v_repeat) THEN 'repeat'
            END;
            IF v_reason IS NULL THEN
                v_counted := CASE WHEN e.tier = 'related'
                    THEN LEAST(1, GREATEST(0.01, marketplace.fn_promotion_dial('promo_t2_price_factor', 0.50))) ELSE 1 END;
                -- The last click of a paid flight never costs more than the budget has left.
                v_charge := COALESCE(LEAST(pg_catalog.floor(v_flight.price_per_click_cents * v_counted)::bigint,
                    v_flight.budget_cents - (SELECT COALESCE(pg_catalog.sum(c.charge_cents), 0)
                                               FROM marketplace.promotion_events c
                                              WHERE c.placement_id = v_flight.id AND c.reversed_at IS NULL)), 0);
            END IF;
        END IF;

        v_id := NULL;
        INSERT INTO marketplace.promotion_events
            (placement_id, kind, viewer_user_id, session_id, tier, surface, niche, similarity, position, nonce,
             counted, uncounted_reason, charge_cents)
        VALUES
            (v_flight.id, e.kind, p_viewer, p_session, e.tier, e.surface, e.niche, e.similarity,
             COALESCE(e.position, 0), e.nonce, v_counted, v_reason, GREATEST(v_charge, 0))
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_id;
        CONTINUE WHEN v_id IS NULL;
        v_stored := v_stored + 1;

        IF v_counted > 0 THEN
            v_total := v_total + v_counted;
            UPDATE marketplace.promoted_placements pp
               SET clicks_delivered = pp.clicks_delivered + v_counted,
                   delivered_at = CASE WHEN pp.clicks_delivered + v_counted >= pp.clicks_quota THEN pg_catalog.now() END,
                   updated_at = pg_catalog.now()
             WHERE pp.id = v_flight.id
            RETURNING * INTO v_flight;
        END IF;

        IF p_viewer IS NOT NULL AND NOT v_own AND e.kind IN ('click', 'hide') THEN
            INSERT INTO marketplace.promotion_mutes (viewer_user_id, entity_type, entity_id, reason, muted_until)
            VALUES (p_viewer, v_flight.entity_type, v_flight.entity_id, e.kind,
                    pg_catalog.now() + CASE e.kind WHEN 'click' THEN v_repeat ELSE v_hide END)
            ON CONFLICT (viewer_user_id, entity_type, entity_id) DO UPDATE
               SET reason = EXCLUDED.reason, muted_until = EXCLUDED.muted_until, created_at = pg_catalog.now()
             WHERE promotion_mutes.muted_until < EXCLUDED.muted_until;
            v_muted := v_muted + 1;
        END IF;
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('stored', v_stored, 'counted', v_total, 'muted', v_muted);
END;
$$;

COMMENT ON FUNCTION marketplace.record_promotion_events(uuid, text, jsonb) IS
'The one writer of marketplace.promotion_events (Decision #770): shown, clicked and hidden promoted cards,
from the claims of their signed tokens. Decides whether a click counts, meters and charges the flight, and
mutes the listing. Service role only. Refuses a malformed batch whole (22023).';

-- Add a batch of slot outcomes to today's totals: `[{surface, niche, outcome, slots}]`, up to 200 rows.
CREATE OR REPLACE FUNCTION marketplace.record_promotion_slots(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rows integer;
BEGIN
    IF p_rows IS NULL OR pg_catalog.jsonb_typeof(p_rows) <> 'array'
       OR pg_catalog.jsonb_array_length(p_rows) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'marketplace.record_promotion_slots: 1 to 200 rows' USING ERRCODE = '22023';
    END IF;
    INSERT INTO marketplace.promotion_slots AS s (day, surface, niche, outcome, slots)
    SELECT (pg_catalog.now() AT TIME ZONE 'UTC')::date, x.surface, x.niche, x.outcome, pg_catalog.sum(x.slots)
      FROM pg_catalog.jsonb_array_elements(p_rows) r
     CROSS JOIN LATERAL pg_catalog.jsonb_to_record(r.value) AS x(surface text, niche text, outcome text, slots bigint)
     GROUP BY x.surface, x.niche, x.outcome
     ORDER BY x.surface, x.niche, x.outcome
    ON CONFLICT (day, surface, niche, outcome) DO UPDATE SET slots = s.slots + EXCLUDED.slots;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows;
END;
$$;

COMMENT ON FUNCTION marketplace.record_promotion_slots(jsonb) IS
'Add how a batch of promoted slots was used to today''s counts (Decision #770). Service role only.';

-- The promoted click an order line came from: the buyer's latest click on this item within
-- promo_attribution_days. The seller's own clicks and clicks the fraud scan credited never qualify.
CREATE OR REPLACE FUNCTION marketplace.fn_attributed_click(p_buyer uuid, p_entity_type text, p_entity_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT e.id
      FROM marketplace.promotion_events e
      JOIN marketplace.promoted_placements pp ON pp.id = e.placement_id
     WHERE e.viewer_user_id = p_buyer AND e.kind = 'click' AND e.reversed_at IS NULL
       AND e.uncounted_reason IS DISTINCT FROM 'own'
       AND pp.entity_type = p_entity_type AND pp.entity_id = p_entity_id
       AND e.occurred_at > pg_catalog.now()
           - pg_catalog.make_interval(days => marketplace.fn_promotion_dial('promo_attribution_days', 30)::integer)
     ORDER BY e.occurred_at DESC, e.id LIMIT 1;
$$;

COMMENT ON FUNCTION marketplace.fn_attributed_click(uuid, text, uuid) IS
'The promoted click a purchase came from, or NULL (Decision #770). Internal to finance.place_wallet_order.';

-- Whether a listing page view came from a promoted card: the same person clicked one on that listing within
-- half an hour either side (the click and the page beacon can land in either order).
CREATE OR REPLACE FUNCTION marketplace.fn_is_promoted_view(
    p_viewer uuid, p_event text, p_entity_id uuid, p_at timestamp with time zone
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_event = 'view' AND EXISTS (
        SELECT 1 FROM marketplace.promotion_events e
          JOIN marketplace.promoted_placements pp ON pp.id = e.placement_id
         WHERE e.viewer_user_id = p_viewer AND e.kind = 'click' AND pp.entity_id = p_entity_id
           AND e.occurred_at BETWEEN p_at - interval '30 minutes' AND p_at + interval '30 minutes');
$$;

COMMENT ON FUNCTION marketplace.fn_is_promoted_view(uuid, text, uuid, timestamp with time zone) IS
'Whether a page view came from a promoted card, so search.fn_nearest_for_viewer can leave it out of what it
ranks organic results by (Decision #770). Internal.';

-- What a product sale pays because of that click: promo_sale_share_bp when it counted on a `sale_share`
-- flight, else NULL and the sale pays its ordinary commission. A plan or earned flight never raises it.
CREATE OR REPLACE FUNCTION marketplace.fn_sale_share_bp(p_click uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT marketplace.fn_promotion_dial('promo_sale_share_bp', 2000)::integer
      FROM marketplace.promotion_events e
      JOIN marketplace.promoted_placements pp ON pp.id = e.placement_id
     WHERE e.id = p_click AND e.counted > 0 AND pp.allocation = 'sale_share';
$$;

COMMENT ON FUNCTION marketplace.fn_sale_share_bp(uuid) IS
'The commission a product sale pays for the pay-when-it-sells click it came from, or NULL (Decision #770).
Internal to finance.place_wallet_order.';
-- #endregion

-- #region The jobs
-- Hourly: clear the console flag of a listing with nothing running, then an abnormal click rate, and a
-- paid flight whose pot was raided. A flight whose signed-in viewers
-- clicked at least promo_ctr_min_clicks times in the fraud-hold window, on more than promo_ctr_limit of
-- its views, has its uncharged clicks in that window credited (they no longer count or cost anything) and
-- pauses for promo_review_hours, then resumes by itself with the paused time added back. Guest clicks are
-- left out of the rate, because nobody pays for them and anyone could use them to pause a rival.
-- Returns `{paused, resumed, credited}`.
CREATE OR REPLACE FUNCTION marketplace.fn_scan_promotions()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_hold interval := pg_catalog.make_interval(hours => marketplace.fn_promotion_dial('promo_fraud_hold_hours', 48)::integer);
    v_review interval := pg_catalog.make_interval(hours => marketplace.fn_promotion_dial('promo_review_hours', 24)::integer);
    f record;
    v_back numeric;
    v_clicks integer;
    v_paused integer := 0;
    v_resumed integer := 0;
    v_credited integer := 0;
BEGIN
    UPDATE catalogue.listings l SET promoted = false
     WHERE l.promoted AND NOT EXISTS (
           SELECT 1 FROM marketplace.promoted_placements pp
            WHERE pp.entity_type = l.kind::text AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id)
              AND marketplace.fn_promotion_state(pp) IN ('live', 'paused'));

    UPDATE marketplace.promoted_placements pp
       SET ends_at = pp.ends_at + (pg_catalog.now() - pp.paused_at), paused_at = NULL, paused_reason = NULL,
           updated_at = pg_catalog.now()
     WHERE marketplace.fn_promotion_state(pp) = 'paused' AND pp.paused_reason = 'click_rate'
       AND pp.paused_at <= pg_catalog.now() - v_review;
    GET DIAGNOSTICS v_resumed = ROW_COUNT;

    FOR f IN
        SELECT pp.id
          FROM marketplace.promoted_placements pp
          JOIN marketplace.promotion_events e ON e.placement_id = pp.id
         WHERE pp.settled_at IS NULL AND pp.paused_at IS NULL AND pp.clicks_delivered > 0
           AND e.occurred_at > pg_catalog.now() - v_hold AND e.viewer_user_id IS NOT NULL AND e.reversed_at IS NULL
         GROUP BY pp.id
        HAVING pg_catalog.count(*) FILTER (WHERE e.kind = 'click')
                   >= marketplace.fn_promotion_dial('promo_ctr_min_clicks', 8)
           AND pg_catalog.count(*) FILTER (WHERE e.kind = 'click')
                   > marketplace.fn_promotion_dial('promo_ctr_limit', 0.25) * pg_catalog.count(*) FILTER (WHERE e.kind = 'view')
         ORDER BY pp.id
    LOOP
        PERFORM 1 FROM marketplace.promoted_placements pp WHERE pp.id = f.id FOR UPDATE;
        WITH credited AS (
            UPDATE marketplace.promotion_events e SET reversed_at = pg_catalog.now()
             WHERE e.placement_id = f.id AND e.kind = 'click' AND e.charge_id IS NULL AND e.reversed_at IS NULL
               AND e.occurred_at > pg_catalog.now() - v_hold
            RETURNING e.counted
        )
        SELECT COALESCE(pg_catalog.sum(c.counted), 0), pg_catalog.count(*) INTO v_back, v_clicks FROM credited c;
        v_credited := v_credited + v_clicks;
        UPDATE marketplace.promoted_placements pp
           SET clicks_delivered = GREATEST(pp.clicks_delivered - v_back, 0),
               delivered_at = NULL,
               paused_at = CASE WHEN pp.cancelled_at IS NULL THEN pg_catalog.now() END,
               paused_reason = CASE WHEN pp.cancelled_at IS NULL THEN 'click_rate' END,
               updated_at = pg_catalog.now()
         WHERE pp.id = f.id;
        v_paused := v_paused + 1;
    END LOOP;

    UPDATE marketplace.promoted_placements pp
       SET paused_at = pg_catalog.now(), paused_reason = 'budget', updated_at = pg_catalog.now()
      FROM finance.wallet_pots pot
     WHERE pot.id = pp.pot_id AND marketplace.fn_promotion_state(pp) = 'live'
       AND pot.balance_cents < pp.budget_cents - pp.spend_cents;
    RETURN pg_catalog.jsonb_build_object('paused', v_paused, 'resumed', v_resumed, 'credited', v_credited);
END;
$$;

COMMENT ON FUNCTION marketplace.fn_scan_promotions() IS
'Hourly (promotions-scan): clear stale console flags, pause a flight with an abnormal click rate and credit its clicks, resume it
after promo_review_hours, and pause a paid flight whose pot a recovery shrank (Decision #770).';

-- Daily: stop the flights of listings that are no longer published, rebuild the last days of
-- marketplace.promotion_daily, and sweep view rows past promo_view_retention_days and mutes that ran out.
-- The rollup covers four days, longer than the fraud hold can still change one; a click's orders are
-- counted for as long as they can arrive. Returns `{stopped, days, swept}`.
CREATE OR REPLACE FUNCTION marketplace.fn_roll_up_promotions()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_today date := (pg_catalog.now() AT TIME ZONE 'UTC')::date;
    v_orders date := v_today - 1 - marketplace.fn_promotion_dial('promo_attribution_days', 30)::integer;
    v_stopped integer;
    v_days integer;
    v_swept integer;
BEGIN
    UPDATE marketplace.promoted_placements pp
       SET cancelled_at = pg_catalog.now(), updated_at = pg_catalog.now()
     WHERE marketplace.fn_promotion_state(pp) IN ('queued', 'live', 'paused')
       AND NOT EXISTS (SELECT 1 FROM catalogue.listings l
                        WHERE l.kind::text = pp.entity_type AND l.status::text = 'published'
                          AND COALESCE(l.service_blueprint_id, l.product_id) = pp.entity_id);
    GET DIAGNOSTICS v_stopped = ROW_COUNT;

    INSERT INTO marketplace.promotion_daily AS d
        (placement_id, day, tier, views, viewers, clicks, counted_clicks, hides, charge_cents)
    SELECT e.placement_id, (e.occurred_at AT TIME ZONE 'UTC')::date, e.tier,
           pg_catalog.count(*) FILTER (WHERE e.kind = 'view'),
           pg_catalog.count(DISTINCT COALESCE(e.viewer_user_id::text, e.session_id)) FILTER (WHERE e.kind = 'view'),
           pg_catalog.count(*) FILTER (WHERE e.kind = 'click'),
           COALESCE(pg_catalog.sum(e.counted) FILTER (WHERE e.reversed_at IS NULL), 0),
           pg_catalog.count(*) FILTER (WHERE e.kind = 'hide'),
           COALESCE(pg_catalog.sum(e.charge_cents) FILTER (WHERE e.reversed_at IS NULL), 0)
      FROM marketplace.promotion_events e
     WHERE e.occurred_at >= (v_today - 3)::timestamp AT TIME ZONE 'UTC'
     GROUP BY 1, 2, 3
    ON CONFLICT (placement_id, day, tier) DO UPDATE
       SET views = EXCLUDED.views, viewers = EXCLUDED.viewers, clicks = EXCLUDED.clicks,
           counted_clicks = EXCLUDED.counted_clicks, hides = EXCLUDED.hides, charge_cents = EXCLUDED.charge_cents;
    GET DIAGNOSTICS v_days = ROW_COUNT;
    UPDATE marketplace.promotion_daily d SET orders = x.orders
      FROM (SELECT e.placement_id, (e.occurred_at AT TIME ZONE 'UTC')::date AS day, e.tier,
                   pg_catalog.count(*) FILTER (WHERE ol.status = 'confirmed') AS orders
              FROM marketplace.promotion_events e
              JOIN finance.order_lines ol ON ol.promotion_click_id = e.id
             WHERE e.kind = 'click' AND e.occurred_at >= v_orders::timestamp AT TIME ZONE 'UTC'
             GROUP BY 1, 2, 3) x
     WHERE d.placement_id = x.placement_id AND d.day = x.day AND d.tier = x.tier AND d.orders <> x.orders;

    DELETE FROM marketplace.promotion_events e
     WHERE e.kind <> 'click' AND e.occurred_at < pg_catalog.now()
           - pg_catalog.make_interval(days => GREATEST(marketplace.fn_promotion_dial('promo_view_retention_days', 90), 8)::integer);
    GET DIAGNOSTICS v_swept = ROW_COUNT;
    DELETE FROM marketplace.promotion_mutes m WHERE m.muted_until < pg_catalog.now();
    RETURN pg_catalog.jsonb_build_object('stopped', v_stopped, 'days', v_days, 'swept', v_swept);
END;
$$;

COMMENT ON FUNCTION marketplace.fn_roll_up_promotions() IS
'Daily (promotions-roll-up): stop flights of unpublished listings, rebuild marketplace.promotion_daily for
the last four days, and sweep old view rows and mutes (Decision #770).';

-- Run daily, does nothing but on a Monday: the posted price of each niche paid flights compete in, for the
-- week starting that day: the lowest
-- price at which the clicks the niche delivers could spend every budget still open, rounded up to a penny
-- and kept between promo_price_min_minor and promo_price_max_minor. A niche nobody is paying for needs no
-- row: it charges the minimum. Flights already running keep their price. Returns the niches priced.
CREATE OR REPLACE FUNCTION marketplace.fn_set_promotion_rates(
    p_day date DEFAULT (pg_catalog.now() AT TIME ZONE 'UTC')::date
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_min bigint := marketplace.fn_promotion_dial('promo_price_min_minor', 15)::bigint;
    v_max bigint := marketplace.fn_promotion_dial('promo_price_max_minor', 60)::bigint;
    v_rows integer;
BEGIN
    IF EXTRACT(isodow FROM p_day) <> 1 THEN
        RETURN 0;
    END IF;
    INSERT INTO marketplace.promotion_rate_cards AS c
        (niche, effective_from, price_cents, demand_cents, weekly_clicks)
    SELECT x.niche, p_day,
           GREATEST(v_min, LEAST(v_max, COALESCE(
               pg_catalog.ceil(x.demand / NULLIF(x.clicks, 0)), CASE WHEN x.demand > 0 THEN v_max ELSE v_min END)))::bigint,
           x.demand, x.clicks
      FROM (
        SELECT pp.niche,
               COALESCE(pg_catalog.sum(pp.budget_cents - pp.price_per_click_cents * pp.clicks_delivered)
                   FILTER (WHERE pp.allocation = 'paid' AND marketplace.fn_promotion_state(pp) IN ('queued', 'live', 'paused')),
                   0)::bigint AS demand,
               (SELECT COALESCE(pg_catalog.sum(e.counted), 0) FROM marketplace.promotion_events e
                  JOIN marketplace.promoted_placements q ON q.id = e.placement_id
                 WHERE q.niche = pp.niche AND e.kind = 'click' AND e.reversed_at IS NULL
                   AND e.occurred_at > pg_catalog.now() - interval '7 days') AS clicks
          FROM marketplace.promoted_placements pp
         GROUP BY pp.niche) x
     WHERE x.demand > 0
        OR EXISTS (SELECT 1 FROM marketplace.promotion_rate_cards r WHERE r.niche = x.niche)
    ON CONFLICT (niche, effective_from) DO UPDATE
       SET price_cents = EXCLUDED.price_cents, demand_cents = EXCLUDED.demand_cents, weekly_clicks = EXCLUDED.weekly_clicks;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows;
END;
$$;

COMMENT ON FUNCTION marketplace.fn_set_promotion_rates(date) IS
'Daily (promotions-rate-card), acting on Mondays only: set each paid niche''s posted price per click from the budgets still open and
the clicks it delivers (Decision #770). Returns the niches priced.';
-- #endregion

-- #region The operator's report
-- How promotions are doing over the last p_days whole days and today (1 to 90): how slots were used, what
-- each relevance tier returned, why clicks did not count, where flights stand, and each niche's traffic.
-- It is what the thresholds are tuned from. security.is_admin() only (42501). Counts only, no people.
CREATE OR REPLACE FUNCTION marketplace.read_promotion_report(p_days integer DEFAULT 28)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_days integer := LEAST(GREATEST(COALESCE(p_days, 28), 1), 90);
    v_from date := (pg_catalog.now() AT TIME ZONE 'UTC')::date - v_days;
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'Only a platform operator can read the promotions report' USING ERRCODE = '42501';
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'as_of', pg_catalog.now(),
        'days', v_days,
        'switches', pg_catalog.jsonb_build_object(
            'paid', marketplace.fn_promotion_switch('promo_paid_enabled'),
            'sale_share', marketplace.fn_promotion_switch('promo_sale_share_enabled'),
            'personal', marketplace.fn_promotion_switch('promo_personal_enabled')),
        'slots', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('outcome', x.outcome, 'slots', x.slots) ORDER BY x.slots DESC, x.outcome)
              FROM (SELECT s.outcome, pg_catalog.sum(s.slots)::bigint AS slots
                      FROM marketplace.promotion_slots s WHERE s.day >= v_from GROUP BY s.outcome) x), '[]'::jsonb),
        'tiers', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'tier', x.tier, 'views', x.views, 'clicks', x.clicks, 'hides', x.hides, 'orders', x.orders,
                       'similarity', x.similarity) ORDER BY x.views DESC, x.tier)
              FROM (SELECT e.tier,
                           pg_catalog.count(*) FILTER (WHERE e.kind = 'view') AS views,
                           pg_catalog.count(*) FILTER (WHERE e.kind = 'click' AND e.uncounted_reason IS DISTINCT FROM 'own') AS clicks,
                           pg_catalog.count(*) FILTER (WHERE e.kind = 'hide') AS hides,
                           pg_catalog.count(*) FILTER (WHERE EXISTS (
                               SELECT 1 FROM finance.order_lines ol
                                WHERE ol.promotion_click_id = e.id AND ol.status = 'confirmed')) AS orders,
                           pg_catalog.round(pg_catalog.avg(e.similarity) FILTER (WHERE e.kind = 'view'), 3) AS similarity
                      FROM marketplace.promotion_events e
                     WHERE e.occurred_at >= v_from::timestamp AT TIME ZONE 'UTC'
                     GROUP BY e.tier) x), '[]'::jsonb),
        'uncounted', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason', x.reason, 'clicks', x.clicks) ORDER BY x.clicks DESC, x.reason)
              FROM (SELECT CASE WHEN e.reversed_at IS NOT NULL THEN 'credited' ELSE e.uncounted_reason END AS reason,
                           pg_catalog.count(*) AS clicks
                      FROM marketplace.promotion_events e
                     WHERE e.kind = 'click' AND (e.uncounted_reason IS NOT NULL OR e.reversed_at IS NOT NULL)
                       AND e.occurred_at >= v_from::timestamp AT TIME ZONE 'UTC'
                     GROUP BY 1) x), '[]'::jsonb),
        'flights', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'allocation', x.allocation, 'state', x.state, 'flights', x.flights, 'delivered', x.delivered)
                       ORDER BY x.allocation, x.state)
              FROM (SELECT pp.allocation, marketplace.fn_promotion_state(pp) AS state, pg_catalog.count(*) AS flights,
                           pg_catalog.sum(pp.clicks_delivered) AS delivered
                      FROM marketplace.promoted_placements pp
                     WHERE pp.ends_at >= v_from::timestamp AT TIME ZONE 'UTC'
                     GROUP BY 1, 2) x), '[]'::jsonb),
        'niches', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'niche', x.niche, 'slots', x.slots, 'filled', x.filled,
                       'live', x.live, 'queued', x.queued, 'price_cents', marketplace.fn_promotion_price(x.niche))
                       ORDER BY x.slots DESC, x.niche)
              FROM (SELECT COALESCE(s.niche, f.niche) AS niche, COALESCE(s.slots, 0) AS slots, COALESCE(s.filled, 0) AS filled,
                           COALESCE(f.live, 0) AS live, COALESCE(f.queued, 0) AS queued
                      FROM (SELECT s.niche, pg_catalog.sum(s.slots)::bigint AS slots,
                                   COALESCE(pg_catalog.sum(s.slots) FILTER (WHERE s.outcome IN ('match', 'related', 'personal')), 0)::bigint AS filled
                              FROM marketplace.promotion_slots s
                             WHERE s.day >= v_from AND s.outcome <> 'suppressed' GROUP BY s.niche) s
                      FULL JOIN (SELECT pp.niche,
                                        pg_catalog.count(*) FILTER (WHERE marketplace.fn_promotion_state(pp) = 'live') AS live,
                                        pg_catalog.count(*) FILTER (WHERE marketplace.fn_promotion_state(pp) = 'queued') AS queued
                                   FROM marketplace.promoted_placements pp
                                  WHERE marketplace.fn_promotion_state(pp) IN ('live', 'queued') GROUP BY pp.niche) f
                        ON f.niche = s.niche
                     ORDER BY 2 DESC, 1 LIMIT 50) x), '[]'::jsonb),
        'charged', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('currency', x.currency, 'amount_cents', x.amount) ORDER BY x.currency)
              FROM (SELECT c.currency, pg_catalog.sum(c.amount_cents)::bigint AS amount FROM finance.promotion_charges c
                     WHERE c.charged_at >= v_from::timestamp AT TIME ZONE 'UTC' GROUP BY c.currency) x), '[]'::jsonb));
END;
$$;

COMMENT ON FUNCTION marketplace.read_promotion_report(integer) IS
'The /admin/promotions report (Decision #770): slot use, results by relevance tier, uncounted clicks,
flights by state, niches and what was charged, over the last p_days. security.is_admin() only (42501).';
-- #endregion
