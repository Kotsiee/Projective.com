# ops: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute only `ops.submit_contact_request`. The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

## The job registry (Decision #203)

Migration [`00001650_functions_ops_scheduler.sql`](../../../supabase/migrations/00001650_functions_ops_scheduler.sql);
triggers `00001897`; grants in `00002510` (region "ops — the job registry", and OPS5's region "Job,
webhook and heartbeat alerts"). Every function is `SECURITY DEFINER` with `search_path = ''` and owned
by `postgres`, the pg_cron owner, except the two IMMUTABLE cadence helpers. `ops.run_job` and OPS5's
functions are executable by `service_role` only; `ops` is exposed to PostgREST, so every other one is
revoked from `PUBLIC`, `anon`, `authenticated` and `service_role`. Every skip or failure raises a
`WARNING` and writes an `ops.log_entries` row (`scope = 'ops.scheduler'`,
`client_id = 'scheduler:<job>:<reason>'`; a webhook burst `scope = 'ops.webhooks'`,
`client_id = 'webhook:<provider>:<reason>'`), which the alert rules route to a person (below).

| Function                                                     | Returns   | What it does                                                                                                                                                                                                                                                             |
| :----------------------------------------------------------- | :-------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fn_log_scheduler_event(job, reason, level, message, data, once_a_day)` | `void`    | The scheduler's log: WARNING + one ops row; `once_a_day` collapses a repeating configuration skip to one row per job and reason a day.                                                                                                                                         |
| `fn_job_command(name)`                                       | `text`    | What pg_cron runs: the row's `SELECT` (sql), or `SELECT ops.fn_dispatch_http_job('<name>')` (http).                                                                                                                                                                     |
| `fn_schedule_job(name)`                                      | `boolean` | Applies one row to pg_cron (`cron.schedule` upserts by name; a disabled row is unscheduled). An invalid cron expression raises `22023`, refusing the write. A missing pg_cron (`pg_cron_unavailable`) or any other refusal (`schedule_failed`) is logged and returns `false`. Unknown name: `PJ404`. |
| `fn_unschedule_job(name)`                                    | `void`    | `cron.unschedule` when the job exists; a no-op without pg_cron.                                                                                                                                                                                                          |
| `tg_scheduled_jobs_apply()` · `fn_touch_updated_at()`        | trigger   | AFTER INSERT/UPDATE/DELETE: unschedules a deleted or renamed job and applies the row. BEFORE UPDATE: stamps `updated_at`.                                                                                                                                                  |
| `fn_dispatch_http_job(name)`                                 | `bigint`  | Reads `CRON_APP_URL` and the row's `secret_name` from `vault.decrypted_secrets`, queues `net.http_post(<origin><path>, '{}', Authorization: Bearer …, 120 s timeout)` and records it in `http_job_dispatches`; returns the request id. Missing pg_net, Vault, origin or a bearer under 32 characters → `NULL` and a once-a-day `warn` row; a pg_net refusal → an `error` row. |
| `fn_settle_http_dispatches()`                                | `integer` | Settles pending dispatches from `net._http_response` (`FOR UPDATE SKIP LOCKED`), logs every non-2xx, error or timeout (`http_failed`) and every dispatch unanswered after 7 hours (`no_response`) as `error`; returns the failure count. |
| `fn_report_failed_runs()`                                    | `integer` | Reports every failed pg_cron run of the last day (`cron.job_run_details`) as one `run_failed` error row, keyed by run id so it is reported once; returns the number newly reported. |
| `fn_cron_field_values(field, min, max)` · `fn_cron_max_gap(schedule)` — **`service_role`** | `integer[]` · `interval` | IMMUTABLE, not definers (OPS5). A five-field schedule's cadence read conservatively: the largest gap between two consecutive fire times over one UTC day, wrapping midnight (`*/10 * * * *` 10 minutes, `20 2 * * *` a day). Fields of `*`, `n`, `a-b`, `*/s`, `a-b/s` and lists of them; `NULL` for anything else (a day-of-month, month or weekday other than `*`, `n/s`, pg_cron's `30 seconds`). Every seeded schedule reads. |
| `fn_report_stale_jobs(now = now(), limit = 200)` — **`service_role`** | `integer` | The staleness pass (OPS5). Each enabled job (`FOR NO KEY UPDATE OF j SKIP LOCKED`, so a dispatch's FK check still passes) is judged by its last success — a settled 2xx in `http_job_dispatches` (http), a `succeeded` run in `cron.job_run_details` (sql) — or, with none since, its row's last change. No success for `job_stale_factor` (3) × its cadence, never finer than `ops-watch-jobs`' own: one `stale` error a day while it lasts (`data`: `cadence_minutes`, `stale_minutes`, `last_success_at`). A schedule it cannot read: one `cadence_unknown` warn per job and schedule. A paused job is not watched; without pg_cron it returns 0. Returns the rows written. |
| `fn_record_webhook_failure(provider, class, status, reason, count = 1, event_id, event_type)` — **`service_role`** | `jsonb` | The webhook services' record (OPS5, `OpsHealthService.recordWebhookFailure`): folds `count` failures of one provider (`^[a-z0-9][a-z0-9_-]{0,31}$`) and class (`failure` 5xx · `signature` · `refused`) into that minute's `warn` row (scope `webhook.<provider>`, `client_id = 'webhook:<provider>:<class>:minute'`), under an advisory lock: at most one row per provider, class and minute. Facts only: status (300–599), a reason code, the event's id and type when they are short codes. `{id, count}`; a bad argument is `22023`. |
| `fn_watch_webhooks(now = now(), limit = 50)` — **`service_role`** | `integer` | The webhook pass (OPS5), under one advisory lock: over the raw rows of the last 15 minutes, `webhook_failure_threshold` (5) or more `failure`s of a provider write one `webhook:<provider>:failing` error at most hourly; as many `signature` refusals one `webhook:<provider>:signature` warn at most daily (scope `ops.webhooks`; `data`: `provider`, `reason`, `failures`, `threshold`, `window_minutes`, `last_status`). `refused` never counts. Returns the summaries written. |
| `fn_watch_jobs()`                                            | `integer` | The `ops-watch-jobs` job, every 10 minutes: `fn_settle_http_dispatches()`, then `fn_report_failed_runs()`, then `fn_report_stale_jobs()` and `fn_watch_webhooks()`, each of the last two in its own subtransaction, so one that raises is logged (`stale_check_failed` / `webhook_check_failed`, error) and the rest still run. Returns the rows reported. |
| `fn_heartbeat(now = now())` — **`service_role`**             | `jsonb`   | STABLE (OPS5). `{watch, alerts}`: `ops-watch-jobs` is enabled and succeeded within `heartbeat_watch_minutes` (30; false without pg_cron), and no alert delivery opened 15 or more minutes ago is still `pending`. Behind `GET /api/ops/health` (`OpsHealthService.heartbeat`), which adds the third condition, the database answering. Booleans only. |
| `fn_prune_job_history(keep)`                                 | `integer` | Deletes pg_cron run history (`cron.job_run_details`) that ended more than `keep` ago (default 7 days; `fn_report_failed_runs` has reported every failure by then); a run in progress is kept — the `ops-prune-job-history` job, daily 04:53. |
| `run_job(name)` — **`service_role`**                         | `jsonb`   | Runs one job now, enabled or not: a sql job's `SELECT` (`{job, kind, result}`, the result as jsonb) or an http job's dispatch (`{job, kind, request_id}`). Unknown name: `PJ404`. Behind `deno task cron:run` (`ScheduledJobsBackendService`).                                   |

Probe: [`supabase/probes/scheduled_jobs.sql`](../../../supabase/probes/scheduled_jobs.sql) (registration,
registry ↔ `cron.job` agreement, reschedule/disable, loud skips, the queued request and its bearer,
settlement, grants, history pruning); the staleness and webhook passes and the heartbeat are proven
in [`supabase/probes/ops_alerts.sql`](../../../supabase/probes/ops_alerts.sql) §8–§13.

## Retention of `ops.log_entries` (PRD-C41, Decision #741)

The diagnostic log is in the security-log class (`finance-model.md` §17: 12 months,
`retention_security_log_months`). No function of this schema deletes from it: the daily
`security-log-retention` job's `security.fn_prune_security_logs` ([security/Functions.md](../security/Functions.md))
**deletes** each row older than the period, oldest first in `SKIP LOCKED` batches through
`idx_log_entries_created`. A row is deleted rather than blanked because a person's detail can sit in
any of `user_id`, `user_agent`, `url`, `path`, `message`, `request`, `response` and `data`. Nothing
here reads a row that old: the money checks look back 30 days, and the alert sweep and its dead-man
read the newest rows; the admin ledger's `last_logged_at` now looks back at most 12 months. The
sweep's cutoff never passes `now()`, so its own warning rows survive a probe's future `p_now`.

## The contact intake (Decision #276)

Migration [`00001655_functions_ops_contact.sql`](../../../supabase/migrations/00001655_functions_ops_contact.sql);
trigger `00001897` (`trg_contact_requests_guard`, BEFORE UPDATE); grants in `00002510` (region
`[contact]`). Every function has `search_path = ''`. Only the intake door is public: `ops` is exposed
to PostgREST, so the reference generator and the guard are revoked from every role and run only
inside the doors; Remove is a signed-in caller's, the sweep's claim the service role's.

| Function                                                           | Returns   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :----------------------------------------------------------------- | :-------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `submit_contact_request(intent, email, anonymous, payload, attachment_ids)` — **`anon`, `authenticated`** | `jsonb` | SECURITY DEFINER. Stamps `auth.uid()` (never for an anonymous report) and re-checks everything a direct call could forge: the intent; a payload object holding only its intent's keys (`CONTACT_PAYLOAD_KEYS`), ≤ 16 KB, with a 20–5,000-character `message` and a 1–120-character `name`; every key's value as the Zod SSOT parses it — `company` 1–160 and `referenceId` 1–200 characters, `accountEmail` an address ≤ 254, `companySize` · `budget` · `topic` · `reportType` from their closed lists (declared in the function and mirrored value for value from `CONTACT_COMPANY_SIZES` · `CONTACT_BUDGETS` · `ContactSupportTopic` (one topic per help-centre category slug, `HELP_CENTRE_CATEGORY_SLUGS`, then `other` — Decision #279) · `CONTACT_SECURITY_REPORTS`, checked by `contact.contract.test.ts`), `engagement` exactly `{slug, title, format}` with `format` one of `one_off` · `pipeline` · `session` — and the keys every request of the intent stores present (the name unless anonymous; sales' company/size/budget, support's topic, security's report type); an anonymous report is security-only with no address, name or files; anything else has a valid reply address (lower-cased). Durable ceilings per rolling hour → `PR429`: 5 per address, 10 per signed-in account, 60 named requests from guests platform-wide (so rotating addresses cannot write — or notify operators — without bound) and 30 anonymous reports platform-wide (`CONTACT_DB_CEILINGS`). Attachments only from a signed-in sender (else `42501`), at most 5, distinct, each the caller's own `files.items` row with `purpose = 'contact'`, `status = 'uploaded'`, not deleted and not already linked — the caller's rows are locked first, so a concurrent Remove or sweep either finishes before the check (the file is refused) or waits. Inserts in `backlog` (re-drawing the reference on a collision), links the files, and tells every `ops.admin_users` row through `comms.fn_notify('contact.received')` — the intent and the reference, never the message. Returns `{id, reference, intent, status, created_at}`; a malformed field is `22023` naming it. |
| `set_contact_request_status(reference, status)` — **`authenticated`** | `jsonb`   | SECURITY DEFINER. Operators only (`security.is_admin()`, else `42501`); an unknown reference is `P0002`. The guard decides legality (`23514`). Returns `{reference, status, updated_at}`.                                                                                                                                                                                                                                                                          |
| `discard_contact_attachment(file_id)` — **`authenticated`**       | `jsonb`   | SECURITY DEFINER. Remove on an unsent attachment: the caller's own contact upload (declared `target_bucket = 'contact'`, or promoted `purpose = 'contact'`), not deleted, not linked — row-locked, then soft-deleted (`deleted_at`). Returns `{id, bucket_id, storage_path}` so `ContactBackendService` deletes the bytes through the Storage API. `42501` without a session, `P0002` when it is not theirs / already sent / gone / held for preservation (`files.item_holds`, T&S H1, saying nothing about why), `55006` while it is `scanning`. |
| `fn_claim_stale_contact_attachments(older_than = '6 hours', limit = 100)` — **`service_role`** | `TABLE(file_id, bucket, object_path)` | SECURITY DEFINER, `LANGUAGE sql`. The hourly sweep (`contact-attachment-sweep`): soft-deletes up to `limit` (1–1,000) contact uploads older than `older_than` (never under an hour), not deleted, linked to no request, not held for preservation (`files.item_holds`, T&S H1) — `FOR UPDATE SKIP LOCKED`, so one a submission or a Remove holds is skipped; a row `scanning` is skipped unless its check stalled an hour ago — and answers each object for the app to delete (storage objects cannot be deleted from SQL). |
| `fn_contact_reference()`                                           | `text`    | `CT-XXXX-XXXX` from eight `extensions.gen_random_bytes`, each byte's low five bits over Crockford base32 (TypeScript twin `formatContactReference`). VOLATILE.                                                                                                                                                                                                                                                                                                      |
| `fn_guard_contact_request()`                                       | trigger   | BEFORE UPDATE, every role: refuses (`42501`) any change but `status`, except `user_id → NULL` (the account-erasure FK); refuses (`23514`) any move outside backlog → in_progress \| archived, in_progress → complete \| archived, complete → archived; stamps `updated_at`.                                                                                                                                                                                          |

Probe: [`supabase/probes/contact_requests.sql`](../../../supabase/probes/contact_requests.sql) (the
bucket and catalog row, RLS and grants, reference shape, the guest / anonymous / signed-in doors,
every shape, value and attachment refusal, a sender with no profile, operator reads of sent — and
only sent — attachments and objects, moves, the guard, Remove, the sweep, the per-address and
guest ceilings and the sweep's job row) — 81 PASS in a rolled-back run on the shared database with
the on-disk definitions spliced in.

## The review sink (T&S R1; Decisions #148, #340 T4, #496, #533)

Migration [`00001665_functions_ops_moderation.sql`](../../../supabase/migrations/00001665_functions_ops_moderation.sql);
trigger `00001897` (`trg_reports_guard`, BEFORE INSERT OR UPDATE); grants in `00002510` (region
`[reports]`). Every function has `search_path = ''`. Both doors are the service role's alone:
`ReportsBackendService` reads the subject under the reporter's JWT before it calls `file_report`, and
the detectors run server-side. The notice door and the takedown hold (MARKETPLACE SC8) follow the
reviewer's doors (R3) below.

| Function | Returns | What it does |
| :------- | :------ | :----------- |
| `file_report(reporter, subject_type, subject_id, reason, reported_user, snapshot)` — **`service_role`** | `jsonb` | SECURITY DEFINER. Files a `user` row, `pending`. A reporter, subject and reason are required and the snapshot is an object (`22023`); `evasion_fragmentation` is refused (`22023`, the detector's alone, #533). Serialises one reporter's filings on an advisory lock, then refuses a second pending report on the same subject (`23505`, backed by `uq_reports_pending_per_reporter`) and a 21st report in a rolling 24 hours (`PR429`, `REPORT_DAILY_CAP`). An unknown reason or subject type fails its CHECK (`23514`). Returns `{id, status, created_at}`. |
| `file_automated_finding(detector, subject_type, subject_id, reported_user, reason, evidence)` — **`service_role`** | `jsonb` | SECURITY DEFINER. Files an `automated` row with no reporter and the named detector. The evidence is an object (`22023`); the service's strict Zod keeps it to ids, categories and scores. Penalises nobody: a reviewer actions it first (#340 T4). Returns `{id, status, created_at}`. |
| `fn_guard_report()` | trigger | Every role, the owner included. INSERT: a `user` row names its reporter, an `automated` or `notice` row none (`23514`; #496 (d): on INSERT, so the reporter FK's `ON DELETE SET NULL` always runs); no row is filed with a counter-notice (`23514`). UPDATE: refuses (`42501`) any change to source, detector, subject, reason, snapshot, notice or `created_at`, and to the reporter or reported person except → NULL (erasure); a resolved report is final (`23514`), save `resolved_by` → NULL. A counter-notice is written once, only while `pending` (`23514` after), and never rewritten (`42501`), save `counter_notice_by` → NULL (MARKETPLACE SC8). |

Probe: [`supabase/probes/reports_sink.sql`](../../../supabase/probes/reports_sink.sql) (the
bucket, both doors' grants, filing, one pending per subject, the closed and person-only reasons, the
service role's missing write grants, who reads, the guard for the owner, erasure, the resolution rule,
the three sources' reporter and notice rules, and the daily cap): 9 PASS groups in a rolled-back run.

## The reviewer's doors (T&S R3; Decisions #148, #340 T4, #533, #632)

Same migration, region `[reports] 5`; grants in `00002510` (region `[reports] The reviewer's doors`).
The three doors are **operator doors**: granted to `authenticated` and refused inside (`42501`) to
anyone but `security.is_admin()`, the dispute desk's pattern. `/admin/reports` calls them under the
operator's own JWT (`ReviewBackendService`, `packages/backend/services/moderation/`).

| Function | Returns | What it does |
| :------- | :------ | :----------- |
| `list_reports_for_review(status = 'pending', source = NULL, detector = NULL)` | `jsonb` | STABLE. One status's reports, at most 200: pending `child_safety` first, then oldest first (#533); resolved ones newest first. Each item: the report's columns, its `evidence_snapshot` and `notice`, the author and (for a person's report) the reporter as `{userId, handle, displayName}`, the author's last 30 days of `ops.refusal_counts`, their 10 newest `security.penalties` and their Standing penalty now (`security.fn_standing_penalty`). Also every status's count (`childSafety`: pending child-safety reports) and the two dials `moderation_penalty_defaults` / `_max`. An unknown status, source or detector is `22023`. The queue read is the page's gate. |
| `read_report_subject(report)` | `jsonb` | `{subject, referenced}`: the subject's stored row now and every row a finding's evidence names by id (`ids`, at most 50, same subject type), with the columns the filing side freezes. Writes one `security.audit_logs` row (`report.subject_read`: the operator, the report, the subject type and how many rows; never the content). `P0002` for an unknown report. |
| `resolve_report(report, outcome, notes, severity = NULL, days = NULL)` | `jsonb` | `pending` → `dismissed` \| `actioned`, once (`55000` after), with notes (1–2000, `22023 'notes: …'`); a size on a dismissal is `22023`. `resolution_notes`, `resolved_by` (the operator) and `resolved_at` are set in one statement. `actioned` calls `security.fn_issue_content_penalty` (its size and lapse refusals surface as `22023 'severity: …'` / `'days: …'`) and tells the author (`moderation.action`, mandatory, pointing at the penalty: what was upheld and its effect, never who reported). A person who reported is told `report.reviewed` ("A Projective reviewer looked at what you reported"), whatever the outcome. A **dismissed** copyright claim also lifts the takedown hold it took (`fn_lift_takedown`, below; MARKETPLACE SC8); an actioned one keeps it. Returns `{id, status, penaltyId, liftedListingId}`. |
| `fn_report_subject_source(subject_type)`, `fn_report_desk_person(user)` | — | Internal: the fixed map of subject tables and columns (the protected surfaces too since T&S P2c: `conversation` → `comms.dm_threads`, `ticket` → `projects.tickets`, `submission_feedback` → `projects.stage_submissions`, `revision_request` → `projects.stage_revision_requests`, `scheduling_event` → `scheduling.events`), and a person as the desk names them. No role holds `EXECUTE`. |

`list_reports_for_review` also answers, per item (MARKETPLACE SC8): `counterNotice` / `counterNoticedAt`;
`takedown` (`{listingId, takenDownAt, reason, status}`, the hold this claim took, while it stands); and,
on an `intellectual_property` report about a `listing` or `service`, `strikes`: `person`, the actioned
copyright claims against the person who created the listing, and `workspace` (`{teamId, handle, name,
count}`, NULL for a person's own listing), those against the team that owns it (#496 (b), ruled both;
`fn_report_subject_team`). Shown only: nothing acts on the counts until counsel sets the
repeat-infringer rule (#496 (C)).

## Copyright notices, the takedown hold and the counter-notice (MARKETPLACE SC8; Decision #496)

Same migration, region `[reports] 6`; grants in `00002510` (region `[reports] Copyright notices…`).
A rights-holder needs no account (#496 (A)); an operator's takedown holds a listing off sale until an
operator lifts it (#496 (B)); the notice regime is counsel's (#496 (C) ⚖️): these doors are the
mechanism, behind `copyright_notices_enabled` (`security.platform_params`, `00005001`, off), which no
build switches on. The hold itself is four columns on `catalogue.listings` ([catalogue
Tables.md](../catalogue/Tables.md)); `CopyrightBackendService` (`packages/backend/services/moderation/`)
calls the doors and mails the complainant, who has no account to be notified in.

| Function | Returns | What it does |
| :------- | :------ | :----------- |
| `file_copyright_notice(listing, notice)` — **`service_role`** | `jsonb` | SECURITY DEFINER. The public form's door (`POST /api/legal/notice`, after its per-client limit and Turnstile check), never `file_report`. `55000` while the switch is off. Re-checks the block (`22023 'field: …'`: name, a real address ≤ 254, postal address, the work, the claim, all three statements `true`, a signature; ≤ 16 KB). The listing must be `published` and not held (`P0002`). Serialises one address's notices on an advisory lock, then refuses a second pending notice from the address about the listing (`23505`) and a sixth in a rolling 24 hours (`PR429`, `COPYRIGHT_NOTICE_DAILY_CAP`). Files a `notice` row: subject `listing`, reason `intellectual_property`, no reporter, the listing's creator as `reported_user_id`, the listing's row frozen as `{subjectType: 'listing', capturedAt, row}`, the block with the address lower-cased. Returns `{id, status, created_at}`. |
| `take_down_listing(report, reason)` — operator | `jsonb` | SECURITY DEFINER; `42501` but for `security.is_admin()`. A **pending** (`55000`) `intellectual_property` report (`22023 'report: …'`) about a `listing` or a `service` (its listing), with the reason the seller is shown (1–2000, `22023 'reason: …'`). `P0002` with no such report or listing; `55000` when the listing is already held. Pauses a published listing through `catalogue.fn_apply_listing_status` (the status door's own write, its blueprint following), then sets `takedown_at` · `takedown_by` · `takedown_reason` · `takedown_report_id`. The claim stays pending, for the operator to decide after any counter-notice. Tells the listing's sellers (`fn_listing_sellers`) `moderation.action` (mandatory) with the reason and a link to the console; writes `security.audit_logs` `listing.taken_down`. Returns `{listingId, reportId, status, complainant}` — `complainant` (`{name, email}`) only for a notice, for the operator's service to mail. |
| `lift_listing_takedown(listing, notes)` — operator | `jsonb` | SECURITY DEFINER; `42501` but for an operator. Notes 1–2000 (`22023 'notes: …'`); `P0002` no such listing; `55000` not held. Lifts for a reason the claim's resolution does not carry (a withdrawal after an actioned claim; a counter-notice's waiting period ended, as counsel words it). Returns what `fn_lift_takedown` answers. |
| `file_counter_notice(listing, counter)` — `authenticated` | `jsonb` | SECURITY DEFINER. `42501` signed out, or not `catalogue.fn_manages_listing` (the owner; a team listing's `publish_listings` holders). Re-checks the block (`22023 'field: …'`: name, postal address, explanation, both statements `true`, signature; ≤ 16 KB). `55000` the listing is not held or the claim is decided; `P0002` the hold names no claim; `23505` already answered. Writes `counter_notice`, `counter_notice_by`, `counter_noticed_at` on the claim and `security.audit_logs` `report.counter_notice`. The complainant is mailed a copy by the seller's service, which reads the address as the service role, never answered to the seller. Returns `{reportId, counterNoticedAt}`. |
| `get_listing_takedown(listing)` — `authenticated` | `jsonb` | STABLE. `{takenDownAt, reason, counterNoticedAt, claimDecided}` for someone who manages a held listing; NULL otherwise. Never the claim itself: how much of it a seller sees is counsel's (#496 (A)). |
| `fn_lift_takedown(listing, operator, notes)` | `jsonb` | Internal (the lift door and a dismissed claim): empties the four hold columns, keeps the listing's status (paused, for its seller to publish again), tells its sellers (`moderation.action`), audits `listing.takedown_lifted` with the notes. Returns `{listingId, reportId, status, complainant}`. |
| `fn_listing_sellers(listing)`, `fn_listing_console_url(listing)`, `fn_report_subject_team(type, id, snapshot)` | — | Internal: who is told of a hold (the creator, and a team listing's active `publish_listings` holders, once each); the listing's console address (`/catalogue/<slug>` or `/teams/<handle>/catalogue/<slug>`); the team a report's listing or service belongs to (now, or the frozen snapshot's when the listing is gone). No role holds `EXECUTE`. |

Probe: [`supabase/probes/copyright_notice.sql`](../../../supabase/probes/copyright_notice.sql) (the door
exists, is the service role's and is shut while the switch is off; a notice files one report and its
refusals; the takedown is an operator's, pauses and holds, tells the creator and a team's holders but
not a plain member, and hides the listing from the public; the hold refuses publish, copy, delete and
a direct lift; one counter-notice by a manager; the desk's hold, counter-notice and both counts; an
actioned claim keeps the hold, a dismissed one and the lift door lift it; nothing hard-deleted): 54
assertions in a rolled-back run.

Probe: [`supabase/probes/report_desk.sql`](../../../supabase/probes/report_desk.sql) (no door for a
guest or a non-operator; the queue's order, items and filters; the audited subject read; no notes, an
unknown outcome or a sized dismissal refused; actioned once with one penalty, a demotion and one notice
naming nobody; a dismissal telling only the reporter).

## Tier 1 refusal counts (T&S P1d; Decision #340, ruling T4)

Migration [`00001665_functions_ops_moderation.sql`](../../../supabase/migrations/00001665_functions_ops_moderation.sql)
(region `[refusals]`), beside the review sink's doors; grant in `00002510` (region `[pii]`).

| Function | Returns | What it does |
| :------- | :------ | :----------- |
| `fn_count_refusal(surface, categories)` — **`authenticated`** | `void` | SECURITY DEFINER, `search_path = ''`. Called by the send doors under the sender's JWT when the Tier 1 pre-filter refuses (`packages/backend/services/messaging/send-screen.ts`): one more refusal on today's (UTC) `ops.refusal_counts` row for `auth.uid()`, per distinct category. Takes no text and keeps none. A caller counts only against themself, so a direct call inflates nothing but their own tally. Refusals: `42501` signed out; `22023` no surface or no category (or a NULL one); `23514` an unknown surface or category (the table's CHECKs). |

Probe: [`supabase/probes/pii_send_door.sql`](../../../supabase/probes/pii_send_door.sql).

## Tier 3's queue (T&S SN6, #653; EPI §6.2; Decision #340, ruling T2 with T2.2)

Migration [`00001665_functions_ops_moderation.sql`](../../../supabase/migrations/00001665_functions_ops_moderation.sql)
(region `[tier3]`); grants in `00002510`: **`service_role` only**, for
`ModerationBackendService.drainQueue` (the `moderation-drain` job). All four are SECURITY DEFINER with
`search_path = ''`. The enqueue is `comms.tg_enqueue_tier3` (`comms` Functions.md § Triggers).

| Function | Returns | What it does |
| :------- | :------ | :----------- |
| `lease_moderation_queue(limit = 100)` | table `(id, message_kind, message_id, reason, attempts)` | Leases up to `limit` (1–500) rows for two minutes, oldest first: rows never leased and rows whose lease or back-off has run out, skipping rows another drain holds (`FOR UPDATE SKIP LOCKED`). |
| `complete_moderation_queue(ids uuid[])` | integer | Deletes the rows a drain scored; answers how many. |
| `retry_moderation_queue(id, error)` | void | Counts a failed attempt, keeps its error code (64 characters at most, never a payload) and backs the row off 2^attempts minutes, at most an hour. |
| `tier3_window(kind, message, minutes = 5, max = 8)` | table `(message_id, sender_user_id, body, pii_masked, created_at, is_subject, leak_pending, fragment_pending)` | The subject message and its sender's fragmentation window (T2.2): their undeleted messages into the same room or conversation in the `minutes` (1–60) before it, at most `max` (1–50), oldest first, read from the stored rows so no copy of a body is kept. `leak_pending` / `fragment_pending`: a pending Presidio finding names it as its subject, or a pending fragmentation finding among its ids. A protected surface's kind (T&S P2c) answers one row alone, the subject, with no window: its author (`NULL` for a ticket, which keeps none), the text its reader sees (`ops.fn_tier3_surface(kind, id)`, internal: a ticket's text columns and checklist, a submission's or a feedback's words, a file's masked name …) and `pii_masked` from the queue's `near_miss`. Nothing for a deleted or missing subject; `22023` for an unknown kind. |

Probe: [`supabase/probes/tier3_queue.sql`](../../../supabase/probes/tier3_queue.sql).

## Money, job and webhook alerts (MR4, Decision #461; OPS5)

Migration [`00001660_functions_ops_alerts.sql`](../../../supabase/migrations/00001660_functions_ops_alerts.sql);
triggers `00001897`; grants in `00002510` (regions "Money and job alerts" and "Job, webhook and
heartbeat alerts"). Every function has `search_path = ''`. The `ops-deliver-alerts` http job (every 5
minutes, `OPS_CRON_SECRET`) runs the sweep through `POST /api/ops/cron/alerts`
(`OpsAlertService.deliver`), which sends each claimed alert (an incoming-webhook post per alert, one
Resend email digest per sweep, an `ops.alert` notice to every operator through
`fn_deliver_alert_in_app`) and records the outcome; one channel failing never stops the others.

| Function | Returns | What it does |
| :------- | :------ | :----------- |
| `fn_claim_alerts(limit)` — **`service_role`** | `jsonb` | One pass, under an advisory lock: folds every new server row a `level` rule matches (written since the rule existed, not yet in `ops.alert_seen`) into the delivery its group opened inside the rule's window, or opens one; opens a dead-man delivery once per window for each silent `silence` scope; leases up to `limit` (1–500) due pending deliveries for 5 minutes. `{folded, opened, silent, deliveries: [{id, channel, scope, fingerprint, level, count, first_seen, last_seen, attempts, sample}]}`, fingerprints cut to 8 characters. |
| `fn_record_alert_delivery(delivery, ok, error)` — **`service_role`** | `jsonb` | A success marks it `sent`; a failure keeps it `pending`, counts the attempt and backs the next one off 2, 4, 8 … minutes, at most 6 hours. Releases the lease. A delivery already `sent` answers `replayed` and changes nothing. |
| `read_alert_deliveries()` — **operators** (`authenticated`, gated) | `jsonb` | `/admin/ledger`'s Alerts section: `security.is_admin()` only, else `42501` (the page answers 404). `{as_of, pending, rules, silence, deliveries}`: the rules, each dead-man scope's newest server row, the 50 newest deliveries. No message; short ids only. STABLE. |
| `fn_deliver_alert_in_app(delivery, title, body)` — **`service_role`** | `jsonb` | The in-app channel (OPS5): one `comms.fn_notify('ops.alert')` per `ops.admin_users` operator (entity `ops.alert_deliveries`, link `/admin/ledger`, `group_key = 'ops.alert:<group>'`, so a repeat within a day refreshes the notice), then `fn_record_alert_delivery` in the same transaction. No operator is a failed send (`no_operators`), kept pending. Title ≤ 120 and body ≤ 2,000 characters, both required; a delivery on another channel is `22023`; one already `sent` answers `replayed`. `{id, status, attempts, notified, replayed}`. |
| `fn_raise_alert(scope = 'test', reason = 'drill')` — **`service_role`** | `jsonb` | The drill (OPS5, OPS7 step 6): one `warn` server row at `test` (any other scope `22023`), which the seeded `test` rules route to every channel on the next sweep. `{id, scope, rules}`. |
| `fn_alert_fingerprint(scope, data)` | `text` | The group: the row's wallet, payment, conversion, escrow or chargeback id, else a scheduler row's `job:reason`, else a webhook summary's `provider:reason`, else its currency, else `''`. Never a run id. Internal. |
| `fn_alert_sample(data)` | `jsonb` | What a delivery may carry: every number, ids cut to 8 characters, and a code under `currency`, `job`, `provider`, `reason`, `kind`, `problem`, `owner_type`, `status` or `outcome`. Internal. |
| `fn_alert_short(value)` · `fn_alert_keep()` | `text` · trigger | An id cut to 8 characters for display; the keep-every-row trigger (`PL403`). Internal. |

`finance.fn_reconcile_wallets` writes one `metric` row per run as its heartbeat (#461 flag (a)), so
the dead-man switch can tell a clean night from no run. Probe: [`supabase/probes/ops_alerts.sql`](../../../supabase/probes/ops_alerts.sql)
(grants, an idempotent claim, dedupe inside and after the window, the dead-man switch, retry with
backoff, the operator gate, the kept record; OPS5's §8–§16: the cadence parser, a scheduler failure
and a skip on every channel, a stale job, a webhook burst and a signature burst, the heartbeat, the
in-app notice, the drill, and no client reading or running any of it).
