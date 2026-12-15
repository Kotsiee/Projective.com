-- fair_exit_floor.sql — probe for PM-WP4a: a Fair Exit pays at least what the work has earned (Decision
-- #338 ruling P1), per stage, per ticket or on a project cancel, and holds each escrow for its 48-hour
-- contest window first (Decision #594).
--
-- The floor (projects.fn_fair_exit_floor) is derived from the stage clock (`started_at`) and the deadline,
-- else from the submissions; the client's tier only raises it. Every door opens one
-- projects.fair_exit_windows row per held escrow instead of settling; the sweep
-- (projects.fn_settle_fair_exit_windows) settles an uncontested window once it closes, and a contest
-- opens a ticket dispute that alone settles it. The payee's commission is charged on the share the exit
-- pays (USD: 12% of the first 130,000 this client has released to them, 10% to 520,000, 8% above), and
-- the client's service fee (3.5%, at most 6,400) is earned in that same share, the rest of it returned
-- (Decision #764). Seeded fixtures: prj-ummvtuay59's stage (one freelancer ticket in progress, 240,000
-- USD minor and its 6,400 service fee held, nothing released to that freelancer before) and
-- prj-xghufr2r5b's team stage (two tickets of 2,250,000 and 6,400, 3,000,000 already released to that
-- team). One transaction, ROLLED BACK.
-- Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/fair_exit_floor.sql
\set ON_ERROR_STOP on
\set QUIET on
\set project '5210c27e-66e4-45c1-a142-01dcaf55d1d7'
\set stage 'e0ee3319-8fc2-4698-a9a6-a7239da82cb2'
\set ticket 'ecc69a9e-46e9-435d-ae63-70e0fc1d2117'
\set client '1fee216e-a637-4619-a90a-4ae03bb1ed8b'
\set payee '45a4c6ae-d818-45fd-a62b-db44f1f69eab'
\set b_project '7f930a97-cfa8-4784-a7d0-61c913c2f3ce'
\set b_stage '2756102c-7332-4015-a56f-147ee334fc4f'
\set b_client '292e1827-f189-4f34-ab35-27c9f0320926'
\set t_review 'bf5e3149-b68d-4bae-acf5-c7576b0d386c'
\set t_work 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9'
\set p_review '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd'
\set s_stage 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81'
\set s_ticket '1d760dab-1897-4fce-a303-8ae991eebddc'
\set s_sub 'd3022839-7267-476c-a5b3-a2af45fe55c2'

BEGIN;

-- Escrow ids are minted at seed time, so they are read here by their tickets.
SELECT id AS escrow FROM finance.escrows WHERE ticket_id = :'ticket' AND status = 'held' \gset
SELECT id AS e_review FROM finance.escrows WHERE ticket_id = :'t_review' AND status = 'held' \gset
SELECT id AS e_work FROM finance.escrows WHERE ticket_id = :'t_work' AND status = 'held' \gset

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'ASSERT FAILED: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $f$;
CREATE FUNCTION pg_temp.floor(p_ticket uuid, p_stage uuid) RETURNS text LANGUAGE sql AS $f$
    SELECT f.floor_tier || ':' || f.basis FROM projects.fn_fair_exit_floor(p_ticket, p_stage) f
$f$;
-- What an escrow paid its payee (the pending window), gave back to its payer, and returned of the
-- payer's service fee.
CREATE FUNCTION pg_temp.paid(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $f$
    SELECT COALESCE(SUM(amount_cents), 0)::bigint FROM finance.pending_releases WHERE escrow_id = p_escrow
$f$;
CREATE FUNCTION pg_temp.refunded(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $f$
    SELECT COALESCE(SUM(t.amount_cents), 0)::bigint FROM finance.transactions t
     WHERE t.direction = 'credit' AND t.ref_table = 'escrows' AND t.ref_id = p_escrow
       AND t.reason IN ('fair_exit_refund', 'escrow_refund', 'service_fee_refund')
$f$;
CREATE FUNCTION pg_temp.service_fee_back(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $f$
    SELECT COALESCE(SUM(t.amount_cents), 0)::bigint FROM finance.transactions t
     WHERE t.direction = 'credit' AND t.ref_table = 'escrows' AND t.ref_id = p_escrow
       AND t.reason = 'service_fee_refund'
$f$;
CREATE FUNCTION pg_temp.tier(p_preview jsonb, p_tier int) RETURNS jsonb LANGUAGE sql AS $f$
    SELECT q FROM jsonb_array_elements(p_preview->'tiers') q WHERE (q->>'tier')::int = p_tier
$f$;
-- Puts the fixture stage `p_elapsed` of the way through a 10-day span ending in the future.
CREATE FUNCTION pg_temp.elapsed(p_stage uuid, p_elapsed numeric) RETURNS void LANGUAGE sql AS $f$
    UPDATE projects.project_stages
       SET started_at = now() - make_interval(secs => p_elapsed * 864000),
           file_due_date = now() + make_interval(secs => (1 - p_elapsed) * 864000),
           file_duration_mode = 'fixed_deadline'
     WHERE id = p_stage
$f$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text), pg_temp.tier(jsonb, int) TO authenticated;

SELECT pg_temp.check((SELECT e.status = 'held' AND e.amount_cents = 240000 AND e.client_fee_cents = 6400
                             AND e.currency = 'USD' AND e.payee_type = 'freelancer'
                             AND NOT EXISTS (SELECT 1 FROM finance.client_seller_totals c
                                              WHERE c.client_id = COALESCE(e.payer_business_id, e.payer_user_id)
                                                AND c.seller_id = e.payee_id)
                        FROM finance.escrows e WHERE e.id = :'escrow'),
    'fixture: 240,000 and a 6,400 service fee held for one freelancer this client has released nothing to');
SELECT pg_temp.check((SELECT e.status = 'held' AND e.amount_cents = 2250000 AND e.client_fee_cents = 6400
                             AND c.released_total_minor = 3000000
                        FROM finance.escrows e
                        JOIN finance.client_seller_totals c ON c.client_id = e.payer_business_id AND c.seller_id = e.payee_id
                                                           AND c.currency = e.currency
                       WHERE e.id = :'e_work'),
    'fixture: 2,250,000 and a 6,400 service fee held for a team already past the 8% bracket');

-- ── K. the stage clock ───────────────────────────────────────────────────────────────────────────
SAVEPOINT k;
UPDATE projects.project_stages SET started_at = NULL WHERE id = :'stage';
UPDATE projects.tickets SET status = 'claimed' WHERE id = :'ticket';
SELECT pg_temp.check((SELECT started_at IS NULL FROM projects.project_stages WHERE id = :'stage'),
    'K the stage has not started while its ticket is only claimed');
UPDATE projects.tickets SET status = 'in_progress' WHERE id = :'ticket';
SELECT pg_temp.check((SELECT started_at = now() FROM projects.project_stages WHERE id = :'stage'),
    'K the first ticket into work stamps started_at');
UPDATE projects.project_stages SET started_at = now() - interval '3 days' WHERE id = :'stage';
UPDATE projects.tickets SET status = 'in_review' WHERE id = :'ticket';
SELECT pg_temp.check((SELECT started_at = now() - interval '3 days' FROM projects.project_stages WHERE id = :'stage'),
    'K moving on through work does not move it');
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$
BEGIN
    UPDATE projects.project_stages SET started_at = now() WHERE id = 'e0ee3319-8fc2-4698-a9a6-a7239da82cb2';
    RAISE EXCEPTION 'ASSERT FAILED: K a client rewrote the stage clock';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  K a client cannot write started_at (42501)';
END $d$;
RESET ROLE;
ROLLBACK TO SAVEPOINT k;

-- ── F. the floor ─────────────────────────────────────────────────────────────────────────────────
SAVEPOINT f;
DELETE FROM projects.stage_submissions WHERE ticket_id = :'ticket' AND project_stage_id = :'stage';
SELECT pg_temp.elapsed(:'stage', 0.40);
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '50:elapsed_mid', 'F 40 % elapsed → 50 (elapsed_mid)');
SELECT pg_temp.elapsed(:'stage', 0.10);
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '0:elapsed_under_25', 'F 10 % elapsed → 0');
SELECT pg_temp.elapsed(:'stage', 0.90);
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '100:elapsed_over_75', 'F 90 % elapsed → 100');
SELECT pg_temp.elapsed(:'stage', 0.25);
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '50:elapsed_mid', 'F exactly 25 % → 50');
SELECT pg_temp.elapsed(:'stage', 0.75);
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '50:elapsed_mid', 'F exactly 75 % → 50');
UPDATE projects.project_stages SET started_at = now() - interval '1 day', file_due_date = now() - interval '2 days' WHERE id = :'stage';
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '100:elapsed_over_75', 'F a deadline before the start counts as fully elapsed');
UPDATE projects.project_stages
   SET started_at = now() - interval '4 days', file_due_date = now() + interval '60 days',
       file_duration_mode = 'relative_duration', file_duration_days = 10
 WHERE id = :'stage';
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '50:elapsed_mid', 'F a relative duration counts from the start (4 of 10 days)');
UPDATE projects.project_stages SET file_duration_mode = 'fixed_deadline', file_due_date = now() + interval '60 days' WHERE id = :'stage';
UPDATE projects.projects SET allow_deadline_bonuses = true WHERE id = :'project';
UPDATE projects.tickets SET due_date = now() + interval '1 day' WHERE id = :'ticket';
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '100:elapsed_over_75', 'F a ticket''s own due date is its deadline (4 of 5 days)');
UPDATE projects.tickets SET due_date = NULL WHERE id = :'ticket';
UPDATE projects.project_stages SET file_duration_mode = 'no_due_date' WHERE id = :'stage';
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '0:nothing_delivered', 'F no deadline, nothing sent → 0');

