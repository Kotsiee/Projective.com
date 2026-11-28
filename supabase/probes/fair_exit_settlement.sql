-- fair_exit_settlement.sql — probe for ending a stage under Fair Exit (Decision #198), with its floors and
-- contest windows (Decision #594, PM-WP4a).
--
-- The preview and the door read one quote (projects.fn_fair_exit_quote), so the confirmation's figures
-- are exactly what settles. The client picks a tier from {0, 25, 50, 75, 100}; each ticket settles at the
-- higher of that pick and its server-derived floor (projects.fn_fair_exit_floor: the elapsed share of the
-- stage clock, or the work on file), so the pick can only raise what the work has earned. The door closes
-- the tickets left on the stage as `cancelled` and tells both sides at once, refunds a prepaid (unclaimed)
-- ticket whole at once, and opens a 48-hour contest window on every other held escrow, which stays `held`
-- until projects.fn_settle_fair_exit_windows settles it: tier 0 as a whole, fee-free refund, any other
-- tier as the tier's share net of the fee with the rest refunded to the payer.
-- Seeded fixture: the team stage on prj-xghufr2r5b — two held escrows of 2,250,000 USD minor at a 500 bp
-- fee. The ticket in review has a submission awaiting review (floor 100, `final_submission`); the one in
-- progress has none (floor 0, `elapsed_under_25`, the stage clock pinned to this transaction).
-- One transaction, ROLLED BACK.
-- Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/fair_exit_settlement.sql
\set ON_ERROR_STOP on
\set QUIET on
\set stage '2756102c-7332-4015-a56f-147ee334fc4f'
\set project '7f930a97-cfa8-4784-a7d0-61c913c2f3ce'
\set owner '292e1827-f189-4f34-ab35-27c9f0320926'
\set t_review 'bf5e3149-b68d-4bae-acf5-c7576b0d386c'
\set t_progress 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9'
\set e_review '7db54224-7d35-488f-a6ea-faf62685e4a1'
\set e_progress '7cb54091-7a35-43d6-a9ea-ffaf2785e634'
\set assignee_a '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd'
\set assignee_b 'c7173d3f-8b15-4876-afbf-499d17513a44'

BEGIN;

CREATE FUNCTION pg_temp.credited(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $f$
    SELECT (SELECT COALESCE(SUM(amount_cents), 0) FROM finance.pending_releases WHERE escrow_id = p_escrow)
         + (SELECT COALESCE(SUM(t.amount_cents), 0) FROM finance.transactions t
             WHERE t.direction = 'credit' AND t.ref_table = 'escrows' AND t.ref_id = p_escrow
               AND t.reason <> 'fair_exit_refund' AND t.reason <> 'escrow_refund'
               AND NOT EXISTS (SELECT 1 FROM finance.pending_releases pr WHERE pr.transaction_id = t.id))
$f$;
CREATE FUNCTION pg_temp.refunded(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $f$
    SELECT COALESCE(SUM(t.amount_cents), 0) FROM finance.transactions t
     WHERE t.direction = 'credit' AND t.ref_table = 'escrows' AND t.ref_id = p_escrow
       AND t.reason IN ('fair_exit_refund', 'escrow_refund')
$f$;
CREATE FUNCTION pg_temp.tier(p_preview jsonb, p_tier int) RETURNS jsonb LANGUAGE sql AS $f$
    SELECT q FROM jsonb_array_elements(p_preview->'tiers') q WHERE (q->>'tier')::int = p_tier
$f$;
CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'ASSERT FAILED: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $f$;

SELECT pg_temp.check((SELECT count(*) = 2 FROM finance.escrows WHERE project_stage_id = :'stage' AND status = 'held'
                       AND amount_cents = 2250000 AND payee_type = 'team'), 'fixture: two held team escrows of 2,250,000');
SELECT pg_temp.check((SELECT bool_and(finance.fn_escrow_fee_bp(payer_business_id, payer_user_id) = 500)
                        FROM finance.escrows WHERE project_stage_id = :'stage'), 'fixture: payer fee 500 bp');
-- The stage clock and its deadline are pinned to this transaction, so the elapsed share is 0 whatever
-- day the seed ran (as postgres: `started_at` is derived, and no client may move it).
UPDATE projects.project_stages SET started_at = now(), file_due_date = now() + interval '10 days'
 WHERE id = :'stage';
SELECT pg_temp.check((SELECT (floor_tier, basis) = (100, 'final_submission'::text)
                        FROM projects.fn_fair_exit_floor(:'t_review', :'stage')),
    'fixture: the ticket in review floors at 100 (a submission awaits review)');
SELECT pg_temp.check((SELECT (floor_tier, basis) = (0, 'elapsed_under_25'::text)
                        FROM projects.fn_fair_exit_floor(:'t_progress', :'stage')),
    'fixture: the ticket in progress floors at 0 (under 25% of the stage elapsed)');

-- ── S. the split arithmetic ──────────────────────────────────────────────────────────────────────
SELECT pg_temp.check((SELECT (share_cents, fee_cents, payout_cents, refund_cents) = (1125000::bigint, 56250::bigint, 1068750::bigint, 1125000::bigint)
                        FROM finance.fn_fair_exit_split(2250000, 5000, 500)), 'S split: 50% of 2,250,000 at 500 bp');
SELECT pg_temp.check((SELECT (share_cents, fee_cents, payout_cents, refund_cents) = (33::bigint, 1::bigint, 32::bigint, 100::bigint)
                        FROM finance.fn_fair_exit_split(133, 2500, 500)), 'S split: truncates (133 at 25% / 500 bp)');

-- ── A. preview, then exit at 50%: the floor raises the ticket in review to 100 ────────────────────
SAVEPOINT a;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.preview_stage_fair_exit(:'project', :'stage') AS preview \gset
RESET ROLE;

SELECT pg_temp.check((:'preview'::jsonb->>'exitable')::boolean AND :'preview'::jsonb->'blocked' = 'null'::jsonb,
    'A preview: exitable, not blocked');
SELECT pg_temp.check((:'preview'::jsonb->>'held_cents')::bigint = 4500000 AND (:'preview'::jsonb->>'currency') = 'USD',
    'A preview: held 4,500,000 USD');
SELECT pg_temp.check((:'preview'::jsonb->>'tickets_to_cancel')::int = 2, 'A preview: 2 tickets to cancel');
SELECT pg_temp.check((SELECT array_agg((q->>'tier')::int ORDER BY n) FROM jsonb_array_elements(:'preview'::jsonb->'tiers') WITH ORDINALITY x(q, n))
                     = ARRAY[0, 25, 50, 75, 100], 'A preview: five tiers, 0 to 100');
SELECT pg_temp.check((SELECT count(*) = 2
                             AND bool_and(CASE f->>'ticket_id'
                                              WHEN :'t_review' THEN (f->>'floor_tier')::int = 100 AND f->>'basis' = 'final_submission'
                                              WHEN :'t_progress' THEN (f->>'floor_tier')::int = 0 AND f->>'basis' = 'elapsed_under_25'
                                          END)
                        FROM jsonb_array_elements(:'preview'::jsonb->'floors') f)
                 AND (:'preview'::jsonb->>'lowest_floor')::int = 0 AND (:'preview'::jsonb->>'contest_hours')::int = 48,
    'A preview: floors 100 (final submission) and 0 (under 25% elapsed), lowest 0, a 48-hour contest window');
SELECT pg_temp.check((SELECT (q->>'freelancer_paid_cents')::bigint = 2137500 AND (q->>'fee_cents')::bigint = 112500
                             AND (q->>'client_refunded_cents')::bigint = 2250000 AND (q->>'raised_count')::int = 1
                        FROM pg_temp.tier(:'preview'::jsonb, 0) q), 'A preview: 0% → 2,137,500 / 112,500 / 2,250,000 (the floor pays the work in review)');
SELECT pg_temp.check((SELECT (q->>'freelancer_paid_cents')::bigint = 2671875 AND (q->>'fee_cents')::bigint = 140625
                             AND (q->>'client_refunded_cents')::bigint = 1687500 AND (q->>'raised_count')::int = 1
                        FROM pg_temp.tier(:'preview'::jsonb, 25) q), 'A preview: 25% → 2,671,875 / 140,625 / 1,687,500');
SELECT pg_temp.check((SELECT (q->>'freelancer_paid_cents')::bigint = 3206250 AND (q->>'fee_cents')::bigint = 168750
                             AND (q->>'client_refunded_cents')::bigint = 1125000 AND (q->>'raised_count')::int = 1
                        FROM pg_temp.tier(:'preview'::jsonb, 50) q), 'A preview: 50% → 3,206,250 / 168,750 / 1,125,000');
SELECT pg_temp.check((SELECT (q->>'freelancer_paid_cents')::bigint = 3740625 AND (q->>'fee_cents')::bigint = 196875
                             AND (q->>'client_refunded_cents')::bigint = 562500 AND (q->>'raised_count')::int = 1
                        FROM pg_temp.tier(:'preview'::jsonb, 75) q), 'A preview: 75% → 3,740,625 / 196,875 / 562,500');
SELECT pg_temp.check((SELECT (q->>'freelancer_paid_cents')::bigint = 4275000 AND (q->>'fee_cents')::bigint = 225000
                             AND (q->>'client_refunded_cents')::bigint = 0 AND (q->>'raised_count')::int = 0
                        FROM pg_temp.tier(:'preview'::jsonb, 100) q), 'A preview: 100% → 4,275,000 / 225,000 / 0');
SELECT pg_temp.check((SELECT bool_and((q->>'freelancer_paid_cents')::bigint + (q->>'fee_cents')::bigint
                                      + (q->>'client_refunded_cents')::bigint = 4500000)
                        FROM jsonb_array_elements(:'preview'::jsonb->'tiers') q), 'A preview: every tier accounts for all 4,500,000');
SELECT pg_temp.check((SELECT count(*) = 2 FROM finance.escrows WHERE project_stage_id = :'stage' AND status = 'held'),
    'A preview: moved nothing');

SET LOCAL ROLE authenticated;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 50) AS exit_result \gset
RESET ROLE;

SELECT pg_temp.check((:'exit_result'::jsonb->>'freelancer_paid_cents') = (pg_temp.tier(:'preview'::jsonb, 50)->>'freelancer_paid_cents')
                 AND (:'exit_result'::jsonb->>'fee_cents') = (pg_temp.tier(:'preview'::jsonb, 50)->>'fee_cents')
                 AND (:'exit_result'::jsonb->>'client_refunded_cents') = (pg_temp.tier(:'preview'::jsonb, 50)->>'client_refunded_cents'),
    'A exit: reports exactly the previewed 50% figures (what the windows will settle)');
SELECT pg_temp.check((:'exit_result'::jsonb->>'cancelled_count')::int = 2 AND (:'exit_result'::jsonb->>'tickets_cancelled')::int = 2,
    'A exit: 2 escrowed tickets ended, 2 tickets closed');
SELECT pg_temp.check((:'exit_result'::jsonb->>'windows_opened')::int = 2 AND (:'exit_result'::jsonb->>'refunded_now_cents')::bigint = 0
                 AND (:'exit_result'::jsonb->>'settles_at')::timestamptz = now() + interval '48 hours',
    'A exit: two contest windows opened, settling in 48 hours; nothing refunded yet');
-- The windows table has RLS on and no client privilege: read as postgres.
SELECT pg_temp.check((SELECT count(*) = 2 AND bool_and(status = 'open' AND exit_kind = 'stage' AND chosen_tier = 50
                                                       AND stage_id = :'stage' AND ends_at = now() + interval '48 hours')
                        FROM projects.fair_exit_windows WHERE escrow_id IN (:'e_review', :'e_progress')),
    'A window: one open window per held escrow, chosen 50, closing in 48 hours');
SELECT pg_temp.check((SELECT (ticket_id, floor_tier, basis, tier) = (:'t_review'::uuid, 100, 'final_submission'::text, 100)
                        FROM projects.fair_exit_windows WHERE escrow_id = :'e_review')
                 AND (SELECT (ticket_id, floor_tier, basis, tier) = (:'t_progress'::uuid, 0, 'elapsed_under_25'::text, 50)
                        FROM projects.fair_exit_windows WHERE escrow_id = :'e_progress'),
    'A window: the ticket in review settles at its floor 100, the one in progress at the chosen 50');
SELECT pg_temp.check((SELECT count(*) = 2 FROM finance.escrows WHERE project_stage_id = :'stage' AND status = 'held')
                 AND pg_temp.credited(:'e_review') + pg_temp.credited(:'e_progress')
                     + pg_temp.refunded(:'e_review') + pg_temp.refunded(:'e_progress') = 0,
    'A exit: both escrows stay held through the window; nothing paid or refunded yet');
SELECT pg_temp.check((SELECT status = 'cancelled' FROM projects.project_stages WHERE id = :'stage'), 'A exit: stage cancelled');
SELECT pg_temp.check((SELECT bool_and(status = 'cancelled') FROM projects.tickets WHERE id IN (:'t_review', :'t_progress')),
    'A exit: both tickets cancelled (terminal) at once');
SELECT pg_temp.check((SELECT bool_and(current_assignee_id IS NOT NULL) FROM projects.tickets WHERE id IN (:'t_review', :'t_progress')),
    'A exit: assignees kept for the record');
SELECT pg_temp.check((SELECT count(*) = 2 FROM projects.ticket_history
                       WHERE ticket_id IN (:'t_review', :'t_progress') AND changes->>'reason' = 'fair_exit'
                         AND new_status = 'cancelled'
                         AND (changes->>'settle_tier')::int = CASE WHEN ticket_id = :'t_review'::uuid THEN 100 ELSE 50 END),
    'A exit: ticket_history row per closed ticket, naming the tier it settles at');
-- The team's split recipients are only known once the money splits (finance.payout_splits), so they are
-- told at settlement (A settle, below); at the exit the assignees are.
SELECT pg_temp.check((SELECT count(DISTINCT user_id) = 2 FROM comms.notifications
                       WHERE entity_id = :'stage' AND type = 'stage.cancelled' AND user_id IN (:'assignee_a', :'assignee_b')),
    'A exit: both assignees notified');
SELECT pg_temp.check((SELECT count(*) = 1 FROM comms.notifications
                       WHERE entity_id = :'stage' AND type = 'stage.cancelled' AND user_id = :'owner'),
    'A exit: client (owner) notified once');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM comms.notifications
                              WHERE entity_id = :'stage' AND type = 'stage.cancelled' AND user_id = :'assignee_a'
                                AND body LIKE '%paid 100\% of its held escrow when the 48-hour contest window closes%')
                 AND EXISTS (SELECT 1 FROM comms.notifications
                              WHERE entity_id = :'stage' AND type = 'stage.cancelled' AND user_id = :'assignee_b'
                                AND body LIKE '%paid 50\% of its held escrow when the 48-hour contest window closes%'),
    'A exit: each assignee told the tier their ticket settles at and when the contest window closes');

SET LOCAL ROLE authenticated;
SELECT projects.preview_stage_fair_exit(:'project', :'stage') AS after \gset
RESET ROLE;
SELECT pg_temp.check(NOT (:'after'::jsonb->>'exitable')::boolean AND (:'after'::jsonb->>'blocked') = 'settled',
    'A after: preview says settled');

DO $d$ BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM projects.cancel_stage_fair_exit('7f930a97-cfa8-4784-a7d0-61c913c2f3ce', '2756102c-7332-4015-a56f-147ee334fc4f', 50);
    RAISE EXCEPTION 'ASSERT FAILED: second exit was not refused';
EXCEPTION WHEN object_not_in_prerequisite_state THEN
    RAISE NOTICE '%', ('ok  A refuse: second exit refused (' || SQLERRM || ')');
END $d$;
RESET ROLE;

-- The contest window: nothing settles before it closes; once it has, the sweep settles each ticket at
-- its window's tier.
SELECT projects.fn_settle_fair_exit_windows(now() + interval '47 hours') AS swept_early \gset
SELECT pg_temp.check(:swept_early = 0 AND (SELECT count(*) = 2 FROM finance.escrows WHERE project_stage_id = :'stage' AND status = 'held'),
    'A sweep: nothing settles while the window is open');
SELECT projects.fn_settle_fair_exit_windows(now() + interval '49 hours') AS swept \gset
SELECT pg_temp.check(:swept = 2, 'A sweep: both tickets settle once the window has closed');
SELECT pg_temp.check(pg_temp.credited(:'e_review') = 2137500 AND pg_temp.credited(:'e_progress') = 1068750,
    'A settle: each escrow paid its ticket''s tier net of the fee, once (members + vault, pending)');
SELECT pg_temp.check(pg_temp.refunded(:'e_review') = 0 AND pg_temp.refunded(:'e_progress') = 1125000,
    'A settle: the unearned half of the ticket in progress refunded to the payer, none of the one in review');
SELECT pg_temp.check((SELECT bool_and(e.status = 'released'
                                      AND pg_temp.credited(e.id) + e.platform_fee_cents + pg_temp.refunded(e.id) = e.amount_cents)
                        FROM finance.escrows e WHERE e.id IN (:'e_review', :'e_progress')),
    'A settle: both escrows released, paid + fee + refunded = held to the cent');
SELECT pg_temp.check((SELECT sum(pg_temp.credited(e.id)) = (pg_temp.tier(:'preview'::jsonb, 50)->>'freelancer_paid_cents')::bigint
                         AND sum(e.platform_fee_cents) = (pg_temp.tier(:'preview'::jsonb, 50)->>'fee_cents')::bigint
                         AND sum(pg_temp.refunded(e.id)) = (pg_temp.tier(:'preview'::jsonb, 50)->>'client_refunded_cents')::bigint
                        FROM finance.escrows e WHERE e.id IN (:'e_review', :'e_progress')),
    'A settle: what moved is exactly the previewed 50% quote');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM finance.escrows WHERE project_stage_id = :'stage' AND status = 'held')
                 AND (SELECT bool_and(status = 'settled' AND settled_by = 'window') FROM projects.fair_exit_windows
                       WHERE escrow_id IN (:'e_review', :'e_progress')),
    'A settle: nothing held; both windows settled by the window');
