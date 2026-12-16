-- ============================================================================
-- 00001176 functions marketplace — promoted placements (Decisions #454, #764, #770)
--
-- Organic ranking is never for sale. A promotion fills a separately labelled "Promoted" slot placed
-- after ranking; it never moves an organic result and is never shown to a 13–17 account (both enforced
-- by the reader, `packages/backend/services/promotions/`). These doors are the only writers of
-- `marketplace.promoted_placements`, which has no client write policy (00002018).
--
-- One flight, one unit: the qualified click (finance-model.md §16.10). A flight runs until its clicks are
-- delivered or promo_flight_max_days have passed, whatever funds it:
--   * `plan`: a seller whose plan holds the `promoted_placement` flag: promo_included_clicks, one flight
--     every promo_plan_interval_days.
--   * `earned`: what the seller's Standing rung gives each calendar quarter
--     (org.standing_levels.earned_placements, 0/0/1/2/3): promo_included_clicks each. Earned by delivery
--     quality and never sold.
--   * `paid`: clicks at the niche's posted price, from a budget set aside in the seller's wallet
--     (00001280). Off until promo_paid_enabled.
--   * `sale_share`: a product whose seller pays promo_sale_share_bp on a sale a promoted click led to. It
--     takes only the slots no other flight wants. Off until promo_sale_share_enabled.
-- A flight waits in its niche's queue until there is traffic for it. Quality decides who may run and how
-- often they show, never what anyone pays. The seller is the listing's owning subject: its team for a
-- team listing (the team's plan, Standing and wallet), otherwise its person.
--
-- Serving, recording and the jobs are in 00001178. Every number is a `promo_*` row of
-- security.platform_params (00005001). Probes: `supabase/probes/promoted_placements.sql`,
-- `promotion_delivery.sql`, `promotion_billing.sql`.
-- ============================================================================

-- #region Dials and small facts
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_dial(p_key text, p_fallback numeric)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT CASE WHEN pg_catalog.jsonb_typeof(pp.value) = 'number' THEN (pp.value #>> '{}')::numeric END
          FROM security.platform_params pp WHERE pp.key = p_key), p_fallback);
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_dial(text, numeric) IS
'One promo_* number from security.platform_params, or the fallback when it is unset (Decision #770). Internal.';

-- A switch is on only when its row is a JSON true, so a missing row is off.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_switch(p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((SELECT pp.value = 'true'::jsonb FROM security.platform_params pp WHERE pp.key = p_key), false);
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_switch(text) IS
'Whether one promo_*_enabled switch is on (Decision #770). Internal.';

-- `<kind>:<category>`, lower-cased, `other` for a listing with no category. Mirrored by
-- `promotionNicheOf` in @projective/types/catalogue, which a test holds to the same rule.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_niche(p_kind text, p_category text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.lower(p_kind) || ':' || COALESCE(
        NULLIF(pg_catalog.left(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_category, ''))), 120), ''), 'other');
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_niche(text, text) IS
'The niche a listing sells in: its kind and category (Decision #770). Internal.';

-- The seller's Reliability Index, 0 to 1 (org.entity_standing.reliability_efficiency); the empty
-- platform's 0.5 for a seller with no Standing row yet.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_reliability(p_owner_team uuid, p_owner_user uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT s.reliability_efficiency FROM org.entity_standing s
         WHERE s.subject_type = (CASE WHEN p_owner_team IS NULL THEN 'freelancer' ELSE 'team' END)::org.standing_subject
           AND s.subject_id = COALESCE(p_owner_team, p_owner_user)), 0.5);
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_reliability(uuid, uuid) IS
'A seller''s Reliability Index, 0 to 1, or the 0.5 a newcomer starts at (Decision #770). Internal.';

-- The most a flight may run: promo_flight_max_days from the moment it is admitted.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_flight()
RETURNS interval
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.make_interval(days => GREATEST(marketplace.fn_promotion_dial('promo_flight_max_days', 28), 1)::integer);
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_flight() IS
'The longest one flight runs if its clicks are not delivered sooner (Decision #770). Internal.';

-- What a click costs in a niche today: its newest rate card, else the lowest price the dials allow.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_price(p_niche text)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT c.price_cents FROM marketplace.promotion_rate_cards c
          WHERE c.niche = p_niche AND c.effective_from <= (pg_catalog.now() AT TIME ZONE 'UTC')::date
          ORDER BY c.effective_from DESC LIMIT 1),
        marketplace.fn_promotion_dial('promo_price_min_minor', 15)::bigint);
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_price(text) IS
'The posted price of one promoted click in a niche, in pence (Decision #770). Internal.';