-- The submissions decide without a deadline; with one, a submission awaiting review is final (100).
SELECT pg_temp.check(pg_temp.floor(:'s_ticket', :'s_stage') IN ('100:final_submission', '50:submission_on_file'),
    'F seeded pending submission (fixture)');
UPDATE projects.project_stages SET started_at = NULL WHERE id = :'s_stage';
SELECT pg_temp.check(pg_temp.floor(:'s_ticket', :'s_stage') = '50:submission_on_file', 'F no clock, a pending submission → 50');
UPDATE projects.stage_submissions SET status = 'revisions_requested' WHERE id = :'s_sub';
SELECT pg_temp.check(pg_temp.floor(:'s_ticket', :'s_stage') = '50:submission_on_file', 'F no clock, one sent back for changes → 50');
UPDATE projects.stage_submissions SET status = 'accepted' WHERE id = :'s_sub';
SELECT pg_temp.check(pg_temp.floor(:'s_ticket', :'s_stage') = '100:accepted_submission', 'F no clock, an accepted one → 100');
UPDATE projects.stage_submissions SET status = 'draft' WHERE id = :'s_sub';
SELECT pg_temp.check(pg_temp.floor(:'s_ticket', :'s_stage') = '0:nothing_delivered', 'F a draft never raises the floor');
UPDATE projects.stage_submissions SET status = 'pending_review' WHERE id = :'s_sub';
UPDATE projects.project_stages SET started_at = now() - interval '1 day', file_due_date = now() + interval '30 days',
       file_duration_mode = 'fixed_deadline' WHERE id = :'s_stage';
