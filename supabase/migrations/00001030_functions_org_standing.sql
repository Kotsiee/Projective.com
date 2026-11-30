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
-- subject's own figure from the minimum history on (`standing_min_delivery_history` delivered tickets,
-- and a figure the deliveries actually carry), else the platform median (org.fn_efficiency_baseline),
-- so a newcomer scores mid-field rather than zero. The same three, at the same weights, make the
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
    w_on_time numeric := GREATEST(0, org.fn_standing_dial('standing_weight_on_time', 25));
    w_reviews numeric := GREATEST(0, org.fn_standing_dial('standing_weight_reviews', 20));
    w_dispute_free numeric := GREATEST(0, org.fn_standing_dial('standing_weight_dispute_free', 15));
    w_workload numeric := GREATEST(0, org.fn_standing_dial('standing_weight_workload', 10));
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

    v_measured := v_row.delivery_samples
        >= org.fn_standing_dial('standing_min_delivery_history', 5);
    v_on_time := CASE WHEN v_measured AND v_row.on_time_samples > 0 THEN v_row.on_time_rate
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
    v_scale := w_completion + w_on_time + w_reviews + w_dispute_free + w_workload + w_tenure
        + w_estimate + w_resilience;
    v_scale := CASE WHEN v_scale > 0 THEN 100 / v_scale ELSE 0 END;

    v_components := pg_catalog.jsonb_build_object(
        'completion',        pg_catalog.round(w_completion * v_scale * v_row.completion_rate, 2),
        'on_time',           pg_catalog.round(w_on_time * v_scale * v_on_time, 2),
        'reviews',           pg_catalog.round(w_reviews * v_scale * (v_row.client_rating_avg / 5.0), 2),
        'dispute_free',      CASE WHEN v_has_escrow
                                  THEN pg_catalog.round(w_dispute_free * v_scale * (1 - v_row.dispute_rate), 2)
                                  ELSE 0 END,
        'workload',          pg_catalog.round(w_workload * v_scale * v_row.workload_reliability, 2),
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
        + (v_components ->> 'workload')::numeric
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

-- Record delivery against a CREATE category and re-derive the subject's specialisation shares.
CREATE OR REPLACE FUNCTION org.fn_record_mastery(
    p_subject_type org.standing_subject,
    p_subject_id uuid,
    p_category org.create_category,
    p_intensity numeric DEFAULT 1.0,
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
        intensity_delivered = m.intensity_delivered + GREATEST(COALESCE(p_intensity, 1.0), 0),
        on_time_rate = ((m.on_time_rate * m.stages_completed) + CASE WHEN p_on_time THEN 1 ELSE 0 END)
                       / (m.stages_completed + 1),
        updated_at = now()
    WHERE m.subject_type = p_subject_type AND m.subject_id = p_subject_id AND m.category = p_category;

    SELECT COALESCE(sum(m.intensity_delivered), 0) INTO v_total FROM org.create_mastery m
    WHERE m.subject_type = p_subject_type AND m.subject_id = p_subject_id;

    -- Share is intensity-weighted, so specialisation reflects effort delivered, not stage count.
    UPDATE org.create_mastery m
    SET share_bp = CASE WHEN v_total > 0 THEN LEAST(10000, round((m.intensity_delivered / v_total) * 10000)::integer) ELSE 0 END,
        mastery_level = LEAST(5, width_bucket(m.intensity_delivered, 0, 250, 5))::smallint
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
--   mastery        create_specialist: one CREATE category > 60% of delivered intensity (≥ 5 stages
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
-- whose record reaches the minimum history (`standing_min_delivery_history` delivered tickets) and
-- carries the term, else `standing_efficiency_baseline` (0.5) while no subject does. `p_term` is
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
                   WHEN 'on_time' THEN CASE WHEN es.on_time_samples > 0 THEN es.on_time_rate END
                   WHEN 'estimate_accuracy' THEN es.estimate_accuracy
                   WHEN 'load_resilience' THEN es.load_resilience
               END AS figure
          FROM org.entity_standing es, floor f
         WHERE es.delivery_samples >= f.samples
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
        SELECT GREATEST(0, org.fn_standing_dial('standing_weight_on_time', 25)) AS on_time,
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

-- Re-derive a provider's delivery inputs from their settled record and write them to their Standing row
-- (PM-WP5b; the backfill #58 (h) left open, and the same definitions the seed's first sweep uses). A
-- person is a `freelancer` subject: the tickets they hold. A team: the tickets on the stages it holds a
-- seat on. A personal project's tickets count for nothing (no client valued them), and a buyer (`user`)
-- has no delivery record. Returns the delivered tickets counted. Never recomputes the score: the
-- Standing sweep calls org.fn_recompute_standing after it.
--
--   stages_completed      stages the subject held a seat on that completed
--   completion_rate       delivered ÷ (delivered + held tickets suspended by a workload report)
--   on_time_rate          delivered on or before the deadline ÷ delivered with a deadline. Delivered is
--                         the first sent submission (COALESCE(sent_at, created_at), DB13 and PM-GH1's
--                         clock), else the completion for a ticket closed without one; the deadline is
--                         the ticket's own due date, else its stage's (projects.fn_stage_deadline). A
--                         ticket with no deadline counts neither way.
--   estimate_accuracy     the mean of 1 − min(1, |delivered − estimate| ÷ (estimate − claimed_at)) over
--                         delivered tickets claimed with an estimate (#597 (B)); NULL without one
--   load_resilience       min(1, single ÷ concurrent): the median hours per unit of W_i from claim to
--                         delivery on tickets delivered while nothing else was held on another project,
--                         against tickets delivered while something was; NULL until both exist
--   dispute_rate          disputed escrows ÷ escrows the subject was paid from
--   workload_reliability  held tickets not suspended by a workload report ÷ held tickets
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
    v_held integer := 0;
    v_reported integer := 0;
    v_delivered integer := 0;
    v_deadlined integer := 0;
    v_on_time integer := 0;
    v_accuracy numeric;
    v_single numeric;
    v_concurrent numeric;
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

    SELECT pg_catalog.count(DISTINCT sa.project_stage_id)::integer INTO v_stages
      FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
     WHERE CASE WHEN v_team THEN sa.team_id = p_subject_id
                ELSE sa.assignee_type = 'freelancer' AND sa.freelancer_profile_id = p_subject_id END
       AND (sa.status = 'completed'
            OR (ps.completed_at IS NOT NULL AND sa.status IN ('assigned', 'accepted')));

    WITH held AS (
        SELECT tk.id, tk.project_id, tk.status, tk.due_date, tk.current_stage_id, tk.claimed_at,
               tk.estimated_delivery_at, tk.workload_intensity, tk.workload_report_id, tk.updated_at
          FROM projects.tickets tk
         WHERE NOT v_team
           AND tk.current_assignee_id = p_subject_id
           AND tk.status IN ('claimed', 'in_progress', 'in_review', 'reported_hidden', 'completed')
           AND NOT projects.fn_is_personal_project(tk.project_id)
        UNION
        SELECT tk.id, tk.project_id, tk.status, tk.due_date, tk.current_stage_id, tk.claimed_at,
               tk.estimated_delivery_at, tk.workload_intensity, tk.workload_report_id, tk.updated_at
          FROM projects.stage_assignments sa
          JOIN projects.tickets tk ON tk.current_stage_id = sa.project_stage_id
         WHERE v_team
           AND sa.team_id = p_subject_id
           AND sa.status IN ('assigned', 'accepted', 'completed')
           AND tk.status IN ('claimed', 'in_progress', 'in_review', 'reported_hidden', 'completed')
           AND NOT projects.fn_is_personal_project(tk.project_id)
    ),
    delivered AS (
        SELECT h.id, h.project_id, h.claimed_at, h.estimated_delivery_at, h.workload_intensity,
               COALESCE(
                   (SELECT pg_catalog.min(COALESCE(ss.sent_at, ss.created_at))
                      FROM projects.stage_submissions ss
                     WHERE ss.ticket_id = h.id AND ss.status <> 'draft'
                       AND (h.claimed_at IS NULL OR COALESCE(ss.sent_at, ss.created_at) >= h.claimed_at)),
                   (SELECT pg_catalog.max(th.created_at) FROM projects.ticket_history th
                     WHERE th.ticket_id = h.id AND th.new_status::text = 'completed'),
                   h.updated_at
               ) AS delivered_at,
               COALESCE(h.due_date, projects.fn_stage_deadline(h.current_stage_id)) AS deadline
          FROM held h
         WHERE h.status = 'completed'::public.ticket_status
    ),
    spans AS (
        SELECT h.id, h.project_id, h.claimed_at AS started_at,
               COALESCE(d.delivered_at, pg_catalog.now()) AS ended_at
          FROM held h
          LEFT JOIN delivered d ON d.id = h.id
         WHERE h.claimed_at IS NOT NULL
    ),
    paced AS (
        SELECT (EXTRACT(EPOCH FROM (d.delivered_at - d.claimed_at)) / 3600.0) / d.workload_intensity AS hours,
               EXISTS (
                   SELECT 1 FROM spans o
                    WHERE o.id <> d.id AND o.project_id <> d.project_id
                      AND o.started_at < d.delivered_at AND o.ended_at > d.claimed_at
               ) AS concurrent
          FROM delivered d
         WHERE d.claimed_at IS NOT NULL AND d.delivered_at > d.claimed_at
    )
    SELECT
        (SELECT pg_catalog.count(*) FROM held)::integer,
        (SELECT pg_catalog.count(*) FROM held h WHERE h.workload_report_id IS NOT NULL)::integer,
        (SELECT pg_catalog.count(*) FROM delivered)::integer,
        (SELECT pg_catalog.count(*) FROM delivered d WHERE d.deadline IS NOT NULL)::integer,
        (SELECT pg_catalog.count(*) FROM delivered d
          WHERE d.deadline IS NOT NULL AND d.delivered_at <= d.deadline)::integer,
        (SELECT pg_catalog.avg(1 - LEAST(1,
                    abs(EXTRACT(EPOCH FROM (d.delivered_at - d.estimated_delivery_at)))
                    / EXTRACT(EPOCH FROM (d.estimated_delivery_at - d.claimed_at))))
           FROM delivered d
          WHERE d.claimed_at IS NOT NULL AND d.estimated_delivery_at > d.claimed_at),
        (SELECT (pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY p.hours))::numeric
           FROM paced p WHERE NOT p.concurrent),
        (SELECT (pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY p.hours))::numeric
           FROM paced p WHERE p.concurrent)
      INTO v_held, v_reported, v_delivered, v_deadlined, v_on_time, v_accuracy, v_single, v_concurrent;

    SELECT pg_catalog.count(*)::integer,
           (pg_catalog.count(*) FILTER (WHERE e.status = 'disputed'))::integer
      INTO v_escrows, v_disputed
      FROM finance.escrows e
     WHERE e.payee_type::text = p_subject_type::text AND e.payee_id = p_subject_id;

    -- The one Standing penalty sum: active trust_score penalties only (T&S R5, Decision #629).
    v_penalty := security.fn_standing_penalty(p_subject_type::text, p_subject_id);

    INSERT INTO org.entity_standing AS es (
        subject_type, subject_id, stages_completed, completion_rate, on_time_rate, dispute_rate,
        workload_reliability, tenure_days, penalty_severity, delivery_samples, on_time_samples,
        estimate_accuracy, load_resilience, delivery_refreshed_at
    ) VALUES (
        p_subject_type, p_subject_id, v_stages,
        CASE WHEN v_delivered + v_reported > 0
             THEN pg_catalog.round(v_delivered::numeric / (v_delivered + v_reported), 4) ELSE 0 END,
        CASE WHEN v_deadlined > 0 THEN pg_catalog.round(v_on_time::numeric / v_deadlined, 4) ELSE 0 END,
        CASE WHEN v_escrows > 0 THEN pg_catalog.round(v_disputed::numeric / v_escrows, 4) ELSE 0 END,
        CASE WHEN v_held > 0 THEN pg_catalog.round((v_held - v_reported)::numeric / v_held, 4) ELSE 0 END,
        GREATEST(0, pg_catalog.now()::date - v_since::date),
        v_penalty,
        v_delivered,
        v_deadlined,
        pg_catalog.round(v_accuracy, 4),
        CASE WHEN v_single IS NULL OR v_concurrent IS NULL THEN NULL
             WHEN v_concurrent <= 0 THEN 1
             ELSE pg_catalog.round(LEAST(1, v_single / v_concurrent), 4) END,
        pg_catalog.now()
    )
    ON CONFLICT (subject_type, subject_id) DO UPDATE SET
        stages_completed = EXCLUDED.stages_completed,
        completion_rate = EXCLUDED.completion_rate,
        on_time_rate = EXCLUDED.on_time_rate,
        dispute_rate = EXCLUDED.dispute_rate,
        workload_reliability = EXCLUDED.workload_reliability,
        tenure_days = EXCLUDED.tenure_days,
        penalty_severity = EXCLUDED.penalty_severity,
        delivery_samples = EXCLUDED.delivery_samples,
        on_time_samples = EXCLUDED.on_time_samples,
        estimate_accuracy = EXCLUDED.estimate_accuracy,
        load_resilience = EXCLUDED.load_resilience,
        delivery_refreshed_at = EXCLUDED.delivery_refreshed_at;

    RETURN v_delivered;
END;
$$;

-- Record the subject's completed, categorised stages against their CREATE mastery (Decisions #416, #417;
-- PM-WP5b step 6), once per seat: org.fn_record_mastery for each seat on a completed stage with a
-- `create_category` that has not been recorded, then `mastery_recorded_at` on the seat. The intensity is
-- the W_i the subject delivered on the stage (a team: the stage's); a person who delivered nothing on it
-- records nothing. On time when the stage completed by its deadline, or has none. Returns the stages
-- recorded. Called by the Standing sweep, never by a money door (Decision #489).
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
    v_intensity numeric;
    v_deadline timestamptz;
    v_n integer := 0;
BEGIN
    IF p_subject_type = 'user'::org.standing_subject OR p_subject_id IS NULL THEN
        RETURN 0;
    END IF;

    FOR v_seat IN
        SELECT sa.id, ps.id AS stage_id, ps.create_category, ps.completed_at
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
        SELECT pg_catalog.sum(tk.workload_intensity) INTO v_intensity
          FROM projects.tickets tk
         WHERE tk.current_stage_id = v_seat.stage_id
           AND tk.status = 'completed'::public.ticket_status
           AND (p_subject_type = 'team'::org.standing_subject OR tk.current_assignee_id = p_subject_id);

        IF v_intensity IS NOT NULL OR p_subject_type = 'team'::org.standing_subject THEN
            v_deadline := projects.fn_stage_deadline(v_seat.stage_id);
            PERFORM org.fn_record_mastery(
                p_subject_type, p_subject_id, v_seat.create_category,
                COALESCE(v_intensity, 1.0),
                v_deadline IS NULL OR v_seat.completed_at <= v_deadline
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
-- ON projects.tickets in 00001850, WHEN its status, its holder or its archive changes: the holder before
-- and after (a removal changes the record of the one removed) and every team holding a seat on the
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
-- their CREATE mastery move with it. Bound AFTER UPDATE ON projects.project_stages in 00001850, WHEN
-- `completed_at` is first stamped (projects.approve_stage). Only appends queue rows.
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
       AND COALESCE(sa.team_id, sa.freelancer_profile_id) IS NOT NULL;
    RETURN NULL;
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