-- Where a flight stands. `queued`, `live` and `paused` hold their slot; the other three are over.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_state(p marketplace.promoted_placements)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p.cancelled_at IS NOT NULL THEN 'stopped'
        WHEN p.delivered_at IS NOT NULL THEN 'delivered'
        WHEN p.ends_at <= pg_catalog.now() THEN 'ended'
        WHEN p.admitted_at IS NULL THEN 'queued'
        WHEN p.paused_at IS NOT NULL THEN 'paused'
        ELSE 'live'
    END;
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_state(marketplace.promoted_placements) IS
'A flight''s state: queued, live, paused, then delivered, ended or stopped (Decision #770). Internal.';
-- #endregion

-- #region A seller's flights
-- What one seller subject's Standing gives it this calendar quarter (UTC) and how much of that is spent:
-- every earned flight that started in the quarter counts, a stopped one too, and one still queued; a
-- flight that left the queue without ever running does not. `renews_at` is the next quarter's first
-- instant.
CREATE OR REPLACE FUNCTION marketplace.fn_earned_promotions(
    p_owner_team uuid, p_owner_user uuid,
    OUT per_quarter integer, OUT used integer, OUT renews_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_from timestamp with time zone := pg_catalog.date_trunc('quarter', pg_catalog.now(), 'UTC');
BEGIN
    renews_at := pg_catalog.date_trunc('quarter', v_from + interval '100 days', 'UTC');
    SELECT COALESCE((
        SELECT l.earned_placements FROM org.standing_levels l
         WHERE l.level = finance.fn_subject_standing_level(
                   CASE WHEN p_owner_team IS NULL THEN 'user' ELSE 'team' END,
                   COALESCE(p_owner_team, p_owner_user))), 0)
      INTO per_quarter;
    SELECT pg_catalog.count(*) INTO used
      FROM catalogue.listings l
      JOIN marketplace.promoted_placements pp
        ON pp.entity_type = l.kind::text
       AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id)
     WHERE CASE WHEN p_owner_team IS NOT NULL THEN l.owner_team_id = p_owner_team
                ELSE l.owner_team_id IS NULL AND l.owner_user_id = p_owner_user END
       AND pp.allocation = 'earned' AND pp.starts_at >= v_from
       AND (pp.admitted_at IS NOT NULL OR marketplace.fn_promotion_state(pp) = 'queued');
END;
$$;

