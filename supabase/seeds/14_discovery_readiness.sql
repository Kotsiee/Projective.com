-- =============================================================================================
-- 14_discovery_readiness.sql — every seller's Discovery Score, derived from the seeded world and
-- computed by the platform's own functions (Decisions #670, #675).
--
-- Not generated: like 09_search.sql and 11_standing.sql, it reads only what the earlier files
-- created. The triggers on every fact the score reads (00001800) already filled
-- search.discovery_readiness, and today's row of search.discovery_score_history, as the seed went in;
-- this is the daily sweep's first run (search.fn_sweep_discovery_readiness), so the Standing that
-- 11_standing.sql computed last, the reviews and released escrows behind the ratings factor, and the
-- time-based median first response are counted too. It runs last, after 13_analytics.sql, so nothing
-- seeded later can leave a row stale.
-- =============================================================================================

SELECT search.fn_sweep_discovery_readiness();