SELECT pg_temp.check(pg_temp.floor(:'s_ticket', :'s_stage') = '100:final_submission',
    'F with a clock, a submission awaiting review is final → 100, early as it is');
ROLLBACK TO SAVEPOINT f;

-- ── X. X14 reproduced and fixed: ended 40 % of the way through at tier 25, the payee earns 50 % ──
SAVEPOINT x;
DELETE FROM projects.stage_submissions WHERE ticket_id = :'ticket' AND project_stage_id = :'stage';
SELECT pg_temp.elapsed(:'stage', 0.40);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.preview_stage_fair_exit(:'project', :'stage') AS preview \gset
RESET ROLE;
SELECT pg_temp.check(jsonb_array_length(:'preview'::jsonb->'tiers') = 5, 'X preview: five tiers (0 to 100)');
SELECT pg_temp.check((:'preview'::jsonb->>'lowest_floor')::int = 50 AND (:'preview'::jsonb->>'contest_hours')::int = 48,
    'X preview: lowest floor 50, a 48-hour contest window');
SELECT pg_temp.check((:'preview'::jsonb->'floors'->0->>'basis') = 'elapsed_mid', 'X preview: names the floor''s basis');
SELECT pg_temp.check(pg_temp.tier(:'preview'::jsonb, 25) - 'tier' - 'raised_count' = pg_temp.tier(:'preview'::jsonb, 50) - 'tier' - 'raised_count'
                     AND (pg_temp.tier(:'preview'::jsonb, 25)->>'raised_count')::int = 1,
    'X preview: tier 25 quotes the 50 floor, and says one ticket is raised');