COMMENT ON FUNCTION marketplace.fn_earned_promotions(uuid, uuid) IS
'One seller''s Standing-earned promotions this calendar quarter: how many the rung gives, how many were
started, and when the next quarter begins (Decision #764). Internal.';

-- The flights on one seller subject's listings that still hold their slot: queued, live or paused, oldest
-- first. Driven from the seller's listings (indexed by owner) into the ledger's (entity_type, entity_id)
-- index.
CREATE OR REPLACE FUNCTION marketplace.fn_open_listing_promotions(p_owner_team uuid, p_owner_user uuid)
RETURNS TABLE (placement_id uuid, listing_id uuid, allocation text, ends_at timestamp with time zone)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pp.id, l.id, pp.allocation, pp.ends_at
      FROM catalogue.listings l
      JOIN marketplace.promoted_placements pp
        ON pp.entity_type = l.kind::text
       AND pp.entity_id = COALESCE (l.service_blueprint_id, l.product_id)
     WHERE CASE
               WHEN p_owner_team IS NOT NULL THEN l.owner_team_id = p_owner_team
               ELSE l.owner_team_id IS NULL AND l.owner_user_id = p_owner_user
           END
       AND marketplace.fn_promotion_state (pp) IN ('queued', 'live', 'paused')
     ORDER BY pp.queued_at, pp.id;
$$;

COMMENT ON FUNCTION marketplace.fn_open_listing_promotions(uuid, uuid) IS
'The queued, live and paused flights on one seller''s listings: the team''s when p_owner_team is set, else
the person''s own (non-team) listings. Internal.';

-- Which included allocation a seller's next promotion would spend: the plan's flight, else an earned one,
-- else NULL with the reason none is free. One flight of each runs at a time, and the plan gives a new one
-- promo_plan_interval_days after the last one that delivered anything started (`available_at`). Both doors
-- read it, so the control offers what the write allows.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_allocation(
    p_owner_team uuid, p_owner_user uuid,
    OUT allocation text, OUT refusal text, OUT live_id uuid, OUT available_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_entitled boolean := finance.fn_has_entitlement(
        CASE WHEN p_owner_team IS NULL THEN 'user' ELSE 'team' END,
        COALESCE(p_owner_team, p_owner_user), 'promoted_placement'::finance.entitlement_key);
    v_plan_open uuid;
    v_earned_open uuid;
    v_next timestamp with time zone;
    v_earned record;
BEGIN
    SELECT f.placement_id INTO v_plan_open
      FROM marketplace.fn_open_listing_promotions(p_owner_team, p_owner_user) f
     WHERE f.allocation = 'plan' LIMIT 1;
    SELECT f.placement_id INTO v_earned_open
      FROM marketplace.fn_open_listing_promotions(p_owner_team, p_owner_user) f
     WHERE f.allocation = 'earned' LIMIT 1;
    SELECT pg_catalog.max(pp.starts_at)
           + pg_catalog.make_interval(days => marketplace.fn_promotion_dial('promo_plan_interval_days', 7)::integer)
      INTO v_next
      FROM catalogue.listings l
      JOIN marketplace.promoted_placements pp
        ON pp.entity_type = l.kind::text AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id)
     WHERE CASE WHEN p_owner_team IS NOT NULL THEN l.owner_team_id = p_owner_team
                ELSE l.owner_team_id IS NULL AND l.owner_user_id = p_owner_user END
       AND pp.allocation = 'plan' AND pp.clicks_delivered > 0;
    SELECT * INTO v_earned FROM marketplace.fn_earned_promotions(p_owner_team, p_owner_user);

    IF v_entitled AND v_plan_open IS NULL AND (v_next IS NULL OR v_next <= pg_catalog.now()) THEN
        allocation := 'plan';
    ELSIF v_earned.used < v_earned.per_quarter AND v_earned_open IS NULL THEN
        allocation := 'earned';
    ELSIF v_plan_open IS NOT NULL OR v_earned_open IS NOT NULL THEN
        refusal := 'promotion_live';
        live_id := COALESCE(v_plan_open, v_earned_open);
    ELSIF v_entitled THEN
        refusal := 'plan_wait';
        available_at := v_next;
    ELSIF v_earned.per_quarter > 0 THEN
        refusal := 'earned_used';
        available_at := v_earned.renews_at;
    ELSE
        refusal := 'not_entitled';
    END IF;
END;
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_allocation(uuid, uuid) IS
'The included allocation a seller''s next promotion spends (`plan` before `earned`, each one open at a
time), or why none is free: promotion_live (live_id), plan_wait and earned_used (available_at),
not_entitled (Decisions #764, #770). Internal.';

-- When this listing may be promoted again: promo_cooldown_days after its last flight that delivered a
-- click ended. NULL when it may be now.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_cooldown(p_entity_type text, p_entity_id uuid)
RETURNS timestamp with time zone
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE WHEN x.until > pg_catalog.now() THEN x.until END
      FROM (SELECT pg_catalog.max(LEAST(pp.cancelled_at, pp.delivered_at, pp.ends_at))
                   + pg_catalog.make_interval(days => marketplace.fn_promotion_dial('promo_cooldown_days', 7)::integer) AS until
              FROM marketplace.promoted_placements pp
             WHERE pp.entity_type = p_entity_type AND pp.entity_id = p_entity_id AND pp.clicks_delivered > 0
               AND marketplace.fn_promotion_state(pp) IN ('stopped', 'delivered', 'ended')) x;
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_cooldown(text, uuid) IS
'When a listing may be promoted again after a flight that delivered clicks, or NULL (Decision #770). Internal.';
-- #endregion

-- #region Admission
-- The promoted slots a niche offers a day, from the last 14 whole days of marketplace.promotion_slots
-- (fewer while the platform has recorded fewer). A search with nothing relevant to sit beside is not one.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_daily_slots(p_niche text)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT pg_catalog.sum(s.slots) FROM marketplace.promotion_slots s
         WHERE s.niche = p_niche AND s.outcome <> 'suppressed'
           AND s.day >= d.today - 14 AND s.day < d.today), 0)
         / GREATEST(1, LEAST(14, d.today - COALESCE((
               SELECT pg_catalog.min(s.day) FROM marketplace.promotion_slots s), d.today)))
      FROM (SELECT (pg_catalog.now() AT TIME ZONE 'UTC')::date AS today) d;
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_daily_slots(text) IS
'How many promoted slots a day a niche offers (Decision #770). Internal.';

