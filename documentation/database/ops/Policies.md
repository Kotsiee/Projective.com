# ops: Policies

_Not yet documented._ This file is scaffolded to match the domain/kind structure described in
[../README.md](../README.md), but no Policies content has been written for the `ops` schema yet.

See `architecture/SYSTEM_ARCHITECTURE.md`'s Database section for the general migration-numbering and RLS conventions this
domain follows once populated.

## `ops.log_entries`

RLS enabled in `00002001`; policies in `00002019_policies_security_ops.sql`; grants in `00002520`
(`INSERT` to `anon` and `authenticated`, `SELECT` to `authenticated`, `ALL` to `service_role`).
`00002500` grants `USAGE ON SCHEMA ops` to all three roles. That grant confers no table privilege:
`ops.admin_users` stays revoked.

| Policy                              | Command | Role                    | Rule                                        |
| :---------------------------------- | :------ | :---------------------- | :------------------------------------------ |
| Insert own or anonymous log entries | INSERT  | `anon`, `authenticated` | `user_id IS NULL OR user_id = auth.uid()`   |
| Admins read log entries             | SELECT  | `authenticated`         | `security.is_admin()`                       |

No UPDATE or DELETE policy. A writer can attribute a row to themselves or to nobody, never to
someone else, and only an admin can read diagnostics back. The server rows the scheduler, the
webhook record and the alert passes write (`ops.scheduler`, `webhook.<provider>`, `ops.webhooks`,
`test`; OPS5) come only from definers the service role runs, so no client can forge or raise one;
`ops_alerts.sql` §16 proves a member and `anon` read none of them.

## `ops.scheduled_jobs` · `ops.http_job_dispatches` (Decision #203)

RLS enabled in `00002001`; policies in `00002019`; grants in `00002520`: `SELECT` to `authenticated` on both,
`SELECT, UPDATE` on `scheduled_jobs` and `SELECT` on `http_job_dispatches` to `service_role`.

| Policy                          | Table                 | Command | Role            | Rule                  |
| :------------------------------ | :-------------------- | :------ | :-------------- | :-------------------- |
| Admins read scheduled jobs      | `scheduled_jobs`      | SELECT  | `authenticated` | `security.is_admin()` |
| Admins read http job dispatches | `http_job_dispatches` | SELECT  | `authenticated` | `security.is_admin()` |

No client write policy. A cadence changes through the service role or SQL (the registry trigger
reschedules pg_cron in the same transaction); new jobs arrive with a migration. Dispatch rows are
written only by the definer dispatcher.

## `ops.contact_requests` · `ops.contact_request_attachments` (Decision #276)

RLS enabled in `00002001`; policies in `00002019`; grants in `00002520`: `SELECT` to `authenticated`
and `service_role` on both, and **no** `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` for any role.

| Policy                                  | Table                         | Command | Role            | Rule                  |
| :-------------------------------------- | :---------------------------- | :------ | :-------------- | :-------------------- |
| Admins read contact requests            | `contact_requests`            | SELECT  | `authenticated` | `security.is_admin()` |
| Admins read contact request attachments | `contact_request_attachments` | SELECT  | `authenticated` | `security.is_admin()` |

No write policy at all. Requests arrive only through the definer door `ops.submit_contact_request`
(callable by `anon` and `authenticated`), and their status moves only through
`ops.set_contact_request_status` (operators). A sender never reads a request back — they keep the
reference they were shown. The attachments' bytes sit in the private `contact` bucket, whose one
storage policy is operator read of SENT attachments ([files Policies.md](../files/Policies.md),
`00002017`), and their `files.items` rows are readable by their uploader and, through
`files.fn_can_read`'s contact arm, by operators once a request links them — a file removed or never
sent is nobody's but its uploader's. Probe: [`supabase/probes/contact_requests.sql`](../../../supabase/probes/contact_requests.sql).

## `ops.reports` (T&S R1)

RLS enabled in `00002001` (region `[reports]`); policy in `00002019`; grants in `00002520`: everything
revoked from `PUBLIC`, `anon`, `authenticated` and `service_role`, then `SELECT` to `authenticated`
and `service_role`. **No** `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` for any role: reports arrive
through the `00001665` definers (service role only), R3's door resolves them, and only the erasure
chain, a definer, removes one.

| Policy                            | Table     | Command | Role            | Rule                                                  |
| :-------------------------------- | :-------- | :------ | :-------------- | :---------------------------------------------------- |
| Reporters and admins read reports | `reports` | SELECT  | `authenticated` | `reporter_user_id = auth.uid() OR security.is_admin()` |

The reported person reads none, so the reporter is never projected to them; a detector finding and a
notice have no reporter, so only operators read them. The `evidence` bucket has no storage policy at
all ([files Policies.md](../files/Policies.md)). Probe:
[`supabase/probes/reports_sink.sql`](../../../supabase/probes/reports_sink.sql).

## `ops.refusal_counts` (T&S P1d; Decision #340, ruling T4)

RLS enabled in `00002001`; policy in `00002019` (region `[refusals]`); grants in `00002520`:
everything revoked from `PUBLIC`, `anon`, `authenticated` and `service_role`, then `SELECT` to
`authenticated` and `service_role`. **No** `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` for any role:
counts arrive through the `ops.fn_count_refusal` definer, and only the erasure chain removes a row.

| Policy                            | Table            | Command | Role            | Rule                                         |
| :-------------------------------- | :--------------- | :------ | :-------------- | :------------------------------------------- |
| Own and admin read refusal counts | `refusal_counts` | SELECT  | `authenticated` | `user_id = auth.uid() OR security.is_admin()` |

Probe: [`supabase/probes/pii_send_door.sql`](../../../supabase/probes/pii_send_door.sql).

## `ops.moderation_queue` (T&S SN6, #653)

RLS enabled in `00002001` with **no policy**; grants in `00002520`: everything revoked from `PUBLIC`,
`anon`, `authenticated` and `service_role`. No role reads or writes the queue: `comms.tg_enqueue_tier3`
fills it and the four `00001665` definers lease, finish and back it off for the drain.

Probe: [`supabase/probes/tier3_queue.sql`](../../../supabase/probes/tier3_queue.sql).

## `ops.alert_rules` · `ops.alert_deliveries` · `ops.alert_seen` (MR4, Decision #461)

RLS enabled in `00002001` (region `[alerts]`), **no policy**: no client role reads or writes them.
Grants in `00002520`: everything revoked from `PUBLIC`, `anon` and `authenticated`; `service_role` may
`SELECT`, `INSERT` and `UPDATE` rules (a migration or an operator by hand adds or pauses one) and
`SELECT` the deliveries and the cursor. Deliveries move only through `ops.fn_claim_alerts`,
`ops.fn_record_alert_delivery` and `ops.fn_deliver_alert_in_app` (definers, OPS5); operators read
through `ops.read_alert_deliveries`. Every OPS5 function (the staleness and webhook passes, the
webhook failure record, the heartbeat, the in-app delivery, the drill, the cadence helpers) is
revoked from `PUBLIC`, `anon` and `authenticated` and granted to `service_role` only (`00002510`,
region "Job, webhook and heartbeat alerts").
