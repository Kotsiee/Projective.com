-- =============================================================================================
-- 11_standing.sql — every seller's Standing, derived from the seeded record and computed by the
-- platform's own functions.
--
-- Not generated: like 09_search.sql, every statement reads tables the earlier files created, so it
-- carries no data of its own and stays correct however the world in `gen/world.ts` changes.
--
-- `org.entity_standing` is a CACHE of a seller's delivery record (Decision #58 (e)): a settled ticket or
-- a completed stage marks its providers, and the Standing sweep (org.fn_refresh_marked_standing, every
-- 15 minutes, Decision #609) refreshes their inputs and recomputes the score, the components and the
-- rung. This file is that sweep's first run over every seller, through the same functions, so the rung
-- the wallet, the profile and the listing show is the one the seller's visible history actually earns.
--
-- The inputs and their definitions are org.fn_refresh_delivery_inputs' (00001030): stages completed,
-- completion, on-time delivery (the first sent submission against the ticket's deadline, else its
-- stage's), estimate accuracy, load resilience, disputes, tenure and active penalties, and the delivery
-- forecast search reads (busy_until, delivery_pace, delivery_ratio; Decision #769).
-- The review input is org.fn_refresh_standing_reviews' (Decision #489), which also recomputes.
--
-- A subject with no delivery history scores 0 on every record-based input, and its efficiency terms
-- (on time, estimate accuracy, load resilience) read the platform baseline until it has delivered the
-- minimum history (Decision #597 (C)). The ladder has TWO gates — a score and a completed-stage floor —
-- so a seller whose score clears a rung their volume has not reached is held at the lower rung; the
-- wallet's Standing gauge draws exactly that.
-- =============================================================================================

-- Every seller's delivery inputs first, so the efficiency baseline (the platform median) is read over
-- the whole seeded record when the scores are computed below.
SELECT org.fn_refresh_delivery_inputs(s.subject_type, s.subject_id)
FROM (
    SELECT 'freelancer'::org.standing_subject AS subject_type, fp.user_id AS subject_id
    FROM org.freelancer_profiles fp
    UNION ALL
    SELECT 'team'::org.standing_subject, t.id
    FROM org.teams t
) s
ORDER BY s.subject_type, s.subject_id;

-- The CREATE mastery of every completed, categorised stage a seller held a seat on.
SELECT org.fn_record_settled_mastery(es.subject_type, es.subject_id)
FROM org.entity_standing es
WHERE es.subject_type IN ('freelancer', 'team')
ORDER BY es.subject_type, es.subject_id;

-- The review input, the score, the components and the rung: the same writer a review calls (Decision
-- #489) writes the Bayesian review average from the seeded reviews and recomputes each subject.
SELECT org.fn_refresh_standing_reviews(es.subject_type, es.subject_id)
FROM org.entity_standing es
ORDER BY es.subject_type, es.subject_id;

-- The seeded ticket and stage writes marked their providers for the sweep; this run has refreshed them.
DELETE FROM org.standing_refresh_queue;
