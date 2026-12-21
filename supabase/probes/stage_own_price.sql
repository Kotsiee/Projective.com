-- stage_own_price.sql — every stage of a ticket's chain holds escrow at that stage's own price
-- (Decision #338 ruling P6; Decision #598, Option B: a ticket carries no price of its own).
--
-- What it pins:
--   §1 projects.fn_ticket_stage_price never reads the ticket's own price for a real stage: a two-stage
--      ticket priced 50 000 is priced 80 000 in a stage priced 80 000, and a one-stage ticket priced
--      50 000 on a 30 000 stage is priced 30 000. A stage has one price (Decision #769), whatever an old
--      route still says about tiers, and a stage with no price, or no stage at all, is unpriced (NULL)
--      whatever the ticket says.
--   §2 the Chain Reaction: approving stage one holds stage two at its own 80 000, not the ticket's
--      50 000.
--   §3 get_ticket_finance's installments, which price each stage through the same function.
--   §4 a live reservation (#430) keeps the price it was bought at (#556 (c)): it is activated, never
--      repriced, when the ticket arrives.
--
-- Fixture discovered from the seed, as chain_reaction.sql's: a ticket with a HELD individual-freelancer
-- escrow whose project has another open stage nobody is onboarded on (so trg_stage_price_lock lets it be
-- re-priced). One transaction, ROLLED BACK:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/stage_own_price.sql
\set ON_ERROR_STOP on
\set QUIET on

BEGIN;
-- @prelude (in-flight definitions are spliced here when probing before a reset)

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $f$;

-- One stage row with the given terms over a real one, so §1 needs no write.
CREATE FUNCTION pg_temp.stage_with(p_id uuid, p_terms jsonb) RETURNS projects.project_stages
LANGUAGE sql AS $f$
    SELECT jsonb_populate_record(ps, p_terms) FROM projects.project_stages ps WHERE ps.id = p_id
$f$;

-- ── Fixture ──────────────────────────────────────────────────────────────────────────────────────
SELECT t.id AS ticket, t.project_id AS project, e.project_stage_id AS stage, e.id AS escrow,
       t.current_assignee_id AS payee, p.owner_user_id AS owner, s.id AS next_stage
  FROM finance.escrows e
  JOIN projects.tickets t ON t.id = e.ticket_id
  JOIN projects.projects p ON p.id = t.project_id
  JOIN LATERAL (
        SELECT s.id FROM projects.project_stages s
         WHERE s.project_id = p.id AND s.id <> e.project_stage_id AND s.archived_at IS NULL
           AND s.status IN ('open', 'assigned', 'in_progress')
         ORDER BY s.sort_order, s.id LIMIT 1) s ON true
 WHERE e.status = 'held' AND e.revision_id IS NULL AND e.payee_type = 'freelancer'
   AND t.current_assignee_id <> p.owner_user_id
   AND p.structure_variation NOT IN ('single_task', 'single_stage')
   AND NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa
                    WHERE sa.project_stage_id = s.id AND sa.status NOT IN ('declined', 'pending_funding'))
 ORDER BY t.id
 LIMIT 1 \gset
SELECT pg_temp.check(:'ticket' IS NOT NULL AND :'next_stage' IS NOT NULL, 'fixture: a held ticket with a re-priceable next stage');

-- ── §1 the one pricing rule ─────────────────────────────────────────────────────────────────────
-- Each row prices one stage of a two-stage ticket that carries its own price. The rows live only here:
-- packages/types/projects/stage-own-price.test.ts reads them and runs them through `stageCostCents`,
-- which takes no ticket price at all, so the SQL rule and its TypeScript twin cannot drift apart
-- (Decision #338, ruling P5 (e)).
SELECT pg_temp.check(
           projects.fn_ticket_stage_price(
               jsonb_build_array(
                   jsonb_build_object('stage_id', :'stage', 'order', 1),
                   jsonb_build_object('stage_id', :'next_stage', 'order', 2)),
               r.ticket_price,
               pg_temp.stage_with(:'next_stage', jsonb_build_object('unit_price_cents', r.unit)))
           IS NOT DISTINCT FROM r.expected,
           '§1 ' || r.name)
  FROM (VALUES
-- #region Truth table
-- (name, ticket's own price, stage rate, expected)
    ('a ticket priced 50000 costs its 80000 stage''s price', 50000, 80000, 80000),
    ('a one-stage ticket priced 50000 costs its 30000 stage''s price', 50000, 30000, 30000),
    ('an unpriced stage stays unpriced whatever the ticket says', 50000, NULL, NULL),
    ('a ticket with no price of its own costs the stage''s rate', NULL, 40000, 40000)
-- #endregion
  ) AS r(name, ticket_price, unit, expected);
SELECT pg_temp.check(
    projects.fn_ticket_stage_price(
        jsonb_build_array(jsonb_build_object('stage_id', :'next_stage', 'order', 1, 'intensity', 'high')),
        50000, pg_temp.stage_with(:'next_stage', '{"unit_price_cents": 40000}'::jsonb)) = 40000,
    '§1 a route saved with a tier before Decision #769 costs the stage''s one price');
SELECT pg_temp.check(projects.fn_ticket_stage_price('[]'::jsonb, 50000, NULL::projects.project_stages) IS NULL,
    '§1 a ticket off any stage has no price');

-- ── §2 the Chain Reaction holds stage two at its own price ─────────────────────────────────────
UPDATE finance.wallets w SET approval_threshold_cents = NULL
  FROM projects.projects p
 WHERE p.id = :'project' AND w.owner_type = 'business' AND w.owner_id = p.client_business_id;
UPDATE security.platform_params SET value = '{"default": 0}'::jsonb WHERE key = 'vault_approval_threshold_cents';
SELECT set_config('request.jwt.claims', '', true);
-- The next stage is open here: this probe is the price of a hold as a ticket arrives. A seeded later stage waits for
-- the one before it (Seed.md, `waitsFor`), and a waiting stage holds nothing until it opens, which is
-- stage_dependency_engine.sql's.
UPDATE projects.project_stages
   SET unit_price_cents = 80000, chain_reaction = true, opened_at = now()
 WHERE id = :'next_stage';
-- Undated, so stage two holds its price alone (a deadline bonus beside it is deadline_bonus.sql's).
UPDATE projects.tickets
   SET required_stages = jsonb_build_array(
           jsonb_build_object('stage_id', :'stage', 'order', 1),
           jsonb_build_object('stage_id', :'next_stage', 'order', 2)),
       unit_price_cents = 50000,
       due_date = NULL
 WHERE id = :'ticket';

SAVEPOINT chain;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'ticket') AS chain_next \gset
RESET ROLE;
SELECT pg_temp.check(:'chain_next'::uuid = :'next_stage'::uuid, '§2 the approval moves the ticket to stage two');
SELECT pg_temp.check((SELECT status = 'released' FROM finance.escrows WHERE id = :'escrow'), '§2 stage one released');
SELECT pg_temp.check((SELECT amount_cents = 80000 FROM finance.escrows
                       WHERE ticket_id = :'ticket' AND project_stage_id = :'next_stage' AND status = 'held'),
    '§2 stage two is held at its own 80 000, not the ticket''s 50 000');
ROLLBACK TO chain;

-- ── §3 get_ticket_finance's installments price each stage by the same rule ─────────────────────
-- Ungranted to clients (#556 (d)), so it is read as the definer would be, for the project's owner.
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
SELECT (i->>'amount_cents')::bigint AS installment_two
  FROM projects.get_ticket_finance(:'ticket') f, jsonb_array_elements(f.installments) i
 WHERE i->>'stage_id' = :'next_stage' \gset
SELECT pg_temp.check(:'installment_two'::bigint = 80000, '§3 the stage-two installment is 80 000');

-- ── §4 a live reservation keeps the price it was bought at ─────────────────────────────────────
SAVEPOINT reserve;
-- The payment paths' reservation door (Decision #430), called as they call it.
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
SELECT finance.fn_reserve_ticket_stage_escrow(:'ticket', :'next_stage') AS reserved \gset
SELECT amount_cents AS bought FROM finance.escrows
 WHERE ticket_id = :'ticket' AND project_stage_id = :'next_stage' AND status = 'reserved' \gset
SELECT pg_temp.check(:'bought'::bigint = 80000, '§4 the reservation is bought at stage two''s own 80 000');
SELECT set_config('request.jwt.claims', '', true);
-- The seller re-prices stage two before the ticket arrives (as postgres, the onboarding lock aside).
UPDATE projects.project_stages SET unit_price_cents = 95000 WHERE id = :'next_stage';
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'ticket') AS reserve_next \gset
RESET ROLE;
SELECT pg_temp.check((SELECT amount_cents = 80000 FROM finance.escrows
                       WHERE ticket_id = :'ticket' AND project_stage_id = :'next_stage' AND status = 'held'),
    '§4 on arrival the reservation is held at its bought 80 000, not the new 95 000');
ROLLBACK TO reserve;

ROLLBACK;