SELECT pg_temp.check((SELECT count(DISTINCT user_id) >= 3 FROM comms.notifications
                       WHERE entity_id IN (:'t_review', :'t_progress') AND type = 'fair_exit.settled' AND user_id <> :'owner'),
    'A settle: freelancer side told it settled (split recipients)');
SELECT pg_temp.check((SELECT count(*) = 2 FROM comms.notifications
                       WHERE entity_id IN (:'t_review', :'t_progress') AND type = 'fair_exit.settled' AND user_id = :'owner'),
    'A settle: client (owner) told once per ticket');
SELECT projects.fn_settle_fair_exit_windows(now() + interval '49 hours') AS swept_again \gset
SELECT pg_temp.check(:swept_again = 0, 'A sweep: a second run settles nothing');
ROLLBACK TO a;

-- ── B. a payee may neither preview nor exit ──────────────────────────────────────────────────────
SAVEPOINT b;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'assignee_a', 'role', 'authenticated')::text, true);
DO $d$ BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM projects.preview_stage_fair_exit('7f930a97-cfa8-4784-a7d0-61c913c2f3ce', '2756102c-7332-4015-a56f-147ee334fc4f');
    RAISE EXCEPTION 'ASSERT FAILED: payee preview was not refused';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE '%', ('ok  B refuse: payee preview refused (' || SQLERRM || ')');