-- Admit the queue, oldest first, while a niche has room: enough slots for promo_min_daily_views a flight a
-- day, and never fewer than promo_min_live_per_niche flights, so a quiet niche or a new platform still
-- runs. promo_included_room of it is kept for plan and earned flights while any are waiting; room one side
-- does not use passes to the other. A sale_share flight takes only spare slots, so it never waits.
-- Admission restarts the flight's clock. NULL `p_niche` walks every niche with a queue. Returns how many
-- were admitted.
CREATE OR REPLACE FUNCTION marketplace.fn_admit_promotions(p_niche text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    n record;
    v_room integer;
    v_inc_live integer;
    v_paid_live integer;
    v_inc_queue integer;
    v_paid_queue integer;
    v_kept integer;
    v_ids uuid[];
    v_total integer := 0;
BEGIN
    FOR n IN
        SELECT DISTINCT pp.niche FROM marketplace.promoted_placements pp
         WHERE marketplace.fn_promotion_state(pp) = 'queued' AND (p_niche IS NULL OR pp.niche = p_niche)
         ORDER BY pp.niche
    LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('marketplace.promotion_niche:' || n.niche, 0));
        v_room := GREATEST(
            marketplace.fn_promotion_dial('promo_min_live_per_niche', 3),
            pg_catalog.floor(marketplace.fn_promotion_daily_slots(n.niche)
                / GREATEST(marketplace.fn_promotion_dial('promo_min_daily_views', 40), 1)))::integer;
        SELECT pg_catalog.count(*) FILTER (WHERE s.state <> 'queued' AND s.allocation IN ('plan', 'earned')),
               pg_catalog.count(*) FILTER (WHERE s.state <> 'queued' AND s.allocation = 'paid'),
               pg_catalog.count(*) FILTER (WHERE s.state = 'queued' AND s.allocation IN ('plan', 'earned')),
               pg_catalog.count(*) FILTER (WHERE s.state = 'queued' AND s.allocation = 'paid')
          INTO v_inc_live, v_paid_live, v_inc_queue, v_paid_queue
          FROM (SELECT pp.allocation, marketplace.fn_promotion_state(pp) AS state
                  FROM marketplace.promoted_placements pp
                 WHERE pp.niche = n.niche) s
         WHERE s.state IN ('queued', 'live', 'paused');
        v_kept := LEAST(v_inc_live + v_inc_queue, GREATEST(
            pg_catalog.ceil(v_room * marketplace.fn_promotion_dial('promo_included_room', 1.0 / 3))::integer,
            v_room - v_paid_live - v_paid_queue));
        -- The listing's row is locked before its flight, as marketplace.stop_listing_promotion does. One
        -- another door holds is left for the next run, never waited for.
        SELECT pg_catalog.array_agg(a.id) INTO v_ids FROM (
            SELECT q.id
              FROM (SELECT pp.id, pp.entity_type, pp.entity_id, pp.allocation,
                           pg_catalog.row_number() OVER (
                               PARTITION BY CASE WHEN pp.allocation = 'earned' THEN 'plan' ELSE pp.allocation END
                               ORDER BY pp.queued_at, pp.id) AS turn
                      FROM marketplace.promoted_placements pp
                     WHERE pp.niche = n.niche AND marketplace.fn_promotion_state(pp) = 'queued') q
              JOIN catalogue.listings l
                ON l.kind::text = q.entity_type AND COALESCE(l.service_blueprint_id, l.product_id) = q.entity_id
             WHERE l.status::text = 'published'
               AND CASE q.allocation
                       WHEN 'sale_share' THEN true
                       WHEN 'paid' THEN q.turn <= v_room - GREATEST(v_kept, v_inc_live) - v_paid_live
                       ELSE q.turn <= v_kept - v_inc_live
                   END
               FOR NO KEY UPDATE OF l SKIP LOCKED) a;
        UPDATE marketplace.promoted_placements pp
           SET admitted_at = pg_catalog.now(), starts_at = pg_catalog.now(),
               ends_at = pg_catalog.now() + marketplace.fn_promotion_flight(), updated_at = pg_catalog.now()
         WHERE pp.id = ANY (v_ids) AND marketplace.fn_promotion_state(pp) = 'queued';
        UPDATE catalogue.listings l SET promoted = true
          FROM marketplace.promoted_placements pp
         WHERE pp.id = ANY (v_ids) AND pp.entity_type = l.kind::text
           AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id) AND NOT l.promoted;
        v_total := v_total + COALESCE(pg_catalog.cardinality(v_ids), 0);
    END LOOP;
    RETURN v_total;
END;
$$;

COMMENT ON FUNCTION marketplace.fn_admit_promotions(text) IS
'Admit queued flights, oldest first, into the niches that have traffic for them (Decision #770): hourly
(promotions-admit) and as each flight is started. Returns how many were admitted.';
-- #endregion