-- Half is 120,000, all inside the 12% bracket: 14,400. Half the service fee, 3,200, is earned.
SELECT pg_temp.check((pg_temp.tier(:'preview'::jsonb, 50)->>'freelancer_paid_cents')::bigint = 105600
                     AND (pg_temp.tier(:'preview'::jsonb, 50)->>'fee_cents')::bigint = 14400
                     AND (pg_temp.tier(:'preview'::jsonb, 50)->>'service_fee_cents')::bigint = 3200
                     AND (pg_temp.tier(:'preview'::jsonb, 50)->>'client_refunded_cents')::bigint = 123200,
    'X preview: 50 % → 105,600 paid, 14,400 commission, 3,200 service fee kept, 123,200 back');
-- The whole 240,000 walks two brackets: 15,600 on the first 130,000 and 11,000 on the other 110,000.
SELECT pg_temp.check((pg_temp.tier(:'preview'::jsonb, 100)->>'freelancer_paid_cents')::bigint = 213400
                     AND (pg_temp.tier(:'preview'::jsonb, 100)->>'fee_cents')::bigint = 26600
                     AND (pg_temp.tier(:'preview'::jsonb, 100)->>'service_fee_cents')::bigint = 6400
                     AND (pg_temp.tier(:'preview'::jsonb, 100)->>'client_refunded_cents')::bigint = 0,
    'X preview: 100 % → 213,400 paid, 26,600 commission, the whole service fee kept, nothing back');

SET LOCAL ROLE authenticated;
DO $d$
BEGIN
    PERFORM projects.cancel_stage_fair_exit('5210c27e-66e4-45c1-a142-01dcaf55d1d7', 'e0ee3319-8fc2-4698-a9a6-a7239da82cb2', 30);
    RAISE EXCEPTION 'ASSERT FAILED: X tier 30 was accepted';
EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE 'ok  X tier 30 → 22023';
END $d$;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 25) AS exited \gset
RESET ROLE;
SELECT pg_temp.check((:'exited'::jsonb->>'windows_opened')::int = 1 AND (:'exited'::jsonb->>'freelancer_paid_cents')::bigint = 105600,
    'X door: one window opened, reporting the 50 % payout');
SELECT pg_temp.check((SELECT (tier, chosen_tier, floor_tier, basis, status, exit_kind) = (50, 25, 50, 'elapsed_mid', 'open', 'stage')
                        FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'),
    'X window: tier 50 = GREATEST(25, floor 50), open');
SELECT pg_temp.check((SELECT ends_at = now() + interval '48 hours' FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'),
    'X window: closes 48 hours after the exit');
SELECT pg_temp.check((SELECT status FROM finance.escrows WHERE id = :'escrow') = 'held'
                     AND pg_temp.paid(:'escrow') = 0 AND pg_temp.refunded(:'escrow') = 0,
    'X nothing moves while the window is open');
SELECT pg_temp.check((SELECT status FROM projects.tickets WHERE id = :'ticket') = 'cancelled'
                     AND (SELECT status FROM projects.project_stages WHERE id = :'stage') = 'cancelled',
    'X the work stops at once: ticket and stage cancelled');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM comms.notifications n
                              WHERE n.user_id = :'payee' AND n.body LIKE '%paid 50%%' AND n.body LIKE '%48-hour contest window%'),
    'X the payee is told THEIR tier (50 %), not the client''s pick');
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '47 hours') = 0
                     AND (SELECT status FROM finance.escrows WHERE id = :'escrow') = 'held',
    'X sweep: a window still open is left alone');
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') = 1, 'X sweep: the closed window settles');
SELECT pg_temp.check((SELECT status FROM finance.escrows WHERE id = :'escrow') = 'released'
                     AND pg_temp.paid(:'escrow') = 105600 AND pg_temp.refunded(:'escrow') = 123200
                     AND (SELECT platform_fee_cents FROM finance.escrows WHERE id = :'escrow') = 14400,
    'X settled at 50 %: 105,600 to the payee''s pending window, 14,400 commission, 123,200 back');