END $d$;
RESET ROLE;
DO $d$ BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM projects.cancel_stage_fair_exit('7f930a97-cfa8-4784-a7d0-61c913c2f3ce', '2756102c-7332-4015-a56f-147ee334fc4f', 75);
    RAISE EXCEPTION 'ASSERT FAILED: payee exit was not refused';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE '%', ('ok  B refuse: payee exit refused (' || SQLERRM || ')');
END $d$;
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) = 2 FROM finance.escrows WHERE project_stage_id = :'stage' AND status = 'held'),
    'B: nothing moved');
ROLLBACK TO b;

-- ── C. a prepaid, unclaimed ticket is refunded whole at once, at every tier ──────────────────────
-- The ticket in review is made the unclaimed one: nobody bound means nothing earned, whatever is on file
-- (its floor reads `unclaimed_prepaid`), and the claimed ticket in progress floors at 0, so the chosen 75
-- is what its window settles.
SAVEPOINT c;
UPDATE finance.escrows SET payee_id = NULL, payee_type = NULL WHERE id = :'e_review';
SELECT pg_temp.check((SELECT (floor_tier, basis) = (0, 'unclaimed_prepaid'::text)
                        FROM projects.fn_fair_exit_floor(:'t_review', :'stage')),
    'C fixture: an unclaimed prepaid ticket floors at 0, its submission notwithstanding');
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.preview_stage_fair_exit(:'project', :'stage') AS preview_c \gset
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 75) AS exit_c \gset
RESET ROLE;
SELECT pg_temp.check((SELECT (q->>'prepaid_cents')::bigint = 2250000 AND (q->>'freelancer_paid_cents')::bigint = 1603125
                             AND (q->>'client_refunded_cents')::bigint = 2812500
                        FROM pg_temp.tier(:'preview_c'::jsonb, 75) q), 'C preview: 75% pays only the claimed ticket, prepaid back whole');
