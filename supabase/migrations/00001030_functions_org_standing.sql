-- ============================================================================
-- 00001030 functions org standing
-- Consolidated verbatim from: 20260724111000_standing_reputation.sql
-- ============================================================================

-- #endregion

-- #region 8. Resolution & mutation functions (all SECURITY DEFINER — Standing is never client-written)

-- Which rung does this score qualify for, given the subject's completed volume?
CREATE OR REPLACE FUNCTION org.fn_level_for_score(p_score numeric, p_stages integer DEFAULT 0)
RETURNS smallint
LANGUAGE sql
STABLE
SET search_path = org, public
AS $$
    SELECT COALESCE(
        (SELECT max(l.level)
         FROM org.standing_levels l
         WHERE p_score >= l.min_score
           AND COALESCE(p_stages, 0) >= l.min_completed_stages),
        1::smallint
    );
$$;

-- The subject's current rung — the single read every entitlement resolver (3/4) uses.
CREATE OR REPLACE FUNCTION org.fn_standing_level(p_subject_type org.standing_subject, p_subject_id uuid)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = org, public
AS $$
    SELECT COALESCE(
        (SELECT s.level FROM org.entity_standing s
         WHERE s.subject_type = p_subject_type AND s.subject_id = p_subject_id),
        1::smallint
    );
$$;

