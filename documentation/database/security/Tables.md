# security Schema: Tables

The `security` schema manages platform-level access control, session state, and auditability. It
bridges the gap between Supabase Auth and the application's domain-specific RLS requirements.

## 🔑 Session & Context

### `security.session_context`

The heart of the application's context-switching logic. It tracks which persona (freelancer,
business, or team) the user is currently acting as. This state is synchronized with the user's JWT
to drive Row-Level Security across all other schemas. The row is initialised during onboarding by
`public.handle_new_user()` — freelancers get their profile as the active context, while client/buyer
accounts start with no active profile until they create a Business or Team.

| Column                   | Type         | Notes                                                                                                                                                           |
| :----------------------- | :----------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`                | uuid         | PK, FK → `auth.users.id` **and** FK → `org.users_public.user_id` (`session_context_user_id_fkey1`), both NO ACTION.                                                                                                                                       |
| `active_profile_type`    | profile_type | `freelancer` or `business`.                                                                                                                                     |
| `active_profile_id`      | uuid         | UUID of the active profile.                                                                                                                                     |
| `active_team_id`         | uuid         | Optional active team context.                                                                                                                                   |
| `active_enterprise_id` | uuid         | Optional active enterprise (buyer-only entity) context. FK → `org.enterprises.id` (added `20260715120000`). Mutually exclusive with the profile/team slots. |
| `updated_at`             | timestamptz  | Last context switch timestamp.                                                                                                                                  |

The acting context is ONE of: personal (every slot `NULL`), a freelancer profile, a business, a team
or an enterprise. Since 2026-09-28 this is **structural**, not a convention the switch RPCs keep:
`ck_session_context_one_slot` allows at most one of `active_profile_id` / `active_team_id` /
`active_enterprise_id`, and requires `active_profile_type` and `active_profile_id` to be set or
cleared together. The table is **read-only to the client** (SELECT policy + `GRANT SELECT` only): the
only writers are the `security.switch_*` / `clear_session_context` definers, each of which re-checks
the membership it claims, and the access-token hook re-checks it again at every mint — see
[Functions.md](Functions.md). All four slots are read back into the JWT by that hook.

```sql
CREATE TABLE security.session_context (
    user_id uuid NOT NULL,
    active_profile_type public.profile_type,
    active_profile_id uuid,
    active_team_id uuid,
    active_enterprise_id uuid,  -- added 20260715120000; FK → org.enterprises(id) ON DELETE SET NULL
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT session_context_pkey PRIMARY KEY (user_id),
    CONSTRAINT ck_session_context_one_slot CHECK (
        num_nonnulls (active_profile_id, active_team_id, active_enterprise_id) <= 1
        AND (active_profile_type IS NULL) = (active_profile_id IS NULL)
    ),
    CONSTRAINT session_context_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id)
);
```

---

## 🛡️ Trust & Verification

> **RLS is on for every table below** (`00002001`). `feature_flags` and `audit_logs` carry no policy
> and no client grant: definer-only (IW-M6, [Policies.md](Policies.md)). Two dead tables IW-M6 also
> named, `refresh_tokens` and `turnstile_verifications`, were dropped (Decision #336, ruling Q0.2 (b);
> IDENTITY HK1, Decision #614): nothing read or wrote them. GoTrue keeps its own refresh tokens, and
> Turnstile (Decisions #447, #480) verifies with no stored row.

### `security.feature_flags`

Allows for granular rollout of new features (e.g., Phase 2 payments or Phase 3 templates) without
redeploying the backend.

| Column    | Type    | Notes                                |
| :-------- | :------ | :----------------------------------- |
| `key`     | text    | PK (e.g., `enable-marketplace`).     |
| `enabled` | boolean | Global toggle.                       |
| `payload` | jsonb   | Extra configuration for the feature. |

### `security.penalties`

The penalty record (`00000012`; Zod SSOT `@projective/types/security`, `penalties.ts`). A row is issued,
then lapses (`expired`, written by the daily `penalty-expiry` job) or is reversed by an operator; nothing
deletes one. Active `trust_score` rows are the Standing penalty term, the only one Standing reads, and
active `discovery_rank` rows the discovery cache; the AFTER trigger in `00001800`
(`security.fn_recalc_penalty_aggregates`) keeps both on every write (T&S R5, Decision #629). A subject reads its own rows
and an operator reads all (`"View own penalties"`, `00002019`; `authenticated` holds SELECT only). Every
write goes through a definer: the courtesy
no-show (`scheduling.fn_charge_call_no_show`) and the actioned report (`security.fn_issue_content_penalty`,
T&S R4, Decision #625).

| Column         | Type          | Notes |
| :------------- | :------------ | :---- |
| `id`           | uuid          | PK. |
| `subject_type` | text          | `freelancer` · `business` · `user` · `team`. A freelancer's penalty is keyed by their user id, as their Standing row is. |
| `subject_id`   | uuid          | The subject; not an FK (subjects span tables). |
| `penalty_type` | text          | `discovery_rank` · `trust_score` · `monetary_fee` · `suspension`. |
| `source_type`  | text          | `dispute` · `no_show` · `pii_violation` · `manual` · `content_report`. An actioned report writes `pii_violation` for `contact_leakage` and `evasion_fragmentation`, `content_report` for every other reason (Decision #625). |
| `source_id`    | uuid          | What earned it. For `content_report` and `pii_violation`, the `ops.reports` row; `uq_penalties_report` (`00004002`) holds one penalty per report. |
| `severity`     | numeric(6,2)  | Points off the 0–100 Standing score for `trust_score`; the discovery cache's weight for `discovery_rank`. |
| `amount_cents` / `currency` | bigint / text | A `monetary_fee`'s amount. |
| `reason`       | text          | A plain sentence for the subject. Never who reported them. |
| `status`       | text          | `active` → `expired` \| `reversed`, both final. Default `active`. |
| `issued_by`    | uuid          | FK → `auth.users`: the reviewer who actioned the report, else NULL for an automatic penalty. |
| `issued_at`    | timestamptz   | Default `now()`. |
| `expires_at`   | timestamptz   | When it lapses; NULL never lapses. |
| `reversed_at`  | timestamptz   | Set by `security.fn_reverse_penalty`, with an `audit_logs` row (`penalty.reversed`) naming the operator and the note. |

**Indexes** (`00004002`): `idx_penalties_subject (subject_type, subject_id, status)`,
`idx_penalties_source (source_type, source_id)`, the partial unique
`uq_penalties_report (source_id) WHERE source_type IN ('content_report', 'pii_violation')`, and the expiry
job's partial `idx_penalties_active_expiry (expires_at) WHERE status = 'active' AND expires_at IS NOT NULL`.

---

## 📜 Auditability

### `security.audit_logs`

A comprehensive, immutable record of critical actions. This table provides the necessary trail for
dispute resolution and security auditing.

| Column             | Type  | Notes                                                       |
| :----------------- | :---- | :---------------------------------------------------------- |
| `user_id`          | uuid  | The human user performing the action.                       |
| `action`           | text  | e.g., `user.onboarded`, `stage.approved`, `dispute.opened`. |
| `actor_profile_id` | uuid  | The profile ID active at the time of the action.            |
| `ip`               | inet  | Client IP address.                                          |
| `metadata`         | jsonb | Structured data regarding the change.                       |

```sql
CREATE TABLE security.audit_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  action text NOT NULL,
  entity_table text NOT NULL,
  entity_id uuid NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip inet,
  user_agent text,
  request_id uuid,
  actor_profile_id uuid,
  actor_team_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT audit_logs_pkey PRIMARY KEY (id),
  CONSTRAINT audit_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