SELECT pg_temp.check((SELECT bool_and((q->>'prepaid_cents')::bigint = 2250000) FROM jsonb_array_elements(:'preview_c'::jsonb->'tiers') q)
                 AND (:'preview_c'::jsonb->>'lowest_floor')::int = 0,
    'C preview: the prepaid ticket comes back whole at every tier and holds no tier up');
SELECT pg_temp.check((:'exit_c'::jsonb->>'freelancer_paid_cents')::bigint = 1603125
                 AND (:'exit_c'::jsonb->>'client_refunded_cents')::bigint = 2812500
                 AND (:'exit_c'::jsonb->>'refunded_now_cents')::bigint = 2250000
                 AND (:'exit_c'::jsonb->>'windows_opened')::int = 1, 'C exit: reports the previewed figures; the prepaid 2,250,000 back now, one window');
SELECT pg_temp.check((SELECT status = 'refunded' FROM finance.escrows WHERE id = :'e_review')
                 AND pg_temp.refunded(:'e_review') = 2250000 AND pg_temp.credited(:'e_review') = 0
                 AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows WHERE escrow_id = :'e_review'),
    'C exit: prepaid escrow refunded whole at once, nobody paid, no window');
SELECT pg_temp.check((SELECT status = 'held' FROM finance.escrows WHERE id = :'e_progress')
                 AND (SELECT (status, tier) = ('open'::text, 75) FROM projects.fair_exit_windows WHERE escrow_id = :'e_progress'),
    'C exit: the claimed escrow waits out its window at 75');
