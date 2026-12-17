# Scheduled jobs, alerting and backups

Every pg_cron job, what wakes it, how a failure is seen, and how a backup is restored.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Scheduled jobs (pg_cron + pg_net, Decision #203)

Every recurring job is one row of **`ops.scheduled_jobs`**, seeded by
`supabase/migrations/00005060_seed_scheduled_jobs.sql`. That row is the only place a cadence is
set: an `INSERT`, `UPDATE` or `enabled = false` on it schedules, reschedules or unschedules the
pg_cron job in the same transaction (`ops.tg_scheduled_jobs_apply`), and an invalid cron expression
is refused with the write. The seed sets the default on every reset; on a running database change
it in SQL:

```sql
UPDATE ops.scheduled_jobs SET schedule = '30 * * * *' WHERE name = 'finance-recurring-deposits';
UPDATE ops.scheduled_jobs SET enabled = false WHERE name = 'account-erasures';  -- pause
```

- **Two kinds.** A `sql` job runs its single `SELECT` in the database as the pg_cron owner. An
  `http` job calls `ops.fn_dispatch_http_job`, which POSTs to `CRON_APP_URL` + the row's `path`
  through **pg_net** with `Authorization: Bearer <secret>`. Both values are read from **Supabase
  Vault**, never from a migration. The bearer's Vault name is the row's `secret_name`, the same
  key the app reads from its env, so the route and the dispatcher compare one value from two stores.
  A route keeps its own guard (404 unless the bearer matches, Decision #125), so the jobs are safe to
  call more often than scheduled. An http job's batch size is the `limit` in its `path`.
- **Nothing is silent.** Every skip and failure raises a `WARNING` and writes an
  `ops.log_entries` row with `scope = 'ops.scheduler'` and `client_id = 'scheduler:<job>:<reason>'`:
  - `pg_cron_unavailable`, `schedule_failed` — at registration (`ops.fn_schedule_job`);
  - `pg_net_unavailable`, `vault_unavailable`, `app_url_missing`, `secret_missing` — at
    dispatch, at most one row a day per job and reason;
  - `dispatch_failed`, `http_failed` (non-2xx, transport error or timeout), `no_response`;
  - `run_failed` — a sql job that raised (read from `cron.job_run_details`, once per run);
  - `stale` (error) — an enabled job with no success for `job_stale_factor` (3) × its cadence, at
    most one row a day while it lasts; `cadence_unknown` (warn) — a schedule that check cannot read,
    once (OPS5, `ops.fn_report_stale_jobs`). A skipped http run still reads "succeeded" in
    `cron.job_run_details`, so an http job's success is a settled 2xx dispatch.
  pg_net answers asynchronously and keeps a response for 6 hours, so every dispatch is recorded in
  `ops.http_job_dispatches`, and `ops-watch-jobs` copies each outcome there and logs the failures
  together with the failed pg_cron runs, the stale jobs and the webhook bursts. `00000002` also warns
  when it cannot create pg_cron or pg_net, but the `ops` tables do not exist yet at that point, so that
  skip is logged per job by the seed. **Every one of these rows alerts** (warn and above, again after an
  hour; the once-a-day skips at most daily) by incoming webhook, email digest and an in-app notice to
  every operator, through the `ops-deliver-alerts` job (§Alerting & health). A dead scheduler writes
  nothing at all, so only the outside heartbeat (`GET /api/ops/health`) sees that.
- **Run any job by hand:** `npm run cron:run <job>` (`--list` prints the registry). A sql job runs
  through `ops.run_job` (service role only). An http job is POSTed to `APP_URL` + its path with the
  bearer from `.env.local`, exactly as the scheduler sends it, so the app must be running. This is
  also the path for a database without pg_cron.
- **Environments.** The Supabase Postgres image ships pg_cron, pg_net and Vault, local
  `supabase start` included (measured 2026-10-13: pg_cron 1.6.4, pg_net 0.20.4), so every sql job
  runs locally as it does when hosted. The http jobs skip (and log) until their Vault secrets exist,
  and a skipped run still reads as succeeded in `cron.job_run_details`. `npm run cron:vault`
  (`scripts/cron-vault.ts`, OPS1) writes them. It reads the bearer list from the target database's
  own registry rows, so a new http job needs no edit to it.
  - **Locally** `CRON_APP_URL` is `http://host.docker.internal:<PORT>`, because pg_net runs inside
    the database container. `npm run db:reset` sets it, with `INTEGRATIONS_CRON_SECRET`,
    `COMMS_DISPATCH_SECRET` and `OPS_CRON_SECRET` from `.env.local` (`cron:vault` with no flag, each
    only when well formed), because a rebuild empties Vault. The money sweeps stay on
    `npm run cron:run` locally. `cron:vault --all` is the opt-in that writes every bearer the
    registry names (from `.env.local`, then `.env`), after which the money sweeps run on their
    timers against the dev server until the next reset.
  - **Hosted**, from an operator's machine and never from a deployed app, over two gitignored files
    beside the repo. `.env.staging` is exactly the env the app's host receives (OPS6's
    `deploy:check` runs on it): `APP_URL`, `CRON_APP_URL` if it differs from `APP_URL`'s origin, and
    every bearer the registry names. `.env.staging.operator` holds the operator credentials, which
    never travel to a host: `CRON_VAULT_DB_URL` (the project's direct or session-pooler connection
    string) and `CRON_VAULT_DB_CA` (the path of the project's CA certificate, from Database settings
    → SSL configuration). A non-loopback database is reached only over TLS that verifies it, never
    downgraded. First
    `npm run cron:vault -- --env-file .env.staging --operator-file .env.staging.operator`: it vets
    every value (at least 32 characters, not `XXXX-XXXX`, no whitespace, no two names sharing one;
    `CRON_APP_URL` https, on a public host and equal to `APP_URL`'s origin), then writes them all in
    one transaction, or writes nothing and says why. Then the same command with `--check`, which is
    read-only. For each enabled http job it reports the bearer present in Vault, its length measured
    in SQL, its sha256 equal to the host file's (each side digests its own copy, so no value
    crosses), the `cron.job` entry and the last dispatch. It exits 1 when any job is not ready, or
    when the app has refused a bearer (401, 403 or 404) since it was written. That output is
    PRD-G6's evidence. With `--operator-file`, the connection keys are read from it alone, a host
    file that also holds one is refused, and nothing else in it is read. Without it, both come from
    the `--env-file` (the single-file form, for a database no host env is built from). No value is
    read from the command line or printed.
  - **Rotation:** the app's env first, then the Vault value: edit `.env.staging`, re-run the write,
    then `--check`. In between, the routes 404 the old bearer (Decision #125), `ops-watch-jobs` logs
    each refusal as `http_failed`, and every job is safe to re-run, so the first run after the Vault
    write catches up.
- **The comms Vault secrets.** The notification dispatcher (§The Notification Engine, Decision #344
  (a)) reads `CRON_APP_URL` and `COMMS_DISPATCH_SECRET` from Vault twice: the `comms.notifications`
  trigger posts each new notification to `/api/comms/dispatch` with them, and the
  `comms-dispatch-sweep` http job uses the same pair. A hosted project gets both from
  `cron:vault --env-file` (above), and `--check` shows them ready, before the
  `comms.dispatch_webhook` flag is turned on (EPI §8.1's runbook).

| Job | Cadence (UTC) | Runs | Owner | Idempotency |
| :-- | :-- | :-- | :-- | :-- |
| `analytics-listing-rollups` | daily 02:10 | `analytics.fn_rollup_listings(current_date - 1)` | Catalogue — listing analytics (`00001600`, Decision #218) | Upserts the day on the rollup key and deletes the day's listing rows it no longer produces, so a re-run (or `analytics.fn_backfill_listing_rollups`) rewrites the day to one fresh computation. |
| `finance-billing-cycle` | daily 02:20 | `finance.fn_run_billing_cycle()` | Finance — billing (`00001250`) | One invoice per business per billing day and one statement per wallet per month; a missed day is caught up, a re-run adds nothing. |
| `archive-stale-service-drafts` | daily 03:10 | `projects.fn_archive_stale_service_drafts()` | Projects — service pipeline (`00001130`) | Archives only `draft` rows still idle with no funded stage; never deletes. |
| `finance-reconcile-wallets` | daily 03:40 | `finance.fn_reconcile_wallets()` | Finance — ledger (Decision #186) | Read-only on finance; a persisting drift is re-reported each run (one ops row per drifted wallet). |
| `finance-conservation-check` | daily 03:50 | `finance.fn_check_conservation()` | Finance — ledger (ruling M2 (A), FBP DB16) | Read-only on finance; one ops row per currency each run (`scope = 'finance.conservation'`), `error` for an imbalance, `metric` for a balanced currency. |
| `finance-mature-pending-releases` | hourly :05 | `finance.fn_mature_pending_releases()` | Finance — pending window (Decision #191) | `FOR UPDATE SKIP LOCKED` batches; a matured row is closed and never credited twice. |
| `auto-release-session-escrow` | every 15 min | `finance.auto_release_session_escrow()` | Sessions & cohorts (`00001155`, Decisions #171 / #211) | State-gated: only `scheduled` sittings complete and only `held` escrows move — a 1-1 sitting's own escrow 24h after it, a cohort seat's after the last sitting, never under an open dispute. |
| `finance-sweep-expired-prepaid-escrows` | :04 / :19 / :34 / :49 | `finance.fn_sweep_expired_prepaid_escrows()` | Finance — prepaid ticket escrow (`00001200`, Decision #428) | Each ticket row is locked `SKIP LOCKED` in the claim's order and its escrow re-read under the lock, so a claim that binds it first wins; only a `held`, unbound escrow past `expires_at` (120h a service, 168h a client project) is refunded, once, to its payer's wallet — logged `prepaid_ttl_expired`, told as `escrow.refunded`. |
| `session-scheduling-handshakes` | :07 / :22 / :37 / :52 | `projects.fn_lapse_session_handshakes()` | Sessions — set-session blocks (`00001155`, Decision #211) | One reminder per booking (the notification row is the mark); a round is closed once (`close_reschedule_round` answers NULL for a closed round). |
| `cohort-waitlist-invites` | every minute | `projects.fn_waitlist_dispatch()` | Sessions — cohort waitlists (`00001155` §15, Decision #455) | Expires only `invited` places whose hold is no longer live, then invites only `waiting` places, one per seat nobody holds, under the cohort row lock `reserve_seat` takes (rows `FOR UPDATE`, the expiry pass `SKIP LOCKED`), so a rerun or an overlapping run invites nobody twice and a full cohort invites nobody. |
| `finance-dispute-sweep` | :07 / :22 / :37 / :52 | `finance.sweep_disputes()` | Finance — platform disputes (`00001260`, Decision #212) | Each case is locked and re-checked by the function it is handed to: a settled escrow closes its dispute once, an `open` claim is audited once its sitting ends, an `awaiting_response` case past `respond_by` escalates once (`dispute.escalated`, stamping the review SLA `review_by`); an `under_review` case past `review_by` is never ruled — it writes one `ops.log_entries` `warn` row and notifies every operator (`dispute.review_overdue`) at most once a day per case (`review_alerted_at`). |
| `finance-sweep-stale-payouts` | every 10 min | `POST /api/finance/cron/payouts?limit=50` · `FINANCE_CRON_SECRET` | Finance — `PaymentBackendService.sweepStalePayouts` | Each payout is leased once per window (`finance.fn_claim_stale_payouts`, `SKIP LOCKED`); every transfer carries its payout's Stripe idempotency key. Seeded only where the claim function exists (Decision #202). |
| `finance-tax-records` | every 10 min | `POST /api/finance/cron/tax?limit=50` · `FINANCE_CRON_SECRET` | Finance — `PaymentBackendService.sweepTaxRecords` (Decision #490, CK4; nothing due while the switch is off) |
| `finance-fee-tax` | :04, :14, … every 10 min | `POST /api/finance/cron/fee-tax?limit=20` · `FINANCE_CRON_SECRET` | Finance — `FeeTaxBackendService.sweep` (LEGAL LG8, #649) | Claims each fee charge requested while `platform_fee_tax_enabled` is on (`SKIP LOCKED`, leased 15 minutes), locates its customer at their billing record, asks Stripe Tax tax-inclusive and records the tax inside the fee, moving it `fee_revenue` → `tax_payable`; no billing country is `unlocated`, a Stripe failure backs off. Claims nothing while `platform_fee_tax_code` is unset. Registered only where `finance.claim_fee_taxes` exists. |
| `finance-recurring-deposits` | hourly :15 | `POST /api/finance/cron/deposits?limit=50` · `FINANCE_CRON_SECRET` | Finance — `PaymentBackendService.processDueDeposits` | A period is claimed once (`finance.claim_due_deposit_rules`) and each charge carries a Stripe idempotency key; a run left unbound by a transient failure is re-sent by the next sweep under the same key (≤ 23 h). |
| `finance-payout-schedules` | :03 / :18 / :33 / :48 | `POST /api/finance/cron/payout-schedules?limit=50` · `FINANCE_CRON_SECRET` | Finance — `PaymentBackendService.runPayoutSchedules` | Each due schedule is claimed once (`finance.fn_claim_due_payout_schedules`, `SKIP LOCKED`) and debited as its author through `begin_payout` in the claim's transaction; the Transfer carries its payout's Stripe idempotency key, and a lost answer is the stale-payout sweep's. Seeded only where the claim function exists (Decision #337, ruling M6). |
| `finance-fx-hourly` | hourly :23 | `POST /api/finance/cron/fx` · `FINANCE_CRON_SECRET` | Finance — `FxService.refreshRates` (ruling M5 (f), #471, FBP DB17) | A feed is recorded whole or not at all (`finance.record_fx_rates`); a re-run at the same `as_of` records nothing (`uq_fx_rate_observation`), and a refused or failed run records nothing, logs a `finance.fx` error and leaves the last rates standing. Seeded only where the door exists. The provider is Open Exchange Rates (#573); while `FX_FEED_URL` or `FX_FEED_API_KEY` is unset each run logs `feed_not_configured`. |
| `scheduling-availability-horizon` | daily 03:05 | `POST /api/scheduling/cron/horizon?limit=200` · `SCHEDULING_CRON_SECRET` | Scheduling — `ScheduleBackendService.extendHorizons` (#217) | Recompiles each live preset not compiled, or compiled through an earlier date than today + 90 d, over today → today + 120 d; a recompile replaces the window it covers (`replace_preset_occurrences`), so a re-run rewrites the same spans. A failed preset is logged and retried next run. |
| `scheduling-guest-mail` | every minute | `POST /api/scheduling/cron/guest-mail?limit=25` · `SCHEDULING_CRON_SECRET` | Scheduling — `GuestBackendService.sendDue` (#391) |
| `scheduling-forget-guest-addresses` | daily 04:25 | `SELECT scheduling.fn_forget_guest_addresses()` | Scheduling — blanks a guest's address 30 days on (#391) |
| `projects-invitation-mail` | every minute | `POST /api/projects/cron/invitation-mail?limit=25` · `COMMS_DISPATCH_SECRET` | Projects — `EmailInvitationService.sendDue` (PROJECTS NO1, #566), then `SeatLinkMailService.sendDue` (MK-61, #752) | Sends the one email an email invitation owes an address no verified account holds, also sent straight after the invite. Leases a row for five minutes (`projects.claim_invitation_mail`, `SKIP LOCKED`), so a re-run never sends one twice; a refused send is retried and stops at the fifth. Hands out nothing while `security.platform_params.project_invite_mail_enabled` is off; it is seeded on, by the owner's ruling in place of counsel's (#753). Every mail carries a stop link and a wrong-recipient link signed with a key derived from `COMMS_DISPATCH_SECRET`; without a usable secret a run claims nothing and answers 503, because the ruling allows the mail only with both links. With what is left of the limit it then sends the seat links a buyer emailed (`projects.claim_seat_link_mail`, the same lease and retries), under the same switch, with the same two links signed for their own rows (`seat_share`) and the same 503 without a usable secret (#752 (G)). |
| `contact-attachment-sweep` | hourly :25 | `POST /api/contact/cron/attachments?limit=100` · `CONTACT_CRON_SECRET` | Contact — `ContactBackendService.sweepAttachments` (#276) | Each unsent contact upload older than 6 h is claimed once (`ops.fn_claim_stale_contact_attachments` soft-deletes it, `SKIP LOCKED`, so a file a submission or a Remove holds is skipped) and its object deleted through the Storage API; an object that fails to delete is logged — its row is already gone from every reader. |
| `files-upload-sweep` | hourly :29 | `POST /api/files/cron/upload-sweep?limit=200` · `FILES_CRON_SECRET` | Files — `sweepStaleUploads` (T&S SN2, SEC V6, CAS F15; Decision #637) | A quarantine row still `pending_upload` past `upload_pending_max_hours` (24) or `scanning` past `upload_scanning_max_minutes` (30) is marked `error`, releasing its quota reservation, and its quarantine object is deleted; a row a person is finishing meanwhile is left alone, and a delete Storage refuses puts the rows back for the next run. The row stays. |
| `files-av-rescan` | daily 05:17 | `POST /api/files/cron/av-rescan?limit=200` · `FILES_CRON_SECRET` | Files — `rescanRecentOriginals` (T&S SN1, SEC AV-3; Decision #621) | Every original whose `metadata.av` was written within `av_rescan_days` (7) under an older ClamAV signature database than the safety node's current one is scanned again: clean refreshes `metadata.av`; a hit removes the object and its WebP tiers, quarantines the row, tells its owner once (the mandatory `file.quarantined` notice naming the file, never the signature: `files.quarantine_rescanned_file`, PRD-D16) and writes a `files.malware_scan` warn row. Scans nothing while `MALWARE_SCAN_LIVE` is off; a 503 when the node does not answer. |
| `files-soft-delete-purge` | daily 03:44 | `POST /api/files/cron/purge?limit=100` · `OPS_CRON_SECRET` | Files — `purgeDeletedFiles` (PROJECTS FL1, Decision #564) | A file soft-deleted more than 30 days ago that nothing must keep (a submission, a dispute, an order version or line, an invoice, a statement, a sent /contact request) is claimed once (`files.claim_purge` stamps `purged_at`, `SKIP LOCKED`), and its object and WebP tiers are deleted through the Storage API; a file Storage refuses is handed back (`files.release_purge`) for the next run. The row stays. |
| `legal-issue-deeds` | :03, :13, :23, :33, :43, :53 | `POST /api/legal/cron/deeds?limit=10` · `LEGAL_CRON_SECRET` | Legal — `IpTransferDeedBackendService.sweep` (LEGAL LG4, #643) | Claims requested transfer records with `SKIP LOCKED` under a 15-minute lease, hashes each delivered file's stored bytes, signs the RFC 8785 payload with `LEGAL_DEED_SIGNING_KEY` (Ed25519) and issues it once through `projects.issue_ip_transfer_deed`, which checks it against the database; a failed hash or a refusal backs off (5 minutes doubling, at most 12 hours) and never issues part of a manifest. Without the key it claims nothing and reports `signing_key_missing`. Registered only where `projects.claim_ip_transfer_requests` exists. |
| `legal-audit-packs` | :02, :07, … every 5 minutes | `POST /api/legal/cron/audit-packs?limit=3` · `LEGAL_CRON_SECRET` | Legal — `AuditPackBackendService.sweep` (LEGAL LG5, #646) | Claims requested audit packs with `SKIP LOCKED` (a build stuck over 30 minutes is reclaimed), reads each part through `projects.collect_audit_pack` (which decides what each side may hold), writes the files, lists each with its SHA-256 in a manifest signed with `LEGAL_DEED_SIGNING_KEY` and uploads one ZIP to `audit_packs` for 7 days; a build that throws goes back to pending (failing on its third attempt), and an expired archive is marked only after its object is removed. Without the key it builds nothing and reports `signing_key_missing`. Registered only where `projects.claim_audit_packs` exists. |
| `account-erasures` | daily 04:10 | `POST /api/user/cron/erasures?limit=100` · `ACCOUNT_CRON_SECRET` | Account — `AccountLifecycleBackendService.sweepDue` (#156) | A request completes once; one whose blockers came back is deferred, not forced. The same run deletes the erased files' stored bytes and confirms each, then makes each confirmed file's storage path its id so it names nothing (PRD-C39); a file Storage does not confirm gone is handed back for the next run (ERA1, #616). Then it revokes at their providers the OAuth grants of the connections the erasures deleted (`integrations.erased_grants`, sealed; a provider that cannot be reached is tried again, five runs at most; PRD-C38, #741). Last, it sends each unconfirmed erasure tombstone to the `ERASURE_TOMBSTONE_*` bucket and confirms the accepted ones; a refused or unset bucket keeps them pending for the next run and never fails the run (ERA4, #631; §Backups, restores and the erasure replay). |
| `account-data-exports` | :09, :24, :39, :54 | `POST /api/user/cron/data-exports?limit=5` · `ACCOUNT_CRON_SECRET` | Account — `DataExportBackendService.sweep` (#450) | Claims with `SKIP LOCKED`; a build that throws goes back to pending (failing on its third attempt), an archive is settled once, and an expired one is marked only after its object is removed. Registered only where `security.claim_data_exports` exists. |
| `ops-watch-jobs` | every 10 min | `ops.fn_watch_jobs()` | Ops — the registry itself; the staleness and webhook passes (OPS5) | `SKIP LOCKED`; a dispatch is settled (and reported) once, a failed run is reported once (keyed by run id); a stale job is reported at most daily and a webhook burst at most hourly (signature bursts daily), each re-checked under its lock, and a pass that raises is logged while the others run. |
| `comms-process-queue` | every minute | `comms.fn_process_queue(500)` | Comms — the notification engine (`00001310`) | Overlapping ticks skip each other's rows (`SKIP LOCKED`); a promise that fails three times is parked as failed. |
| `comms-escalate-unread` | every 5 min from :04 | `comms.fn_escalate_unread(500)` | Comms — the notification engine | Falls back to email once per notification. |
| `comms-digest-daily` | hourly :02 | `comms.fn_build_digests('daily')` | Comms — digests | Gated on each user's local `digest_hour`; a second run in the hour adds nothing. |
| `comms-digest-weekly` | hourly :08 | `comms.fn_build_digests('weekly')` | Comms — digests | As the daily digest, also gated on the local weekday. |
| `comms-sweep-expired` | hourly :35 | `comms.fn_sweep_expired()` | Comms — retention | Archives (never deletes) a notification past `expires_at`; repeat-safe. |
| `comms-reap-devices` | daily 03:32 | `comms.fn_reap_dead_devices()` | Comms — push devices | Soft-revokes a device with 5 consecutive failures whose first is 24 hours old, or 180 days with nothing delivered (#567); repeat-safe. |
| `comms-compact-events` | daily 03:47 | `comms.fn_compact_delivery_events()` | Comms — delivery callbacks | Empties raw bodies older than 30 days and keeps the row, the idempotency key. |
| `finance-sweep-card-payments` | :13 / :28 / :43 / :58 | `POST /api/finance/cron/card-payments?limit=50` · `FINANCE_CRON_SECRET` | Finance — `PaymentBackendService.sweepUnsettledCardPayments` (N1, CO15) | Each payment is leased once per window (`finance.claim_unsettled_card_payments`); every settlement is idempotent on its intent. An intent still `requires_*` 24 h after Stripe created it is re-read and canceled under a key derived from the intent, so a re-run cancels once; the `payment_intent.canceled` webhook closes the payment. |
| `projects-release-expired-claims` | :03 / :18 / :33 / :48 | `projects.fn_release_expired_claims()` | Projects — the claim TTL (`00001140`) | Runs since PM-WP1 (Decision #516): `FOR UPDATE SKIP LOCKED` batches of at most 200, oldest claim first, `claimed` re-checked on the locked row, so a ticket being started is skipped and a re-run releases nothing twice. An escrow held at the claim is refunded; a prepaid one is re-armed on the prepaid TTL. One `claim_expired` history row and `ticket.claim_expired` per release; a failed release is rolled back alone and logged (`release_failed`). |
| `projects-open-due-stages` | `1,16,31,46 * * * *` | `SELECT projects.fn_open_due_stages();` | Projects — the dependency engine (`00001130`, PM-D7b) | Runs since PM-D7b (Decision #608): each stage waiting for a predecessor whose opening time has come, earliest first, at most 200, `FOR UPDATE OF ps SKIP LOCKED`; `opened_at` is set once, so a re-run opens and holds nothing twice. A failed stage is logged (`open_failed`) and the rest carry on. Holds escrow under the Chain Reaction. |
| `org-mark-overdue-standing` | daily 00:09 | `org.fn_mark_overdue_standing()` | Org — the Reliability Index (`00001030`) | Decision #767: a due day that passes writes nothing, so once a day, after the UTC day turns, the holder of every overdue ticket with nothing sent (and the teams seated on its stage) is appended to `org.standing_refresh_queue`; `org-refresh-standing` then rescores them. It runs no Standing math itself. |
| `org-refresh-standing` | :12 / :27 / :42 / :57 | `org.fn_refresh_marked_standing(200)` | Org — the Standing sweep (`00001030` §10, PM-WP5b) | Decision #609: a settled ticket (`trg_ticket_mark_standing`) or a completed stage (`trg_stage_mark_standing`) only appends its providers to `org.standing_refresh_queue`, so no money door runs Standing math (#489); this refreshes up to 200 marked subjects oldest first: their delivery inputs (`org.fn_refresh_delivery_inputs`: on time, estimate accuracy, load resilience and the rest), any settled CREATE mastery (`org.fn_record_settled_mastery`) and the recompute (score, rung, `reliability_efficiency`). It deletes exactly the marks it read; one subject per sweep at a time (advisory lock); a subject that fails keeps its marks and is logged. Shares :12 with `finance-expire-spend-approvals` and 04:27 with `finance-sweep-idempotency-keys`. |
| `projects-auto-approve-submissions` | hourly :26 | `projects.fn_auto_approve_stale_submissions()` | Projects — the ghosting auto-approve (`00001150`) | Runs since PM-GH1 (Decision #599): a submission still awaiting review 14 days after it was sent (`submission_auto_approve_days`), its ticket in review with a bound, held, undisputed escrow, is accepted through the reviewer's own Accept body (release, 7-day pending window, Chain Reaction); `FOR UPDATE SKIP LOCKED`, at most 100, disputed ones last and logged once a day; a refusal rolls its row back alone and is logged; a re-run approves nothing twice. |
| `scheduling-expire-discovery-calls` | `1,16,31,46 * * * *` | `SELECT scheduling.fn_expire_discovery_calls();` | Scheduling — discovery-call expiry (`00001510`, audit S-11) | `FOR UPDATE SKIP LOCKED` batches; only a call still `proposed` past its TTL or its start is taken, so an expired call is never touched or announced twice. |
| `finance-expire-spend-approvals` | hourly :12 | `finance.fn_expire_spend_approvals()` | Finance — spend approvals (`00001210`, audits/finance.md A16) | `FOR UPDATE SKIP LOCKED` batches of 5 000; only a `pending` request past its `expires_at` becomes `expired`, so a re-run or an overlapping run expires nothing twice. Moves no money. |
| `finance-sweep-idempotency-keys` | daily 04:27 | `finance.fn_sweep_idempotency_keys()` | Finance — idempotency keys (`00001240`) | Deletes keys expired more than 30 days ago, in `SKIP LOCKED` batches of 10 000; the `stripe.webhook` claims are kept as the webhook's replay guard and a key with no `expires_at` is never swept, so a re-run deletes nothing a retry still needs. |
| `scheduling-settle-votes` | `11,26,41,56 * * * *` | `SELECT scheduling.fn_settle_votes();` | Scheduling — vote settlement (`00001510` §6f, audit S-13, #513) | `FOR UPDATE SKIP LOCKED` batches of 200; a round is re-read under its lock and closed through `close_reschedule_round`, which answers NULL for one already closed, so a round the read path settled first, or a second run, moves nothing and tells nobody again. A failed close is logged (`settle_failed`) and retried next run. |
| `integrations-mint-rooms` | every minute | `POST /api/integrations/cron/rooms` | Integrations — `RoomBackendService` | Mints the rooms the queue is waiting for, then follows moved and cancelled rooms at their providers; repeat-safe. |
| `integrations-presence-reconcile` | every 15 min | `POST /api/integrations/cron/rooms?task=reconcile` | Integrations — `RoomBackendService` | Reads each ended meeting's attendance from its provider. A failed read stamps nothing, so a sitting that needed it stays held. |
| `integrations-refresh-tokens` | every 10 min | `POST /api/integrations/cron/refresh?limit=100` · `INTEGRATIONS_CRON_SECRET` | Integrations — `IntegrationsBackendService.refreshDue` (#343 C4) | Claims each connection due under a 5-minute lease (`SKIP LOCKED`); a commit lands only over the refresh token its run read, so a repeat cannot double-spend one.
| `integrations-renew-channels` | hourly :35 | `POST /api/integrations/cron/channels?limit=100` · `INTEGRATIONS_CRON_SECRET` | Integrations — `IntegrationsBackendService.renewChannels` (#343 C4) | Claims each channel within 24 h of lapsing once (`expiring`, `SKIP LOCKED`); a third failure degrades its connection.
| `integrations-rewrap-secrets` | hourly :56 | `POST /api/integrations/cron/rewrap?limit=100` · `INTEGRATIONS_CRON_SECRET` | Integrations — `VaultRotationBackendService.rewrapDue` (CFG2, #754) | Claims each vault row under another key that no refresh holds, under the refresh's own 5-minute lease (`SKIP LOCKED`); a commit lands only over the envelope it read, while its lease stands. With every row on the active key it claims nothing.
| `integrations-calendar-sync` | every 5 min | `POST /api/integrations/cron/sync?limit=50` · `INTEGRATIONS_CRON_SECRET` | Integrations — `CalendarSyncBackendService.syncDue` (#383 R3) | Claims each calendar a push marked due or an hour unread, under a 10-minute lease (`SKIP LOCKED`); a read lands in one call and only while its claim is held, so a repeat changes nothing.
| `comms-dispatch-sweep` | every minute | `POST /api/comms/cron/dispatch?limit=200` · `COMMS_DISPATCH_SECRET` | Comms — `NotificationDispatchService.dispatch` (Decision #344 (a)) | Claims through `comms.fn_claim_deliveries` (`SKIP LOCKED`, a 15-minute lease on a queued row, results recorded forward only), so an overlapping run sends nothing twice; claims nothing while `comms.dispatch_webhook` is off.
| `comms-digest-send` | every 10 min from :03 | `POST /api/comms/cron/digests?limit=50` · `COMMS_DISPATCH_SECRET` | Comms — `DigestMailService.send` (PROJECTS NO2) | Claims through `comms.fn_claim_digests` (`SKIP LOCKED`, a 15-minute lease, the digest decided again against preferences, snooze and suppression), records each send through `comms.fn_record_digest_result` (2^attempts-minute backoff, failed at the fifth), so an overlapping run sends nothing twice; claims nothing while `comms.dispatch_webhook` is off. |
| `moderation-drain` | every minute | `POST /api/ops/cron/moderation?limit=100` · `MODERATION_CRON_SECRET` | Moderation — `ModerationBackendService.drainQueue` (T&S SN6, #653) | Leases up to 100 queued protected-phase messages (`SKIP LOCKED`, two minutes), scores each and its sender's fragmentation window on the safety node's Presidio, files at most one finding of each kind and backs a row off while the node is down; leases nothing while `MODERATION_BACKEND_LIVE` is off (Tier 2 holds) |
| `ops-deliver-alerts` | every 5 min | `POST /api/ops/cron/alerts?limit=50` · `OPS_CRON_SECRET` | Ops — `OpsAlertService.deliver` (MR4, Decision #461; OPS5) | Folds under an advisory lock and records each fold (`ops.alert_seen`), leases a due alert for 5 minutes and records each send forward only, so an overlapping run sends nothing twice; a failed send stays pending and backs off. Three channels that fail apart (webhook, email digest, in-app notice to every operator); the in-app notices and their record are one transaction. |
| `search-embeddings-backfill` | hourly :38 | `POST /api/search/cron/embeddings?limit=50` · `SEARCH_CRON_SECRET` | Search — `runScheduledBackfill` (COMMS SR2, CAS S14) | Embeds up to 50 public items whose stored vector is missing or stale; a stored vector is skipped by its text hash and model, so a repeated run embeds nothing twice. A no-op while embeddings are off. |
| `newsletter-provider-sync` | every 5 min, from :02 | `POST /api/newsletter/cron/sync?limit=50` · `COMMS_DISPATCH_SECRET` | Newsletter — `NewsletterProviderSync.run` (CD1 step 5, Decision #480 Q1 A) | Reads `community.newsletter_sync_batch` (no rows while `newsletter.provider_sync` is off) and stamps each provider call against the row version it read (`record_newsletter_sync`), so a re-run, or a change made during one, converges; the provider calls are idempotent by shape (a create of an existing address is answered by a lookup). Ends a pass at a 429 or after 60 s. |
| `integrations-outbound-sync` | every 5 min, from :02 | `POST /api/integrations/cron/sync?task=outbound&limit=100` · `INTEGRATIONS_CRON_SECRET` | Integrations — `CalendarSyncBackendService.pushDue` (#383 R3) | Claims each dirty copy under a 10-minute lease (`SKIP LOCKED`); writes are idempotent at the provider, and a copy changed during a write stays dirty.
| `integrations-consent-sweep` | daily 03:25 | `integrations.fn_sweep_consent_states()` | Integrations — the consent handshake (`00001500`) | Deletes consents a day past their window; repeat-safe.
| `scheduling-reminders` | every 5 min | `scheduling.fn_enqueue_due_reminders()` | Scheduling | Queues the upcoming sitting, call and calendar-entry reminders (Decision #388); a repeat is a no-op on each reminder's dedupe key. |
| `scheduling-presence-retention` | daily 04:41 | `scheduling.fn_prune_presence()` | Scheduling — `finance-model.md` §17 | Deletes room attendance records past their period, keeping whatever a dispute or a held payment still needs; repeat-safe. |
| `search-query-log-retention` | daily 04:36 | `SELECT search.fn_prune_query_logs();` | Search — `finance-model.md` §17 (`00001060` §7, OPS4) | Deletes `search.query_logs` rows older than `retention_search_query_log_days` (seeded 90 days), oldest first, in `SKIP LOCKED` batches of 5000 re-checked under the lock, at most 20 a run, so a re-run or an overlapping run deletes nothing twice. An invalid dial keeps 90 days, and a run that stops at its cap with rows due carries on next run; each writes a `warn` row (`scope = 'search.retention'`). Registered only where the function exists. |
| `security-log-retention` | daily 04:58 | `SELECT security.fn_prune_security_logs();` | Security — `finance-model.md` §17 (`00001060` §7, IDENTITY ERA2, #620) | Blanks the IP and device on `security.audit_logs` rows older than `retention_security_log_months` (the row stays) and deletes older `auth.audit_log_entries`; deletes older `ops.log_entries`, `integrations.connection_audit` and `integrations.plugin_audit` rows and blanks the person and words on older `scheduling.call_audit` rows (PRD-C41, #741); in batches, a blanked row is not touched again, and a backlog in any table is logged once. An unusable dial keeps 12 months and logs one `warn`. Registered only where the function exists. |
| `security-legal-hold-purge` | daily 05:03 | `SELECT security.fn_purge_legal_holds();` | Security — the legal hold (`00001060` §8, IDENTITY ERA4, #631) | Destroys a hold's Vault secret and row only once every class it serves has passed under the current dials, read with its jurisdiction; an unusable dial keeps the hold. Holds are locked `SKIP LOCKED`, and a destroyed hold has nothing left to destroy, so a re-run changes nothing. One `security.legal_hold_purged` audit row each. Registered only where the function exists. |
| `reviews-reminders` | daily 09:21 | `reviews.fn_send_review_reminders()` | Reviews — Decision #487 ruling 6 | Asks each client party and attendee once per completed engagement or session seat to review it (`review.reminder` → `/projects/<slug>?review=<slug>`), three days after it opened and inside its 30-day window, recorded in `reviews.review_reminders`; never writes a sitting's `review_asked_at`. Repeat-safe. |
| `reviews-reveal` | hourly :44 | `reviews.fn_reveal_due()` | Reviews — Decision #486 (A), (B) | Reveals each double-blind engagement review whose 30-day window closed unanswered (`review.received` at reveal), then recomputes every Client Trust Score older than a day, so a lost dispute leaves it as it passes 12 months. Repeat-safe. |
| `promotions-admit` | hourly :21 | `marketplace.fn_admit_promotions()` | Marketplace — promotions (`00001176`, Decision #770) | Starts waiting promotions, oldest first, where their category has room; one already started is never started again. |
| `promotions-scan` | hourly :51 | `marketplace.fn_scan_promotions()` | Marketplace — promotions (`00001178`) | Pauses a promotion with an abnormal click rate and gives its uncharged clicks back once (`reversed_at`), resumes it a day later, and pauses one whose pot shrank. |
| `promotions-roll-up` | daily 00:28 | `marketplace.fn_roll_up_promotions()` | Marketplace — promotions (`00001178`) | Rebuilds the last four days of `promotion_daily` from the events, so a re-run answers the same; stops promotions of unpublished listings; sweeps view rows past 90 days. |
| `promotions-rate-card` | daily 00:58, acting on Mondays | `marketplace.fn_set_promotion_rates()` | Marketplace — promotions (`00001178`) | Upserts one price per category and Monday. Daily because `ops.fn_report_stale_jobs` watches no cadence longer than a day. |
| `finance-promotion-settle` | daily 03:11 | `finance.fn_settle_promotions()` | Finance — paid promotions (`00001280`, Decision #770) | Each promotion is locked and its clicks charged once (`charge_id`); one that fails is logged and left for the next run. Nothing to do while `promo_paid_enabled` is off. |
| `ops-prune-job-history` | daily 04:53 | `ops.fn_prune_job_history()` | Ops — the registry itself | Deletes pg_cron run history that ended more than 7 days ago; repeat-safe. |

`finance-reconcile-wallets`, `finance-conservation-check` and `finance-mature-pending-releases` are
seeded only where their function exists (M3 / M4 reached `main` separately), so the seed holds
whichever order they land in.

**Registered by the Wave 1 jobs change** (`00005060`; Decision #203 flag (a), ruled as
audits/rulings.md Q0.3): the comms engine's `fn_process_queue`, `fn_escalate_unread`,
`fn_build_digests` (daily and weekly), `fn_sweep_expired`, `fn_reap_dead_devices` and
`fn_compact_delivery_events` run on the minutes that file sets, and so does the N1 card-payment
recovery sweep (`finance-sweep-card-payments`). `projects.fn_release_expired_claims` was registered
paused until PM-WP1 hardened it (#338 flag (a)) and runs since (Decision #516). Five more rows register themselves at the
first reset after their function exists, and all five have: discovery-call expiry, spend-approval
expiry and the idempotency-key sweep, then vote settlement (`scheduling.fn_settle_votes`, OPS2) and
query-log retention (`search.fn_prune_query_logs`, OPS4). Each has its row in the table above.

## Alerting & health (MR4, Decision #461; OPS5)

One pipeline turns a server `ops.log_entries` row into a message a person reads; there is no second
alert table. Schema and functions: [database/ops](../../database/ops/Functions.md).

- **Sources.** Money: every `finance.*` error (the reconciliation, the conservation check, card
  settlement, refunds, disputes, payout schedules, deposit rules) and the two nightly checks' dead-man
  switches (MR4). Jobs: every `ops.scheduler` row — a failed schedule, dispatch, response or run, a
  stale job, a configuration skip (OPS5). Webhooks: each webhook service reports every non-2xx through
  `OpsHealthService.recordWebhookFailure` (one `webhook.<provider>` row per provider, class and minute,
  facts only); `ops-watch-jobs` turns `webhook_failure_threshold` (5) 5xx failures in 15 minutes into
  one `ops.webhooks` error, and as many signature refusals into one warn. A drill:
  `ops.fn_raise_alert('test')` (OPS7).
- **Rules** (`ops.alert_rules`, seeded in `00005065`; a new scope is a row, not code): a `level` rule
  takes a scope's rows at its level or above and folds them into one alert per scope and fingerprint
  per window (a job, a provider, a wallet). `finance.%` at error, 36 h; `ops.scheduler` at warn, 1 h;
  `ops.webhooks` at warn by webhook and at error by email and in-app, 1 h; `test`, 5 minutes. No rule
  matches the raw `webhook.<provider>` rows, so one failure never alerts by itself.
- **Channels.** Every rule names one; each scope above is seeded on all three. An incoming webhook
  (`OPS_ALERT_WEBHOOK_URL`, Slack-compatible JSON) and an email digest (`OPS_ALERT_EMAIL`, Resend), two
  channels outside the database that fail apart (#461 (A)), plus an `ops.alert` in-app notice to every
  operator (OPS5). Messages name the scope, the group (job or provider and reason), the count, the
  first and last seen times and their figures, and link `/admin/ledger`, where operators read every
  delivery. Never a name, an email, a bank detail, a payload or a secret.
- **The heartbeat.** The database cannot report its own death. `GET /api/ops/health` (bearer
  `OPS_HEALTH_TOKEN`, 404 otherwise, never cached) answers 200 `{ok: true}` only while the database
  answers, `ops-watch-jobs` is enabled and succeeded within `heartbeat_watch_minutes` (30), and no
  alert has waited undelivered for 15 minutes; else 503 `{ok: false}`. An outside uptime monitor polls
  it every 5 minutes and alerts on its own channel (OPS6's runbook). Locally an unset channel keeps
  alerts pending, so the heartbeat reads 503 there; that is the honest answer.

## Backups, restores and the erasure replay (IDENTITY ERA4, Decision #631)

A restore of the Supabase project (a daily backup or point-in-time recovery) rolls back every table,
so an erasure that completed after the restore point comes back undone. `PRODUCT_SPEC.md` §Data
Privacy promises it never stays undone: backups are never used for ordinary access, and any restore
re-applies every erasure before the system goes live (Decision #336, ruling I1; ⚖️ pending counsel).
The project's backup retention is the Supabase plan's setting and must stay at 30 days or less, the
figure that promise names. Schema and functions:
[database/security](../../database/security/Functions.md) §The legal hold, the erasure tombstone and
the restore replay.

- **The tombstone.** `org.fn_purge_due_deletions` writes one `security.erasure_log` row per completed
  erasure (subject id, scope, time; no personal data) in the same transaction as the erasure itself.
- **The off-database copy** (Decision #610 (B)). Each `account-erasures` run sends every tombstone
  the external bucket has not confirmed (`security.claim_unexported_tombstones`) to the bucket
  `ERASURE_TOMBSTONE_*` names, one object per tombstone at
  `tombstones/<subject>/<scope>/<erased_at>.json`, and records the ones it accepted
  (`security.confirm_tombstones_exported` → `security.erasure_log_exports`). The app's key may only
  PUT; the bucket keeps versions or a retention lock, so neither the app nor a restore can remove a
  tombstone. Unset, nothing is sent and each run reports the tombstones `pending`.
- **The legal hold.** `org.fn_erase_account` first captures the identity set a retention class keeps
  (`security.fn_capture_legal_hold`) as one Vault secret, and `security-legal-hold-purge` destroys
  it once every class it applies to has passed. A restore can bring back a hold the purge had
  already destroyed; the purge destroys it again on its next run, because a hold is due by its dates,
  not by a flag.

**The runbook.** The operator runs each SQL step as `postgres` (or with the service-role key); no app
session can reach these doors.

1. **Keep the tombstones.** Before restoring, while the live database still answers, export the
   erasures logged after the restore point:
   `\copy (SELECT subject_id, scope, erased_at FROM security.erasure_log WHERE erased_at > '<restore point>') TO 'tombstones.csv' WITH CSV HEADER`.
   If the live database is lost, read the bucket instead, with the operator's own read credential
   (never the app's put-only key): every object under `tombstones/` whose `erased_at` is after the
   restore point.
2. **Stop the app, then restore** the project to the restore point (Supabase dashboard, Database →
   Backups). A restored project starts its pg_cron jobs the moment the restore completes, and they
   cannot be paused; every http job and the notification trigger leave the database only through
   the app (`CRON_APP_URL`), so with the app stopped nothing restored reaches a person (no mail to an
   erased address). Keep it stopped until step 5 passes.
3. **Bring the tombstones back.**
   `CREATE TEMP TABLE t (subject_id uuid, scope text, erased_at timestamptz); \copy t FROM 'tombstones.csv' WITH CSV HEADER`,
   then
   `INSERT INTO security.erasure_log SELECT subject_id, scope, erased_at FROM t ON CONFLICT DO NOTHING;`.
4. **Replay.** `SELECT security.replay_erasures('<restore point>');` re-runs every logged erasure
   after that point, oldest first, through the same idempotent functions the sweep uses
   (`org.fn_erase_account`, `org.fn_erase_freelancer_profile`), and marks a request the restore
   brought back as completed at its logged time. It answers how many it replayed.
5. **Verify.**
   `SELECT count(*) FROM org.deletion_requests d JOIN security.erasure_log l ON l.subject_id = d.user_id AND l.scope = d.scope WHERE l.erased_at > '<restore point>' AND d.status = 'scheduled';`
   answers 0, and for each replayed account `org.users_public` holds the blank tombstone profile
   `supabase/probes/account_erasure_scope.sql` asserts. Then
   `SELECT security.fn_purge_legal_holds();` destroys any hold the restore brought back past its
   date.
6. **Go live.** Start the app. The next `account-erasures` run sends the replayed tombstones to the bucket again
   (their export confirmations were rolled back too); the PUT writes the same object, so nothing
   doubles.