SELECT pg_temp.check(pg_temp.service_fee_back(:'escrow') = 3200
                     AND (SELECT client_fee_earned_cents FROM finance.escrows WHERE id = :'escrow') = 3200,
    'X of the 6,400 service fee, 3,200 came back on its own line and 3,200 is earned');
SELECT pg_temp.check((SELECT (status, settled_by) = ('settled', 'window') FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'),
    'X window: settled by its window');
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') = 0, 'X sweep: a second run settles nothing');
ROLLBACK TO SAVEPOINT x;

-- ── Z. under 25 % at tier 0: everything back, fee-free; over 75 % at tier 0: the payee earns 100 % ──
SAVEPOINT z;
DELETE FROM projects.stage_submissions WHERE ticket_id = :'ticket' AND project_stage_id = :'stage';
SELECT pg_temp.elapsed(:'stage', 0.10);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 0) AS exited \gset
RESET ROLE;
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') = 1, 'Z sweep settles tier 0');
SELECT pg_temp.check((SELECT status = 'refunded' AND COALESCE(platform_fee_cents, 0) = 0 FROM finance.escrows WHERE id = :'escrow')
                     AND pg_temp.refunded(:'escrow') = 246400 AND pg_temp.service_fee_back(:'escrow') = 6400
                     AND pg_temp.paid(:'escrow') = 0,
    'Z under 25 % at tier 0: refunded whole (246,400, the service fee included), no commission, nothing paid');
ROLLBACK TO SAVEPOINT z;
SAVEPOINT z2;
DELETE FROM projects.stage_submissions WHERE ticket_id = :'ticket' AND project_stage_id = :'stage';
SELECT pg_temp.elapsed(:'stage', 0.90);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 0) AS exited \gset
RESET ROLE;
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') = 1, 'Z2 sweep settles');
SELECT pg_temp.check(pg_temp.paid(:'escrow') = 213400 AND pg_temp.refunded(:'escrow') = 0
                     AND (SELECT platform_fee_cents FROM finance.escrows WHERE id = :'escrow') = 26600,
    'Z2 over 75 % at tier 0: the floor pays 100 % (213,400 net of a 26,600 commission)');
ROLLBACK TO SAVEPOINT z2;

-- ── U. a prepaid escrow nobody claimed goes back whole at once, with no window ───────────────────
SAVEPOINT u;
UPDATE finance.escrows SET payee_id = NULL, payee_type = NULL WHERE id = :'escrow';
UPDATE projects.tickets SET current_assignee_id = NULL WHERE id = :'ticket';
SELECT pg_temp.check(pg_temp.floor(:'ticket', :'stage') = '0:unclaimed_prepaid', 'U floor: unclaimed_prepaid');
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 75) AS exited \gset
RESET ROLE;
SELECT pg_temp.check((SELECT status FROM finance.escrows WHERE id = :'escrow') = 'refunded'
                     AND pg_temp.refunded(:'escrow') = 246400
                     AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'),
    'U refunded whole at once (246,400, the service fee included), no window');
ROLLBACK TO SAVEPOINT u;