SELECT projects.fn_settle_fair_exit_windows(now() + interval '49 hours') AS swept_c \gset
SELECT pg_temp.check(:swept_c = 1, 'C sweep: the claimed ticket settles once its window has closed');
SELECT pg_temp.check(pg_temp.credited(:'e_progress') = 1603125 AND pg_temp.refunded(:'e_progress') = 562500
                 AND (SELECT platform_fee_cents = 84375 FROM finance.escrows WHERE id = :'e_progress'),
    'C settle: claimed escrow split 75/25 net of fee (1,603,125 + 84,375 + 562,500)');
ROLLBACK TO c;

-- ── D. nothing held, and an invalid tier ─────────────────────────────────────────────────────────
SAVEPOINT d;
UPDATE finance.escrows SET status = 'refunded' WHERE project_stage_id = :'stage';
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.preview_stage_fair_exit(:'project', :'stage') AS preview_d \gset
RESET ROLE;
SELECT pg_temp.check(NOT (:'preview_d'::jsonb->>'exitable')::boolean AND (:'preview_d'::jsonb->>'blocked') = 'nothing_held',
    'D preview: nothing held → blocked');
ROLLBACK TO d;

SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, true);
DO $d$ BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM projects.cancel_stage_fair_exit('7f930a97-cfa8-4784-a7d0-61c913c2f3ce', '2756102c-7332-4015-a56f-147ee334fc4f', 40);
    RAISE EXCEPTION 'ASSERT FAILED: tier 40 was not refused';
EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE '%', ('ok  D refuse: tier 40 refused (' || SQLERRM || ')');
END $d$;
RESET ROLE;

-- ── E. exit at 0%: the floor still pays the work in review; the rest comes back whole, fee-free ────
SAVEPOINT e;
SET LOCAL ROLE authenticated;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 0) AS exit_e \gset
RESET ROLE;
SELECT pg_temp.check((:'exit_e'::jsonb->>'freelancer_paid_cents') = (pg_temp.tier(:'preview'::jsonb, 0)->>'freelancer_paid_cents')
                 AND (:'exit_e'::jsonb->>'fee_cents') = (pg_temp.tier(:'preview'::jsonb, 0)->>'fee_cents')
                 AND (:'exit_e'::jsonb->>'client_refunded_cents') = (pg_temp.tier(:'preview'::jsonb, 0)->>'client_refunded_cents'),
    'E exit: reports exactly the previewed 0% figures');
SELECT pg_temp.check((SELECT (chosen_tier, tier) = (0, 100) FROM projects.fair_exit_windows WHERE escrow_id = :'e_review')
                 AND (SELECT (chosen_tier, tier) = (0, 0) FROM projects.fair_exit_windows WHERE escrow_id = :'e_progress'),
    'E window: the pick of 0 is raised to the floor 100 on the ticket in review, 0 on the one in progress');