-- Recompute the composite from the stored inputs, persist the rung, and record the transition.
-- Every weight is a `security.platform_params` dial (`standing_weight_*`, Decision #597 (C)), surfaced
-- in `components` as points so the profile can explain the rung and the magnitudes can be re-fitted
-- against analytics (finance-model §16.3). Each term is a 0..1 figure; its points are its weight's
-- share of the weights' total, times 100 (owner, #597 flag (c), Decision #609): while the weights sum
-- to 100 that is the weight itself, and raising one dial scales the others down rather than lifting
-- the ceiling the rung floors (55 / 70 / 82 / 92) assume. The penalty is subtracted after.
--
-- Decision #489: `reviews` reads the client track alone (`client_rating_avg / 5`). The average is the
-- Bayesian mean org.fn_refresh_standing_reviews writes, and 0 until the subject's first client review
-- (flag (a)); `peer_rating_avg` is reserved and never read. `dispute_free` is 0 until the subject's
-- first escrow (flag (b)), so a newcomer is not credited with a record it does not have.
--
-- The efficiency terms (PM-WP5b): on-time delivery, estimate accuracy and load resilience read the
-- subject's own figure from the minimum history on (`standing_min_delivery_history` deliveries, and a
-- figure the deliveries actually carry), else the platform median (org.fn_efficiency_baseline), so a
-- newcomer scores mid-field rather than zero. Work overdue now counts toward that history (Decision
-- #767), so leaving work unsent never keeps anyone on the median. On time reads the graded
-- `on_time_score`, never the plain rate a profile shows. The same three, at the same weights, make the
-- `reliability_efficiency` composite search ranks on (Decision #587); with every efficiency weight at
-- 0 it is the on-time term. Pinned to an empty search_path; every name is qualified.
CREATE OR REPLACE FUNCTION org.fn_recompute_standing(
    p_subject_type org.standing_subject,
    p_subject_id uuid
)
RETURNS smallint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row org.entity_standing%ROWTYPE;
    v_components jsonb;
    v_score numeric(5, 2);
    v_level smallint;
    v_has_escrow boolean;
    v_measured boolean;
    w_completion numeric := GREATEST(0, org.fn_standing_dial('standing_weight_completion', 25));
    w_on_time numeric := GREATEST(0, org.fn_standing_dial('standing_weight_on_time', 35));
    w_reviews numeric := GREATEST(0, org.fn_standing_dial('standing_weight_reviews', 20));
    w_dispute_free numeric := GREATEST(0, org.fn_standing_dial('standing_weight_dispute_free', 15));
    w_tenure numeric := GREATEST(0, org.fn_standing_dial('standing_weight_tenure', 5));
    w_estimate numeric := GREATEST(0, org.fn_standing_dial('standing_weight_estimate_accuracy', 0));
    w_resilience numeric := GREATEST(0, org.fn_standing_dial('standing_weight_load_resilience', 0));
    v_scale numeric;
    v_on_time numeric;
    v_estimate numeric;
    v_resilience numeric;
    v_efficiency numeric;
BEGIN
    SELECT * INTO v_row FROM org.entity_standing s
    WHERE s.subject_type = p_subject_type AND s.subject_id = p_subject_id;

    IF NOT FOUND THEN
        INSERT INTO org.entity_standing (subject_type, subject_id)
        VALUES (p_subject_type, p_subject_id)
        ON CONFLICT (subject_type, subject_id) DO NOTHING;

        SELECT * INTO v_row FROM org.entity_standing s
        WHERE s.subject_type = p_subject_type AND s.subject_id = p_subject_id;
    END IF;

    v_has_escrow := EXISTS (
        SELECT 1 FROM finance.escrows e
         WHERE e.payee_type::text = p_subject_type::text AND e.payee_id = p_subject_id
    );

    v_measured := GREATEST(v_row.delivery_samples, v_row.on_time_samples)
        >= org.fn_standing_dial('standing_min_delivery_history', 5);
    v_on_time := CASE WHEN v_measured AND v_row.on_time_samples > 0 THEN v_row.on_time_score
                      ELSE org.fn_efficiency_baseline('on_time') END;
    v_estimate := CASE WHEN v_measured AND v_row.estimate_accuracy IS NOT NULL THEN v_row.estimate_accuracy
                       ELSE org.fn_efficiency_baseline('estimate_accuracy') END;
    v_resilience := CASE WHEN v_measured AND v_row.load_resilience IS NOT NULL THEN v_row.load_resilience
                         ELSE org.fn_efficiency_baseline('load_resilience') END;
    v_efficiency := CASE WHEN w_on_time + w_estimate + w_resilience > 0
        THEN (w_on_time * v_on_time + w_estimate * v_estimate + w_resilience * v_resilience)
             / (w_on_time + w_estimate + w_resilience)
        ELSE v_on_time END;

    -- A term's points: its weight's share of the weights' total, times 100 (flag (c)).
    v_scale := w_completion + w_on_time + w_reviews + w_dispute_free + w_tenure
        + w_estimate + w_resilience;
    v_scale := CASE WHEN v_scale > 0 THEN 100 / v_scale ELSE 0 END;

    v_components := pg_catalog.jsonb_build_object(
        'completion',        pg_catalog.round(w_completion * v_scale * v_row.completion_rate, 2),
        'on_time',           pg_catalog.round(w_on_time * v_scale * v_on_time, 2),
        'reviews',           pg_catalog.round(w_reviews * v_scale * (v_row.client_rating_avg / 5.0), 2),
        'dispute_free',      CASE WHEN v_has_escrow
                                  THEN pg_catalog.round(w_dispute_free * v_scale * (1 - v_row.dispute_rate), 2)
                                  ELSE 0 END,
        'tenure',            pg_catalog.round(w_tenure * v_scale * LEAST(v_row.tenure_days / 365.0, 1.0), 2),
        'estimate_accuracy', pg_catalog.round(w_estimate * v_scale * v_estimate, 2),
        'load_resilience',   pg_catalog.round(w_resilience * v_scale * v_resilience, 2),
        'penalty',           pg_catalog.round(-1 * LEAST(v_row.penalty_severity, 100), 2)
    );

    v_score := GREATEST(0, LEAST(100,
        (v_components ->> 'completion')::numeric
        + (v_components ->> 'on_time')::numeric
        + (v_components ->> 'reviews')::numeric
        + (v_components ->> 'dispute_free')::numeric
        + (v_components ->> 'tenure')::numeric
        + (v_components ->> 'estimate_accuracy')::numeric
        + (v_components ->> 'load_resilience')::numeric
        + (v_components ->> 'penalty')::numeric
    ));

    v_level := org.fn_level_for_score (v_score, v_row.stages_completed);

    UPDATE org.entity_standing s
    SET score = v_score,
        level = v_level,
        components = v_components,
        reliability_efficiency = pg_catalog.round(LEAST(1, GREATEST(0, v_efficiency)), 4),
        level_changed_at = CASE WHEN v_level IS DISTINCT FROM v_row.level THEN pg_catalog.now() ELSE s.level_changed_at END,
        computed_at = pg_catalog.now()
    WHERE s.subject_type = p_subject_type AND s.subject_id = p_subject_id;

    INSERT INTO org.standing_events (subject_type, subject_id, event_type, from_level, to_level, score, components)
    VALUES (
        p_subject_type, p_subject_id,
        CASE
            WHEN v_level > v_row.level THEN 'promoted'
            WHEN v_level < v_row.level THEN 'demoted'
            ELSE 'recomputed'
        END,
        v_row.level, v_level, v_score, v_components
    );

    PERFORM analytics.fn_emit (
        'standing.recomputed', p_subject_type::text::analytics.subject_kind, p_subject_id,
        pg_catalog.jsonb_build_object('score', v_score, 'level', v_level, 'components', v_components),
        v_score, NULL, 'standing'
    );

    IF v_level IS DISTINCT FROM v_row.level THEN
        PERFORM analytics.fn_emit (
            'standing.level_changed', p_subject_type::text::analytics.subject_kind, p_subject_id,
            pg_catalog.jsonb_build_object(
                'from_level', v_row.level,
                'to_level', v_level,
                'direction', CASE WHEN v_level > v_row.level THEN 'up' ELSE 'down' END,
                'score', v_score
            ),
            v_level, NULL, 'standing'
        );
    END IF;

    PERFORM org.fn_refresh_active_adornments (p_subject_type, p_subject_id);
    IF p_subject_type = 'freelancer' THEN
        PERFORM org.fn_refresh_verification_stamp (p_subject_id);
    END IF;

    RETURN v_level;
END;
$$;

-- Standing's review input for one provider (Decision #489): the Bayesian mean of the subject's
-- revealed, visible reviews from clients (`reviews.entity_reviews` targeting this freelancer, or this
-- team: a team's and its members' reviews stay apart, flag (c)), with finance-model §16.7's cold-start
-- prior of 5 reviews at the delivery track's corpus mean; 0 until the first one. It writes
-- `client_rating_avg` and recomputes the subject. A review write calls it for the reviewed subject
-- only (reviews.fn_after_review_change, 00001670), so a review never runs Standing math for anyone
-- else and no money door runs it at all (#58 (e), narrowed for reviews). `peer_rating_avg` is
-- reserved and never written.
CREATE OR REPLACE FUNCTION org.fn_refresh_standing_reviews(
    p_subject_type org.standing_subject,
    p_subject_id uuid
)
RETURNS smallint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_target reviews.review_target_type :=
        CASE p_subject_type WHEN 'team' THEN 'team' ELSE 'freelancer' END::reviews.review_target_type;
    v_m numeric;
    v_n integer;
    v_sum numeric;
    v_avg numeric(3, 2) := 0;
BEGIN
    SELECT pg_catalog.count(*), COALESCE(pg_catalog.sum(r.rating), 0) INTO v_n, v_sum
      FROM reviews.entity_reviews r
     WHERE r.is_visible AND r.target_entity_type = v_target AND r.target_entity_id = p_subject_id;
    IF v_n > 0 THEN
        SELECT pg_catalog.avg(r.rating) INTO v_m
          FROM reviews.entity_reviews r
         WHERE r.is_visible AND r.target_entity_type IN ('freelancer', 'team');
        v_avg := pg_catalog.round((5 * v_m + v_sum) / (5 + v_n), 2);
    END IF;

    INSERT INTO org.entity_standing AS s (subject_type, subject_id, client_rating_avg)
    VALUES (p_subject_type, p_subject_id, v_avg)
    ON CONFLICT (subject_type, subject_id) DO UPDATE SET client_rating_avg = EXCLUDED.client_rating_avg;

    RETURN org.fn_recompute_standing(p_subject_type, p_subject_id);
END;
$$;

-- Idempotent award. Returns true only on the first grant, so the caller can fire a celebration once.
CREATE OR REPLACE FUNCTION org.fn_award_achievement(
    p_subject_type org.standing_subject,
    p_subject_id uuid,
    p_code text,
    p_source_ref uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = org, analytics, public
AS $$
DECLARE
    v_rows integer := 0;
    v_tier org.achievement_tier;
BEGIN
    INSERT INTO org.entity_achievements (subject_type, subject_id, achievement_code, source_ref)
    VALUES (p_subject_type, p_subject_id, p_code, p_source_ref)
    ON CONFLICT (subject_type, subject_id, achievement_code) DO NOTHING;

    GET DIAGNOSTICS v_rows = ROW_COUNT;

    IF v_rows > 0 THEN
        SELECT a.tier INTO v_tier FROM org.achievements a WHERE a.code = p_code;
        PERFORM analytics.fn_emit (
            'achievement.awarded', p_subject_type::text::analytics.subject_kind, p_subject_id,
            jsonb_build_object('code', p_code, 'tier', v_tier), NULL, NULL, 'standing'
        );
    END IF;

    RETURN v_rows > 0;
END;
$$;

-- Extend a streak on a good outcome; reset it on a bad one. Quality events only.
CREATE OR REPLACE FUNCTION org.fn_touch_streak(
    p_subject_type org.standing_subject,
    p_subject_id uuid,
    p_kind org.streak_kind,
    p_success boolean
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = org, analytics, public
AS $$
DECLARE
    v_current integer;
    v_best integer;
    v_previous integer;
BEGIN
    INSERT INTO org.quality_streaks (subject_type, subject_id, kind)
    VALUES (p_subject_type, p_subject_id, p_kind)
    ON CONFLICT (subject_type, subject_id, kind) DO NOTHING;

    SELECT s.current_count INTO v_previous FROM org.quality_streaks s
    WHERE s.subject_type = p_subject_type AND s.subject_id = p_subject_id AND s.kind = p_kind;

    UPDATE org.quality_streaks s
    SET current_count = CASE WHEN p_success THEN s.current_count + 1 ELSE 0 END,
        best_count = CASE WHEN p_success THEN GREATEST(s.best_count, s.current_count + 1) ELSE s.best_count END,
        last_event_at = now(),
        broken_at = CASE WHEN p_success THEN s.broken_at ELSE now() END
    WHERE s.subject_type = p_subject_type AND s.subject_id = p_subject_id AND s.kind = p_kind
    RETURNING s.current_count, s.best_count INTO v_current, v_best;

    IF p_success THEN
        PERFORM analytics.fn_emit (
            'streak.extended', p_subject_type::text::analytics.subject_kind, p_subject_id,
            jsonb_build_object('kind', p_kind, 'current_count', v_current, 'best_count', v_best),
            v_current, NULL, 'standing'
        );
    ELSIF COALESCE(v_previous, 0) > 0 THEN
        PERFORM analytics.fn_emit (
            'streak.broken', p_subject_type::text::analytics.subject_kind, p_subject_id,
            jsonb_build_object('kind', p_kind, 'previous_count', v_previous),
            v_previous, NULL, 'standing'
        );
    END IF;

    RETURN v_current;
END;
$$;

-- Record a delivered stage, and the tickets delivered on it, against a CREATE category and re-derive the
-- subject's specialisation shares.
CREATE OR REPLACE FUNCTION org.fn_record_mastery(
    p_subject_type org.standing_subject,
    p_subject_id uuid,
    p_category org.create_category,
    p_tickets integer DEFAULT 1,
    p_on_time boolean DEFAULT true
)
RETURNS smallint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = org, analytics, public
AS $$
DECLARE
    v_total numeric;
    v_row org.create_mastery%ROWTYPE;
    v_level smallint;
BEGIN
    INSERT INTO org.create_mastery (subject_type, subject_id, category)
    VALUES (p_subject_type, p_subject_id, p_category)
    ON CONFLICT (subject_type, subject_id, category) DO NOTHING;

    UPDATE org.create_mastery m
    SET stages_completed = m.stages_completed + 1,
        tickets_delivered = m.tickets_delivered + GREATEST(COALESCE(p_tickets, 1), 0),
        on_time_rate = ((m.on_time_rate * m.stages_completed) + CASE WHEN p_on_time THEN 1 ELSE 0 END)
                       / (m.stages_completed + 1),
        updated_at = now()
    WHERE m.subject_type = p_subject_type AND m.subject_id = p_subject_id AND m.category = p_category;

    SELECT COALESCE(sum(m.tickets_delivered), 0) INTO v_total FROM org.create_mastery m
    WHERE m.subject_type = p_subject_type AND m.subject_id = p_subject_id;

    -- Share is weighed by tickets, so specialisation reflects work delivered, not stage count.
    UPDATE org.create_mastery m
    SET share_bp = CASE WHEN v_total > 0 THEN LEAST(10000, round((m.tickets_delivered / v_total) * 10000)::integer) ELSE 0 END,
        mastery_level = LEAST(5, width_bucket(m.tickets_delivered::numeric, 0, 250, 5))::smallint
    WHERE m.subject_type = p_subject_type AND m.subject_id = p_subject_id;

    SELECT * INTO v_row FROM org.create_mastery m
    WHERE m.subject_type = p_subject_type AND m.subject_id = p_subject_id AND m.category = p_category;

    v_level := v_row.mastery_level;

    PERFORM analytics.fn_emit (
        'mastery.progressed', p_subject_type::text::analytics.subject_kind, p_subject_id,
        jsonb_build_object(
            'category', p_category,
            'stages_completed', v_row.stages_completed,
            'mastery_level', v_level,
            'share_bp', v_row.share_bp
        ),
        v_level, NULL, 'standing'
    );

    RETURN v_level;
END;
$$;
-- #endregion

-- #region 9. Trust signals — the verification stamp and the earned adornments (Decision #155)

-- The strongest verification authority behind a person: payout-verified needs identity AND a verified
-- payout account (the finance.fn_freelancer_payout_ready pair), so the stamp can never outrank the
-- identity check beneath it; else identity-verified; else none.
CREATE OR REPLACE FUNCTION org.fn_verification_stamp(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT CASE
            WHEN fp.kyc_status = 'verified'::finance.kyc_status AND fp.payout_ready THEN 'vault_verified'
            WHEN fp.kyc_status = 'verified'::finance.kyc_status THEN 'id_verified'
            ELSE 'none'
        END
        FROM org.freelancer_profiles fp
        WHERE fp.user_id = p_user_id
    ), 'none');
$$;

-- Write the derived stamp onto the person's Standing row. A row is created only when there is a stamp
-- to hold, so a person with no row reads as 'none' everywhere.
--
-- A row this creates has never been scored: its `reliability_efficiency` holds the column default
-- (0.5) rather than the baseline a recompute reads, and search ranks on it (COMMS SR4, Decision #615
-- flag (a)). So a new row also marks its subject for the Standing sweep, which scores it within 15
-- minutes (Decision #609); the KYC webhook and the payout sync run no Standing math themselves.
CREATE OR REPLACE FUNCTION org.fn_refresh_verification_stamp(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_stamp text := org.fn_verification_stamp (p_user_id);
    v_created boolean;
BEGIN
    IF v_stamp = 'none' THEN
        UPDATE org.entity_standing es
        SET verification_stamp = 'none'
        WHERE es.subject_type = 'freelancer'::org.standing_subject
          AND es.subject_id = p_user_id
          AND es.verification_stamp <> 'none';
    ELSE
        INSERT INTO org.entity_standing AS es (subject_type, subject_id, verification_stamp)
        VALUES ('freelancer'::org.standing_subject, p_user_id, v_stamp)
        ON CONFLICT (subject_type, subject_id) DO UPDATE
        SET verification_stamp = EXCLUDED.verification_stamp
        WHERE es.verification_stamp IS DISTINCT FROM EXCLUDED.verification_stamp
        RETURNING (es.xmax = 0) INTO v_created;
        IF v_created THEN
            INSERT INTO org.standing_refresh_queue (subject_type, subject_id)
            VALUES ('freelancer'::org.standing_subject, p_user_id);
        END IF;
    END IF;
    RETURN v_stamp;
END;
$$;

-- Attached AFTER INSERT OR UPDATE OF kyc_status, payout_ready ON org.freelancer_profiles (00001830):
-- the KYC webhook and finance.sync_payout_account are the only writers of those two columns, so the
-- stamp moves the moment the evidence does.
CREATE OR REPLACE FUNCTION org.trg_freelancer_profiles_verification_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM org.fn_refresh_verification_stamp (NEW.user_id);
    RETURN NULL;
END;
$$;

-- The earned trust signals: six dimensions of three tiers, every threshold read from the delivery
-- record — never from points. A dimension contributes the HIGHEST tier whose own evidence holds, so at
-- most six slugs are stored, in dimension order. Volume floors keep one engagement from earning a
-- signal. A person earns as 'freelancer' and a team as 'team'; a 'user' subject earns none, because
-- buyers are not gamified (PRODUCT_SPEC §Standing, Mastery & Progression). Called by
-- org.fn_recompute_standing, so the Standing sweep materialises the signals. Returns what it stored.
--
--   communication  quick_replies <4h · fast_replies <1h · instant_dispatch <15m — the median first
--                  response (search.talent_signals), evidenced by a live fast_response streak ≥ 5
--   turnaround     on_schedule: on_time_delivery streak ≥ 10 · rapid_turnaround: mean claim → accepted
--                  submission < 48h · same_day_delivery: < 24h (both over ≥ 5 delivered tickets)
--   integrity      first_pass_approved: 10 completed stages with no revision round · dispute_free:
--                  dispute_free streak ≥ 20 · flawless_execution: 50 stages and no disputed escrow
--   retention      repeat_favorite: the repeat_client achievement · high_retention: > 40% of ≥ 5
--                  engagements from returning clients · retained_partner: still delivering on a
--                  Pipeline first joined more than six months ago
--   sentiment      rated_4_8: ≥ 4.80 over ≥ 5 reviews · top_reviews: ≥ 4.95 over ≥ 10 ·
--                  100_percent_recommended: 50 stages and not one review below 5
--   The two 50-stage badges promise a clean record of disputes and reviews, and a team's are not its
--   member's, so a person's 50 are the stages in their own seat (Decision #772).
--   mastery        create_specialist: one CREATE category > 60% of delivered tickets (≥ 5 stages
--                  in it) · squad_verified: a team with ≥ 10 stages and a payout split ·
--                  architect_tier: the architect designation
CREATE OR REPLACE FUNCTION org.fn_refresh_active_adornments(
    p_subject_type org.standing_subject,
    p_subject_id uuid
)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_team boolean := p_subject_type = 'team'::org.standing_subject;
    v_stages integer := 0;
    v_rating numeric := 0;
    v_rating_count integer := 0;
    v_fast_streak integer := 0;
    v_on_time_streak integer := 0;
    v_dispute_streak integer := 0;
    v_response_hours numeric;
    v_turnaround_n integer := 0;
    v_turnaround_hours numeric;
    v_first_pass integer := 0;
    v_disputes integer := 0;
    v_projects integer := 0;
    v_repeat_projects integer := 0;
    v_retained boolean := false;
    v_below_five boolean := false;
    v_pick text;
    v_slugs text[] := '{}'::text[];
BEGIN
    IF p_subject_type = 'user'::org.standing_subject THEN
        UPDATE org.entity_standing es
        SET active_adornments = '{}'::text[]
        WHERE es.subject_type = p_subject_type AND es.subject_id = p_subject_id
          AND cardinality(es.active_adornments) > 0;
        RETURN v_slugs;
    END IF;

    SELECT es.stages_completed, es.client_rating_avg INTO v_stages, v_rating
    FROM org.entity_standing es
    WHERE es.subject_type = p_subject_type AND es.subject_id = p_subject_id;
    v_stages := COALESCE(v_stages, 0);
    v_rating := COALESCE(v_rating, 0);

    IF NOT v_team THEN
        SELECT count(DISTINCT sa.project_stage_id)::integer INTO v_stages
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_subject_id
          AND (sa.status = 'completed'
               OR (ps.completed_at IS NOT NULL AND sa.status IN ('assigned', 'accepted')));
    END IF;

    v_rating_count := COALESCE(CASE WHEN v_team
        THEN (SELECT t.rating_count FROM org.teams t WHERE t.id = p_subject_id)
        ELSE (SELECT fp.rating_count FROM org.freelancer_profiles fp WHERE fp.user_id = p_subject_id)
    END, 0);

    SELECT
        COALESCE(max(qs.current_count) FILTER (WHERE qs.kind = 'fast_response'::org.streak_kind), 0),
        COALESCE(max(qs.current_count) FILTER (WHERE qs.kind = 'on_time_delivery'::org.streak_kind), 0),
        COALESCE(max(qs.current_count) FILTER (WHERE qs.kind = 'dispute_free'::org.streak_kind), 0)
    INTO v_fast_streak, v_on_time_streak, v_dispute_streak
    FROM org.quality_streaks qs
    WHERE qs.subject_type = p_subject_type AND qs.subject_id = p_subject_id;

    SELECT ts.response_time_hours INTO v_response_hours
    FROM search.talent_signals ts
    WHERE ts.entity_id = p_subject_id
      AND ts.entity_type = p_subject_type::text::search.profile_entity_type;

    WITH held AS (
        SELECT tk.id
        FROM projects.tickets tk
        WHERE NOT v_team AND tk.current_assignee_id = p_subject_id
          AND tk.status = 'completed'::public.ticket_status
        UNION
        SELECT tk.id
        FROM projects.stage_assignments sa
        JOIN projects.tickets tk ON tk.current_stage_id = sa.project_stage_id
        WHERE v_team AND sa.team_id = p_subject_id
          AND tk.status = 'completed'::public.ticket_status
    ),
    spans AS (
        SELECT
            (SELECT max(ss.created_at) FROM projects.stage_submissions ss
              WHERE ss.ticket_id = h.id AND ss.status = 'accepted') AS delivered_at,
            (SELECT min(th.created_at) FROM projects.ticket_history th
              WHERE th.ticket_id = h.id
                AND th.new_status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status))
                AS started_at
        FROM held h
    )
    SELECT count(*)::integer, avg(extract(epoch FROM (s.delivered_at - s.started_at)) / 3600.0)
    INTO v_turnaround_n, v_turnaround_hours
    FROM spans s
    WHERE s.delivered_at IS NOT NULL AND s.started_at IS NOT NULL AND s.delivered_at >= s.started_at;

    SELECT count(DISTINCT sa.project_stage_id)::integer INTO v_first_pass
    FROM projects.stage_assignments sa
    JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
    WHERE ps.completed_at IS NOT NULL
      AND CASE WHEN v_team THEN sa.team_id = p_subject_id ELSE sa.freelancer_profile_id = p_subject_id END
      AND NOT EXISTS (
          SELECT 1 FROM projects.stage_submissions ss
          WHERE ss.project_stage_id = sa.project_stage_id
            AND (ss.status = 'revisions_requested' OR ss.revision_of IS NOT NULL)
      );

    SELECT count(*)::integer INTO v_disputes
    FROM finance.escrows e
    WHERE e.payee_type::text = p_subject_type::text AND e.payee_id = p_subject_id
      AND e.status = 'disputed';

    WITH engagements AS (
        SELECT DISTINCT COALESCE(e.payer_business_id, e.payer_user_id) AS payer, ps.project_id
        FROM finance.escrows e
        JOIN projects.project_stages ps ON ps.id = e.project_stage_id
        WHERE e.payee_type::text = p_subject_type::text AND e.payee_id = p_subject_id
          AND e.status <> 'refunded'
    ),
    per_payer AS (
        SELECT g.payer, count(*)::integer AS projects FROM engagements g GROUP BY g.payer
    )
    SELECT COALESCE(sum(pp.projects), 0)::integer,
           COALESCE(sum(pp.projects) FILTER (WHERE pp.projects >= 2), 0)::integer
    INTO v_projects, v_repeat_projects
    FROM per_payer pp;

    v_retained := EXISTS (
        SELECT 1
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        JOIN projects.projects p ON p.id = ps.project_id
        WHERE p.format = 'pipeline'::public.project_format
          AND CASE WHEN v_team THEN sa.team_id = p_subject_id ELSE sa.freelancer_profile_id = p_subject_id END
          AND sa.created_at <= now() - interval '6 months'
          AND EXISTS (
              SELECT 1
              FROM projects.stage_assignments cur
              JOIN projects.project_stages cps ON cps.id = cur.project_stage_id
              WHERE cps.project_id = p.id
                AND cps.completed_at IS NULL
                AND cur.status IN ('active', 'assigned')
                AND CASE WHEN v_team THEN cur.team_id = p_subject_id
                         ELSE cur.freelancer_profile_id = p_subject_id END
          )
    );

    v_below_five := EXISTS (
        SELECT 1 FROM reviews.entity_reviews r
        WHERE r.target_entity_id = p_subject_id
          AND r.target_entity_type = p_subject_type::text::reviews.review_target_type
          AND r.is_visible
          AND r.rating < 5
    );

    v_pick := CASE
        WHEN v_fast_streak < 5 OR v_response_hours IS NULL THEN NULL
        WHEN v_response_hours < 0.25 THEN 'instant_dispatch'
        WHEN v_response_hours < 1 THEN 'fast_replies'
        WHEN v_response_hours < 4 THEN 'quick_replies'
    END;
    IF v_pick IS NOT NULL THEN v_slugs := v_slugs || v_pick; END IF;

    v_pick := CASE
        WHEN v_turnaround_n >= 5 AND v_turnaround_hours < 24 THEN 'same_day_delivery'
        WHEN v_turnaround_n >= 5 AND v_turnaround_hours < 48 THEN 'rapid_turnaround'
        WHEN v_on_time_streak >= 10 THEN 'on_schedule'
    END;
    IF v_pick IS NOT NULL THEN v_slugs := v_slugs || v_pick; END IF;

    v_pick := CASE
        WHEN v_stages >= 50 AND v_disputes = 0 THEN 'flawless_execution'
        WHEN v_dispute_streak >= 20 THEN 'dispute_free'
        WHEN v_first_pass >= 10 THEN 'first_pass_approved'
    END;
    IF v_pick IS NOT NULL THEN v_slugs := v_slugs || v_pick; END IF;

    v_pick := CASE
        WHEN v_retained THEN 'retained_partner'
        WHEN v_projects >= 5 AND v_repeat_projects::numeric / v_projects > 0.40 THEN 'high_retention'
        WHEN EXISTS (
            SELECT 1 FROM org.entity_achievements ea
            WHERE ea.subject_type = p_subject_type AND ea.subject_id = p_subject_id
              AND ea.achievement_code = 'repeat_client'
        ) THEN 'repeat_favorite'
    END;
    IF v_pick IS NOT NULL THEN v_slugs := v_slugs || v_pick; END IF;

    v_pick := CASE
        WHEN v_stages >= 50 AND v_rating_count > 0 AND NOT v_below_five THEN '100_percent_recommended'
        WHEN v_rating_count >= 10 AND v_rating >= 4.95 THEN 'top_reviews'
        WHEN v_rating_count >= 5 AND v_rating >= 4.80 THEN 'rated_4_8'
    END;
    IF v_pick IS NOT NULL THEN v_slugs := v_slugs || v_pick; END IF;

    v_pick := CASE
        WHEN EXISTS (
            SELECT 1 FROM org.entity_achievements ea
            WHERE ea.subject_type = p_subject_type AND ea.subject_id = p_subject_id
              AND ea.achievement_code = 'architect'
        ) THEN 'architect_tier'
        WHEN v_team AND v_stages >= 10 AND (
            EXISTS (SELECT 1 FROM finance.split_rules sr WHERE sr.team_id = p_subject_id AND sr.active)
            OR EXISTS (SELECT 1 FROM finance.contribution_agreements ca WHERE ca.team_id = p_subject_id)
        ) THEN 'squad_verified'
        WHEN EXISTS (
            SELECT 1 FROM org.create_mastery m
            WHERE m.subject_type = p_subject_type AND m.subject_id = p_subject_id
              AND m.share_bp > 6000 AND m.stages_completed >= 5
        ) THEN 'create_specialist'
    END;
    IF v_pick IS NOT NULL THEN v_slugs := v_slugs || v_pick; END IF;

    UPDATE org.entity_standing es
    SET active_adornments = v_slugs
    WHERE es.subject_type = p_subject_type AND es.subject_id = p_subject_id
      AND es.active_adornments IS DISTINCT FROM v_slugs;

    RETURN v_slugs;
END;
$$;
-- #endregion

-- #region 10. The delivery record and the efficiency terms (PM-WP5b, Decision #609)

-- A Standing dial (`security.platform_params`) as a number, or the default when it is unset.
CREATE OR REPLACE FUNCTION org.fn_standing_dial(p_key text, p_default numeric)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT (pp.value #>> '{}')::numeric FROM security.platform_params pp WHERE pp.key = p_key),
        p_default
    );
$$;

-- An efficiency term's baseline (Decision #597 (C)): the platform median of the term over the subjects
-- whose record reaches the minimum history (`standing_min_delivery_history` deliveries) and carries the
-- term, else `standing_efficiency_baseline` (0.5) while no subject does. `p_term` is
-- `on_time`, `estimate_accuracy` or `load_resilience`.
CREATE OR REPLACE FUNCTION org.fn_efficiency_baseline(p_term text)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH floor AS (
        SELECT org.fn_standing_dial('standing_min_delivery_history', 5) AS samples
    ),
    terms AS (
        SELECT CASE p_term
                   WHEN 'on_time' THEN CASE WHEN es.on_time_samples > 0 THEN es.on_time_score END
                   WHEN 'estimate_accuracy' THEN es.estimate_accuracy
                   WHEN 'load_resilience' THEN es.load_resilience
               END AS figure
          FROM org.entity_standing es, floor f
         WHERE GREATEST(es.delivery_samples, es.on_time_samples) >= f.samples
    )
    SELECT pg_catalog.round(COALESCE(
        (SELECT (pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY t.figure))::numeric
           FROM terms t WHERE t.figure IS NOT NULL),
        org.fn_standing_dial('standing_efficiency_baseline', 0.5)
    ), 4);
$$;

-- The efficiency composite of a subject below the minimum history: each efficiency term at its
-- baseline, weighted as org.fn_recompute_standing weighs them (on time alone while the other two weigh
-- 0). It is what that recompute writes for a newcomer, and what search reads for a seller with no
-- Standing row at all (org.profiles_index, COMMS SR4, Decision #615 flag (a); #609). It reads only
-- platform-wide figures, so the view's readers may execute it.
CREATE OR REPLACE FUNCTION org.fn_reliability_efficiency_baseline()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH w AS (
        SELECT GREATEST(0, org.fn_standing_dial('standing_weight_on_time', 35)) AS on_time,
               GREATEST(0, org.fn_standing_dial('standing_weight_estimate_accuracy', 0)) AS estimate,
               GREATEST(0, org.fn_standing_dial('standing_weight_load_resilience', 0)) AS resilience
    ),
    b AS (
        SELECT org.fn_efficiency_baseline('on_time') AS on_time,
               org.fn_efficiency_baseline('estimate_accuracy') AS estimate,
               org.fn_efficiency_baseline('load_resilience') AS resilience
    )
    SELECT pg_catalog.round(LEAST(1, GREATEST(0, CASE
        WHEN w.on_time + w.estimate + w.resilience > 0
        THEN (w.on_time * b.on_time + w.estimate * b.estimate + w.resilience * b.resilience)
             / (w.on_time + w.estimate + w.resilience)
        ELSE b.on_time
    END)), 4)
      FROM w, b;
$$;

-- The credit one delivery earns for its timing (Decision #767): 1 when it was sent by the end of its due
-- day, else 1 ÷ (1 + days late ÷ √days promised), the promise counted as at least a day. Both halves
-- matter: the same day late costs a one-day job more (0.50) than a seven-day one (0.73), and more days
-- late cost more on any job (7 days late on a seven-day job: 0.27). It never reaches 0, so one very late
-- delivery weighs at most what one delivery weighs. `latenessCredit` (@projective/types/org) restates it
-- for the help page and is pinned to this. NULL in, NULL out.
CREATE OR REPLACE FUNCTION org.fn_lateness_credit(p_days_late integer, p_days_promised integer)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = ''
AS $$
    SELECT CASE WHEN p_days_late <= 0 THEN 1::numeric
                ELSE 1 / (1 + p_days_late / pg_catalog.sqrt(GREATEST(1, p_days_promised)::numeric)) END;
$$;

-- How much one past event counts beside the provider's latest delivery (Decision #767): 1 for the latest
-- and anything after it, halving for every `p_half_life` days before it, and never less than `p_floor`, so
-- an old record fades without vanishing. Age is measured from the latest DELIVERY, not from today: waiting
-- heals nothing and a break costs nothing; only delivering more work makes an old one count for less.
-- A half-life of 0 switches it off. The dials are `standing_recency_half_life_days` (180) and
-- `standing_recency_floor` (0.25); `recencyWeight` (@projective/types/org) restates it for the help page.
CREATE OR REPLACE FUNCTION org.fn_recency_weight(p_days_older integer, p_half_life numeric, p_floor numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN COALESCE(p_days_older, 0) <= 0 OR p_half_life <= 0 THEN 1::numeric
                ELSE GREATEST(LEAST(1, GREATEST(0, p_floor)),
                              pg_catalog.power(0.5::numeric, p_days_older / p_half_life)) END;
$$;

-- Every stage of work a provider holds or has delivered, one row per (ticket, stage), with its clock
-- (Decision #767): the record org.fn_refresh_delivery_inputs scores. A person is a `freelancer` subject
-- and their work is what they held; a team's is the work on the stages it has a seat on. A personal
-- project's work is never here. Two sources:
--   • the ticket as it stands, on its current stage, while the subject holds it (`is_current`);
--   • a stage the ticket has left, or is now held by someone else: its base escrow released to the
--     subject (a person paid through a team: the stage they submitted), outside a Fair Exit. Without it
--     only whoever held the LAST stage of a ticket was credited with it.
-- `delivered_at` is the first submission sent on that stage, else its release or completion; `due_on`,
-- `days_promised` and `started_at` are projects.fn_stage_work_clock's. `overdue` is work not sent whose due
-- day has ended (projects.fn_ticket_overdue). `days_late` is whole days past the due day: for a delivery,
-- when it was sent; for overdue work, today, so it grows each day; NULL on work with no due day and on
-- open work that is not overdue. `working` is work in their hands now: claimed or in progress on an active
-- project, so work sent for review is not theirs to finish (Decision #769). Internal.
CREATE OR REPLACE FUNCTION org.fn_delivery_legs(
    p_subject_type org.standing_subject,
    p_subject_id uuid
)
RETURNS TABLE (
    ticket_id uuid,
    stage_id uuid,
    project_id uuid,
    is_current boolean,
    delivered boolean,
    overdue boolean,
    started_at timestamptz,
    delivered_at timestamptz,
    due_on date,
    days_promised integer,
    days_late integer,
    estimated_delivery_at timestamptz,
    working boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_team boolean := p_subject_type = 'team'::org.standing_subject;
    v_today date := (pg_catalog.now() AT TIME ZONE 'UTC')::date;
    v_seats uuid[];
BEGIN
    IF v_team THEN
        SELECT pg_catalog.array_agg(DISTINCT sa.project_stage_id) INTO v_seats
          FROM projects.stage_assignments sa
         WHERE sa.team_id = p_subject_id
           AND sa.status IN ('assigned', 'accepted', 'completed');
    END IF;

    RETURN QUERY
    WITH held AS (
        SELECT tk.id, tk.current_stage_id AS stage, tk.project_id AS project, tk.status, tk.claimed_at,
               tk.estimated_delivery_at AS estimate, tk.updated_at,
               tk.status IN ('claimed', 'in_progress') AND pr.status = 'active'::public.project_status AS working
          FROM projects.tickets tk
          JOIN projects.projects pr ON pr.id = tk.project_id
         WHERE CASE WHEN v_team THEN tk.current_stage_id = ANY (v_seats)
                    ELSE tk.current_assignee_id = p_subject_id END
           AND tk.status IN ('claimed', 'in_progress', 'in_review', 'completed')
           AND NOT projects.fn_is_personal_project(tk.project_id)
           -- The client side's own work on a personal stage is nobody's delivery (Decision #779).
           AND NOT projects.fn_stage_is_personal(tk.current_stage_id)
    ),
    paid AS (
        -- The work somebody was paid for: to the subject itself, or, for a person, to a team they are on.
        SELECT e.id, e.ticket_id AS ticket, e.project_stage_id AS stage, e.created_at, e.released_at,
               e.payee_type::text = p_subject_type::text AS direct
          FROM finance.escrows e
         WHERE e.payee_type::text = p_subject_type::text AND e.payee_id = p_subject_id
        UNION ALL
        SELECT e.id, e.ticket_id, e.project_stage_id, e.created_at, e.released_at, false
          FROM org.team_members tm
          JOIN finance.escrows e ON e.payee_type = 'team'::public.assignment_type AND e.payee_id = tm.team_id
         WHERE NOT v_team AND tm.user_id = p_subject_id
        UNION ALL
        SELECT e.id, e.ticket_id, e.project_stage_id, e.created_at, e.released_at, true
          FROM finance.escrows e
         WHERE v_team AND e.project_stage_id = ANY (v_seats)
    ),
    past AS (
        SELECT DISTINCT ON (pd.ticket, pd.stage)
               tk.id, pd.stage, tk.project_id AS project, pd.released_at,
               GREATEST(pd.created_at,
                        CASE WHEN tk.current_assignee_id = p_subject_id AND tk.claimed_at <= pd.released_at
                             THEN tk.claimed_at END) AS taken_at
          FROM paid pd
          JOIN finance.escrows e ON e.id = pd.id
          JOIN projects.tickets tk ON tk.id = pd.ticket
         WHERE e.status = 'released'
           AND e.released_at IS NOT NULL
           AND e.revision_id IS NULL
           AND e.cohort_membership_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w WHERE w.escrow_id = e.id)
           AND (pd.direct OR EXISTS (
                   SELECT 1 FROM projects.stage_submissions ss
                    WHERE ss.ticket_id = tk.id AND ss.project_stage_id = pd.stage
                      AND ss.submitted_by = p_subject_id AND ss.status <> 'draft'))
           AND (tk.current_stage_id IS DISTINCT FROM pd.stage
                OR (NOT v_team AND tk.current_assignee_id IS DISTINCT FROM p_subject_id))
           AND NOT projects.fn_is_personal_project(tk.project_id)
         ORDER BY pd.ticket, pd.stage, pd.released_at
    ),
    legs AS (
        SELECT h.id, h.stage, h.project, true AS is_current,
               h.status = 'completed'::public.ticket_status AS done,
               h.status <> 'completed'::public.ticket_status AND projects.fn_ticket_overdue(h.id) AS late_now,
               h.claimed_at IS NOT NULL AS clocked, c.started_at AS started, c.due_on AS due,
               c.days_promised AS promised,
               CASE WHEN h.status = 'completed'::public.ticket_status THEN COALESCE(
                   c.sent_at,
                   (SELECT pg_catalog.max(th.created_at) FROM projects.ticket_history th
                     WHERE th.ticket_id = h.id AND th.new_status = 'completed'::public.ticket_status),
                   h.updated_at) END AS sent,
               h.estimate, h.working
          FROM held h
         CROSS JOIN LATERAL projects.fn_stage_work_clock(h.id, h.stage, h.claimed_at) c
        UNION ALL
        SELECT p.id, p.stage, p.project, false, true, false, true, c.started_at, c.due_on, c.days_promised,
               COALESCE(c.sent_at, p.released_at), NULL::timestamptz, false
          FROM past p
         CROSS JOIN LATERAL projects.fn_stage_work_clock(p.id, p.stage, p.taken_at, p.released_at) c
    )
    SELECT l.id, l.stage, l.project, l.is_current, l.done, l.late_now,
           CASE WHEN l.clocked THEN l.started END, l.sent, l.due, l.promised,
           CASE WHEN l.due IS NOT NULL AND (l.done OR l.late_now)
                THEN GREATEST(0, COALESCE((l.sent AT TIME ZONE 'UTC')::date, v_today) - l.due) END,
           l.estimate, l.working
      FROM legs l;
END;
$$;

-- Re-derive a provider's delivery inputs from their settled record and write them to their Standing row
-- (PM-WP5b; the backfill #58 (h) left open, and the same definitions the seed's first sweep uses). A
-- person is a `freelancer` subject, a team a `team` one; their work is org.fn_delivery_legs', one row for
-- each stage of a ticket they held or delivered. A personal project's tickets count for nothing (no
-- client valued them), and a buyer (`user`) has no delivery record. Returns the deliveries counted.
-- Never recomputes the score: the Standing sweep calls org.fn_recompute_standing after it.
--
--   stages_completed      completed stages the subject held a seat on; for a person, also completed stages
--                         a team of theirs held, where they delivered work themselves (a delivered
--                         org.fn_delivery_legs row). Each stage once. Only this count crosses over: a
--                         team's disputes, escrows and reviews stay the team's (Decision #772)
--   completion_rate       delivered ÷ (delivered + dropped + lapsed claims at
--                         `standing_lapsed_claim_weight`, 0.25). Dropped is work a Fair Exit ended once
--                         it was overdue with nothing sent (`fair_exit_windows.past_due`), unless it went
--                         to a dispute, which the dispute rate reads. A lapsed claim is one that expired
--                         before any work started. Work a client cancels or takes back before its due day
--                         has ended counts neither way (Decision #767). Each counts for its
--                         org.fn_recency_weight
--   on_time_rate          sent by the end of the due day ÷ (delivered with a due day + overdue now): the
--                         plain share a profile shows
--   on_time_score         the same work, each graded by org.fn_lateness_credit and counting for its
--                         org.fn_recency_weight: what the index scores. Overdue work not sent always
--                         counts in full. A delivery with no due day counts neither way in both
--   estimate_accuracy     the mean of 1 − min(1, |delivered − estimate| ÷ (estimate − started)) over
--                         deliveries claimed with an estimate (#597 (B)); NULL without one
--   load_resilience       min(1, single ÷ concurrent): the median hours per promised day from start to
--                         delivery on dated work delivered while nothing else was held on another
--                         project, against work delivered while something was; NULL until both exist
--   delivery_pace         promised days delivered ÷ days spent, over the last `delivery_forecast_sample`
--                         (20) dated deliveries. Days two jobs shared count once, so jobs carried side
--                         by side and sent on time read above 1. 1 below the minimum history
--   delivery_ratio        the median of days taken ÷ days promised over the same deliveries; 1 below the
--                         minimum history
--   busy_until            now + the work in their hands ÷ delivery_pace; NULL with none. A job's share is
--                         the days left to its due day, never more than it was promised; a job with no due
--                         day is taken as `delivery_undated_work_days` (5) from its start; an overdue one as many days again
--                         as it is late, up to the whole job. Search predicts from all three (Decision
--                         #769; predictedDeliveryDays, @projective/types/explore)
--   dispute_rate          disputed escrows ÷ escrows the subject was paid from
--   tenure_days           days since the account (or the team) was created
--   penalty_severity      active, unexpired penalties
CREATE OR REPLACE FUNCTION org.fn_refresh_delivery_inputs(
    p_subject_type org.standing_subject,
    p_subject_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_team boolean := p_subject_type = 'team'::org.standing_subject;
    v_since timestamptz;
    v_stages integer := 0;
    v_delivered integer := 0;
    v_graded integer := 0;
    v_on_time integer := 0;
    v_score numeric;
    v_half_life numeric := org.fn_standing_dial('standing_recency_half_life_days', 180);
    v_floor numeric := org.fn_standing_dial('standing_recency_floor', 0.25);
    v_latest date;
    v_done numeric;
    v_dropped numeric;
    v_lapsed numeric;
    v_missed numeric;
    v_accuracy numeric;
    v_single numeric;
    v_concurrent numeric;
    v_pace numeric;
    v_ratio numeric;
    v_open_days numeric;
    v_sample integer := GREATEST(1, org.fn_standing_dial('delivery_forecast_sample', 20))::integer;
    v_undated numeric := GREATEST(1, org.fn_standing_dial('delivery_undated_work_days', 5));
    v_today date := (pg_catalog.now() AT TIME ZONE 'UTC')::date;
    v_escrows integer := 0;
    v_disputed integer := 0;
    v_penalty numeric := 0;
BEGIN
    IF p_subject_type = 'user'::org.standing_subject OR p_subject_id IS NULL THEN
        RETURN 0;
    END IF;

    v_since := CASE WHEN v_team
        THEN (SELECT t.created_at FROM org.teams t WHERE t.id = p_subject_id)
        ELSE (SELECT up.created_at FROM org.users_public up WHERE up.user_id = p_subject_id)
    END;
    IF v_since IS NULL THEN
        RETURN 0;
    END IF;

    WITH legs AS MATERIALIZED (
        SELECT l.* FROM org.fn_delivery_legs(p_subject_type, p_subject_id) l
    ),
    seated AS (
        SELECT sa.project_stage_id AS stage, sa.status
          FROM projects.stage_assignments sa
         WHERE CASE WHEN v_team THEN sa.team_id = p_subject_id
                    ELSE sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_subject_id END
        UNION ALL
        -- A person's work in a team's seat: the stages they delivered on themselves, never the rest of
        -- the team's (Decision #772). The team keeps its own count, disputes and reviews.
        SELECT sa.project_stage_id, sa.status
          FROM legs l
          JOIN projects.stage_assignments sa ON sa.project_stage_id = l.stage_id
          JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.user_id = p_subject_id
         WHERE NOT v_team AND l.delivered
    ),
    latest AS (
        SELECT pg_catalog.max((l.delivered_at AT TIME ZONE 'UTC')::date) AS day FROM legs l WHERE l.delivered
    ),
    weighed AS (
        -- Work not sent has no day of its own, so it counts in full.
        SELECT l.delivered, l.days_late, org.fn_lateness_credit(l.days_late, l.days_promised) AS credit,
               org.fn_recency_weight(n.day - (l.delivered_at AT TIME ZONE 'UTC')::date, v_half_life, v_floor) AS weight
          FROM legs l CROSS JOIN latest n
    ),
    graded AS (
        SELECT w.days_late, w.credit, w.weight FROM weighed w WHERE w.days_late IS NOT NULL
    ),
    paced AS (
        SELECT (EXTRACT(EPOCH FROM (d.delivered_at - d.started_at)) / 3600.0) / GREATEST(1, d.days_promised) AS hours,
               EXISTS (
                   SELECT 1 FROM legs o
                    WHERE (o.ticket_id, o.stage_id) IS DISTINCT FROM (d.ticket_id, d.stage_id)
                      AND o.project_id <> d.project_id
                      AND o.started_at < d.delivered_at
                      AND COALESCE(o.delivered_at, pg_catalog.now()) > d.started_at
               ) AS concurrent
          FROM legs d
         WHERE d.delivered AND d.delivered_at > d.started_at AND d.days_promised IS NOT NULL
    ),
    sampled AS (
        SELECT s.began, GREATEST(s.began + 1, s.sent) AS ended, GREATEST(1, s.days_promised) AS promised
          FROM (SELECT (d.started_at AT TIME ZONE 'UTC')::date AS began,
                       (d.delivered_at AT TIME ZONE 'UTC')::date AS sent, d.days_promised
                  FROM legs d
                 WHERE d.delivered AND d.started_at IS NOT NULL AND d.days_promised IS NOT NULL
                 ORDER BY d.delivered_at DESC, d.ticket_id, d.stage_id
                 LIMIT v_sample) s
    ),
    forecast AS (
        SELECT pg_catalog.count(*) >= org.fn_standing_dial('standing_min_delivery_history', 5) AS measured,
               pg_catalog.sum(s.promised)::numeric AS promised,
               (SELECT pg_catalog.sum(pg_catalog.upper(r.span) - pg_catalog.lower(r.span))
                  FROM pg_catalog.unnest((SELECT pg_catalog.range_agg(pg_catalog.daterange(x.began, x.ended))
                                            FROM sampled x)) AS r (span)) AS spent,
               (pg_catalog.percentile_cont(0.5) WITHIN GROUP (
                   ORDER BY (s.ended - s.began)::double precision / s.promised))::numeric AS ratio
          FROM sampled s
    )
    SELECT
        -- DISTINCT: a stage counts once, whosever seat it was done in.
        (SELECT pg_catalog.count(DISTINCT s.stage)
           FROM seated s
           JOIN projects.project_stages ps ON ps.id = s.stage
          WHERE s.status = 'completed'
             OR (ps.completed_at IS NOT NULL AND s.status IN ('assigned', 'accepted')))::integer,
        (SELECT CASE WHEN f.measured THEN LEAST(10, GREATEST(0.25, f.promised / f.spent)) ELSE 1 END FROM forecast f),
        (SELECT CASE WHEN f.measured THEN LEAST(4, GREATEST(0.25, f.ratio)) ELSE 1 END FROM forecast f),
        (SELECT pg_catalog.sum(CASE
                    WHEN l.due_on IS NULL THEN LEAST(v_undated, GREATEST(1, v_undated
                        - (v_today - COALESCE((l.started_at AT TIME ZONE 'UTC')::date, v_today))))
                    WHEN l.overdue THEN LEAST(GREATEST(1, l.days_promised), GREATEST(1, l.days_late))
                    ELSE LEAST(GREATEST(1, l.days_promised), GREATEST(1, l.due_on - v_today)) END)
           FROM legs l WHERE l.working),
        (SELECT pg_catalog.count(*) FROM legs l WHERE l.delivered)::integer,
        (SELECT pg_catalog.count(*) FROM graded)::integer,
        (SELECT pg_catalog.count(*) FROM graded g WHERE g.days_late = 0)::integer,
        (SELECT pg_catalog.sum(g.weight * g.credit) / NULLIF(pg_catalog.sum(g.weight), 0) FROM graded g),
        (SELECT n.day FROM latest n),
        (SELECT COALESCE(pg_catalog.sum(w.weight), 0) FROM weighed w WHERE w.delivered),
        (SELECT pg_catalog.avg(1 - LEAST(1,
                    abs(EXTRACT(EPOCH FROM (d.delivered_at - d.estimated_delivery_at)))
                    / EXTRACT(EPOCH FROM (d.estimated_delivery_at - d.started_at))))
           FROM legs d
          WHERE d.delivered AND d.estimated_delivery_at > d.started_at),
        (SELECT (pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY p.hours))::numeric
           FROM paced p WHERE NOT p.concurrent),
        (SELECT (pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY p.hours))::numeric
           FROM paced p WHERE p.concurrent)
      INTO v_stages, v_pace, v_ratio, v_open_days, v_delivered, v_graded, v_on_time, v_score, v_latest, v_done, v_accuracy,
           v_single, v_concurrent;

    -- Work a Fair Exit ended once it was overdue with nothing sent, one per stage of a ticket. The payee of
    -- the escrow it ended is whoever held it, since a removal has already cleared the ticket's holder; a
    -- person paid through a team is the holder the ticket still names.
    SELECT COALESCE(pg_catalog.sum(org.fn_recency_weight(v_latest - d.day, v_half_life, v_floor)), 0)
      INTO v_dropped
      FROM (SELECT pg_catalog.max((w.opened_at AT TIME ZONE 'UTC')::date) AS day
              FROM finance.escrows e
              JOIN projects.fair_exit_windows w ON w.escrow_id = e.id
              JOIN projects.tickets tk ON tk.id = w.ticket_id
             WHERE w.past_due
               AND w.dispute_id IS NULL
               AND NOT projects.fn_is_personal_project(tk.project_id)
               AND ((e.payee_type::text = p_subject_type::text AND e.payee_id = p_subject_id)
                    OR (NOT v_team AND e.payee_type = 'team'::public.assignment_type
                        AND e.payee_id IN (SELECT tm.team_id FROM org.team_members tm WHERE tm.user_id = p_subject_id)
                        AND tk.current_assignee_id = p_subject_id))
             GROUP BY w.ticket_id, w.stage_id) d;

    -- Claims that lapsed before any work started (projects.fn_release_expired_claims names the claimant).
    SELECT COALESCE(pg_catalog.sum(org.fn_recency_weight(
               v_latest - (th.created_at AT TIME ZONE 'UTC')::date, v_half_life, v_floor)), 0)
      INTO v_lapsed
      FROM projects.ticket_history th
      JOIN projects.tickets tk ON tk.id = th.ticket_id
     WHERE th.action_type = 'claim_expired'
       AND NOT projects.fn_is_personal_project(tk.project_id)
       AND CASE WHEN v_team
                THEN th.previous_stage_id IN (SELECT sa.project_stage_id FROM projects.stage_assignments sa
                                               WHERE sa.team_id = p_subject_id
                                                 AND sa.status IN ('assigned', 'accepted', 'completed'))
                ELSE th.actor_id = p_subject_id END;
    v_missed := v_dropped
        + v_lapsed * LEAST(1, GREATEST(0, org.fn_standing_dial('standing_lapsed_claim_weight', 0.25)));

    SELECT pg_catalog.count(*)::integer,
           (pg_catalog.count(*) FILTER (WHERE e.status = 'disputed'))::integer
      INTO v_escrows, v_disputed
      FROM finance.escrows e
     WHERE e.payee_type::text = p_subject_type::text AND e.payee_id = p_subject_id;

    -- The one Standing penalty sum: active trust_score penalties only (T&S R5, Decision #629).
    v_penalty := security.fn_standing_penalty(p_subject_type::text, p_subject_id);

    INSERT INTO org.entity_standing AS es (
        subject_type, subject_id, stages_completed, completion_rate, on_time_rate, on_time_score,
        dispute_rate, tenure_days, penalty_severity, delivery_samples,
        on_time_samples, estimate_accuracy, load_resilience, busy_until, delivery_pace, delivery_ratio,
        delivery_refreshed_at
    ) VALUES (
        p_subject_type, p_subject_id, v_stages,
        CASE WHEN v_done + v_missed > 0
             THEN pg_catalog.round(v_done / (v_done + v_missed), 4) ELSE 0 END,
        CASE WHEN v_graded > 0 THEN pg_catalog.round(v_on_time::numeric / v_graded, 4) ELSE 0 END,
        COALESCE(pg_catalog.round(v_score, 4), 0),
        CASE WHEN v_escrows > 0 THEN pg_catalog.round(v_disputed::numeric / v_escrows, 4) ELSE 0 END,
        GREATEST(0, pg_catalog.now()::date - v_since::date),
        v_penalty,
        v_delivered,
        v_graded,
        pg_catalog.round(v_accuracy, 4),
        CASE WHEN v_single IS NULL OR v_concurrent IS NULL THEN NULL
             WHEN v_concurrent <= 0 THEN 1
             ELSE pg_catalog.round(LEAST(1, v_single / v_concurrent), 4) END,
        pg_catalog.now() + v_open_days / v_pace * interval '1 day',
        pg_catalog.round(v_pace, 3),
        pg_catalog.round(v_ratio, 3),
        pg_catalog.now()
    )
    ON CONFLICT (subject_type, subject_id) DO UPDATE SET
        stages_completed = EXCLUDED.stages_completed,
        completion_rate = EXCLUDED.completion_rate,
        on_time_rate = EXCLUDED.on_time_rate,
        on_time_score = EXCLUDED.on_time_score,
        dispute_rate = EXCLUDED.dispute_rate,
        tenure_days = EXCLUDED.tenure_days,
        penalty_severity = EXCLUDED.penalty_severity,
        delivery_samples = EXCLUDED.delivery_samples,
        on_time_samples = EXCLUDED.on_time_samples,
        estimate_accuracy = EXCLUDED.estimate_accuracy,
        load_resilience = EXCLUDED.load_resilience,
        busy_until = EXCLUDED.busy_until,
        delivery_pace = EXCLUDED.delivery_pace,
        delivery_ratio = EXCLUDED.delivery_ratio,
        delivery_refreshed_at = EXCLUDED.delivery_refreshed_at;

    RETURN v_delivered;
END;
$$;

-- Record the subject's completed, categorised stages against their CREATE mastery (Decisions #416, #417;
-- PM-WP5b step 6), once per seat: org.fn_record_mastery for each seat on a completed stage with a
-- `create_category` that has not been recorded, then `mastery_recorded_at` on the seat. It counts
-- the tickets the subject delivered on the stage (org.fn_delivery_legs; a team: the stage's); a person who
-- delivered nothing on it records nothing. On time when none of those deliveries was late, so a client's
-- slow review is never the provider's lateness (Decision #767). Returns the stages recorded. Called by the Standing sweep, never by a money door (Decision #489).
CREATE OR REPLACE FUNCTION org.fn_record_settled_mastery(
    p_subject_type org.standing_subject,
    p_subject_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_seat record;
    v_tickets integer;
    v_on_time boolean;
    v_n integer := 0;
BEGIN
    IF p_subject_type = 'user'::org.standing_subject OR p_subject_id IS NULL THEN
        RETURN 0;
    END IF;

    FOR v_seat IN
        SELECT sa.id, ps.id AS stage_id, ps.create_category
          FROM projects.stage_assignments sa
          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
         WHERE CASE WHEN p_subject_type = 'team'::org.standing_subject THEN sa.team_id = p_subject_id
                    ELSE sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_subject_id END
           AND sa.mastery_recorded_at IS NULL
           AND sa.status IN ('assigned', 'accepted', 'completed')
           AND ps.completed_at IS NOT NULL
           AND ps.create_category IS NOT NULL
         ORDER BY ps.completed_at, sa.id
           FOR UPDATE OF sa SKIP LOCKED
    LOOP
        SELECT pg_catalog.count(*)::integer, pg_catalog.bool_and(COALESCE(l.days_late, 0) = 0)
          INTO v_tickets, v_on_time
          FROM org.fn_delivery_legs(p_subject_type, p_subject_id) l
         WHERE l.stage_id = v_seat.stage_id AND l.delivered;

        IF v_tickets > 0 OR p_subject_type = 'team'::org.standing_subject THEN
            PERFORM org.fn_record_mastery(
                p_subject_type, p_subject_id, v_seat.create_category,
                GREATEST(v_tickets, 1),
                COALESCE(v_on_time, true)
            );
            v_n := v_n + 1;
        END IF;

        UPDATE projects.stage_assignments sa
           SET mastery_recorded_at = pg_catalog.now()
         WHERE sa.id = v_seat.id;
    END LOOP;

    RETURN v_n;
END;
$$;

-- Mark a settled ticket's providers for the Standing sweep (Decision #609; owner ruling, over PM-WP5b's
-- in-transaction recompute, so that no money door runs Standing math: Decision #489). Bound AFTER UPDATE
-- ON projects.tickets in 00001850, WHEN its status, its holder, its stage or its archive changes, or the
-- dates of work somebody holds do: the holder before and after (a removal changes the record of the one removed) and every team holding a seat on the
-- ticket's stage before and after. A personal project marks nothing. Only appends queue rows.
CREATE OR REPLACE FUNCTION org.fn_mark_ticket_standing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF projects.fn_is_personal_project(NEW.project_id) THEN
        RETURN NULL;
    END IF;

    INSERT INTO org.standing_refresh_queue (subject_type, subject_id)
    SELECT DISTINCT m.subject_type, m.subject_id
      FROM (
          SELECT 'freelancer'::org.standing_subject AS subject_type, u.user_id AS subject_id
            FROM (VALUES (OLD.current_assignee_id), (NEW.current_assignee_id)) AS u (user_id)
           WHERE u.user_id IS NOT NULL
          UNION
          SELECT 'team'::org.standing_subject, sa.team_id
            FROM projects.stage_assignments sa
           WHERE sa.project_stage_id IN (OLD.current_stage_id, NEW.current_stage_id)
             AND sa.team_id IS NOT NULL
             AND sa.status IN ('assigned', 'accepted', 'completed')
      ) AS m;
    RETURN NULL;
END;
$$;

-- Mark a completed stage's seat holders for the Standing sweep (Decision #609): their stage count and
-- their CREATE mastery move with it. A team's seat marks the team and each member who sent work on the
-- stage or holds a ticket on it, whose own count moves too (Decision #772). Bound AFTER UPDATE ON
-- projects.project_stages in 00001850, WHEN `completed_at` is first stamped (projects.approve_stage).
-- Only appends queue rows.
CREATE OR REPLACE FUNCTION org.fn_mark_stage_standing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO org.standing_refresh_queue (subject_type, subject_id)
    SELECT DISTINCT
           CASE WHEN sa.team_id IS NOT NULL THEN 'team' ELSE 'freelancer' END::org.standing_subject,
           COALESCE(sa.team_id, sa.freelancer_profile_id)
      FROM projects.stage_assignments sa
     WHERE sa.project_stage_id = NEW.id
       AND sa.status IN ('assigned', 'accepted', 'completed')
       AND COALESCE(sa.team_id, sa.freelancer_profile_id) IS NOT NULL
    UNION
    SELECT 'freelancer'::org.standing_subject, tm.user_id
      FROM projects.stage_assignments sa
      JOIN org.team_members tm ON tm.team_id = sa.team_id
     WHERE sa.project_stage_id = NEW.id
       AND sa.status IN ('assigned', 'accepted', 'completed')
       AND (EXISTS (SELECT 1 FROM projects.stage_submissions ss
                     WHERE ss.project_stage_id = NEW.id AND ss.submitted_by = tm.user_id
                       AND ss.status <> 'draft')
            OR EXISTS (SELECT 1 FROM projects.tickets tk
                        WHERE tk.current_stage_id = NEW.id AND tk.current_assignee_id = tm.user_id));
    RETURN NULL;
END;
$$;

-- Mark every provider whose work is past its due day for the Standing sweep (Decision #767): open work
-- counts as late while it stays unsent and grows later each day, which no write to the ticket says. Marks
-- the holder, and each team with a seat on the stage, of every held ticket whose due day has ended; the
-- refresh decides whether it really counts (projects.fn_ticket_overdue), so a project paused or a ticket
-- disputed since yesterday also stops counting. Run once a day by the `org-mark-overdue-standing` job
-- (00005060). Returns the subjects marked.
CREATE OR REPLACE FUNCTION org.fn_mark_overdue_standing()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n integer;
BEGIN
    INSERT INTO org.standing_refresh_queue (subject_type, subject_id)
    WITH late AS (
        SELECT tk.current_assignee_id AS holder, tk.current_stage_id AS stage
          FROM projects.tickets tk
         WHERE tk.status IN ('claimed', 'in_progress', 'in_review')
           AND tk.current_assignee_id IS NOT NULL
           AND tk.archived_at IS NULL
           AND NOT projects.fn_is_personal_project(tk.project_id)
           AND NOT projects.fn_stage_is_personal(tk.current_stage_id)
           AND projects.fn_ticket_stage_due_on(tk.id, tk.current_stage_id)
               < (pg_catalog.now() AT TIME ZONE 'UTC')::date
    )
    SELECT 'freelancer'::org.standing_subject, l.holder FROM late l
    UNION
    SELECT 'team'::org.standing_subject, sa.team_id
      FROM late l
      JOIN projects.stage_assignments sa ON sa.project_stage_id = l.stage
     WHERE sa.team_id IS NOT NULL
       AND sa.status IN ('assigned', 'accepted', 'completed');
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END;
$$;

-- The Standing sweep (Decision #609): for up to `p_limit` marked subjects, oldest mark first, refresh the
-- delivery inputs, record any settled CREATE mastery and recompute the score, then delete exactly the
-- marks it read (a mark made meanwhile waits for the next run). One sweep holds a subject at a time
-- (a transaction-scoped advisory lock); a subject whose refresh fails keeps its marks and is logged, so
-- it never stops the rest. `NULL` sweeps every marked subject (the seed's first run). Run every 15
-- minutes by the `org-refresh-standing` job (00005060). Returns the subjects refreshed.
CREATE OR REPLACE FUNCTION org.fn_refresh_marked_standing(p_limit integer DEFAULT 200)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_subject record;
    v_n integer := 0;
BEGIN
    FOR v_subject IN
        SELECT q.subject_type, q.subject_id, pg_catalog.array_agg(q.id) AS ids
          FROM org.standing_refresh_queue q
         GROUP BY q.subject_type, q.subject_id
         ORDER BY pg_catalog.min(q.id)
         LIMIT p_limit
    LOOP
        IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
            'org.standing:' || v_subject.subject_type::text || ':' || v_subject.subject_id::text, 0)) THEN
            CONTINUE;
        END IF;
        BEGIN
            PERFORM org.fn_refresh_delivery_inputs(v_subject.subject_type, v_subject.subject_id);
            PERFORM org.fn_record_settled_mastery(v_subject.subject_type, v_subject.subject_id);
            PERFORM org.fn_recompute_standing(v_subject.subject_type, v_subject.subject_id);
            DELETE FROM org.standing_refresh_queue q WHERE q.id = ANY (v_subject.ids);
            v_n := v_n + 1;
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'org.fn_refresh_marked_standing: % % kept its marks: %',
                v_subject.subject_type, v_subject.subject_id, SQLERRM;
        END;
    END LOOP;
    RETURN v_n;
END;
$$;
-- #endregion