-- #region Promote
CREATE OR REPLACE FUNCTION marketplace.promote_listing(
    p_listing uuid, p_surface text, p_funding text DEFAULT 'included',
    p_clicks integer DEFAULT NULL, p_price_cents bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_row catalogue.listings;
    v_subject_type text;
    v_subject uuid;
    v_entity uuid;
    v_category text;
    v_free boolean := false;
    v_niche text;
    v_open uuid;
    v_until timestamp with time zone;
    v_slot record;
    v_allocation text;
    v_quota integer;
    v_price bigint;
    v_pot uuid;
    v_flight marketplace.promoted_placements;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to promote a listing' USING ERRCODE = '42501';
    END IF;
    IF p_surface IS NULL OR p_surface NOT IN ('explore_home', 'explore_results') THEN
        RAISE EXCEPTION 'A listing is promoted on the Explore home or in search results' USING ERRCODE = '22023';
    END IF;
    IF p_funding IS NULL OR p_funding NOT IN ('included', 'paid', 'sale_share') THEN
        RAISE EXCEPTION 'Choose how to pay for this promotion' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing (p_listing) THEN
        RAISE EXCEPTION 'Only the listing''s seller can promote it' USING ERRCODE = '42501';
    END IF;
    PERFORM org.fn_assert_adult (v_uid);
    IF v_row.status::text <> 'published' THEN
        RAISE EXCEPTION 'Publish this listing before promoting it' USING ERRCODE = 'PG422';
    END IF;
    -- Explore Home has no search to match, so its slots are personal or nothing (promo_personal_enabled).
    IF p_surface = 'explore_home' AND NOT marketplace.fn_promotion_switch ('promo_personal_enabled') THEN
        RAISE EXCEPTION 'Promotions run in search results only for now' USING ERRCODE = 'PC409', HINT = 'surface_off';
    END IF;

    v_subject_type := CASE WHEN v_row.owner_team_id IS NULL THEN 'user' ELSE 'team' END;
    v_subject := COALESCE (v_row.owner_team_id, v_row.owner_user_id);
    v_entity := COALESCE (v_row.service_blueprint_id, v_row.product_id);
    IF v_row.service_blueprint_id IS NOT NULL THEN
        SELECT b.category INTO v_category FROM marketplace.service_blueprints b WHERE b.id = v_entity;
    ELSE
        SELECT p.category, p.price_cents = 0 INTO v_category, v_free FROM catalogue.products p WHERE p.id = v_entity;
    END IF;
    v_niche := marketplace.fn_promotion_niche (v_row.kind::text, v_category);

    PERFORM pg_catalog.pg_advisory_xact_lock (pg_catalog.hashtextextended ('marketplace.promotion:' || v_subject::text, 0));
    SELECT f.placement_id INTO v_open
      FROM marketplace.fn_open_listing_promotions (v_row.owner_team_id, v_row.owner_user_id) f
     WHERE f.listing_id = p_listing
     LIMIT 1;
    IF v_open IS NULL AND p_funding = 'included' THEN
        SELECT * INTO v_slot FROM marketplace.fn_promotion_allocation (v_row.owner_team_id, v_row.owner_user_id);
        IF v_slot.refusal = 'promotion_live' THEN
            v_open := v_slot.live_id;
        ELSIF v_slot.refusal = 'plan_wait' THEN
            RAISE EXCEPTION 'Your plan''s next promotion isn''t ready yet'
                USING ERRCODE = 'PC409', HINT = 'plan_wait', DETAIL = v_slot.available_at::text;
        ELSIF v_slot.refusal = 'earned_used' THEN
            RAISE EXCEPTION 'You''ve used this quarter''s earned promotions'
                USING ERRCODE = 'PC409', HINT = 'earned_used', DETAIL = v_slot.available_at::text;
        ELSIF v_slot.allocation IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = 'PK402', HINT = 'promoted_placement',
                MESSAGE = CASE v_subject_type
                    WHEN 'team' THEN 'Promotion is part of Pro Team, or earned at Trusted Standing'
                    ELSE 'Promotion is part of Pro, or earned at Trusted Standing'
                END;
        END IF;
    END IF;
    IF v_open IS NOT NULL THEN
        RAISE EXCEPTION 'A promotion is already running — stop it or let it end first'
            USING ERRCODE = 'PC409', HINT = 'promotion_live', DETAIL = v_open::text;
    END IF;
    IF marketplace.fn_promotion_reliability (v_row.owner_team_id, v_row.owner_user_id)
        < marketplace.fn_promotion_dial ('promo_quality_floor', 0.40) THEN
        RAISE EXCEPTION 'Your delivery record is below the level promotions need' USING ERRCODE = 'PC409', HINT = 'quality';
    END IF;
    v_until := marketplace.fn_promotion_cooldown (v_row.kind::text, v_entity);
    IF v_until IS NOT NULL THEN
        RAISE EXCEPTION 'This listing was promoted recently' USING ERRCODE = 'PC409', HINT = 'cooldown', DETAIL = v_until::text;
    END IF;

    IF p_funding = 'included' THEN
        v_allocation := v_slot.allocation;
        v_quota := marketplace.fn_promotion_dial ('promo_included_clicks', 10)::integer;
    ELSIF p_funding = 'paid' THEN
        IF NOT marketplace.fn_promotion_switch ('promo_paid_enabled') THEN
            RAISE EXCEPTION 'Paid promotions aren''t available yet' USING ERRCODE = 'PC409', HINT = 'funding_off';
        END IF;
        IF p_clicks IS NULL OR p_clicks < marketplace.fn_promotion_dial ('promo_included_clicks', 10)
            OR p_clicks > marketplace.fn_promotion_dial ('promo_paid_max_clicks', 200) THEN
            RAISE EXCEPTION 'Choose between % and % clicks', marketplace.fn_promotion_dial ('promo_included_clicks', 10)::integer,
                marketplace.fn_promotion_dial ('promo_paid_max_clicks', 200)::integer USING ERRCODE = '22023';
        END IF;
        v_allocation := 'paid';
        v_quota := p_clicks;
        v_price := marketplace.fn_promotion_price (v_niche);
        -- The seller agreed to a price they saw; a card that changed since is theirs to accept again.
        IF p_price_cents IS DISTINCT FROM v_price THEN
            RAISE EXCEPTION 'The price per click has changed' USING ERRCODE = 'PC409', HINT = 'price_changed', DETAIL = v_price::text;
        END IF;
        v_pot := finance.fn_reserve_promotion_budget (v_row.owner_team_id, v_row.owner_user_id,
            v_price * v_quota, v_row.title);
    ELSE
        IF NOT marketplace.fn_promotion_switch ('promo_sale_share_enabled') THEN
            RAISE EXCEPTION 'Paying when it sells isn''t available yet' USING ERRCODE = 'PC409', HINT = 'funding_off';
        END IF;
        IF v_row.kind::text <> 'product' OR v_free THEN
            RAISE EXCEPTION 'Only a product with a price can pay when it sells' USING ERRCODE = '22023';
        END IF;
        v_allocation := 'sale_share';
    END IF;

    INSERT INTO marketplace.promoted_placements
        (sponsor_user_id, entity_type, entity_id, surface, niche, allocation, admitted_at, ends_at,
         clicks_quota, price_per_click_cents, budget_cents, pot_id)
    VALUES
        (v_uid, v_row.kind::text, v_entity, p_surface, v_niche, v_allocation, NULL,
         pg_catalog.now () + marketplace.fn_promotion_flight (), v_quota, v_price, v_price * v_quota, v_pot)
    RETURNING * INTO v_flight;
    PERFORM marketplace.fn_admit_promotions (v_niche);
    SELECT * INTO v_flight FROM marketplace.promoted_placements WHERE id = v_flight.id;

    RETURN pg_catalog.jsonb_build_object(
        'placement_id', v_flight.id,
        'listing_id', p_listing,
        'surface', v_flight.surface,
        'starts_at', v_flight.starts_at,
        'ends_at', v_flight.ends_at,
        'allocation', v_flight.allocation,
        'state', marketplace.fn_promotion_state (v_flight)
    );
END;
$$;

COMMENT ON FUNCTION marketplace.promote_listing(uuid, text, text, integer, bigint) IS
'Start a promotion of a published listing (Decision #770): `included` spends the plan''s flight, else an
earned one; `paid` buys p_clicks at p_price_cents each, the price the seller was shown, setting the budget
aside in their wallet; `sale_share` runs a product that pays more only when a promoted click sells it. The
flight runs at once when its niche has traffic for it, else it queues. Refusals: 42501 not signed in, not
the listing''s manager, or may not spend the team''s money · 22023 unknown surface, funding or clicks ·
PB404 no such listing · PM403 the caller is under 18 · PG422 not published · PF402 not enough available
money · PK402 neither the plan nor the Standing gives one · PC409 with a HINT: promotion_live (DETAIL its
id), plan_wait, earned_used and cooldown (DETAIL when), quality, surface_off, funding_off, price_changed
(DETAIL the new price).';
-- #endregion

-- #region Stop
CREATE OR REPLACE FUNCTION marketplace.stop_listing_promotion(p_listing uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row catalogue.listings;
    v_stopped integer;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to stop a promotion' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing (p_listing) THEN
        RAISE EXCEPTION 'Only the listing''s seller can stop its promotion' USING ERRCODE = '42501';
    END IF;

    UPDATE marketplace.promoted_placements pp
       SET cancelled_at = pg_catalog.now (), updated_at = pg_catalog.now ()
     WHERE pp.entity_type = v_row.kind::text
       AND pp.entity_id = COALESCE (v_row.service_blueprint_id, v_row.product_id)
       AND marketplace.fn_promotion_state (pp) IN ('queued', 'live', 'paused');
    GET DIAGNOSTICS v_stopped = ROW_COUNT;
    IF v_stopped = 0 THEN
        RAISE EXCEPTION 'This listing has no promotion running' USING ERRCODE = 'PC409', HINT = 'promotion_not_live';
    END IF;

    UPDATE catalogue.listings SET promoted = false WHERE id = p_listing AND promoted;

    RETURN pg_catalog.jsonb_build_object('listing_id', p_listing, 'stopped', v_stopped);
END;
$$;

COMMENT ON FUNCTION marketplace.stop_listing_promotion(uuid) IS
'Stop a listing''s queued, live or paused flight now (cancelled_at, never a delete: what it delivered is
the record). A paid flight''s unused budget goes back to Available at the daily settlement, once its last
clicks are past the fraud hold. Refusals: 42501 not signed in or not the listing''s manager · PB404 no such
listing · PC409 nothing is running on it.';
-- #endregion

-- #region Read
-- One flight as the seller sees it: where it stands, what it has delivered and what came of it. Whole days
-- come from the rollup and today from the events, so it never counts a swept view twice or not at all.
CREATE OR REPLACE FUNCTION marketplace.fn_promotion_view(p marketplace.promoted_placements)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rolled date := (SELECT pg_catalog.max(d.day) FROM marketplace.promotion_daily d WHERE d.placement_id = p.id);
    v_views bigint;
    v_clicks bigint;
BEGIN
    SELECT COALESCE(pg_catalog.sum(x.views), 0), COALESCE(pg_catalog.sum(x.clicks), 0) INTO v_views, v_clicks
      FROM (
        SELECT d.views::bigint AS views, d.clicks::bigint AS clicks FROM marketplace.promotion_daily d
         WHERE d.placement_id = p.id AND d.day < v_rolled
        UNION ALL
        SELECT pg_catalog.count(*) FILTER (WHERE e.kind = 'view'), pg_catalog.count(*) FILTER (WHERE e.kind = 'click')
          FROM marketplace.promotion_events e
         WHERE e.placement_id = p.id
           AND (v_rolled IS NULL OR e.occurred_at >= v_rolled::timestamp AT TIME ZONE 'UTC')
      ) x;
    RETURN pg_catalog.jsonb_build_object(
        'placement_id', p.id,
        'state', marketplace.fn_promotion_state(p),
        'paused_reason', p.paused_reason,
        'surface', p.surface,
        'allocation', p.allocation,
        'starts_at', p.starts_at,
        'ends_at', LEAST(p.cancelled_at, p.delivered_at, p.ends_at),
        'clicks_quota', p.clicks_quota,
        'clicks_delivered', p.clicks_delivered,
        'views', v_views,
        'clicks', v_clicks,
        'orders', (SELECT pg_catalog.count(*) FROM finance.order_lines ol
                     JOIN marketplace.promotion_events e ON e.id = ol.promotion_click_id
                    WHERE e.placement_id = p.id AND ol.status = 'confirmed'),
        'price_per_click_cents', p.price_per_click_cents,
        'budget_cents', p.budget_cents,
        'spend_cents', p.spend_cents,
        'currency', p.currency);
END;
$$;

COMMENT ON FUNCTION marketplace.fn_promotion_view(marketplace.promoted_placements) IS
'One flight as its seller sees it: state, delivery, views, clicks, the paid orders that followed, and what
it has cost (Decision #770). Internal to marketplace.get_listing_promotion.';

CREATE OR REPLACE FUNCTION marketplace.get_listing_promotion(p_listing uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row catalogue.listings;
    v_entity uuid;
    v_category text;
    v_free boolean := false;
    v_open marketplace.promoted_placements;
    v_last marketplace.promoted_placements;
    v_elsewhere record;
    v_slot record;
    v_earned record;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to see this listing''s promotion' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing (p_listing) THEN
        RAISE EXCEPTION 'Only the listing''s seller can see its promotion' USING ERRCODE = '42501';
    END IF;
    v_entity := COALESCE (v_row.service_blueprint_id, v_row.product_id);
    IF v_row.service_blueprint_id IS NOT NULL THEN
        SELECT b.category INTO v_category FROM marketplace.service_blueprints b WHERE b.id = v_entity;
    ELSE
        SELECT p.category, p.price_cents = 0 INTO v_category, v_free FROM catalogue.products p WHERE p.id = v_entity;
    END IF;

    SELECT pp.* INTO v_open FROM marketplace.promoted_placements pp
     WHERE pp.entity_type = v_row.kind::text AND pp.entity_id = v_entity
       AND marketplace.fn_promotion_state (pp) IN ('queued', 'live', 'paused')
     ORDER BY pp.queued_at DESC LIMIT 1;
    SELECT pp.* INTO v_last FROM marketplace.promoted_placements pp
     WHERE pp.entity_type = v_row.kind::text AND pp.entity_id = v_entity AND pp.admitted_at IS NOT NULL
       AND marketplace.fn_promotion_state (pp) IN ('delivered', 'ended', 'stopped')
     ORDER BY LEAST(pp.cancelled_at, pp.delivered_at, pp.ends_at) DESC LIMIT 1;
    SELECT f.listing_id, f.ends_at, l.title, COALESCE (b.slug, p.slug) AS slug
      INTO v_elsewhere
      FROM marketplace.fn_open_listing_promotions (v_row.owner_team_id, v_row.owner_user_id) f
      JOIN catalogue.listings l ON l.id = f.listing_id
      LEFT JOIN marketplace.service_blueprints b ON b.id = l.service_blueprint_id
      LEFT JOIN catalogue.products p ON p.id = l.product_id
     WHERE f.listing_id <> p_listing
     LIMIT 1;
    SELECT * INTO v_slot FROM marketplace.fn_promotion_allocation (v_row.owner_team_id, v_row.owner_user_id);
    SELECT * INTO v_earned FROM marketplace.fn_earned_promotions (v_row.owner_team_id, v_row.owner_user_id);

    RETURN pg_catalog.jsonb_build_object(
        'listing_id', p_listing,
        'entitled', finance.fn_has_entitlement (
            CASE WHEN v_row.owner_team_id IS NULL THEN 'user' ELSE 'team' END,
            COALESCE (v_row.owner_team_id, v_row.owner_user_id),
            'promoted_placement'::finance.entitlement_key
        ),
        'subject', CASE WHEN v_row.owner_team_id IS NULL THEN 'user' ELSE 'team' END,
        'published', v_row.status::text = 'published',
        -- Where a flight may run, and what may fund one besides the included allocation.
        'surfaces', CASE WHEN marketplace.fn_promotion_switch ('promo_personal_enabled')
            THEN '["explore_results", "explore_home"]'::jsonb ELSE '["explore_results"]'::jsonb END,
        'paid', CASE WHEN marketplace.fn_promotion_switch ('promo_paid_enabled') THEN pg_catalog.jsonb_build_object(
            'price_cents', marketplace.fn_promotion_price (marketplace.fn_promotion_niche (v_row.kind::text, v_category)),
            'currency', 'GBP',
            'min_clicks', marketplace.fn_promotion_dial ('promo_included_clicks', 10)::integer,
            'max_clicks', marketplace.fn_promotion_dial ('promo_paid_max_clicks', 200)::integer) END,
        'sale_share', CASE WHEN v_row.kind::text = 'product' AND NOT v_free
                AND marketplace.fn_promotion_switch ('promo_sale_share_enabled') THEN pg_catalog.jsonb_build_object(
            'commission_bp', marketplace.fn_promotion_dial ('promo_sale_share_bp', 2000)::integer,
            'within_days', marketplace.fn_promotion_dial ('promo_attribution_days', 30)::integer) END,
        -- What the next included promotion would spend, or why none is free and when one will be.
        'allocation', v_slot.allocation,
        'refusal', v_slot.refusal,
        'available_at', v_slot.available_at,
        'quality_ok', marketplace.fn_promotion_reliability (v_row.owner_team_id, v_row.owner_user_id)
            >= marketplace.fn_promotion_dial ('promo_quality_floor', 0.40),
        'cooldown_until', marketplace.fn_promotion_cooldown (v_row.kind::text, v_entity),
        'included_clicks', marketplace.fn_promotion_dial ('promo_included_clicks', 10)::integer,
        'max_days', marketplace.fn_promotion_dial ('promo_flight_max_days', 28)::integer,
        'earned', pg_catalog.jsonb_build_object(
            'per_quarter', v_earned.per_quarter, 'used', v_earned.used, 'renews_at', v_earned.renews_at),
        'live', CASE WHEN v_open.id IS NULL THEN NULL ELSE marketplace.fn_promotion_view (v_open) END,
        'last', CASE WHEN v_last.id IS NULL THEN NULL ELSE marketplace.fn_promotion_view (v_last) END,
        'elsewhere', CASE WHEN v_elsewhere.listing_id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
            'listing_id', v_elsewhere.listing_id,
            'slug', v_elsewhere.slug,
            'title', v_elsewhere.title,
            'ends_at', v_elsewhere.ends_at
        ) END
    );
END;
$$;

COMMENT ON FUNCTION marketplace.get_listing_promotion(uuid) IS
'What the /catalogue Promote control shows for one listing (Decision #770): where and how it can be
promoted, the included allocation the next flight would spend (or why none is free, and when), the
quality and cooldown gates, the listing''s open flight with what it has delivered, its last finished one,
and the seller''s flight on another listing. Refusals: 42501 · PB404.';
-- #endregion