```

**Index:** `idx_audit_logs_entity (entity_id, action)` (`00004002_indexes_security.sql`) — one
entity's trail by action. `org.fn_workspace_restore_target` reads a team's or a business's
`{kind}.status_changed` rows through it to decide where a restore lands (Teams C6, Decision #250
(c)), so those rows are evidence a lifecycle rule depends on: a retention or partitioning scheme for
this table must keep them (see the retention note below).

**Index:** `idx_audit_logs_user_action (user_id, action, created_at DESC)` (same file) — one person's
trail by action, newest first. `org.prepare_sign_in_change` counts a person's `user.sign_in_changed`
rows of the last three days through it (two moves of the sign-in address per rolling three days,
Decision #451) and `org.record_sign_in_change` reads the newest, so those rows are also evidence a
rule depends on: a retention scheme must keep at least three days of them.

**Index:** `idx_audit_logs_network_created (created_at) WHERE ip IS NOT NULL OR user_agent IS NOT NULL`
(same file) — the rows still holding network detail, oldest first: `security.fn_prune_security_logs`
finds the rows past `retention_security_log_months` to blank through it, and the partial predicate
keeps already-blanked rows out of it (Decision #620 flag (f), closed by Decision #741).

---

## ⚙️ Tunable Parameters

### `security.platform_params`

A `key`/`value(jsonb)` store of tunable platform magnitudes (created in `0004_security_tables.sql`).
`SELECT` is open to `authenticated` (`0205`); writes are service-role only. Magnitudes intentionally
default to safe values — the concrete numbers live in `finance-model.md`, not hardcoded in schema.

Finance-relevant keys:

| Key                                | Default | Meaning                                                                            |
| :--------------------------------- | :------ | :--------------------------------------------------------------------------------- |
| `platform_fee_bp`                  | `1200`  | The stage commission's first bracket in basis points (**12%**, Decision #764): the rate quoted before the client is known, and the flat rate for a currency with no brackets. |
| `platform_fee_tiers`               | object  | The stage commission per client and seller, per currency: marginal brackets `[upper bound in minor units, rate bp]`, the last bound `null`. GBP `[[100000, 1200], [400000, 1000], [null, 800]]`: 12% to £1,000, 10% to £4,000, 8% above (Decision #764; figures in `finance-model.md` §13). |
| `min_platform_fee_minor`           | object  | The smallest commission on a released stage share or a product sale, per currency: £1, never more than the amount (Decision #764). |
| `client_fee_bp`                    | `350`   | The client's service fee in basis points of a stage's price: **3.5%**, held with the escrow (Decision #764). |
| `client_fee_cap_minor`             | object  | The most that fee can be on one escrow, per currency: £50 (Decision #764).        |
| `min_stage_price_minor`            | object  | The lowest price a stage, session or paid revision can be funded at, per currency: £5 (Decision #764). |
| `min_card_payment_minor`           | object  | The smallest card charge, per currency: £20. A smaller purchase is charged this much and the rest stays in the payer's wallet (Decision #764). |
| `bank_first_minor`                 | object  | The payment from which Pay by Bank is offered first, per currency: £250 / €290, no `default` (Decision #764). |
| `fx_spread_bp`                     | object  | The disclosed conversion fee in basis points, per currency with a `default`: 250, **2.5%**, paid only when a conversion happens (Decisions #435 (C), #764). |
| `promo_*`                          | (35 rows) | Promotions (Decision #770): the numbers, with their defaults, are `finance-model.md` §16.10. `promo_paid_enabled`, `promo_sale_share_enabled` and `promo_personal_enabled` are seeded `false`. |
| `base_currency`                    | `"GBP"` | **Additive (`20260723090000`).** Internal accounting/FX-bridging base currency.    |
| `pending_release_days`             | `7`     | **Additive.** Length of the post-release safety ("Pending") window. A client's own Approve of a Trusted, Expert or Elite seller clears sooner (`org.standing_levels.clearing_days`, Decision #764). |
| `min_withdrawal_minor`             | object  | Smallest withdrawal per currency, in its minor units, with a `default`: £50, and no fee on any withdrawal (Decisions #202, #764; figures in `finance-model.md` §13). |
| `payout_stale_minutes`             | `15`    | Minutes a withdrawal may sit `pending` before the stale-payout sweep reconciles it (Decision #202). |
| `instant_payout_fee_bp`            | `null`  | **Planned**; unset until priced (Decision #337, ruling P3). A `0` would read as free. |
| `income_smoother_fee_bp`           | `50`    | **Additive.** Income Smoother micro-fee (~0.5%).                                   |
| `income_smoother_min_months`       | `3`     | **Additive.** Minimum earnings-history months for smoother eligibility.            |
| `income_smoother_min_volume_cents` | `0`     | **Additive.** Minimum lifetime earnings volume for eligibility (pending sign-off). |
| `tax_pot_default_bp`               | `0`     | **Additive.** Suggested default tax-pot auto-set-aside percentage (opt-in).        |
| `vault_approval_threshold_cents`   | object  | **Additive.** Spend amount at/above which a second approver is required (0 = off), per currency in its minor units, with a `default`; seeded `{"default": 0}` (Decision #337, ruling M5 (e)). The fallback for any business wallet whose `approval_threshold_cents` is NULL (no local override), in that wallet's currency. The gates read it only through `finance.fn_business_threshold` (BB3), which resolves it with `finance.fn_param_minor`: the spend gate, `request_spend_approval`, the redeemer's DETAIL and the auto-fund drain; `org.get_workspace_detail` shows it to the Spend screen as `spend.platform_threshold_minor`, in the policy currency. A bare number (the shape before the maps) reads as its `default`. |
| `on_account_limit_cents`           | object  | Most a business may owe on account (`finance.place_on_account_order`), per currency in its minor units (Decision #337, ruling M5 (e); figures in `finance-model.md` §15). Seeded for the 12 display currencies with no `default`, so a currency it does not list cannot be bought on account (`PF402 limit_not_configured`). Read through `finance.fn_param_minor`; a bare number reads as its `default`. |
| `business_plan_gates_enforced`     | `true`  | Business Pro gates refuse `PK402` (managers, spending caps, monthly invoicing) while `true`; **seeded on** since `/pricing` sells Business Pro (Decision #472; SBP S4), set per environment (Decision #230 (e); `finance/Functions.md` § Business plan gates). |
| `session_payout_hours`             | `24`    | Negative-consent window before a session payout auto-releases — per sitting on a 1-1 (Decision #211).|
| `session_late_booking_grace_minutes` | `60`  | A sitting (1-1) or a seat (group, against its first sitting) booked inside `session_cancel_notice_hours` may still be cancelled for a full refund this many minutes after its hold, while it has not started (`projects.fn_cancel_terms`; Decision #343, ruling C2 (b)). `session_cancel_notice_hours` is also a money-bearing event's reschedule lockout and vote lead (`scheduling.fn_reschedule_lockout_hours`, `fn_vote_lead_hours`). |
| `set_session_schedule_hours`       | `72`    | Hours after a set-session block is paid for to agree each remaining sitting's time before the pencilled-in weekly time stands (capped at `session_cancel_notice_hours` before it; Decision #211). |
| `public_metrics_min_n`             | `10`    | The public site's publication threshold (`00005001` `[about_metrics]`, Decision #277): a live figure on `/about` or the landing page whose underlying count is below it — protected escrows, delivered stages, delivered stages with a funding-to-approval interval — is withheld by `finance.public_metrics()`, never padded. Missing or not a number ≥ 1, the literal default 10 applies and `PublicMetricsService` logs it. |
| `erasure_freelancer_profile_days`  | object  | Days a switch to client keeps the freelancer profile before its erasure runs (Decision #336, ruling I1 (b)); seeded `{"default": 90, "by_country": {}}`. Read by `org.fn_erasure_window` for `org.schedule_freelancer_removal` and `org.get_account_lifecycle`, with the person's confirmed country (`org.user_preferences.country`) as the override key. Missing or invalid: 30 days, recorded on the request as `window_fallback`. |
| `erasure_account_days`             | object  | Days before an explicit erasure runs: an account deletion, or an explicit erasure of the freelancer data; seeded `{"default": 30, "by_country": {}}`. Never longer than 30 (GDPR Art. 12(3)): a larger value, a missing one or an invalid one gives 30 days, recorded as `window_fallback`. |
| `retention_ledger_years`           | object  | Ledger, escrow, payout, invoice, order and fee rows, after the end of their financial year; seeded `{"default": 7, "by_country": {"DE": 10, "FR": 10}}`. Read by `security.fn_legal_hold_due_at` (ERA4), from a hold's `ledger_year_ended_at`. |
| `retention_legal_hold_years`       | object  | The legal-hold identity set after the relationship ends (or the ledger period if longer); seeded `{"default": 5, "by_country": {}}`. Read by `security.fn_legal_hold_due_at` (ERA4), with the hold's `jurisdiction`. |
| `retention_tax_reporting_years`    | object  | A seller's platform tax-reporting data; seeded default 6, the 27 EU member states 10 (DAC7). Read by `security.fn_legal_hold_due_at` (ERA4) for a hold whose `is_seller` is true. |
| `retention_dispute_years`          | object  | A dispute record, its evidence and attached messages, after it closes; seeded `{"default": 6, "by_country": {}}`. Read by `security.fn_legal_hold_due_at` (ERA4) from a hold's `dispute_closed_at`. |
| `retention_consent_years`          | object  | Consent and terms-acceptance records, counted from the end of the account; seeded `{"default": 6, "by_country": {}}`. |
| `retention_security_log_months`    | object  | Security and auth logs; seeded `{"default": 12, "by_country": {}}`. Read only by `security.fn_prune_security_logs`, the daily `security-log-retention` job ([Functions.md](Functions.md)), and only its `default`. Missing or invalid: 12 months and a warning (`ops.log_entries`, scope `security.retention`). |
| `retention_search_query_log_days`  | object  | Days a `search.query_logs` row is kept (OPS4); seeded `{"default": 90, "by_country": {}}`. Read only by `search.fn_prune_query_logs`, the daily `search-query-log-retention` job ([search/Functions.md](../search/Functions.md)), and only its `default`: a query log has no country. If it is missing, not a whole number or below 1, the prune keeps 90 days and logs a warning (`ops.log_entries`, scope `search.retention`). |
| `upload_pending_max_hours`         | `24`    | Hours a declared upload may wait for its bytes and its complete step before the hourly `files-upload-sweep` marks it `error` and deletes its quarantine object (T&S SN2, V6). Not a positive whole number reads as 24. `00005001` `[files]`. |
| `upload_scanning_max_minutes`      | `30`    | Minutes an upload may stay `scanning` before the sweep treats the claim as dead (T&S SN2, V6). Not a positive whole number reads as 30. |
| `upload_pending_max_per_user`      | `20`    | The most uploads one person may have waiting to finish across `/files`, the media picker and `/contact`; one more declaration answers 429 (`services/files/declarations.ts`; T&S SN2, V6). Not a positive whole number reads as 20. |
| `sale_original_max_mib`            | `2048`  | The largest file a seller may upload to sell, in MiB (ruling A7, #657; MARKETPLACE SC9 phase 2, #659): a `sale_original` upload past it is refused at init and at complete. The ceiling never passes 2147483645 bytes, the most the malware scan reads in full (`saleOriginalMaxBytes`). Not a positive whole number reads as 2048. |
| `av_rescan_days`                   | `7`     | Days back the daily malware rescan reaches (`files-av-rescan`, T&S SN1, AV-3): an original scanned within it under an older ClamAV signature database is scanned again. Not a positive whole number reads as 7. `00005001` `[files]`. |

| `moderation_penalty_defaults`      | object  | The Standing penalty an actioned report writes on its author, per report reason: `{reason: {severity, days}}`, every one of the twelve reasons (T&S R4, Decision #625). Severity is points off the 0–100 score; days is how long it stays active, `null` for never (seeded for `child_safety` alone). A reviewer who leaves either empty gets these. Read only by `security.fn_issue_content_penalty`. |
| `moderation_hosted_thresholds`     | object  | Sightengine's thresholds (T&S SN4, EPI §6.3, Decision #340 ruling T2 (b), (c)): `{image: {class: 0–1}, text: {class: 0–1}, textLanguages: [iso]}`. `image` names classes of the `violence` and `offensive-2.0` models, `text` of the `general` text model; a class left out is ignored (seeded without `combat_sport`, `asian_swastika`, `middle_finger`, `sexual`, `insulting`). Missing: the defaults (`DEFAULT_MODERATION_HOSTED_THRESHOLDS`, `@projective/types/ops`); malformed: every hosted screen fails closed (503). |
| `moderation_image_thresholds`      | object  | The publication gate's thresholds, sent with every `/screen/image` and `/screen/video` request (T&S SN3, EPI §6.3, Decision #345 (e)): `{LABEL_OR_ENTITY: 0–1}`. Seeded with EPI's table: NudeNet's genitalia and anus 0.45, breast and buttocks 0.60, and OCR's `EMAIL_ADDRESS`, `PHONE_NUMBER`, `URL`, `CREDIT_CARD`, `IBAN_CODE` 0.60. A name the node does not know fails every screen closed (its 400, the app's 503); missing or malformed, the node's env defaults (the same table) decide. Read by `services/media/publication-gate.ts`. `00005001`. |
| `moderation_penalty_max`           | object  | The most a reviewer may set on one content penalty, `{"severity": 50, "days": 730}`; more is `22023`. Missing: the same 50 and 730. Only a reason's default may never lapse. |
| `step_up_window_minutes`           | `10`    | Minutes a two-step code stays fresh for the six sensitive actions (IDENTITY MFA2, Decision #729): `security.fn_assert_step_up` and the route guard read the token's `amr` `totp` time against it. A whole number 1–60; missing or malformed: 10. |
| `mfa_reset_hold_hours`             | `72`    | Hours a person's withdrawals wait after an operator resets their two-step verification (IDENTITY MFA3, Decision #612 (B)): `finance.fn_safety_hold` reads it from the `user.mfa_reset` audit row, whatever `aml_safety_hold_enabled` says, and `security.record_mfa_reset`'s notice states it. A whole number; 0 turns it off; missing or malformed: 72. |

The nine erasure and retention dials (IDENTITY ERA2, Decision #620; `00005001` `[erasure_retention]`;
`finance-model.md` §17, ⚖️ pending counsel) share one shape, `{"default": n, "by_country": {"XX": n}}`:
`n` is a whole number ≥ 1 in the unit the key ends in (`_days`, `_months`, `_years`), and an ISO 3166-1
alpha-2 key overrides the default for that jurisdiction. `security.fn_retention_period(class, country)`
is their one reader ([Functions.md](Functions.md) § Retention periods and sweeps).

---

## ⚖️ The legal hold and the erasure tombstone (IDENTITY ERA4, Decision #631)

`00000012` `[erasure_hold]`; Decision #336, ruling I1 (a) and its backup statement, ⚖️ pending
counsel; the off-database copy is Decision #610 (B). RLS is on with **no policy**, and no client role
holds a grant (`00002520`): `service_role` may `SELECT` all three, and every write is a definer in
`00001060` §8 ([Functions.md](Functions.md) § The legal hold, the erasure tombstone and the restore
replay). Runbook: `SYSTEM_ARCHITECTURE.md` §Backups, restores and the erasure replay.

### `security.legal_hold_identities`

One per erased person who has money or KYC records a retention class keeps. The identity set itself
(legal name, date of birth, country, the Stripe payout-account and verification-case references) is a
**Supabase Vault secret**, encrypted at rest and read through `vault.decrypted_secrets` by the service
role alone; this row holds only its id, the jurisdiction and the dates the classes run from, never a
computed purge date, so a changed dial applies at the next purge.

| Column                  | Type        | Notes                                                                                                                                   |
| :---------------------- | :---------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | uuid        | PK, `gen_random_uuid()`.                                                                                                                |
| `subject_id`            | uuid        | UNIQUE, FK → `auth.users.id` **ON DELETE RESTRICT** (the banned tombstone identity stays, ERA1).                                        |
| `vault_secret_id`       | uuid        | The `vault.secrets` row holding the identity set (named `legal-hold:<subject_id>`).                                                     |
| `jurisdiction`          | char(2)     | ISO 3166-1 alpha-2 (`ck_legal_hold_jurisdiction`), the key each dial's `by_country` is read with; NULL reads the defaults.               |
| `relationship_ended_at` | timestamptz | NOT NULL: the erasure. The legal-hold and tax-reporting classes run from it.                                                            |
| `ledger_year_ended_at`  | timestamptz | The end of the calendar year of the person's last ledger row (⚖️ a calendar financial year, #631 flag (a)); NULL with none. The ledger class. |
| `dispute_closed_at`     | timestamptz | The latest `finance.disputes.resolved_at` over an escrow they paid or were paid from; NULL with none. The dispute class.                 |
| `is_seller`             | boolean     | NOT NULL DEFAULT false: a freelancer profile or a payee escrow, so the seller tax-reporting class (DAC7) applies.                         |
| `created_at`            | timestamptz | NOT NULL DEFAULT `now()`.                                                                                                               |

### `security.erasure_log`

The erasure tombstone: one row per completed erasure, `(subject_id uuid, scope text, erased_at
timestamptz)`, all NOT NULL, PK on all three, `ck_erasure_log_scope` (`freelancer_profile` |
`account`). No personal data and **no FK**: the log must outlive anything it names, a restore included.
Written only by `org.fn_purge_due_deletions`, in the erasure's own transaction. Index
`idx_erasure_log_erased_at (erased_at)` (`00004002`), for the claim and the replay.

### `security.erasure_log_exports`

The external bucket's confirmations, beside the log so the log keeps its three columns: the same
three columns plus `exported_at timestamptz NOT NULL DEFAULT now()`, PK on the three, FK →
`security.erasure_log` on all three **ON DELETE RESTRICT**. Written only by
`security.confirm_tombstones_exported`; a tombstone with no row here is sent again.

---

## 🚩 Refactor Notes & Suggestions

- **Persona Consistency**: `actor_profile_id` in `audit_logs` should strictly reference the profile
  that was active in `session_context` during the event to ensure we can distinguish between "User
  acting as Freelancer" vs "User acting as Business" for the same human user.
- **Retention Policy**: Audit logs will grow rapidly. I recommend implementing a partitioning
  strategy (by `created_at` month/year) for this table early to maintain query performance on large
  datasets.