SELECT projects.fn_settle_fair_exit_windows(now() + interval '49 hours') AS swept_e \gset
SELECT pg_temp.check(:swept_e = 2, 'E sweep: both tickets settle');
SELECT pg_temp.check((SELECT status = 'refunded' AND COALESCE(platform_fee_cents, 0) = 0 FROM finance.escrows WHERE id = :'e_progress')
                 AND pg_temp.refunded(:'e_progress') = 2250000 AND pg_temp.credited(:'e_progress') = 0
                 AND (SELECT count(*) = 1 FROM finance.transactions t
                       WHERE t.ref_table = 'escrows' AND t.ref_id = :'e_progress' AND t.direction = 'credit'
                         AND t.reason = 'escrow_refund' AND t.amount_cents = 2250000),
    'E settle: tier 0 is a whole, fee-free refund (escrow_refund)');
SELECT pg_temp.check((SELECT status = 'released' AND platform_fee_cents = 112500 FROM finance.escrows WHERE id = :'e_review')
                 AND pg_temp.credited(:'e_review') = 2137500 AND pg_temp.refunded(:'e_review') = 0,
    'E settle: the floor paid the work in review in full, net of fee (2,137,500 + 112,500)');
ROLLBACK TO e;

-- ── F. the floor (projects.fn_fair_exit_floor) ───────────────────────────────────────────────────
SAVEPOINT f;
UPDATE projects.project_stages SET started_at = now() - interval '5 days', file_due_date = now() + interval '5 days'
 WHERE id = :'stage';
SELECT pg_temp.check((SELECT (floor_tier, basis) = (50, 'elapsed_mid'::text) FROM projects.fn_fair_exit_floor(:'t_progress', :'stage'))
                 AND (SELECT (floor_tier, basis) = (100, 'final_submission'::text) FROM projects.fn_fair_exit_floor(:'t_review', :'stage')),
    'F floor: half the stage elapsed → 50; a submission awaiting review → 100');
