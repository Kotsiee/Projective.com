-- Seed: ops.scheduled_jobs — every recurring job the platform runs (Decision #203).
--
-- Inserting a row schedules it with pg_cron (ops.tg_scheduled_jobs_apply, 00001897). Where pg_cron is
-- missing, each row raises a WARNING and writes an ops.log_entries row instead of failing the
-- migration; run such a job by hand with `deno task cron:run <name>`.
--
-- THE CADENCE IS CONFIGURABLE HERE: `schedule` is a five-field cron expression in UTC. This file sets
-- the default on every reset; on a running database change it with
--   UPDATE ops.scheduled_jobs SET schedule = '30 * * * *' WHERE name = 'finance-recurring-deposits';
-- which reschedules the job in the same transaction (an invalid expression is refused), and pause one
-- with `SET enabled = false`. An http job's batch size is the `limit` in its `path`.
--
-- http jobs need two Vault secrets per environment, provisioned by hand and never committed:
-- CRON_APP_URL (the origin the database reaches the app on) and the row's secret_name, holding the
-- same value as the app's env key of that name. SYSTEM_ARCHITECTURE.md §Scheduled jobs.

INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('finance-billing-cycle', 'sql', '20 2 * * *',
        'SELECT finance.fn_run_billing_cycle();', NULL, NULL,
        'Daily billing run: monthly business invoices on each billing day, last month''s wallet statements from the 1st, and the overdue sweep.'),
    ('archive-stale-service-drafts', 'sql', '10 3 * * *',
        'SELECT projects.fn_archive_stale_service_drafts();', NULL, NULL,
        'Soft-archives instantiated service drafts idle for service_draft_idle_days with no funded stage. The window is 30 days, so the hour only keeps it off the top of the hour.'),
    ('auto-release-session-escrow', 'sql', '*/15 * * * *',
        'SELECT finance.auto_release_session_escrow();', NULL, NULL,
        'Session negative-consent sweep: completes ended sittings, refunds provider no-shows, releases seat escrow after session_payout_hours.'),
    ('finance-sweep-expired-prepaid-escrows', 'sql', '4,19,34,49 * * * *',
        'SELECT finance.fn_sweep_expired_prepaid_escrows();', NULL, NULL,
        'Prepaid escrow TTL (Decision #428): refunds every unclaimed prepaid ticket escrow past expires_at to its payer''s wallet (prepaid_service_ttl_hours / prepaid_project_ttl_hours), logs prepaid_ttl_expired and tells the payer.'),
    ('finance-dispute-sweep', 'sql', '7,22,37,52 * * * *',
        'SELECT finance.sweep_disputes();', NULL, NULL,
        'Dispute sweep (Decision #212): closes disputes whose escrow already settled, audits no-show claims once their sitting ends, and auto-escalates awaiting_response cases past respond_by to an auditor.'),
    ('finance-recurring-deposits', 'http', '15 * * * *',
        NULL, '/api/finance/cron/deposits?limit=50', 'FINANCE_CRON_SECRET',
        'Charges every due recurring deposit off-session through Stripe (PaymentBackendService.processDueDeposits).'),
    ('account-erasures', 'http', '10 4 * * *',
        NULL, '/api/user/cron/erasures?limit=100', 'ACCOUNT_CRON_SECRET',
        'Runs the account and freelancer-profile erasures that have come due (Decision #156).'),
    ('ops-watch-jobs', 'sql', '*/10 * * * *',
        'SELECT ops.fn_watch_jobs();', NULL, NULL,
        'Settles each HTTP dispatch from pg_net''s response and reports every failed pg_cron run, non-2xx, transport error or lost response as an error.')
ON CONFLICT (name) DO NOTHING;

-- Mail for guests with no account (Decision #391). Written to a queue in the move it announces, sent
-- straight after that move, and swept here for what could not go at once.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('scheduling-guest-mail', 'http', '* * * * *',
        NULL, '/api/scheduling/cron/guest-mail?limit=25', 'SCHEDULING_CRON_SECRET',
        'Sends what is waiting for a guest with no account: invitations, new times and withdrawals.'),
    ('scheduling-forget-guest-addresses', 'sql', '25 4 * * *',
        'SELECT scheduling.fn_forget_guest_addresses();', NULL, NULL,
        'Blanks a guest''s address 30 days after their entry ends or their seat is withdrawn.')
ON CONFLICT (name) DO NOTHING;

-- Mail for an email invitation to an address with no account (PROJECTS NO1), the same shape: queued by
-- projects.invite_by_email, sent straight after the invite, and swept here for what could not go. On
-- the dispatcher's bearer. Hands out nothing while project_invite_mail_enabled is off ⚖️.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('projects-invitation-mail', 'http', '* * * * *',
        NULL, '/api/projects/cron/invitation-mail?limit=25', 'COMMS_DISPATCH_SECRET',
        'Sends the one email an email invitation owes an address no verified account holds, and retries a refused send up to five times (EmailInvitationService.sendDue through projects.claim_invitation_mail). Claims nothing while project_invite_mail_enabled is off.')
ON CONFLICT (name) DO NOTHING;

-- The ledger reconciliation (M3, Decision #186), the conservation check that follows it (ruling M2 (A),
-- FBP DB16) and the pending-window sweep (M4, Decision #191) are registered only where their function
-- exists, so this seed is correct whichever order those changes
-- reach a branch in, and pg_cron is never pointed at a function that is not there.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT v.name, 'sql', v.schedule, v.command, NULL, NULL, v.description
  FROM (VALUES
    ('finance-reconcile-wallets', '40 3 * * *', 'SELECT finance.fn_reconcile_wallets();',
        'finance.fn_reconcile_wallets()',
        'Ledger reconciliation after the billing run: logs every wallet whose cached balance drifted from its ledger (Decision #186).'),
    ('finance-conservation-check', '50 3 * * *', 'SELECT finance.fn_check_conservation();',
        'finance.fn_check_conservation()',
        'Conservation identity after the reconciliation: one ops row per currency, an error for any imbalance; never corrects (Decision #337, ruling M2).'),
    ('finance-journal-check', '55 3 * * *', 'SELECT finance.fn_check_journal();',
        'finance.fn_check_journal()',
        'The shadow journal tied to the books after the conservation check: one ops row per currency, an error for any tie with a gap or a wallet drifting from its subledger; never corrects (Decision #463, FBP MR8b).'),
    ('finance-mature-pending-releases', '5 * * * *', 'SELECT finance.fn_mature_pending_releases();',
        'finance.fn_mature_pending_releases(integer)',
        'Credits every pending release past its 7-day window to the available balance (Decision #191).')
  ) AS v (name, schedule, command, signature, description)
 WHERE pg_catalog.to_regprocedure(v.signature) IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The stale-payout sweep (Decision #202) calls Stripe, so it is an http job on the deposits route's
-- secret. Registered only where its claim function exists, like the M3 / M4 sweeps above: the function
-- and `POST /api/finance/cron/payouts` land together, so pg_cron is never pointed at a 404.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'finance-sweep-stale-payouts', 'http', '*/10 * * * *', NULL, '/api/finance/cron/payouts?limit=50',
       'FINANCE_CRON_SECRET',
       'Reconciles withdrawals stuck in pending with Stripe: completes them from their transfer, re-sends under the same idempotency key, or returns the money (PaymentBackendService.sweepStalePayouts).'
 WHERE pg_catalog.to_regprocedure('finance.fn_claim_stale_payouts(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The tax sweep (Decision #490, CK4) calls Stripe Tax, so it is an http job on the same secret: a tax
-- transaction for each order placed on a calculation, a reversal for each refunded line. Nothing is due
-- while tax_collection_enabled is off, so it runs and finds nothing.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'finance-tax-records', 'http', '*/10 * * * *', NULL, '/api/finance/cron/tax?limit=50',
       'FINANCE_CRON_SECRET',
       'Records at Stripe Tax what checkout collected: a tax transaction from each order''s calculation and a reversal for each refunded line, idempotent and recorded once (PaymentBackendService.sweepTaxRecords).'
 WHERE pg_catalog.to_regprocedure('finance.tax_records_due(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The tax inside the platform's own fees (LEGAL LG8, Decision #649) calls Stripe Tax, so it is an http job on
-- the same secret. Nothing is requested while platform_fee_tax_enabled is off, and nothing is claimed while
-- platform_fee_tax_code is unset, so it runs and finds nothing.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'finance-fee-tax', 'http', '4,14,24,34,44,54 * * * *', NULL, '/api/finance/cron/fee-tax?limit=20',
       'FINANCE_CRON_SECRET',
       'Records the tax inside each platform fee requested while platform_fee_tax_enabled is on: the fee''s customer located at their billing address, Stripe Tax asked tax-inclusive, the tax moved from fee_revenue to tax_payable (FeeTaxBackendService.sweep).'
 WHERE pg_catalog.to_regprocedure('finance.claim_fee_taxes(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The alert sweep (MR4, Decision #461) sends through the app (an incoming webhook and a Resend digest),
-- so it is an http job on its own secret. Registered only where its claim function exists, so pg_cron
-- is never pointed at a route that is not there.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'ops-deliver-alerts', 'http', '*/5 * * * *', NULL, '/api/ops/cron/alerts?limit=50', 'OPS_CRON_SECRET',
       'Folds new money and scheduler errors into alerts, raises a dead-man alert for a silent nightly check, and sends what is due by webhook and email (OpsAlertService.deliver).'
 WHERE pg_catalog.to_regprocedure('ops.fn_claim_alerts(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- Payout schedules (Decision #337, ruling M6): every due weekly, monthly or threshold schedule is paid
-- out as its author through finance.begin_payout, then sent as a Stripe Transfer. An http job on the
-- same secret, registered only where its claim function exists, beside its route
-- (`POST /api/finance/cron/payout-schedules`). Weekly and monthly slots fall at 00:00 UTC, so the
-- first sweep after midnight takes them; a threshold is checked on every sweep.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'finance-payout-schedules', 'http', '3,18,33,48 * * * *', NULL, '/api/finance/cron/payout-schedules?limit=50',
       'FINANCE_CRON_SECRET',
       'Runs every due payout schedule as a withdrawal by its author and sends its Stripe Transfer (PaymentBackendService.runPayoutSchedules).'
 WHERE pg_catalog.to_regprocedure('finance.fn_claim_due_payout_schedules(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The FX feed (Decision #337, ruling M5 (f); Decision #471; FBP DB17), hourly since Decision #577 (#539
-- (a), ruled B + C): one failed run no longer leaves a day without a fresh rate, and a rate ages in
-- market hours (finance.fn_fx_market_hours). The app fetches the provider's GBP-based rates and records
-- them through finance.record_fx_rates, so an http job on the money crons' secret, registered only where
-- that door exists, at :23, a minute no other hourly job uses. A run that finds nothing new records
-- nothing (the vendor's same `timestamp` is a replay), so a retry is safe.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'finance-fx-hourly', 'http', '23 * * * *', NULL, '/api/finance/cron/fx', 'FINANCE_CRON_SECRET',
       'Records the latest exchange rates for the 12 display currencies against GBP, all of them or none (a refused or failed feed leaves a finance.fx error and the last rates stand); a replay records nothing (FxService.refreshRates).'
 WHERE pg_catalog.to_regprocedure('finance.record_fx_rates(text,timestamp with time zone,jsonb,text)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The external reconciliation (FBP MR5, Decision #460) reads the platform's Stripe balance and its
-- balance transactions through a read-only port and records what it matched, so an http job on the money
-- crons' secret, daily at 04:05 UTC: after 'finance-conservation-check' (03:50), whose identity it
-- builds on. Registered only where its record door exists, beside its route
-- (`POST /api/finance/cron/stripe-reconcile`). A run reconciles the window from where the last one
-- ended to an hour ago; a retry of the same window replays and writes nothing.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'finance-stripe-reconcile', 'http', '5 4 * * *', NULL, '/api/finance/cron/stripe-reconcile',
       'FINANCE_CRON_SECRET',
       'Reconciles the platform''s Stripe balance with the ledger: every balance transaction since the last run matched to its ledger fact, both identities checked per settlement currency, an error for any gap; nothing is corrected (StripeReconciliationService.reconcile).'
 WHERE pg_catalog.to_regprocedure('finance.record_stripe_reconciliation(jsonb)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The seat sync (SBP S4; Decision #618 (4), #252 flag (a)): every 5 minutes, each seat-priced plan Stripe bills
-- gets its seat quantity set to the seats its subject holds past the included ones, prorated, and the count
-- recorded. An http job on the money crons' secret, registered only where its worklist door exists, beside
-- its route (`POST /api/finance/cron/subscription-seats`), offset to minute 4 of each five. A subscription
-- already in step is left alone, so a retry is safe.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'finance-subscription-seats', 'http', '4-59/5 * * * *', NULL, '/api/finance/cron/subscription-seats?limit=50',
       'FINANCE_CRON_SECRET',
       'Keeps the billed seat count of every seat-priced plan in step with its subject: the Stripe seat item set (added, moved to the plan''s seat Price, or removed at zero; prorated) and finance.subscriptions.seats recorded (seat-sync.ts, finance.claim_subscription_seat_syncs).'
 WHERE pg_catalog.to_regprocedure('finance.claim_subscription_seat_syncs(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- 1-1 sessions (Decision #211). The handshake sweep reminds a provider once, a day before their block's
-- earliest scheduling deadline, and lapses every set-session scheduling round still open at its
-- deadline, so the pencilled-in time stands. Offset from the quarter hours the escrow sweep runs on.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('session-scheduling-handshakes', 'sql', '7,22,37,52 * * * *',
        'SELECT projects.fn_lapse_session_handshakes();', NULL, NULL,
        'Set-session scheduling handshakes: one reminder 24h before a booking''s earliest deadline, then each handshake still open at its deadline (set_session_schedule_hours) lapses — the pencilled-in sitting time stands and both people are told.')
ON CONFLICT (name) DO NOTHING;

-- Cohort waitlists (Decision #455). Every minute, because a freed seat sits idle (fenced from walk-ins)
-- until this run invites someone into it; a run with nothing to do reads two partial indexes.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('cohort-waitlist-invites', 'sql', '* * * * *',
        'SELECT projects.fn_waitlist_dispatch();', NULL, NULL,
        'Cohort waitlists: expires each invite whose held seat lapsed unused (the buyer is told), then invites the people waiting in join order, one per seat nobody holds on the listing''s enrolling cohort, each holding its seat for waitlist_invite_hold_hours (48).')
ON CONFLICT (name) DO NOTHING;

-- Rolling weekly templates (SC11). Every 15 minutes: a chain only needs to exist before its session 1
-- leaves the horizon's far edge, and a seller's save opens their own listing's chains at once.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('cohort-template-chains', 'sql', '*/15 * * * *',
        'SELECT projects.fn_open_template_cohorts();', NULL, NULL,
        'Rolling group sessions: opens, as ordinary enrolling cohorts, every chain whose session 1 starts within rolling_horizon_weeks (4) on a published listing''s weekly templates; idempotent per chain start, a chain whose sitting clashes with the seller''s calendar is skipped.')
ON CONFLICT (name) DO NOTHING;

-- Listing analytics (Decision #217). Writes yesterday's UTC listing rollups; a SQL job, so it needs no
-- secret. A late or missed run is repaired by `analytics.fn_backfill_listing_rollups`.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('analytics-listing-rollups', 'sql', '10 2 * * *',
        'SELECT analytics.fn_rollup_listings(current_date - 1);', NULL, NULL,
        'Writes yesterday''s (UTC) listing analytics into analytics.daily_rollups: impressions, clicks, views, checkout starts, orders, gross per currency, bookings, the booking heatmap, keywords from 5+ sessions and cancellations (Decision #217).')
ON CONFLICT (name) DO NOTHING;

-- Availability presets (Decision #217 (d)). The TypeScript evaluator is the only thing that knows what
-- a rule means, so the nightly extension of each preset's 120-day occurrence horizon runs in the app:
-- an http job on its own secret. A preset that misses a night is still compiled 90 days ahead.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('scheduling-availability-horizon', 'http', '5 3 * * *',
        NULL, '/api/scheduling/cron/horizon?limit=200', 'SCHEDULING_CRON_SECRET',
        'Recompiles every live availability preset not compiled, or compiled through an earlier date than today + 90 days, over today to today + 120 days (ScheduleBackendService.extendHorizons).')
ON CONFLICT (name) DO NOTHING;

-- #region [contact] /contact attachments (Decision #276)
-- Unsent attachments do not linger: hourly, every contact upload older than six hours that no request
-- links is soft-deleted and its bytes deleted (ops.fn_claim_stale_contact_attachments, then the
-- Storage API — objects cannot be deleted from SQL), so an http job on its own secret.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('contact-attachment-sweep', 'http', '25 * * * *',
        NULL, '/api/contact/cron/attachments?limit=100', 'CONTACT_CRON_SECRET',
        'Deletes /contact attachments nobody sent — older than 6 hours and linked to no request: soft-deletes each files.items row and removes its object (ContactBackendService.sweepAttachments).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [files] The purge of soft-deleted bytes (PROJECTS FL1, Decision #564)
-- Nightly, a file soft-deleted more than 30 days ago that nothing must keep loses its stored objects
-- (files.claim_purge stamps the row, then the Storage API deletes them; objects cannot be deleted
-- from SQL), so an http job, on the alert sweep's bearer. T&S SN2's sweep of stale uploads is a
-- different job: it removes quarantine objects at once, and this one later stamps their rows.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('files-soft-delete-purge', 'http', '44 3 * * *',
        NULL, '/api/files/cron/purge?limit=100', 'OPS_CRON_SECRET',
        'Purges the stored bytes of files soft-deleted more than 30 days ago that no submission, dispute, order, invoice, statement or sent contact request names: stamps purged_at, deletes the object and its WebP tiers, keeps the row (purgeDeletedFiles).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [files] The sweep of uploads that never finished (T&S SN2, SEC V6; CAS F15)
-- Hourly, a pending_upload row older than upload_pending_max_hours and a scanning row stuck past
-- upload_scanning_max_minutes (00005001) become error, which releases their quota reservation, and
-- their quarantine objects are deleted through the Storage API (objects cannot be deleted from SQL),
-- so an http job, on the files jobs' bearer. Soft-deleted bytes are files-soft-delete-purge's (FL1).
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('files-upload-sweep', 'http', '29 * * * *',
        NULL, '/api/files/cron/upload-sweep?limit=200', 'FILES_CRON_SECRET',
        'Marks error every quarantine row still pending_upload past upload_pending_max_hours or scanning past upload_scanning_max_minutes, releasing its quota reservation, and deletes its quarantine object; a row a person is finishing meanwhile is left alone (sweepStaleUploads).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [files] The malware rescan (T&S SN1, SEC AV-3; Decision #621)
-- Daily, every original scanned within av_rescan_days (00005001) under an older ClamAV signature
-- database than the safety node's current one is scanned again (services/files/av-rescan.ts): a hit
-- leaves storage and its row is quarantined, as at admission, and its owner gets the mandatory
-- file.quarantined notice (files.quarantine_rescanned_file; PRD-D16, Decision #732). The node is outside the database, so an
-- http job, on its own bearer. With MALWARE_SCAN_LIVE off the route scans nothing and answers 200.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('files-av-rescan', 'http', '17 5 * * *',
        NULL, '/api/files/cron/av-rescan?limit=200', 'FILES_CRON_SECRET',
        'Rescans, on the safety node, every original whose metadata.av was written within av_rescan_days under an older ClamAV signature database: a clean answer refreshes metadata.av; a hit removes the bytes and WebP tiers, quarantines the row, tells its owner (file.quarantined) and writes a files.malware_scan warn row (rescanRecentOriginals).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [ops] Tier 3's drain (T&S SN6; EPI §6.2; Decision #203)
-- Every minute: Presidio on the safety node scores the protected-phase messages comms.tg_enqueue_tier3
-- queued, and each sender's fragmentation window; over moderation_tier3_review_threshold, one automated
-- finding for a reviewer. An http job on its own bearer: the node is outside the database. With
-- MODERATION_BACKEND_LIVE off or the node down the route scores nothing and the rows wait (Tier 2 holds).
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('moderation-drain', 'http', '* * * * *',
        NULL, '/api/ops/cron/moderation?limit=100', 'MODERATION_CRON_SECRET',
        'Drains ops.moderation_queue: Presidio scores each protected-phase message and the sender''s fragmentation window on the safety node; leakage over moderation_tier3_review_threshold files one automated finding (ids, categories, scores; detector presidio or fragmentation). A failed attempt backs the row off; nothing is ever told to the sender (ModerationBackendService.drainQueue).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [comms] The notification engine (Q0.3: #343 D9, Decision #203 flag (a))
-- The cadences of database/comms/Functions.md §Scheduled jobs, moved onto minutes no job above uses.
-- The worker runs every minute so a T-5 reminder lands on time; each sweep is safe to repeat.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('comms-process-queue', 'sql', '* * * * *',
        'SELECT comms.fn_process_queue(500);', NULL, NULL,
        'Turns every due comms.notification_queue promise (session T-60/T-15/T-5 reminders, basket nudges, ghosting timers) into a notification through fn_notify; overlapping ticks skip each other''s rows, and a row that fails three times is parked as failed.'),
    ('comms-escalate-unread', 'sql', '4-59/5 * * * *',
        'SELECT comms.fn_escalate_unread(500);', NULL, NULL,
        'Falls back to email, once, for each critical or high notification still unread past the user''s escalate_after window (within its first 24 hours).'),
    ('comms-digest-daily', 'sql', '2 * * * *',
        'SELECT comms.fn_build_digests(''daily'');', NULL, NULL,
        'Builds the daily digest for every user whose local clock is in their digest_hour; a second run in the hour adds nothing.'),
    ('comms-digest-weekly', 'sql', '8 * * * *',
        'SELECT comms.fn_build_digests(''weekly'');', NULL, NULL,
        'Builds the weekly digest, gated like the daily one and also on the user''s local digest weekday.'),
    ('comms-sweep-expired', 'sql', '35 * * * *',
        'SELECT comms.fn_sweep_expired();', NULL, NULL,
        'Archives (never deletes) every notification past its expires_at.'),
    ('comms-reap-devices', 'sql', '32 3 * * *',
        'SELECT comms.fn_reap_dead_devices();', NULL, NULL,
        'Soft-revokes each push device with 5 consecutive failures whose first is at least 24 hours old, or with nothing delivered for 180 days, and clears its keys (Decision #567).'),
    ('comms-compact-events', 'sql', '47 3 * * *',
        'SELECT comms.fn_compact_delivery_events();', NULL, NULL,
        'Empties the raw provider body of delivery callbacks older than 30 days; the row stays, as it is the idempotency key.')
ON CONFLICT (name) DO NOTHING;

-- The dispatcher's retry sweep (Decision #344 (a)): an http job on the dispatcher's own bearer, so the
-- route and the trigger compare one value. It claims through the same flag-gated
-- comms.fn_claim_deliveries as the trigger's post, so it does nothing while outbound delivery is off.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('comms-dispatch-sweep', 'http', '* * * * *',
        NULL, '/api/comms/cron/dispatch?limit=200', 'COMMS_DISPATCH_SECRET',
        'Sends every outbound delivery (email, push, SMS) the trigger''s post missed and retries each failed one after 2^attempts minutes, up to 5 attempts and within 24 hours (NotificationDispatchService.dispatch). Claims nothing while comms.dispatch_webhook is off.')
ON CONFLICT (name) DO NOTHING;

-- The digest send (PROJECTS NO2; PRD-E15): every ten minutes from :03, so the daily build at :02 and
-- the weekly at :08 are mailed within minutes, on the dispatcher's own bearer and its flag.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('comms-digest-send', 'http', '3-59/10 * * * *',
        NULL, '/api/comms/cron/digests?limit=50', 'COMMS_DISPATCH_SECRET',
        'Mails each built daily or weekly digest once, as counts, titles and links and never a body, and retries a failed send after 2^attempts minutes, up to 5 attempts within 24 hours (DigestMailService.send through comms.fn_claim_digests). Claims nothing while comms.dispatch_webhook is off.')
ON CONFLICT (name) DO NOTHING;

-- The abandoned-basket nudge (CK5, Decision #492): once a day, mid-morning in the UK, the finder queues
-- one basket.abandoned per idle personal basket and comms-process-queue sends it within the minute. It
-- queues nothing while the comms.basket_nudge flag is off, which it is in every seed until counsel.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('comms-basket-nudges', 'sql', '17 10 * * *',
        'SELECT comms.fn_enqueue_basket_nudges(500);', NULL, NULL,
        'Queues one basket.abandoned (Marketing, email) for each personal default basket with a live line left untouched past its lead time, to an opted-in, reachable adult who has not ordered since: once per idle spell, never twice inside the group window. Queues nothing while comms.basket_nudge is off.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [projects] Claim-TTL auto-release (Q0.3: #338 D1; Decision #516)
-- Runs every 15 minutes. It was registered paused while the sweep took no row lock and never
-- re-checked `claimed`, so it could reset a ticket whose work had started (#338 flag (a)). PM-WP1 made
-- it safe to run twice and to overlap itself: candidates are locked FOR UPDATE SKIP LOCKED (a ticket
-- being started is skipped, not waited on), `claimed` is re-checked on the locked row, at most 200 a
-- run, each release writes one ticket_history row and tells both sides, and a ticket whose release
-- fails is rolled back alone and logged.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('projects-release-expired-claims', 'sql', '3,18,33,48 * * * *',
        'SELECT projects.fn_release_expired_claims();', NULL, NULL,
        'Claim-TTL auto-release ("Ticket Parking"): a ticket still only claimed after claim_ttl_minutes goes back to the pool and its claimant is paid nothing. An escrow held at the claim is refunded to the client; a prepaid one is re-armed on the prepaid TTL, the ticket back in Ready, still funded (Decision #516).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [projects] The ghosting auto-approve (PM-GH1; Decision #337 ruling P3 D-9 (a), #599)
-- Hourly at :26, a minute no other job uses. A submission is due 14 days after it was sent, so an hour's
-- latency is nothing against that window; each run is bounded (100) and safe to repeat or overlap: an
-- approved submission is no longer pending, and candidates are locked FOR UPDATE SKIP LOCKED.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('projects-auto-approve-submissions', 'sql', '26 * * * *',
        'SELECT projects.fn_auto_approve_stale_submissions();', NULL, NULL,
        'Ghosting auto-approve: a submission the client has neither approved nor asked changes to submission_auto_approve_days (14) after it was sent, its escrow held and undisputed, is accepted through the reviewer''s own Accept body, so its escrow releases into the 7-day pending window, and both sides are told (Decision #599).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [projects] The Fair Exit contest windows (PM-WP4a; Decision #594)
-- Every 15 minutes: each ticket whose Fair Exit windows closed uncontested settles at its tier (a refund
-- at 0, else the split), the fee on the earned share only; a contested window is its dispute's.
-- Candidates are locked FOR UPDATE SKIP LOCKED, and a refusal is logged to ops.log_entries.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('projects-settle-fair-exit-windows', 'sql', '*/15 * * * *',
        'SELECT projects.fn_settle_fair_exit_windows();', NULL, NULL,
        'Fair Exit contest windows: an escrow a Fair Exit ended settles at its tier (the higher of the client''s pick and the floor) once fair_exit_contest_hours (48) pass with no contest; a contested one settles only through its dispute (Decision #594).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [scheduling] Discovery-call expiry and vote settlement (Q0.3: #343 D9)
-- Neither function exists yet; the scheduling track writes them (S-11, S-13). Each job registers itself
-- on the first reset after its function lands, matched by name rather than signature so any argument
-- list with defaults counts.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT v.name, 'sql', v.schedule, v.command, NULL, NULL, v.description
  FROM (VALUES
    ('scheduling-expire-discovery-calls', '1,16,31,46 * * * *', 'SELECT scheduling.fn_expire_discovery_calls();',
        'scheduling.fn_expire_discovery_calls',
        'Expires every proposed discovery call past its proposal TTL (discovery_call_proposal_ttl_hours) or its proposed start, so a stale request stops holding free/busy (#343 D3).'),
    ('scheduling-settle-votes', '11,26,41,56 * * * *', 'SELECT scheduling.fn_settle_votes();',
        'scheduling.fn_settle_votes',
        'Settles every reschedule vote past its deadline (fn_vote_deadline), so the round closes and its notices go out without anyone opening the event.')
  ) AS v (name, schedule, command, function_name, description)
 WHERE pg_catalog.to_regproc(v.function_name) IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- The reminder producer (audit S-18). Its worker, comms-process-queue, runs every minute.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
VALUES ('scheduling-reminders', 'sql', '*/5 * * * *', 'SELECT scheduling.fn_enqueue_due_reminders();', NULL, NULL,
        'Queues the reminders of every scheduled sitting and confirmed call starting soon, one per person, and withdraws any whose time has moved.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [finance] Card-payment recovery, spend-approval expiry, idempotency keys (Q0.3: #337)
-- The N1 recovery sweep calls Stripe, so it is an http job on the deposits route's secret. Every 15
-- minutes matches the claim's grace, after which an unpaid payment is asked about again.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('finance-sweep-card-payments', 'http', '13,28,43,58 * * * *',
        NULL, '/api/finance/cron/card-payments?limit=50', 'FINANCE_CRON_SECRET',
        'Credits card payments Stripe charged but the ledger never settled because every webhook delivery was lost: each payment unsettled 15 minutes after it last moved is looked up at Stripe, and a succeeded intent is settled through the webhook''s own door (PaymentBackendService.sweepUnsettledCardPayments).')
ON CONFLICT (name) DO NOTHING;

-- Neither function exists yet (FINANCE_BUILD_PROMPTS DB3 writes them); matched by name like the
-- scheduling sweeps above.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT v.name, 'sql', v.schedule, v.command, NULL, NULL, v.description
  FROM (VALUES
    ('finance-expire-spend-approvals', '12 * * * *', 'SELECT finance.fn_expire_spend_approvals();',
        'finance.fn_expire_spend_approvals',
        'Expires every pending spend approval past its 7-day expires_at, so a stale request stops waiting on an approver.'),
    ('finance-sweep-idempotency-keys', '27 4 * * *', 'SELECT finance.fn_sweep_idempotency_keys();',
        'finance.fn_sweep_idempotency_keys',
        'Deletes finance.idempotency_keys rows expired more than 30 days ago; Stripe webhook keys are kept for replay safety.')
  ) AS v (name, schedule, command, function_name, description)
 WHERE pg_catalog.to_regproc(v.function_name) IS NOT NULL
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [search] Query-log retention (Q0.3; finance-model.md §17)
-- Query logs are kept 90 days, a security.platform_params dial per §17, so the job passes no period.
-- No function prunes them yet; matched by name like the sweeps above.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'search-query-log-retention', 'sql', '36 4 * * *', 'SELECT search.fn_prune_query_logs();', NULL, NULL,
       'Deletes search.query_logs rows past their 90-day retention (finance-model.md §17).'
 WHERE pg_catalog.to_regproc('search.fn_prune_query_logs') IS NOT NULL
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [security] Security-log retention (IDENTITY ERA2, Decision #620; finance-model.md §17 ⚖️)
-- Security and auth logs keep their network detail for retention_security_log_months (12). Daily at
-- 04:58, after the other retention sweeps (04:36, 04:41, 04:53); no other daily job runs then, and only
-- the quarter-hourly :13/:28/:43/:58 card-payment recovery shares the minute. Matched by name like the
-- query-log prune above.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'security-log-retention', 'sql', '58 4 * * *', 'SELECT security.fn_prune_security_logs();', NULL, NULL,
       'Past the security-log period: blanks ip and user_agent on security.audit_logs rows and the person on scheduling.call_audit rows (the rows stay), and deletes GoTrue''s auth.audit_log_entries, ops.log_entries, integrations.connection_audit and integrations.plugin_audit rows (finance-model.md §17).'
 WHERE pg_catalog.to_regproc('security.fn_prune_security_logs') IS NOT NULL
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [security] The legal-hold purge (IDENTITY ERA4, Decision #631; finance-model.md §17 ⚖️)
-- Daily at 05:03, after the night's retention sweeps; no other daily job runs in that hour. A hold goes
-- once every retention class it serves has run out, read from the current dials; matched by name like
-- the retention sweeps above.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'security-legal-hold-purge', 'sql', '3 5 * * *', 'SELECT security.fn_purge_legal_holds();', NULL, NULL,
       'Destroys each legal-hold identity set (its Vault secret and row) once every retention class it serves has run out under the current dials (finance-model.md §17).'
 WHERE pg_catalog.to_regproc('security.fn_purge_legal_holds') IS NOT NULL
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [scheduling] Attendance retention (finance-model.md §17; Decision #383, ruling R8)
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('scheduling-presence-retention', 'sql', '41 4 * * *',
        'SELECT scheduling.fn_prune_presence();', NULL, NULL,
        'Deletes room attendance records past their retention period, keeping whatever a dispute or a held payment still needs.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [integrations] Token refresh, channel renewal, calendar sync, the consent sweep (providers spec §7.6)
-- Refresh, renewal and sync call providers with stored credentials, and the key rotation's re-seal
-- needs the vault's keys, so they run in the app, as http jobs on their own secret. The consent
-- sweep touches only the database, so it is a sql job.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('integrations-mint-rooms', 'http', '* * * * *',
        NULL, '/api/integrations/cron/rooms?limit=25', 'INTEGRATIONS_CRON_SECRET',
        'Mints the meeting rooms the queue is waiting for, then follows moved and cancelled rooms at their providers (RoomBackendService.mintDue, syncDue).'),
    ('integrations-presence-reconcile', 'http', '*/15 * * * *',
        NULL, '/api/integrations/cron/rooms?task=reconcile&limit=25', 'INTEGRATIONS_CRON_SECRET',
        'Reads each ended meeting''s attendance from its provider. A failed read stamps nothing, so a sitting that needed it stays held (RoomBackendService.reconcileDue).'),
    ('integrations-refresh-tokens', 'http', '*/10 * * * *',
        NULL, '/api/integrations/cron/refresh?limit=100', 'INTEGRATIONS_CRON_SECRET',
        'Refreshes each connection in use whose access token ends within 15 minutes, and any not refreshed in 30 days, persisting a rotated refresh token; invalid_grant expires the connection and tells its owner (IntegrationsBackendService.refreshDue).'),
    ('integrations-renew-channels', 'http', '35 * * * *',
        NULL, '/api/integrations/cron/channels?limit=100', 'INTEGRATIONS_CRON_SECRET',
        'Renews each provider push channel within 24 hours of lapsing; a third failure fails the channel and degrades its connection (IntegrationsBackendService.renewChannels).'),
    ('integrations-rewrap-secrets', 'http', '56 * * * *',
        NULL, '/api/integrations/cron/rewrap?limit=100', 'INTEGRATIONS_CRON_SECRET',
        'Re-seals under the active ENCRYPTION_KEY each token-vault row still under another key, taking the refresh lease so no refresh loses its token; with every row on the active key it claims nothing (VaultRotationBackendService.rewrapDue, CFG2).'),
    ('integrations-calendar-sync', 'http', '*/5 * * * *',
        NULL, '/api/integrations/cron/sync?limit=50', 'INTEGRATIONS_CRON_SECRET',
        'Reads busy time from each connected primary calendar that a push marked due or that has gone an hour unread, and opens its push channel if it has none (CalendarSyncBackendService.syncDue).'),
    ('integrations-outbound-sync', 'http', '2-57/5 * * * *',
        NULL, '/api/integrations/cron/sync?task=outbound&limit=100', 'INTEGRATIONS_CRON_SECRET',
        'Writes or removes each dirty copy of a Projective event on its owner''s separate Projective calendar (CalendarSyncBackendService.pushDue).'),
    ('integrations-consent-sweep', 'sql', '25 3 * * *',
        'SELECT integrations.fn_sweep_consent_states();', NULL, NULL,
        'Deletes consent_states rows a day past their window: spent or abandoned CSRF bindings.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [ops] pg_cron run history
-- pg_cron keeps a row per run and never prunes it; with comms-process-queue every minute that is about
-- 2,000 rows a day. Daily, on a minute no other job uses.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('ops-prune-job-history', 'sql', '53 4 * * *',
        'SELECT ops.fn_prune_job_history();', NULL, NULL,
        'Deletes pg_cron run history (cron.job_run_details) older than 7 days; ops-watch-jobs has already reported every failed run in it.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [reviews] The review reminder (Decision #487, ruling 6)
-- Once a day, at a minute no other job uses: each client party and attendee is asked once per anchor to
-- review what they completed, three days after it opened, while its 30-day window is open. The asks
-- are recorded in reviews.review_reminders, never on the sitting.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('reviews-reminders', 'sql', '21 9 * * *',
        'SELECT reviews.fn_send_review_reminders();', NULL, NULL,
        'Asks each client and attendee once per completed engagement or session to review it (review.reminder), three days after it completed and inside its 30-day window.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [reviews] The double-blind reveal (Decision #486 (A), (B))
-- Hourly, at a minute no other job uses: an engagement review the other side never answered becomes
-- public as its 30-day window closes (review.received fires then), and every Client Trust Score not
-- recomputed for a day is recomputed, so a lost dispute leaves the score as it passes 12 months.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('reviews-reveal', 'sql', '44 * * * *',
        'SELECT reviews.fn_reveal_due();', NULL, NULL,
        'Reveals each double-blind engagement review whose window closed unanswered (review.received at reveal), then recomputes every Client Trust Score older than a day.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [account] Personal data exports (Decision #450)
-- Building a ZIP and removing an expired one go through the Storage API, so an http job on the
-- erasure route's secret. Every 15 minutes, on minutes no other job uses; a run builds at most five
-- archives. Registered only where its claim door exists, like the M3 / M4 sweeps above.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'account-data-exports', 'http', '9,24,39,54 * * * *', NULL, '/api/user/cron/data-exports?limit=5',
       'ACCOUNT_CRON_SECRET',
       'Builds each requested personal data export into a ZIP in the private data_exports bucket and tells its owner, then removes archives past their 7 days (DataExportBackendService.sweep).'
 WHERE pg_catalog.to_regprocedure('security.claim_data_exports(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [legal] The signed transfer records (LEGAL LG4, Decision #643)
-- Every 10 minutes: the app claims each requested record (projects.claim_ip_transfer_requests), hashes
-- the delivered files' stored bytes, signs the record with LEGAL_DEED_SIGNING_KEY and issues it through
-- projects.issue_ip_transfer_deed, which tells both parties. Idempotent per request; a failed hash
-- retries with backoff and never issues part of a manifest. With no signing key the run reports
-- `signing_key_missing` and claims nothing. On its own bearer, which LG5's audit packs share.
-- Registered only where its claim door exists, like the sweeps above.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'legal-issue-deeds', 'http', '3,13,23,33,43,53 * * * *', NULL, '/api/legal/cron/deeds?limit=10',
       'LEGAL_CRON_SECRET',
       'Issues each requested transfer record: hashes the delivered files'' stored bytes, signs the record''s canonical JSON with the platform''s Ed25519 key and writes it once, telling both parties (IpTransferDeedBackendService.sweep).'
 WHERE pg_catalog.to_regprocedure('projects.claim_ip_transfer_requests(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- A project's audit pack (LEGAL LG5, Decision #646): builds each requested pack into one signed ZIP and
-- removes each archive past its 7 days. On the transfer records' bearer, every 5 minutes off the
-- quarter-hours.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'legal-audit-packs', 'http', '2,7,12,17,22,27,32,37,42,47,52,57 * * * *', NULL, '/api/legal/cron/audit-packs?limit=3',
       'LEGAL_CRON_SECRET',
       'Builds each requested audit pack: its records, agreements and invoices or payouts, a manifest of every file''s SHA-256 signed with the transfer records'' Ed25519 key, one ZIP for 7 days; then removes expired archives (AuditPackBackendService.sweep).'
 WHERE pg_catalog.to_regprocedure('projects.claim_audit_packs(integer)') IS NOT NULL
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [newsletter] The newsletter's provider sync (CD1 step 5, Decision #480 Q1 A)
-- Pushes each send-eligible newsletter address and its topics to the mail provider's contact list and
-- deletes the contact of an address that left or is suppressed (NewsletterProviderSync.run). An http
-- job on the dispatcher's own bearer, so outbound mail keeps one Vault entry. Every 5 minutes, off the
-- quarter-hours; a run reads at most 50 rows and stops at a 429. It does nothing while the
-- newsletter.provider_sync flag is off, which it is in every seed.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('newsletter-provider-sync', 'http', '2-59/5 * * * *',
        NULL, '/api/newsletter/cron/sync?limit=50', 'COMMS_DISPATCH_SECRET',
        'Syncs the newsletter list to the Resend segment: creates or updates the contact of each confirmed, unsuppressed address the provider is behind on, deletes the contact of each address that left (NewsletterProviderSync.run). Does nothing while newsletter.provider_sync is off.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [search] The embedding backfill (COMMS SR2, CAS S14)
-- A save re-embeds its item in the process that made it, and that queue is lost with the process;
-- nothing else caught up on a text whose stored hash or model no longer matches. Hourly, on a minute
-- no other job uses, a run embeds at most 50 stale public items through search.fn_set_embedding. An
-- http job on its own secret, because it calls Voyage. It does nothing while EMBEDDINGS_ENABLED is
-- false, which it is in every environment until Voyage's written no-training terms are on file.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('search-embeddings-backfill', 'http', '38 * * * *',
        NULL, '/api/search/cron/embeddings?limit=50', 'SEARCH_CRON_SECRET',
        'Embeds up to 50 public discovery items whose stored vector is missing or stale (another text hash or model) through search.fn_set_embedding; a no-op while embeddings are off.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [org] The Standing sweep (PM-WP5b, Decision #609)
-- A settled ticket or a completed stage only marks its providers in org.standing_refresh_queue (no money
-- door runs Standing math, Decision #489); this refreshes them: their delivery inputs, any settled CREATE
-- mastery and the recompute, at most 200 subjects a run. Every 15 minutes; only the hourly
-- finance-expire-spend-approvals (:12) and the 04:27 finance-sweep-idempotency-keys share a minute.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('org-refresh-standing', 'sql', '12,27,42,57 * * * *',
        'SELECT org.fn_refresh_marked_standing(200);', NULL, NULL,
        'Standing sweep: for each provider a settled ticket or a completed stage marked, refreshes the delivery inputs (on time, estimate accuracy, load resilience and the rest), records settled CREATE mastery and recomputes the score, the rung and the reliability_efficiency composite.'),
    -- Daily at 00:09 UTC, just after a due day ends and before the :12 sweep: only the five-minute
    -- comms-escalate-unread shares the minute.
    ('org-mark-overdue-standing', 'sql', '9 0 * * *',
        'SELECT org.fn_mark_overdue_standing();', NULL, NULL,
        'Marks every provider holding work past its due day for the Standing sweep (Decision #767), since work still unsent counts as later each day and no write to the ticket says so.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [projects] The opening sweep (PM-D7b; Decision #338 ruling P3, #608)
-- Every 15 minutes at :01, :16, :31 and :46, minutes no other job uses. A stage that waits for another opens
-- once that stage has completed and its delay has run (a delay of 0, or a negative one, already opened it at
-- the completion, through projects.fn_settle_stage). Each run is bounded (200), locks its candidates SKIP
-- LOCKED and is safe to repeat or overlap: an open stage is never opened again.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('projects-open-due-stages', 'sql', '1,16,31,46 * * * *',
        'SELECT projects.fn_open_due_stages();', NULL, NULL,
        'The dependency engine: opens each waiting stage whose predecessor completed and whose delay has run (a negative delay counts back from the predecessor''s deadline once it has started), holds its waiting tickets at the stage''s own price when its Chain Reaction is on, and tells its seats and the client (Decision #608).')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [security] Penalty expiry (T&S R5, Decision #629)
-- Daily at 02:14, a minute no job's schedule names (the every-minute jobs aside). A penalty past its
-- expires_at becomes 'expired' and the aggregates trigger moves its subject's Standing and discovery
-- cache back (security.fn_expire_penalties).
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description)
SELECT 'penalty-expiry', 'sql', '14 2 * * *', 'SELECT security.fn_expire_penalties();', NULL, NULL,
       'Expires every active security.penalties row past its expires_at (at most 5000 a run); the aggregates trigger then restores the subject''s Standing penalty term and discovery cache.'
 WHERE pg_catalog.to_regproc('security.fn_expire_penalties') IS NOT NULL
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [search] Discovery Score sweep (Decisions #670, #675)
-- Daily at 03:41, a minute no job's schedule names. Triggers keep most facts current; this run moves
-- the ones no trigger watches (the median first response, repeat buyers, listing covers and ratings,
-- published hours' rules), writes each seller's history row for the day, prunes history older than
-- 35 days and drops the rows of anyone no longer a seller (search.fn_sweep_discovery_readiness).
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('discovery-readiness-sweep', 'sql', '41 3 * * *',
        'SELECT search.fn_sweep_discovery_readiness();', NULL, NULL,
        'Recomputes every freelancer''s and team''s Discovery Score (search.discovery_readiness) and its day''s history row (search.discovery_score_history): the response-time, repeat-buyer and listing facts move without a write, history past 35 days is pruned, and a subject that stopped selling loses its rows.')
ON CONFLICT (name) DO NOTHING;
-- #endregion

-- #region [marketplace, finance] Promotions (Decision #770)
-- Every minute of the day already has a job that runs each few minutes, so these take the minutes with the
-- fewest: :21 and :51 each hour; 00:28, after the UTC day it totals has ended; 00:58, after the night's rollup
-- (it runs daily and acts on Mondays, because ops.fn_report_stale_jobs watches no cadence longer than a day);
-- and 03:11, between the night's scan and the 03:50 conservation check, which then sees the charges.
INSERT INTO ops.scheduled_jobs (name, kind, schedule, command, path, secret_name, description) VALUES
    ('promotions-admit', 'sql', '21 * * * *',
        'SELECT marketplace.fn_admit_promotions();', NULL, NULL,
        'Starts queued promotions, oldest first, in the niches whose traffic has room for them.'),
    ('promotions-scan', 'sql', '51 * * * *',
        'SELECT marketplace.fn_scan_promotions();', NULL, NULL,
        'Promotion guard: pauses a flight with an abnormal click rate and credits its uncharged clicks, resumes it after promo_review_hours, and pauses a paid flight whose budget a recovery took.'),
    ('promotions-roll-up', 'sql', '28 0 * * *',
        'SELECT marketplace.fn_roll_up_promotions();', NULL, NULL,
        'Stops promotions of listings no longer published, totals the last four days into marketplace.promotion_daily, and sweeps view rows past promo_view_retention_days and expired mutes.'),
    ('promotions-rate-card', 'sql', '58 0 * * *',
        'SELECT marketplace.fn_set_promotion_rates();', NULL, NULL,
        'On Mondays, sets each paid niche''s posted price per click for the week, from the budgets still open and the clicks it delivers.'),
    ('finance-promotion-settle', 'sql', '11 3 * * *',
        'SELECT finance.fn_settle_promotions();', NULL, NULL,
        'Charges paid promotions'' clicks once they are past promo_fraud_hold_hours, and gives back what a finished promotion did not spend.')
ON CONFLICT (name) DO NOTHING;
-- #endregion