-- ── C. the payee contests inside the window; only the dispute settles it ─────────────────────────
SAVEPOINT c;
DELETE FROM projects.stage_submissions WHERE ticket_id = :'ticket' AND project_stage_id = :'stage';
SELECT pg_temp.elapsed(:'stage', 0.40);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 25) AS exited \gset
SELECT (projects.ticket_fair_exit_state(:'ticket')) AS client_state \gset
RESET ROLE;
-- RLS hides the windows from every client, so the window's id is read here and handed to the DO blocks.
SELECT set_config('probe.window', (SELECT id::text FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'), true);
SET LOCAL ROLE authenticated;
DO $d$
BEGIN
    PERFORM projects.contest_fair_exit(current_setting('probe.window')::uuid,
                                       'The client side tries to contest.');
    RAISE EXCEPTION 'ASSERT FAILED: C the client contested';
EXCEPTION WHEN no_data_found THEN
    RAISE NOTICE 'ok  C only the payee side contests (P0002 for the client)';
END $d$;
RESET ROLE;
SELECT pg_temp.check((:'client_state'::jsonb->>'side') = 'payer' AND NOT (:'client_state'::jsonb->>'can_contest')::boolean
                     AND (:'client_state'::jsonb->>'tier')::int = 50,
    'C the client reads the window and cannot contest it');
SELECT set_config('request.jwt.claims', json_build_object('sub', :'payee', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT (projects.ticket_fair_exit_state(:'ticket')) AS payee_state \gset
SELECT projects.contest_fair_exit((:'payee_state'::jsonb->>'window_id')::uuid,
                                  'The work was 80 % delivered; the files are on the stage.') AS contested \gset
DO $d$
BEGIN
    PERFORM projects.contest_fair_exit(current_setting('probe.window')::uuid,
                                       'Again.');
    RAISE EXCEPTION 'ASSERT FAILED: C contested twice';
EXCEPTION WHEN SQLSTATE 'PS409' THEN
    RAISE NOTICE 'ok  C a second contest → PS409';
END $d$;
RESET ROLE;
SELECT pg_temp.check((:'payee_state'::jsonb->>'side') = 'payee' AND (:'payee_state'::jsonb->>'can_contest')::boolean,
    'C the payee may contest inside the window');
SELECT pg_temp.check((SELECT (d.subject_kind, d.claimant_side, d.status::text, d.escrow_id::text)
                             = ('ticket_escrow', 'payee', 'awaiting_response', :'escrow')
                        FROM finance.disputes d WHERE d.id = (:'contested'::jsonb->>'dispute_id')::uuid),
    'C a ticket dispute on the window''s escrow, raised by the payee, awaiting the client');
SELECT pg_temp.check((SELECT status = 'contested' AND dispute_id = (:'contested'::jsonb->>'dispute_id')::uuid
                        FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'),
    'C window: contested, naming its dispute');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM finance.dispute_vaults v WHERE v.dispute_id = (:'contested'::jsonb->>'dispute_id')::uuid),
    'C the Evidence Vault froze with the contest');
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') = 0
                     AND (SELECT status FROM finance.escrows WHERE id = :'escrow') = 'held',
    'C sweep: a contested window is the dispute''s, never the sweep''s');
SELECT finance.fn_settle_ticket_dispute((:'contested'::jsonb->>'dispute_id')::uuid, 'split', 7500, NULL, 'probe ruling') AS ruled \gset
-- 75% is 180,000: 15,600 on the first 130,000 and 5,000 on the next 50,000; 1,600 of the service fee unearned.
SELECT pg_temp.check((SELECT status FROM finance.escrows WHERE id = :'escrow') = 'released'
                     AND pg_temp.paid(:'escrow') = 159400 AND pg_temp.refunded(:'escrow') = 61600
                     AND pg_temp.service_fee_back(:'escrow') = 1600,
    'C the ruling settles it: 75 % → 159,400 paid, 61,600 back');
SELECT pg_temp.check((SELECT (status, settled_by) = ('settled', 'dispute') FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'),
    'C window: settled by its dispute');
ROLLBACK TO SAVEPOINT c;
SAVEPOINT c2;
DELETE FROM projects.stage_submissions WHERE ticket_id = :'ticket' AND project_stage_id = :'stage';
SELECT pg_temp.elapsed(:'stage', 0.40);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.cancel_stage_fair_exit(:'project', :'stage', 25) AS exited \gset
RESET ROLE;
UPDATE projects.fair_exit_windows SET opened_at = now() - interval '50 hours', ends_at = now() - interval '2 hours'
 WHERE escrow_id = :'escrow';
SELECT set_config('probe.window', (SELECT id::text FROM projects.fair_exit_windows WHERE escrow_id = :'escrow'), true);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'payee', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$
BEGIN
    PERFORM projects.contest_fair_exit(current_setting('probe.window')::uuid,
                                       'Too late.');
    RAISE EXCEPTION 'ASSERT FAILED: C2 contested after the window closed';
EXCEPTION WHEN SQLSTATE 'PS409' THEN
    RAISE NOTICE 'ok  C2 a contest after the window closed → PS409';
END $d$;
RESET ROLE;
ROLLBACK TO SAVEPOINT c2;

-- ── T. the ticket door ends one ticket and leaves its stage open ─────────────────────────────────
-- The seeded team stage on prj-xghufr2r5b: one ticket in progress (2,250,000 held), one in review.
SAVEPOINT t;
UPDATE projects.project_stages SET started_at = NULL, file_duration_mode = 'no_due_date' WHERE id = :'b_stage';
SELECT set_config('request.jwt.claims', json_build_object('sub', :'b_client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.preview_ticket_fair_exit(:'t_work') AS tpreview \gset
DO $d$
BEGIN
    PERFORM projects.cancel_ticket_fair_exit('c05e32dc-b98d-4067-a9f5-c29e6a0d36d9', 30);
    RAISE EXCEPTION 'ASSERT FAILED: T tier 30 was accepted';
EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE 'ok  T tier 30 → 22023';
END $d$;
SELECT projects.cancel_ticket_fair_exit(:'t_work', 50) AS texited \gset
DO $d$
BEGIN
    PERFORM projects.cancel_ticket_fair_exit('c05e32dc-b98d-4067-a9f5-c29e6a0d36d9', 50);
    RAISE EXCEPTION 'ASSERT FAILED: T the ticket was ended twice';
EXCEPTION WHEN object_not_in_prerequisite_state THEN
    RAISE NOTICE 'ok  T a second call on the same ticket → 55000';
END $d$;
RESET ROLE;
SELECT pg_temp.check((:'tpreview'::jsonb->>'exitable')::boolean AND (:'tpreview'::jsonb->>'basis') = 'nothing_delivered'
                     AND jsonb_array_length(:'tpreview'::jsonb->'tiers') = 5,
    'T preview: exitable, floor 0 with nothing delivered and no deadline, five tiers');
-- Half is 1,125,000 at 8%: 90,000. Half the 6,400 service fee goes back with the other half.
SELECT pg_temp.check((:'texited'::jsonb->>'mode') = 'window' AND (:'texited'::jsonb->>'tier')::int = 50
                     AND (:'texited'::jsonb->>'paid_cents')::bigint = 1035000
                     AND (:'texited'::jsonb->>'refunded_cents')::bigint = 1128200,
    'T door: a window at 50 % — 1,035,000 paid, 1,128,200 back, as PM-WP4b reads it');
SELECT pg_temp.check((SELECT count(*) = 1 FROM projects.fair_exit_windows WHERE ticket_id = :'t_work' AND exit_kind = 'ticket')
                     AND (SELECT status FROM finance.escrows WHERE id = :'e_work') = 'held',
    'T a second call moved nothing: one window, its escrow still held');
SELECT pg_temp.check((SELECT status FROM projects.tickets WHERE id = :'t_work') = 'cancelled'
                     AND (SELECT status FROM projects.tickets WHERE id = :'t_review') = 'in_review'
                     AND (SELECT status FROM projects.project_stages WHERE id = :'b_stage') = 'in_progress',
    'T one ticket ended; the other and its stage stay open');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.ticket_id = :'t_work' AND h.action_type = 'fair_exit'
                                AND (h.changes->>'settle_tier')::int = 50),
    'T a fair_exit history row');
SELECT pg_temp.check((SELECT count(DISTINCT n.user_id) FROM comms.notifications n
                       WHERE n.type = 'ticket.fair_exit' AND n.entity_id = :'t_work'::uuid
                         AND n.user_id IN (SELECT tm.user_id FROM org.team_members tm
                                            WHERE tm.status = 'active'
                                              AND tm.team_id = (SELECT payee_id FROM finance.escrows WHERE id = :'e_work')))
                     = (SELECT count(*) FROM org.team_members tm
                         WHERE tm.status = 'active' AND tm.team_id = (SELECT payee_id FROM finance.escrows WHERE id = :'e_work')),
    'T every active member of the payee team is told at once: any of them may contest');
-- Approving the stage pays the other ticket and leaves the ended one to its window.
SET LOCAL ROLE authenticated;
SELECT projects.approve_stage(:'b_project', :'b_stage') AS approved \gset
RESET ROLE;
SELECT pg_temp.check((SELECT status FROM finance.escrows WHERE id = :'e_work') = 'held'
                     AND (SELECT status FROM finance.escrows WHERE id = :'e_review') = 'released',
    'T approval released the other ticket and never the windowed one');
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') = 1
                     AND pg_temp.paid(:'e_work') = 1035000 AND pg_temp.refunded(:'e_work') = 1128200,
    'T the window settles at 50 % (the team''s 1,035,000, 1,128,200 back)');
ROLLBACK TO SAVEPOINT t;

-- The removal close (repool, PM-WP4b's) settles first, keeps the money in its window, and the ticket
-- cannot be claimed until the window closes; `archive` cancels and archives it (PM-WP4b, #605).
SAVEPOINT r;
SELECT projects.fn_ticket_fair_exit_settle(:'t_review', 50, 'repool') AS repooled \gset
SELECT pg_temp.check((SELECT status = 'backlog' AND current_assignee_id IS NULL FROM projects.tickets WHERE id = :'t_review')
                     AND (SELECT status FROM finance.escrows WHERE id = :'e_review') = 'held'
                     AND (SELECT status FROM projects.fair_exit_windows WHERE escrow_id = :'e_review') = 'open',
    'R repool: back to the backlog, unassigned, its escrow held in its window (the removal branch paid nothing)');
SELECT set_config('request.jwt.claims', json_build_object('sub', :'p_review', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$
BEGIN
    PERFORM projects.claim_ticket('bf5e3149-b68d-4bae-acf5-c7576b0d386c', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd');
    RAISE EXCEPTION 'ASSERT FAILED: R claimed under an open window';
EXCEPTION WHEN object_not_in_prerequisite_state THEN
    IF SQLERRM NOT LIKE '%contest window%' THEN RAISE; END IF;
    RAISE NOTICE 'ok  R claim_ticket refuses a ticket with an open window (55000)';
END $d$;
RESET ROLE;
-- 'archive' (PM-WP4b): the window opens, and the ticket closes cancelled and archived.
SELECT projects.fn_ticket_fair_exit_settle('c05e32dc-b98d-4067-a9f5-c29e6a0d36d9', 50, 'archive') IS NOT NULL AS archived \gset
SELECT pg_temp.check((SELECT status = 'cancelled' AND archived_at IS NOT NULL FROM projects.tickets
                       WHERE id = 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9')
                     AND EXISTS (SELECT 1 FROM projects.fair_exit_windows WHERE ticket_id = 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9'
                                    AND status = 'open'),
    'R archive closes the ticket cancelled and archived, its escrow waiting out its window');
ROLLBACK TO SAVEPOINT r;

-- ── P. a project cancel pays at least each ticket's floor, through windows, and still lands cancelled
SAVEPOINT p;
DELETE FROM projects.stage_submissions WHERE ticket_id = :'ticket' AND project_stage_id = :'stage';
SELECT pg_temp.elapsed(:'stage', 0.40);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'client', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT projects.preview_project_cancel(:'project') AS ppreview \gset
DO $d$
BEGIN
    PERFORM projects.cancel_project('5210c27e-66e4-45c1-a142-01dcaf55d1d7',
                                    jsonb_build_object('e0ee3319-8fc2-4698-a9a6-a7239da82cb2', 30));
    RAISE EXCEPTION 'ASSERT FAILED: P tier 30 was accepted';
EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE 'ok  P tier 30 → 22023 tier_required';
END $d$;
SELECT projects.cancel_project(:'project', jsonb_build_object(:'stage', 25)) AS pcancel \gset
RESET ROLE;
SELECT pg_temp.check((:'ppreview'::jsonb->'stages'->0->>'lowest_floor')::int = 50
                     AND jsonb_array_length(:'ppreview'::jsonb->'stages'->0->'tiers') = 5,
    'P preview: the stage''s lowest floor is 50, five tiers');
SELECT pg_temp.check((:'pcancel'::jsonb->>'status') = 'cancelled' AND (:'pcancel'::jsonb->>'windows_opened')::int = 1
                     AND (:'pcancel'::jsonb->>'freelancer_paid_cents')::bigint = 105600,
    'P cancelled, one window, reporting the floor''s 50 %');
SELECT pg_temp.check((SELECT status FROM projects.projects WHERE id = :'project') = 'cancelled'
                     AND (SELECT (status, exit_kind) = ('open', 'project') FROM projects.fair_exit_windows WHERE escrow_id = :'escrow')
                     AND (SELECT status FROM finance.escrows WHERE id = :'escrow') = 'held',
    'P the project is cancelled while its window holds the escrow (Decision #594 ruling 2)');
SELECT pg_temp.check(projects.fn_settle_fair_exit_windows(now() + interval '49 hours') = 1
                     AND pg_temp.paid(:'escrow') = 105600 AND pg_temp.refunded(:'escrow') = 123200,
    'P the window settles at the floor: 105,600 paid, 123,200 back');
ROLLBACK TO SAVEPOINT p;

ROLLBACK;