UPDATE projects.project_stages SET started_at = now() - interval '9 days', file_due_date = now() + interval '1 day'
 WHERE id = :'stage';
SELECT pg_temp.check((SELECT (floor_tier, basis) = (100, 'elapsed_over_75'::text) FROM projects.fn_fair_exit_floor(:'t_progress', :'stage')),
    'F floor: over 75% of the stage elapsed → 100');
UPDATE projects.project_stages SET started_at = now() - interval '1 day', file_due_date = now() + interval '30 days'
 WHERE id = :'stage';
-- A ticket due date needs the project's deadline-bonus terms (projects.fn_enforce_ticket_due_date).
UPDATE projects.projects SET allow_deadline_bonuses = true WHERE id = :'project';
UPDATE projects.tickets SET due_date = now() + interval '1 hour' WHERE id = :'t_progress';
SELECT pg_temp.check((SELECT (floor_tier, basis) = (100, 'elapsed_over_75'::text) FROM projects.fn_fair_exit_floor(:'t_progress', :'stage')),
    'F floor: the ticket''s own due date wins over the stage''s');
UPDATE projects.tickets SET due_date = NULL WHERE id = :'t_progress';
UPDATE projects.project_stages SET started_at = NULL WHERE id = :'stage';
SELECT pg_temp.check((SELECT (floor_tier, basis) = (50, 'submission_on_file'::text) FROM projects.fn_fair_exit_floor(:'t_review', :'stage'))
                 AND (SELECT (floor_tier, basis) = (0, 'nothing_delivered'::text) FROM projects.fn_fair_exit_floor(:'t_progress', :'stage')),
    'F floor: with no stage clock, a submission on file → 50, nothing delivered → 0');
UPDATE projects.stage_submissions SET status = 'draft' WHERE ticket_id = :'t_review' AND project_stage_id = :'stage';
SELECT pg_temp.check((SELECT (floor_tier, basis) = (0, 'nothing_delivered'::text) FROM projects.fn_fair_exit_floor(:'t_review', :'stage')),
    'F floor: a draft never counts');
ROLLBACK TO f;

-- ── G. grants ────────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(has_function_privilege('authenticated', 'projects.preview_stage_fair_exit(uuid, uuid)', 'EXECUTE')
                 AND NOT has_function_privilege('anon', 'projects.preview_stage_fair_exit(uuid, uuid)', 'EXECUTE'),
    'G: preview executable by authenticated only');
SELECT pg_temp.check(NOT has_function_privilege('authenticated', 'projects.fn_fair_exit_quote(uuid, integer)', 'EXECUTE')
                 AND NOT has_function_privilege('anon', 'projects.fn_fair_exit_quote(uuid, integer)', 'EXECUTE'),
    'G: quote is internal');
SELECT pg_temp.check(NOT has_function_privilege('authenticated', 'finance.fn_fair_exit_split(bigint, integer, integer)', 'EXECUTE'),
    'G: split helper is internal');
SELECT pg_temp.check(NOT has_function_privilege('authenticated', 'projects.fn_fair_exit_floor(uuid, uuid)', 'EXECUTE')
                 AND NOT has_function_privilege('anon', 'projects.fn_fair_exit_floor(uuid, uuid)', 'EXECUTE'),
    'G: floor is internal');
SELECT pg_temp.check(has_function_privilege('service_role', 'projects.fn_settle_fair_exit_windows(timestamptz, integer)', 'EXECUTE')
                 AND NOT has_function_privilege('authenticated', 'projects.fn_settle_fair_exit_windows(timestamptz, integer)', 'EXECUTE')
                 AND NOT has_function_privilege('anon', 'projects.fn_settle_fair_exit_windows(timestamptz, integer)', 'EXECUTE'),
    'G: the window sweep is the service role''s alone');
SELECT pg_temp.check(NOT has_table_privilege('authenticated', 'projects.fair_exit_windows', 'SELECT')
                 AND NOT has_table_privilege('anon', 'projects.fair_exit_windows', 'SELECT'),
    'G: no client reads the windows table');

ROLLBACK;
