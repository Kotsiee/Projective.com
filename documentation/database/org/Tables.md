# org Schema: Tables

The `org` schema serves as the identity and entity backbone of Projective. It handles user
profiles (freelancer and business), team structures, skill taxonomies, and cross-profile linkages.

## 👤 Identity Tables

### `org.users_public`

Public-facing profile data mirrored from `auth.users`. This ensures that sensitive internal auth
data remains isolated while providing a searchable directory for the platform.

| Column                                   | Type    | Notes                                                                                                                                                  |
| :--------------------------------------- | :------ | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`                                | uuid    | PK, FK → `auth.users.id`.                                                                                                                              |
| `username`                               | text    | Unique platform handle — the `@handle` (lower-cased index `idx_users_public_username_lower`).                                                          |
| `first_name` / `last_name`               | text    | Nullable.                                                                                                                                              |
| `avatar_file_id` / `banner_file_id`      | uuid    | FK → `files.items.id`, `ON DELETE SET NULL`. The avatar is an `avatar` RENDITION, set only by `org.set_profile_avatar`; read through `files.fn_public_media_ref`. |
| `headline`                               | text    | `NOT NULL DEFAULT ''`.                                                                                                                                 |
| `bio`                                    | jsonb   | The story, as `{"text": …}`.                                                                                                                           |
| `city` / `country` / `timezone`          | text    | The location line and the live local clock; `city` nullable so "never stated" stays distinct from "cleared". `timezone` is seeded at sign-up with the browser's IANA zone and is the zone this person's birthdays are counted in (`org.fn_age_years`, Decision #192). |
| `languages`                              | text[]  | `NOT NULL DEFAULT '{}'`.                                                                                                                               |
| `dob`                                    | date    | `NOT NULL`, `CHECK (dob >= '1900-01-01')` (`users_public_dob_check`; also the erasure sentinel). `trg_users_public_dob_guard` (BEFORE INSERT / UPDATE OF `dob`) runs `org.fn_check_dob`: not in the future (`22023`), at least 13 (`PM422`). The source of the 13–17 restriction, which is derived, never stored (Decision #190). Never projected to anyone but its owner. |
| `visibility`                             | text    | `NOT NULL DEFAULT 'public'`, `CHECK IN ('public','unlisted','private')` (`users_public_visibility_check`) — see below.                                 |
| `interests`                              | text[]  | Discovery signal.                                                                                                                                      |
| `rating_*` · `*_project_count` · `service_count` · `product_count` | numeric/int | Platform-computed; written only by definer triggers.                                                                          |
| `is_freelancer` · `has_business` · `has_team` · `is_operator`      | boolean     | Capability flags; written only by definer RPCs.                                                                                |
| `created_at` / `updated_at`              | timestamptz | `NOT NULL DEFAULT now()`.                                                                                                                         |

Zod row schema: `UsersPublicRowSchema` (`@projective/types/org`, `identity.ts`), held to this table
column for key by `packages/types/org/identity-tables.contract.test.ts`.

**`visibility` is a closed vocabulary** because three readers branch on it: the public directory view
(`org.profiles_index` lists `public`, resolves `unlisted` by handle, omits the rest), the profile
read (`org.get_profile_view` answers `private` to its owner alone) and the owner's settings control.
Free text here let a typo silently hide a profile from everyone. The one predicate every read asks is
`org.fn_profile_visible` ([Functions.md](Functions.md#-the-public-profile-00001040)).

**There is no client write policy** — see [Policies.md](Policies.md#orgusers_public). Owner edits go
through `org.save_profile`, which names every column it touches.

**`headline` and `bio` never carry contact or payment details (Decision #147).** Public profile copy
is permanently outside the Projective Unlock (`PRODUCT_SPEC.md` §Messaging 1.B): no email address,
phone number, messaging link (`t.me`, `wa.me`, …), off-platform payment link or `$cashtag`, bank or
card detail, or handle offered as a route off-platform — whatever the state of any project the user
is on (`projects.projects.handover_unlocked_at` is never consulted). `trg_users_public_public_copy`
(`00001895`; T&S P2a, Decision #634) refuses it on every write, whichever door writes, with `22023`
naming the column, and the profile service answers a `422` on the field (the `bio` column is the
form's `story`). A team's and a business's `headline` / `bio` are held the same way.
`org.profile_links` (below) is a separate structured surface, held to a host rule instead (Decision
#622 (A)).

### `org.freelancer_profiles`

The "Seller" persona. A user has exactly one freelancer profile.

| Column                              | Type                 | Notes                                                                                                                                |
| :---------------------------------- | :------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`                           | uuid                 | PK, FK → `auth.users.id`.                                                                                                            |
| `skills`                            | text[]               | Fast-lookup array of skill tags.                                                                                                     |
| `availability_status`               | text                 | Nullable, default `available`. **No CHECK**; the values written are `available` · `limited` · `unavailable` (erasure writes `unavailable`). |
| `available_since`                   | timestamptz          | `NOT NULL DEFAULT now()`.                                                                                                            |
| `rating_average` / `rating_count`   | numeric(3,2) / int   | Platform-computed seller rating cache.                                                                                               |
| `created_at` / `updated_at`         | timestamptz          | `NOT NULL DEFAULT now()`.                                                                                                            |
| `is_freelancer` (on `users_public`) | boolean              | Denormalised persona flag; flipped to `true` by `org.enable_freelancer_profile` when a client unlocks a freelancer profile.          |
| `kyc_status`                        | `finance.kyc_status` | **Additive (`20260723091000`).** `unverified` (default) / `pending` / `verified` / `rejected` / `expired`. The earner's KYC cache — written only by `finance.apply_identity_event` from the signed Stripe Identity webhook (Decision #125); a `verified` value never regresses on a late event. |
| `kyc_tier`                          | smallint             | **Additive.** Verification ladder tier (1 Basic / 2 Verified / 3 Business). `CHECK (kyc_tier IS NULL OR kyc_tier BETWEEN 1 AND 3)` — the same ladder `finance.verification_cases.tier` holds. A verified Identity session raises it to at least 2. |
| `kyc_verified_at`                   | timestamptz          | **Additive.** When KYC was granted.                                                                                                  |
| `payout_ready`                      | boolean              | **Additive.** Cache of "this person has a VERIFIED Stripe payout account" — recomputed by `finance.sync_payout_account` from what Stripe reports, never by a client. The onboarding GATE is `finance.fn_freelancer_payout_ready`, which requires this flag AND `kyc_status = 'verified'`. |
| `identity_provider_ref`             | text                 | **Additive.** The latest Stripe Identity session id (`vs_…`; **no PII**), mirrored by `finance.attach_identity_session` until the person is verified. |
| `hire_intake`                       | jsonb                | NOT NULL `DEFAULT '[]'`. The seller's HIRE intake — an ordered `IntakeField[]`, `CHECK` array ≤ 12 (`ck_freelancer_profiles_hire_intake_shape`). |

Zod row schema: `FreelancerProfileRowSchema` (`@projective/types/org`, `identity.ts`). The FK →
`auth.users` is `ON DELETE CASCADE`.

> ⚠️ `kyc_*` is **identity/KYC** verification — distinct from **email** verification
> (`org.user_emails.verified_at`, migration 0312). Gating rule in `finance-model.md` §KYC/KYB
> Gating: freelancers are gated at onboarding; individual clients need **no** ID verification
> (tap-and-pay).

### `org.business_profiles`

The "Buyer" persona. Users can manage multiple business profiles (e.g., for different brands or
projects).

| Column             | Type                 | Notes                                                                                                                     |
| :----------------- | :------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| `id`               | uuid                 | PK.                                                                                                                       |
| `owner_user_id`    | uuid                 | FK → `auth.users.id`.                                                                                                     |
| `name`             | text                 | Business display name.                                                                                                    |
| `legal_name` · `tax_id` | text            | Registered name and tax id, both nullable.                                                                                |
| `logo_file_id` / `banner_file_id` | uuid  | FK → `files.items.id`, `ON DELETE SET NULL`.                                                                              |
| `headline` · `bio` | text · jsonb         | `headline NOT NULL DEFAULT ''`; `bio NOT NULL DEFAULT '{}'`.                                                              |
| `country` · `timezone` · `languages` | text · text · text[] | Location and languages; `languages NOT NULL DEFAULT '{}'`.                                              |
| `address_line_1` · `address_city` · `address_zip` | text | Billing address, nullable.                                                                             |
| `invoicing_mode`   | text                 | `NOT NULL DEFAULT 'per_transaction'`, `CHECK IN ('per_transaction','intervaled_monthly')`.                               |
| `billing_day`      | smallint             | `CHECK BETWEEN 1 AND 28`; the monthly invoice day.                                                                        |
| `auto_fund_mode`   | text                 | `NOT NULL DEFAULT 'off'`, `CHECK IN ('off','add_to_basket','from_wallet')`: what a ticket entering Needs funding does (PRODUCT_SPEC §Escrow, Wallets & Finance #4). |
| `low_balance_floor_cents` | bigint        | `CHECK (NULL OR > 0)`; the wallet floor in `default_currency` minor units below which a debit warns.                     |
| `system_penalty_score` | numeric(6,2)     | `NOT NULL DEFAULT 0`.                                                                                                     |
| `rating_*` · `*_project_count` · `service_count` · `product_count` | numeric/int | Platform-computed caches.                                                      |
| `created_at` / `updated_at` | timestamptz | `NOT NULL DEFAULT now()`.                                                                                                 |
| `plan`             | text                 | Subscription tier (default: `free`).                                                                                      |
| `billing_email`    | text                 | Primary contact for invoices.                                                                                             |
| `default_currency` | text                 | Origin currency for the pooled fund, NOT NULL, no default: `org.create_workspace` writes its owner's confirmed country's currency (`org.fn_currency_for_country`, ruling M5 (b), FINANCE DB9). CHECK `^[A-Z]{3}$` (FINANCE DB8). |
| `kyb_status`       | `finance.kyc_status` | **Additive (`20260723091000`).** `unverified` (default) → `verified`. **Required to spend from, pay invoices from or withdraw from the pooled Business Wallet** (`finance.fn_assert_business_spend`, `place_wallet_order`, `pay_invoice`, `place_on_account_order`, `begin_payout`; monthly invoicing terms too) — never to add money to it (Decision #248 (k)). |
| `kyb_verified_at`  | timestamptz          | **Additive.** When KYB was granted.                                                                                       |
| `kyb_provider_ref` | text                 | **Additive.** Stripe Connect account id (placeholder; **no PII**).                                                        |
| `slug`             | text                 | The business's `@handle` — one namespace with people, teams and enterprises (see `org.fn_handle_refusal`, [Functions.md](Functions.md#-the-workspace-console-00001020)). The console is addressed by it (`/businesses/[businessHandle]`). |
| `status`           | text                 | `CHECK IN ('draft','active','archived')` (`business_profiles_status_check`). Created `draft` by `org.create_workspace`; moved only by `org.set_workspace_status`. Only `active` transacts (`org.fn_assert_business_active`, BB5). |
| `visibility`       | text                 | `CHECK IN ('public','unlisted','invite_only')` (`business_profiles_visibility_check`), default `invite_only` — a team's values (Decision #230 (h)). `org.profiles_index` lists an `active` business only when `public`, resolves it by handle when `unlisted`, and omits it when `invite_only` (or not active). It also decides whether a stranger may open the business's `/@handle` at all: `org.fn_profile_visible` admits an outsider only while it is `active` and `public`/`unlisted` (BP1, Decision #244). Created `invite_only` by `org.create_workspace`; set by `org.update_workspace`. Seeded businesses are `public`. |

Zod row schema: `BusinessProfileRowSchema` (`@projective/types/workspace`, `rows.ts`).

> A business is created by **`org.create_workspace`** (Decision #61) — never a client INSERT, and
> the retired `org.create_business` no longer exists. Its members, roles and invitations are the
> tables in [§ Workspace membership](#-workspace-membership-teams--businesses) below.

> **A business has no `treasury_wallet_id`** (only `org.teams` carries one). Its pooled wallets are
> the `finance.wallets` rows with `owner_type = 'business'` and `owner_id` = the business's `id` —
> one per currency (`uq_wallet_owner_currency`), always found by `(owner_type, owner_id, currency)`.
> `org.create_workspace` inserts the first, in `default_currency`; any other currency's wallet is
> created on first use by `finance.fn_ensure_wallet` (a top-up, `save_spend_policy`, an on-account
> credit). Audit BF10.

> KYB verification for **businesses** is the new `kyb_*` cache here; **enterprises** keep their
> own `org.enterprise_verification_level` (migration 0314). Reconciles with the tiered KYC/KYB
> model (Decisions #6/#7). Predicate: `finance.fn_business_kyb_verified(business_id)`.

### `org.user_emails`

A person's email addresses — the GoTrue sign-in address (filed at signup) plus up to four secondary
ones. Zod SSOT: `packages/types/org/user-emails.ts`.

| Column        | Type        | Notes                                                                                                                                                                         |
| :------------ | :---------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | uuid        | PK.                                                                                                                                                                           |
| `user_id`     | uuid        | FK → `auth.users.id` and → `org.users_public.user_id` (so an account that has not finished onboarding has no addresses here).                                                |
| `email`       | text        | Stored as given by GoTrue for the sign-in row; trimmed and lower-cased by `org.add_user_email` for the rest. Unique per person case-insensitively (`uq_user_emails_user_email`). |
| `is_primary`  | boolean     | The contact address the platform writes to — NOT "can sign in with". At most one per person (`uq_user_emails_one_primary`, partial, not deferrable).                        |
| `verified_at` | timestamptz | `NULL` while unverified. **Load-bearing** — see below.                                                                                                                        |
| `created_at`  | timestamptz | `NOT NULL DEFAULT now()`.                                                                                                                                                     |

**`verified_at` unlocks invitations, so the table is read-only to a client** (2026-10-06). A verified
address admits its holder to the invitations sent to it: the `projects.project_invitations` SELECT
policy, `org.fn_is_invitee` and `projects.invite_by_email` all trust it. Until 2026-10-06 the table
carried own-row INSERT/UPDATE/DELETE policies (the UPDATE without a `WITH CHECK`) under a blanket
`GRANT ALL`, so any signed-in user could file somebody else's address already verified — or stamp
`verified_at` onto a row they had — and read and accept that person's invitations. Now:

- **One SELECT policy** (own rows, or a platform admin) and no write policy
  ([Policies.md](Policies.md#orguser_emails)); `INSERT`/`UPDATE`/`DELETE` are revoked from `anon` and
  `authenticated` (`00002520`).
- **Every writer is a definer:** `public.provision_user_profile` files the sign-in address as primary
  at signup; `public.handle_email_confirmed` mirrors GoTrue's `email_confirmed_at` into it; a secondary
  address is filed UNVERIFIED by `org.add_user_email` and stamped verified only by
  `org.confirm_user_email` redeeming a token mailed to it ([Functions.md](Functions.md#-email-addresses-00001050)).
- **`org.trg_user_emails_guard`** (`BEFORE INSERT OR UPDATE`, trigger `user_emails_guard`, `00001815`)
  refuses a client role's insert that arrives verified or primary and a client update to `verified_at`,
  `email`, `is_primary` or `user_id` — defence in depth should a grant or policy ever come back.
- `idx_user_emails_verified_email` (`lower(email) WHERE verified_at IS NOT NULL`) serves "who holds
  this address verified" — `projects.invite_by_email` and the `email_in_use` check.

### `org.email_verification_tokens`

Single-use proof that a person holds the inbox of one of their `org.user_emails` rows. **Definer-only:**
RLS is on with **no policy** and no client grant (`REVOKE ALL … FROM anon, authenticated`), so no client
role reads or writes a row. **The raw token is never stored.**

| Column        | Type        | Notes                                                                                                                                  |
| :------------ | :---------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | uuid        | PK.                                                                                                                                    |
| `email_id`    | uuid        | FK → `org.user_emails.id` `ON DELETE CASCADE` (removing an address takes its tokens). Indexed (`idx_email_verification_tokens_email`). |
| `user_id`     | uuid        | FK → `auth.users.id` `ON DELETE CASCADE`. The account the token redeems for (the row's owner at issue time).                          |
| `token_hash`  | text        | `UNIQUE`, `CHECK ~ '^[0-9a-f]{64}$'` — the SHA-256 (hex) of the raw token. The lookup key.                                              |
| `expires_at`  | timestamptz | `now() + 24 hours` at issue (`EMAIL_TOKEN_TTL_HOURS`); a reissue sets every earlier outstanding token's to `now()`.                     |
| `consumed_at` | timestamptz | Set when redeemed — for every outstanding token of the address at once. A row is consumed, never deleted.                              |
| `created_at`  | timestamptz | `NOT NULL DEFAULT now()`.                                                                                                              |

`security.issue_email_verification` (service role only) mints 32 random bytes as hex, stores only the
hash and returns the raw value once, for the mailer; `org.confirm_user_email` hashes what the link
carries and looks that up ([security/Functions.md](../security/Functions.md)).

### `org.handle_changes`

Every change of a person's `@handle` (Decision #156). **Read-own, definer-written:** one SELECT policy
(own row or admin), `INSERT`/`UPDATE`/`DELETE` revoked from the client roles; the only writer is
`org.change_username` ([Functions.md](Functions.md#-account-lifecycle-00001060)). The history is both
the change-policy clock and the 90-day **hold** on a released handle (`org.fn_handle_taken`). Zod:
`packages/types/org/account-lifecycle.ts`.

| Column       | Type        | Notes                                                                                                   |
| :----------- | :---------- | :------------------------------------------------------------------------------------------------------ |
| `id`         | uuid        | PK.                                                                                                     |
| `user_id`    | uuid        | FK → `org.users_public.user_id` `ON DELETE CASCADE`.                                                     |
| `old_handle` | text        | The handle given up. Held for its previous owner for 90 days (`idx_handle_changes_old_handle`).         |
| `new_handle` | text        | `handle_changes_distinct_check`: differs from `old_handle` case-insensitively.                          |
| `changed_at` | timestamptz | `NOT NULL DEFAULT now()`. The policy reads a person's latest two (`idx_handle_changes_user_changed`).   |

### `org.deletion_requests`

A scheduled removal (Decision #156): the freelancer profile given up (`freelancer_profile`, erased after
90 days) or the whole account (`account`, after 30). Lifecycle `scheduled → cancelled | completed`
(`PRODUCT_MANAGEMENT.md` §3.5); **nothing is deleted** — a completed row is the record that the erasure
ran. Read-own like `org.handle_changes`; written only by the 00001060 definers.

| Column          | Type        | Notes                                                                                                                                         |
| :-------------- | :---------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | uuid        | PK.                                                                                                                                           |
| `user_id`       | uuid        | FK → `org.users_public.user_id` `ON DELETE CASCADE`.                                                                                           |
| `scope`         | text        | `CHECK IN ('freelancer_profile','account')`. At most one `scheduled` per person per scope (`uq_deletion_requests_one_open`, partial).          |
| `status`        | text        | `scheduled` (default) · `cancelled` · `completed`. `deletion_requests_terminal_check` pins each status to exactly its own timestamp.          |
| `requested_at`  | timestamptz | `NOT NULL DEFAULT now()`.                                                                                                                       |
| `scheduled_for` | timestamptz | When the erasure is due; `> requested_at`. The sweep reads the due ones (`idx_deletion_requests_due`, partial).                                |
| `cancelled_at`  | timestamptz | Set by a cancel (or by becoming a freelancer again inside the window).                                                                         |
| `completed_at`  | timestamptz | Set by the sweep once the erasure ran.                                                                                                         |
| `metadata`      | jsonb       | Object. What scheduling paused (`paused_listings`, `unpublished_services`, `prior_visibility`) so a cancel restores exactly that; a deferred sweep adds `deferred_at` / `deferred_by`. |

### `org.data_export_requests`

A person's request for a copy of their own data (Decision #450). Lifecycle `pending → building →
ready → expired`, or `→ failed` (`PRODUCT_MANAGEMENT.md` §3.5); **nothing is deleted** — an expired
row stays after the job removes its archive. Owner read only (not even an admin reads another
person's request through RLS); written only by the 00001061 definers. In erasure's reach:
`org.fn_erase_account` fails an open request (`account_erased`) and brings a ready archive's expiry
forward to now. Zod: `DataExportRequestRowSchema` (`@projective/types/org`, zero drift held by
`data-export.contract.test.ts`).

| Column             | Type        | Notes                                                                                                                                       |
| :----------------- | :---------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`               | uuid        | PK.                                                                                                                                         |
| `user_id`          | uuid        | FK → `org.users_public.user_id` `ON DELETE CASCADE`. At most one `pending`/`building` per person (`uq_data_export_requests_one_open`, partial). |
| `status`           | text        | `pending` (default) · `building` · `ready` · `expired` · `failed`. `data_export_requests_state_check` pins each status to its own columns.  |
| `requested_at`     | timestamptz | `NOT NULL DEFAULT now()`. The 24-hour limit counts every request that did not fail (`idx_data_export_requests_user_requested`).             |
| `started_at`       | timestamptz | When the job last claimed it; a `building` row older than 30 minutes is claimed again.                                                      |
| `attempts`         | integer     | `NOT NULL DEFAULT 0`, `>= 0`. Each claim counts one; the fourth claim fails the request (`build_failed`).                                  |
| `ready_at`         | timestamptz | Set when the archive is stored.                                                                                                             |
| `expires_at`       | timestamptz | `ready_at + 7 days` (`>= ready_at`); an erasure brings it forward to now. The job sweeps past ones (`idx_data_export_requests_expiry`).      |
| `expired_at`       | timestamptz | Set once the job has removed the archive.                                                                                                   |
| `failed_at`        | timestamptz | Set with `failure_reason`.                                                                                                                  |
| `failure_reason`   | text        | `CHECK IN ('build_failed','too_large','account_erased')`.                                                                                  |
| `storage_path`     | text        | `{user_id}/{id}.zip` in the private `data_exports` bucket; the completion door refuses any other path. A download link is never stored.    |
| `byte_size`        | bigint      | The ZIP's size, `>= 0`.                                                                                                                     |
| `manifest_version` | integer     | The archive format's version (`DATA_EXPORT_MANIFEST_VERSION`).                                                                              |

### `org.legal_document_versions`

The versions of the documents a person accepts: the three sign-up records (Decision #446), and the IP
Transfer Deed and the Escrow Terms a first paid claim and a first funding ask for (Decision #534,
LG3). Reference data seeded in `00005050`, the database's copy of `LEGAL_VERSIONS` in
`@projective/types/legal` (held equal by
`packages/types/legal/manifest.contract.test.ts`; the manifest is held equal to the `/legal` content
modules by `features/legal/core/manifest.test.ts`). Publishing a version adds a row to all three.
Read by anyone (`anon` + `authenticated` `SELECT`); only the seed writes it. Zod:
`LegalDocumentVersionRowSchema` (`packages/types/legal/acceptance.ts`).

| Column           | Type    | Notes                                                                                                                                                       |
| :--------------- | :------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slug`           | text    | PK with `version`. `CHECK IN ('terms','acceptable-use','privacy','ip-transfer-deed','escrow-terms')`; the last two are the commit documents (`org.fn_legal_commit_surface`), which the sign-up recorder and the re-accept gate ignore. |
| `version`        | text    | `MAJOR.MINOR` (`legal_document_versions_version_check`); ordered numerically by `org.fn_legal_version_key`.                                                 |
| `effective_date` | date    | The day it governs from. `org.fn_current_legal_version` picks the newest one in effect (UTC), else the oldest, as `/legal` does.                            |
| `material`       | boolean | `NOT NULL DEFAULT false`. A material sign-up version in effect makes everyone who accepted only an older one due again (`org.fn_needs_reacceptance`); any other relies on the Terms' continued-use clause. A commit document is asked for again at every new version, material or not. |

### `org.legal_acceptances`

Which version of each document a person **accepted** (the Terms, the Acceptable Use Policy, the IP
Transfer Deed, the Escrow Terms) or was **shown** (the Privacy Policy, whose lawful basis is not
consent), where, and for an enterprise owner the enterprise they accepted for (Decisions #446, #534).
Written only inside the door that creates the profile (`handle_new_user`, `complete_onboarding`,
`create_enterprise`) or by `public.accept_current_terms`, through `org.fn_record_legal_acceptance`;
or, for the deed and the Escrow Terms, by `org.fn_require_legal_acceptance` inside a client claim or
funding door; always at versions the database re-checks. **Append-only** (`trg_legal_acceptances_append_only` refuses `UPDATE`/`DELETE` for every
role, `55000`); read-own (`SELECT` owner or admin, no client write grant). No IP address and no user
agent (data minimisation). **Retention:** contract evidence — "consent and terms-acceptance records",
the life of the account plus 6 years (`finance-model.md` §17), so the person FK is `RESTRICT`, never
`CASCADE`; an erasure leaves every row of it whole, the `claim` and `fund` rows included (HOLD in
ERA1's classification, Decision #616; `org/Functions.md` § Account lifecycle). Zod:
`LegalAcceptanceRowSchema`.

| Column          | Type                           | Notes                                                                                                   |
| :-------------- | :----------------------------- | :------------------------------------------------------------------------------------------------------ |
| `id`            | uuid                           | PK.                                                                                                     |
| `user_id`       | uuid                           | FK → `org.users_public.user_id` `ON DELETE RESTRICT`.                                                    |
| `document_slug` | text                           | FK (`document_slug`, `version`) → `org.legal_document_versions` `ON DELETE RESTRICT`.                   |
| `version`       | text                           | The version in effect when it was recorded.                                                             |
| `kind`          | `org.legal_acceptance_kind`    | `accepted` · `shown`; `legal_acceptances_kind_check`: `shown` exactly for `privacy`.                     |
| `surface`       | `org.legal_acceptance_surface` | `join` (email) · `join_oauth` · `join_enterprise` (an enterprise sign-up, or a profile-less owner finishing step 1.6) · `reaccept` · `claim` (the deed, at a first paid claim) · `fund` (the Escrow Terms, at a first funding). |
| `enterprise_id` | uuid                           | FK → `org.enterprises` `ON DELETE RESTRICT`; set exactly when `surface = 'join_enterprise'`.           |
| `accepted_at`   | timestamptz                    | `NOT NULL DEFAULT now()`. Indexed with the person (`idx_legal_acceptances_user_document`).              |

---

## 🧑‍🤝‍🧑 Teams

### `org.teams`

Micro-agencies or collaborative units.

| Column               | Type  | Notes                                                                                                                                       |
| :------------------- | :---- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                 | uuid  | PK.                                                                                                                                         |
| `owner_user_id`      | uuid  | FK → `auth.users.id`. The ONE owner; moves only by `org.transfer_workspace_ownership`, and always holds the owner-preset seat (see below). |
| `name`               | text  | 2–80 characters (`org.create_workspace` / `org.update_workspace`).                                                                          |
| `slug`               | text  | UNIQUE — the team's `@handle`, in the one handle namespace; the console is addressed by it (`/teams/[teamHandle]`).                        |
| `status`             | text  | `CHECK IN ('draft','active','archived')`, default `draft`. Moved only by `org.set_workspace_status`.                                         |
| `visibility`         | text  | `NOT NULL DEFAULT 'invite_only'` — `CHECK IN ('public','unlisted','invite_only')` (`teams_visibility_check`, 2026-10-30; the `business_profiles` vocabulary, Zod `WorkspaceVisibility`); created `invite_only` by `org.create_workspace`, set by `org.update_workspace`. `org.profiles_index` lists an `active` team only when `public` and resolves it by handle when `unlisted`. It decides, with `status`, whether a stranger may open the team's `/@handle`: `org.fn_profile_visible` admits an outsider only while it is `active` and `public`/`unlisted`; a member always, told why by `get_profile_view`'s `workspace.hidden_reason` (Teams P1). Seeded teams are `public`. |
| `subscription_tier`  | text  | The team's plan tier. **Guarded** (`trg_teams_immutable`) — a plan is bought, never PATCHed.                                                |
| `treasury_wallet_id` | uuid  | The team's wallet, set by `org.create_workspace` (and by the seed). Guarded.                                                                |
| `payout_model`       | text  | Internal distribution logic. `NOT NULL DEFAULT 'manager_discretion'`, no CHECK.                                                            |
| `default_payout_settings` | jsonb | Nullable, default `'{}'`.                                                                                                              |
| `avatar_file_id` / `banner_file_id` | uuid | FK → `files.items.id`, `ON DELETE SET NULL`.                                                                                   |
| `headline` · `bio`   | text · jsonb | `headline` nullable (default `''`); `bio NOT NULL DEFAULT '{}'`.                                                                     |
| `available_since`    | timestamptz   | Availability start, `NOT NULL`.                                                                                                      |
| `rating_*` · `*_project_count` · `service_count` · `product_count` | numeric/int | Platform-computed caches.                                                                 |
| `created_at` / `updated_at` | timestamptz | `NOT NULL DEFAULT now()`.                                                                                                            |
| `hire_intake`        | jsonb | NOT NULL `DEFAULT '[]'`. Same shape and CHECK as `org.freelancer_profiles.hire_intake` (`ck_teams_hire_intake_shape`).                     |

Zod row schema: `TeamRowSchema` (`@projective/types/workspace`, `rows.ts`); the role and member
rows below are `TeamRoleRowSchema` / `BusinessRoleRowSchema` and `TeamMemberRowSchema` /
`BusinessMemberRowSchema` in the same file.

> **No `member_limit` column** (removed 2026-09-28). A team's seat cap is the `team_seats`
> entitlement of its plan (`finance.fn_effective_limit`, enforced by `org.fn_assert_seat`); a second
> stored answer (5, against the free plan's 4) is how the two had drifted apart.
>
> **No client write policy** since 2026-09-28 — a team is created, renamed, published/archived and
> handed on only through the workspace RPCs ([Policies.md](Policies.md#orgteams)).

> **`hire_intake`** (Decision #108) is what a client answers when adding this seller to a project
> FROM THE PROFILE — the Project Assignment modal — as opposed to buying one of its listings, whose
> questions live on `marketplace.service_blueprints.intake_fields`. Same `IntakeFieldSchema`, same
> validator (`intakeRefusal`), same cap; the projection is `ProfileView.hireIntake` and the answers
> land on `projects.project_invitations.answers`. A team carries its own because a team is a seller
> too (Decision #61). The seller-side editor is a settings surface that does not exist yet — see
> [`flows/service-creation.md`](../../flows/service-creation.md).

---

## 👥 Workspace membership (teams & businesses)

Migration [`00000011_tables_org.sql`](../../../supabase/migrations/00000011_tables_org.sql), reshaped
2026-09-28 for the Teams & Businesses console (root `CLAUDE.md` §8 Decision #61). Zod SSOT:
`@projective/types/workspace` (`members.ts`, `common.ts`). A team (seller side) and a business
(buyer side) are ONE architecture parameterised by kind (Decision #61), so the two role tables and
the two member tables are **column-for-column twins** — one roles editor and one SQL twin
([Functions.md](Functions.md#-the-workspace-console-00001020)) serve both.

**The permission engine is three layers**: a preset role → a custom role → per-member overrides,
resolved as `role ∪ granted − revoked`, intersected with what the kind renders. The vocabulary of
every layer is the one enum **`org.workspace_capability`** (`00000004`). Its `manage_calendar` value
(Decision #725; owner, admin and lead presets) is who manages the entity's own schedule — its hours
and its private events and reminders ([scheduling Policies](../scheduling/Policies.md)). The two older per-kind enums
`org.team_permission` / `org.business_permission` were **retired** (`00000003`): nothing read them and
they could not express a custom role. Its `manage_billing` value (business only, Decision #230 (d))
is never a role's: the owner holds it and grants it to a named admin as a per-member override
([Functions.md §7b](Functions.md)).

No table in this section has a client write policy ([Policies.md](Policies.md)); every change is a
`SECURITY DEFINER` workspace RPC.

### `org.team_roles` / `org.business_roles`

A role an entity grants its members — layers 1 and 2. The two tables are identical but for the
parent key (`team_id` / `business_id`) and the preset vocabulary: a team offers `owner · admin ·
lead · member`; a business has **no `lead`** (seat-binding is seller-side authority).

| Column          | Type                         | Notes                                                                                                                                                                  |
| :-------------- | :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | uuid                         | PK. `UNIQUE (id, team_id)` / `(id, business_id)` — the target of the composite FKs below, so a role can only be held in, or offered by, its own entity.                |
| `name`          | text                         | `NOT NULL`. (The business table's former `title` column is renamed `name`, matching the team table.) Unique per entity among live roles, case-insensitively (index). |
| `summary`       | text                         | `NOT NULL DEFAULT ''` — the one-line remit every consumer renders.                                                                                                     |
| `preset`        | text                         | `NULL` for a CUSTOM role, else the preset it IS. `CHECK` on the kind's preset vocabulary. At most one row per preset per entity (index).                            |
| `base_preset`   | text                         | `NOT NULL DEFAULT 'member'` — the preset this role RANKS as (what "may this person manage that one" compares). Never `owner` on a custom role.                      |
| `capabilities`  | `org.workspace_capability[]` | A custom role's own list. A PRESET row stores **none** — its bundle is `org.fn_preset_capabilities(preset, kind)`, so a stale row cannot drift from the definition.  |
| `archived_at`   | timestamptz                  | A retired custom role (nothing is hard-deleted). An archived role is refused as the target of any new membership or invitation, and frees its name.                  |
| `created_at` / `updated_at` | timestamptz      |                                                                                                                                                                        |

**Shape CHECK** (`ck_team_role_shape` / `ck_business_role_shape`): a preset row has
`base_preset = preset`, `capabilities = '{}'` and is never archived; a custom row has
`base_preset <> 'owner'` — **a custom role can never rank as owner**; ownership moves only by
transfer. Retired: the `permissions org.*_permission[]` and `is_system boolean` columns (a preset IS
the system role now) and team's `UNIQUE (team_id, name)` (replaced by the partial name index, which
lets an archived role free its name).

Every entity is created with its preset rows by `org.fn_seed_preset_roles`: **Owner** · **Admin** ·
(team only) **Lead** · **Member**, each with a fixed one-line summary — a business's Admin and
Member worded for a business (Decision #249 (m)).

### `org.team_members` / `org.business_members`

One row per person per entity (`UNIQUE (team_id, user_id)` / `(business_id, user_id)`); a former
member is **reactivated**, never inserted twice.

| Column                                          | Type                         | Notes                                                                                                                                                                                                    |
| :---------------------------------------------- | :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                            | uuid                         | PK — the **member id** every console write addresses.                                                                                                                                                    |
| `team_id` / `business_id`                       | uuid                         | FK → the entity.                                                                                                                                                                                         |
| `user_id`                                       | uuid                         | FK → `auth.users.id`.                                                                                                                                                                                    |
| `role_id`                                       | uuid                         | `NOT NULL`. The role row held — a preset or a custom role of THIS entity: composite FK `(role_id, team_id) → team_roles (id, team_id)` (and the business twin), `ON DELETE RESTRICT`.                   |
| `role`                                          | text                         | The PRESET the member ranks as — **derived** from the role row's `base_preset` by `org.fn_member_role_sync` on every write, so every SQL predicate reading `role` agrees with the role held. `CHECK` on the kind's preset vocabulary. |
| `status`                                        | text                         | `CHECK IN ('active','left')`. A departure is a status, never a `DELETE`; an invitation is a row in `org.org_invitations`, **not** a member state (the former `invited` state is gone). |
| `left_at`                                       | timestamptz                  | `ck_*_member_left`: set exactly when `status = 'left'`.                                                                                                                                                  |
| `invited_by`                                    | uuid                         | FK → `auth.users.id` (`ON DELETE SET NULL` on the business table). Written by the acceptance RPC.                                                                                                       |
| `granted_capabilities` / `revoked_capabilities` | `org.workspace_capability[]` | Layer 3 — per-member overrides, stored SEPARATELY so the roster can show provenance ("+ granted" / "− revoked") and a later role edit keeps flowing to members who never overrode anything.            |
| `title`                                         | text                         | Job title on the roster card / org chart (≤ 80 through the RPC). Per membership, not per user.                                                                                                          |
| `reports_to`                                    | uuid                         | The org-chart edge — FK → the same table's `id`, `ON DELETE SET NULL`. A FK cannot forbid a cycle; `org.update_workspace_member` walks the chain and refuses one.                                     |
| `joined_at` / `created_at`                      | timestamptz                  |                                                                                                                                                                                                          |

Retired: `org.team_members.default_split_share` — a member's payout share lives ONLY in
`finance.contribution_agreements.percent_bp`, the one place the money functions read it.

**Cross-row invariants** (indexes, `00004001`, because a row-level CHECK cannot span rows):
`uq_team_members_one_owner` / `uq_business_members_one_owner` — exactly one ACTIVE owner-preset seat
per entity (not deferrable, which is why the transfer RPC demotes the outgoing owner before seating
the successor); plus `org.fn_member_role_sync` refuses an owner-preset seat for anyone but the
entity's `owner_user_id`, refuses the owner holding any other role, and refuses the owner leaving.

### `org.org_invitations`

A workspace invitation — **named people only**. It addresses one person (`target_user_id`, with
`target_handle` kept so the queue can still render who was invited after an account is gone) or one
address (`target_email`); the table's own `org_invitations_target_identity_check` forbids an
addressee-less row. The 2026-09-28 cut of share links and join requests is **reversed by Decision
#318** on a stage link's terms — but not here: a link holder ASKS, through
[`org.org_invite_links`](#orgorg_invite_links) and [`org.org_join_requests`](#orgorg_join_requests).

| Column                                  | Type        | Notes                                                                                                                                                                                               |
| :-------------------------------------- | :---------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inviter_user_id`                       | uuid        | FK → `auth.users.id`.                                                                                                                                                                               |
| `target_email` / `target_handle` / `target_user_id` | text / text / uuid | The addressee (see above).                                                                                                                                                     |
| `team_id` / `business_id`               | uuid        | Exactly one (`check_invitation_target`).                                                                                                                                                            |
| `team_role_id` / `business_role_id`     | uuid        | The role OFFERED, as a real FK into the inviting entity's own role table (`(team_role_id, team_id) → team_roles (id, team_id)`, `ON DELETE RESTRICT`, and the business twin). `ck_org_invitation_role`: the role column of the entity's kind is set, the other is `NULL`. Replaces the loosely-coupled `role_id`, which could point at another entity's role. |
| `token`                                 | text        | `UNIQUE` — the accept capability; re-minted on resend.                                                                                                                                              |
| `note`                                  | text        | Optional sender message (≤ 400 through the RPC).                                                                                                                                                    |
| `status`                                | text        | `CHECK IN ('pending','accepted','declined','revoked')` (`ck_org_invitation_status`). **Expiry is derived from `expires_at`, never a status**, so a lapsed row stays resendable.                     |
| `expires_at`                            | timestamptz | `now() + 14 days` on create and on every resend. `NULL` = does not expire.                                                                                                                         |
| `responded_at`                          | timestamptz | When the invitee accepted or declined.                                                                                                                                                              |
| `revoked_at` / `revoked_by`             | timestamptz / uuid | When, and by whom (FK → `auth.users.id`, `ON DELETE SET NULL`), the inviting side withdrew it.                                                                                               |

`ck_org_invitation_lifecycle` pins the timestamps to the status: `pending` → neither stamp;
`accepted` / `declined` → `responded_at` only; `revoked` → `revoked_at` only. Indexes (`00004001`):
`uq_org_invitations_pending_user` / `uq_org_invitations_pending_email` — at most ONE pending
invitation per entity per person or per address (a double-press cannot stack offers; the RPC maps the
violation to "they already have a pending invitation"); the invitee inbox
(`idx_org_invitations_target_user`) and the two per-kind queue indexes. The former non-unique
`idx_org_invitations_token` is dropped as redundant with the `UNIQUE` on `token`.

RLS is on with **no client policy** — the token IS the accept capability, so every read and write is
a definer ([Policies.md](Policies.md#orgorg_invitations)).

### `org.org_invite_links`

A team's or business's **ask-to-join link** (Decision #318). Holding it lets a signed-in person ASK
to join at the role it names — `org.redeem_workspace_invite_link` files an
[`org.org_join_requests`](#orgorg_join_requests) row — and nothing more: no seat, capability or money
moves until an `invite_members` holder approves. Lifecycle `active → revoked` (**terminal**); a reset
revokes the active row and mints a new one in one transaction. Nothing is deleted.

| Column                              | Type               | Notes                                                                                                                                         |
| :---------------------------------- | :----------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                | uuid               | PK.                                                                                                                                           |
| `team_id` / `business_id`           | uuid               | Exactly one (`ck_org_invite_links_entity`). FK `ON DELETE CASCADE`.                                                                           |
| `team_role_id` / `business_role_id` | uuid               | The role a request through the link asks for — composite FKs into the entity's own role table (`ON DELETE RESTRICT`), `ck_org_invite_links_role` as on invitations. Never the owner's (the door refuses it). |
| `token`                             | text `UNIQUE`      | NOT NULL. **The capability to ask.** `w-` + 18 random bytes as unpadded base64url (`ck_org_invite_links_token`: `^w-[A-Za-z0-9_-]{24}$`); the prefix keeps it apart from a stage link's bare 24 characters on the shared `/invite/:token` route. |
| `status`                            | text               | `CHECK IN ('active','revoked')` (`ck_org_invite_links_status`).                                                                               |
| `created_by`                        | uuid               | NOT NULL, FK → `auth.users.id`. Shown on the landing page as "shared by".                                                                     |
| `created_at`                        | timestamptz        |                                                                                                                                               |
| `revoked_at` / `revoked_by`         | timestamptz / uuid | Set iff `revoked` (`ck_org_invite_links_revoked`).                                                                                            |

Indexes (`00004001`): `uq_org_invite_links_active` — ONE active link per entity
(`COALESCE(team_id, business_id) WHERE status = 'active'`; a concurrent first mint that loses it
re-reads the winner). RLS on, **no client policy** — every read and write is a definer
([Policies.md](Policies.md#orgorg_invite_links--orgorg_join_requests)).

### `org.org_join_requests`

A request to join a team or business, filed through its invite link (Decision #318). Lifecycle
`pending → accepted` (an `invite_members` holder seated them, `org.respond_to_join_request`) /
`declined` (they turned it down) / `withdrawn` (the requester took it back, `org.withdraw_join_request`)
— all three **terminal**. A pending request holds **no seat and no manager seat**: asking is free, and
the approval checks both caps (`fn_admit_workspace_member` with one seat added).

| Column                              | Type               | Notes                                                                                                                      |
| :---------------------------------- | :----------------- | :------------------------------------------------------------------------------------------------------------------------- |
| `id`                                | uuid               | PK.                                                                                                                        |
| `team_id` / `business_id`           | uuid               | Exactly one (`ck_org_join_requests_entity`).                                                                               |
| `requester_user_id`                 | uuid               | NOT NULL, FK → `auth.users.id`. A minor is refused by `trg_workspace_member_adult` (`00001810`), as on members and invitations. |
| `invite_link_id`                    | uuid               | FK → `org.org_invite_links.id` (`ON DELETE SET NULL`). Provenance only — a revoked link leaves its requests standing.      |
| `team_role_id` / `business_role_id` | uuid               | The role the link offered when they asked — the approval's default, never a promise; on approval it records the role seated. Composite FKs as above. |
| `message`                           | text               | Optional note to the admins, ≤ 400 (`ck_org_join_requests_message`).                                                       |
| `status`                            | text               | `CHECK IN ('pending','accepted','declined','withdrawn')`.                                                                  |
| `responded_at` / `responded_by`     | timestamptz / uuid | `ck_org_join_requests_lifecycle`: `pending` ⇔ `responded_at IS NULL`. `responded_by` is the answerer (the requester for a withdrawal). |
| `created_at`                        | timestamptz        |                                                                                                                            |

Indexes (`00004001`): `uq_org_join_requests_pending` — one pending request per person per entity;
`idx_org_join_requests_entity` (the queue, oldest first), `idx_org_join_requests_requester`,
`idx_org_join_requests_link`. RLS on, **no client policy**.

---

## 🛠 Skills & Assets

### `org.skills`

The canonical taxonomy of platform skills.

```sql
CREATE TABLE org.skills (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    slug text NOT NULL UNIQUE,
    label text NOT NULL,
    CONSTRAINT skills_pkey PRIMARY KEY (id)
);
```

### `org.attachments` — never existed (corrected 2026-10-21, Decision #313)

> No migration creates `org.attachments`. File metadata lives in
> [`files.items`](../files/Tables.md#filesitems), the platform's asset registry, and the engagement
> link tables are `projects.project_attachments`, `comms.message_attachments`,
> `comms.channel_files` and `projects.submission_files`. The description and columns below are the
> original stale entry and match no table.

Centralized metadata for files associated with profiles or portfolios.

| Column             | Type | Notes                                        |
| :----------------- | :--- | :------------------------------------------- |
| `owner_profile_id` | uuid | Link to creator profile.                     |
| `bucket`           | text | Target storage bucket (e.g., `attachments`). |
| `status`           | text | `draft`, `uploaded`, `quarantined`, `clean`. |

---

## 🔗 Portfolios & Links

### `org.portfolios`

Freelancer work samples — the profile's "Selected work" grid (Decision #688: a piece is one to five
`org.portfolio_media` items).

| Column                   | Type    | Notes                                                                                                                               |
| :----------------------- | :------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | uuid    | PK.                                                                                                                                 |
| `user_id`                | uuid    | FK → `org.freelancer_profiles.user_id`, `ON DELETE CASCADE`.                                                                        |
| `title` / `description`  | text    | `NOT NULL`.                                                                                                                         |
| `cover_file_id`          | uuid    | FK → `files.items.id`, `ON DELETE SET NULL`. The OPTIONAL still that overrides the piece's tile (item 1 otherwise), read with its WebP tiers. A piece written before items existed has only this, and the read draws it as the piece's one item. |
| `cover_url`              | text    | Predates the asset layer; kept for older rows. A piece with neither picture is left out of the read, never drawn as an empty tile. |
| `client_name` / `category` | text  | The two captions a tile carries besides its title; both optional (undisclosed work names no client).                              |
| `attachment_id`          | uuid    | Legacy proof-of-work link.                                                                                                          |
| `is_public`              | boolean | `NOT NULL DEFAULT true`.                                                                                                            |
| `sort_order`             | integer | `NOT NULL DEFAULT 0`. Index `idx_portfolios_user (user_id, sort_order)`. A new piece is stored first (one below the lowest live order). |
| `archived_at`            | timestamptz | Nullable. When the owner took the piece off their profile (Decision #439). Nothing is hard-deleted: an archived piece leaves every read and its cover rendition is retired. |

RLS is on with **no policy** — every read is `org.get_profile_portfolio` (definer), and every write
is `org.save_portfolio_piece` · `org.archive_portfolio_piece` (definers).

### `org.portfolio_media`

The media a portfolio piece is made of (Decision #688): one to five items in order, each a public
rendition the pipeline cut for it — a screened WebP still, a remuxed and screened video, or a glTF
binary whose embedded textures were each screened as pictures (`model-rendition.ts`). Item 1 is the
piece's tile unless `org.portfolios.cover_file_id` overrides it with a still.

| Column         | Type        | Notes                                                                                                   |
| :------------- | :---------- | :------------------------------------------------------------------------------------------------------ |
| `id`           | uuid        | PK.                                                                                                     |
| `portfolio_id` | uuid        | FK → `org.portfolios.id`, `ON DELETE CASCADE`.                                                          |
| `position`     | smallint    | `CHECK (position BETWEEN 1 AND 5)`; `UNIQUE (portfolio_id, position)`, which also serves the ordered read. |
| `kind`         | text        | `CHECK (kind IN ('image', 'video', 'model'))` — what the server stored it as, never the client's claim. |
| `file_id`      | uuid        | FK → `files.items.id`, `ON DELETE SET NULL`. Index `idx_portfolio_media_file` (the in-use check).       |
| `caption`      | text        | Optional line under the item in the inspector; `CHECK (char_length BETWEEN 1 AND 200)` when present.     |
| `created_at`   | timestamptz | `NOT NULL DEFAULT now()`.                                                                               |

RLS is on with **no policy** and no client grant, like `org.portfolios`: read through
`org.get_profile_portfolio`, written only by `org.save_portfolio_piece`. An item dropped from a piece
has its rendition retired (soft-deleted) and its row removed — the rule an emptied showcase slot
follows; an archived piece keeps its item rows and retires their renditions. The person's data export
(`org.fn_export_person`) carries each piece's items (`position`, `kind`, `caption`).

---

## 🪪 Profile presentation (`/[handle]`)

The owner vocabulary on the two presentation tables is polymorphic — `'user' · 'team' · 'business' ·
'enterprise'`, the `org.profile_follows` one — because an individual is ONE owner however their
profile renders. A polymorphic target cannot carry a foreign key, so **every write goes through a
definer RPC** (`org.save_showcase` / `org.save_profile`) that checks the owner exists and that the
caller manages it; none of the three tables below has a client write policy. Reads follow the
profile: a row is visible exactly when `org.fn_profile_visible(owner)` is true.

### `org.profile_showcase_items`

One row per filled showcase slot. Six slots; **slot 1 is the primary still** — the thumbnail every
explore card, search result and public listing of this profile leads with (projected as
`org.profiles_index.showcase_bucket` / `showcase_path`, below) — so it must be an image (a card
cannot lead with a video). That rule needs the file's MIME type, which a `CHECK` cannot read, so
`org.save_showcase` enforces it.

| Column                    | Type        | Notes                                                                                                   |
| :------------------------ | :---------- | :------------------------------------------------------------------------------------------------------ |
| `id`                      | uuid        | PK.                                                                                                     |
| `owner_type` / `owner_id` | text / uuid | The polymorphic owner; `CHECK` on the four owner kinds.                                                 |
| `position`                | smallint    | `CHECK (position BETWEEN 1 AND 6)`; `UNIQUE (owner_type, owner_id, position)`.                          |
| `file_id`                 | uuid        | FK → `files.items.id`, `ON DELETE CASCADE` — a **showcase rendition**, never the library original.     |
| `alt`                     | text        | `NOT NULL DEFAULT ''`, ≤ 200 chars; an empty string reads back as "{name} — work", never `alt=""`.       |
| `created_by`              | uuid        | FK → `auth.users.id` — who placed it (a team lead, say, rather than the team's owner).                  |
| `created_at` / `updated_at` | timestamptz |                                                                                                       |

Zod mirrors (`@projective/types/profile`): the read is `ProfileShowcaseItemSchema` (`profile.ts`),
the write is `ShowcaseSlotSchema` / `SaveShowcaseSchema` (`edit.ts`).

### `org.profile_settings`

The owner's presentation switches. One row per profile, created on first save; an **absent row
reads as the column defaults**, so a profile nobody has configured behaves exactly like one whose
owner accepted every default. Each column is read by exactly one surface — a switch with no reader is
not allowed here (root `CLAUDE.md` §3 gate 11).

| Column                    | Type        | Default | Read by                                                                              |
| :------------------------ | :---------- | :------ | :----------------------------------------------------------------------------------- |
| `owner_type` / `owner_id` | text / uuid | —       | PK `(owner_type, owner_id)`.                                                         |
| `allow_avatar_expand`     | boolean     | `false` | The hero: visitors may open the profile photo full size. Off by default — a larger copy of someone's face is theirs to offer. |
| `show_location`           | boolean     | `true`  | The context bar's "City, Country" line.                                              |
| `show_local_time`         | boolean     | `true`  | The live local clock beside the availability badge.                                  |

Zod mirror: `ProfileSettingsSchema` (`@projective/types/profile`).

### `org.experience_entries`

A role on an individual's Experience section, in the order the owner arranged it. Written only by
`org.save_profile` (the whole list at once); read through `org.get_profile_experience`.

| Column                    | Type        | Notes                                                                                                   |
| :------------------------ | :---------- | :------------------------------------------------------------------------------------------------------ |
| `id`                      | uuid        | PK.                                                                                                     |
| `user_id`                 | uuid        | FK → `org.users_public.user_id`, `ON DELETE CASCADE`.                                                   |
| `org_name` / `role`       | text        | `NOT NULL`. The employer as written — the one source of the name a visitor reads.                       |
| `organization_id` / `business_id` | uuid | What `org_name` matched (Decision #694): FK → `org.directory_organizations.id` OR `org.business_profiles.id`, both `ON DELETE SET NULL`; `experience_entries_one_match_check` allows at most one. Kept by the save only while `org_name` equals the match's name; lends a logo, never verifies the role. |
| `start_year` / `end_year` | text        | Four-digit years as text; `end_year` NULL = no end ("Present").                                         |
| `start_month` / `end_month` | smallint  | Optional, 1–12 — "Mar 2019 – Present". NULL = the year alone (every seeded row, and any owner who states only the year). A role carries a month because a tenure is read by it; since Decision #695 education and certifications carry the same optional months (below). |
| `is_current`              | boolean     | `NOT NULL DEFAULT false`; renders "Present".                                                            |
| `summary`                 | text        | `NOT NULL DEFAULT ''`.                                                                                  |
| `logo_file_id`            | uuid        | FK → `files.items.id`, `ON DELETE SET NULL`.                                                            |
| `sort_order`              | integer     | Index `idx_experience_entries_user (user_id, sort_order)`.                                              |

CHECKs: `experience_entries_current_check` (`NOT is_current OR end_year IS NULL`) ·
`experience_entries_start_month_check` / `experience_entries_end_month_check` (each month NULL or
`BETWEEN 1 AND 12`) · `experience_entries_end_month_year_check` (`end_month IS NULL OR end_year IS
NOT NULL` — so a current role, which has no end year, has no end month either). The end-before-start
order is the save door's check, not a CHECK. Zod mirrors: `ExperienceEntrySchema` (`tabs.ts`, the
read: `startMonth` / `endMonth`) and `ExperienceEditSchema` (`edit.ts`, the write).

### `org.certifications`

A professional certification on an individual's Experience section.

| Column                        | Type        | Notes                                                                                     |
| :---------------------------- | :---------- | :---------------------------------------------------------------------------------------- |
| `id`                          | uuid        | PK.                                                                                       |
| `user_id`                     | uuid        | FK → `org.users_public.user_id`, `ON DELETE CASCADE`.                                     |
| `name` / `issuer`             | text        | `NOT NULL`.                                                                               |
| `issued_year` / `expires_year`| text        | Years as text, like education/experience — a date column would invent a month and a day. |
| `issued_month` / `expires_month` | smallint | Optional, 1–12 (Decision #695) — "Mar 2022 – Mar 2025". NULL = the year alone. CHECKs `certifications_issued_month_check` / `certifications_expires_month_check` (NULL or `BETWEEN 1 AND 12`) · `certifications_expires_month_year_check` (`expires_month IS NULL OR expires_year IS NOT NULL`). Expiry before issue is the save door's check. |
| `issuer_id` / `catalog_id`    | uuid        | What `issuer` and `name` matched (Decision #694): FK → `org.directory_cert_issuers.id` / `org.certification_catalog.id`, `ON DELETE SET NULL`. Each kept only while its text is the match's name (the certification only under the matched issuer). A match is a logo — it is NOT `verified`. |
| `credential_url`              | text        | `CHECK` https-only: it renders as a link on a public profile.                             |
| `credential_id`               | text        | The issuer's ID for the certificate; `CHECK` 1–120 characters. Public, beside the issuer. |
| `proof_file_id`               | uuid        | FK → `files.items.id`, `ON DELETE SET NULL`. The owner's own copy of the certificate in their PRIVATE library (Decision #694 (D)); read back to the owner alone, never to a visitor. A new one must be the owner's `uploaded`, unarchived file. |
| `verified` / `verified_at`    | boolean / timestamptz | A **platform** claim; `CHECK (NOT verified OR verified_at IS NOT NULL)`.        |
| `logo_file_id`                | uuid        | FK → `files.items.id`, `ON DELETE SET NULL`.                                              |
| `sort_order`                  | integer     | Index `idx_certifications_user (user_id, sort_order)`.                                    |

`verified` is the only reason the row may carry the trust crest, and it is never client-writable:
`org.save_profile` preserves it on an unchanged row and **clears it the moment the name or issuer is
edited**, because a verification describes the credential that was checked, not whatever the row
says now. Zod mirrors: `CertificationEntrySchema` (`tabs.ts`, the read) and `CertificationEditSchema`
(`edit.ts`, the write).

`org.education_entries` gains the same kind of match: `university_id` → `org.directory_universities.id`
(`ON DELETE SET NULL`), kept only while `school` equals the university's name
(`EducationEditSchema.universityId`). It also carries a role's optional months (Decision #695):
`start_month` / `end_month smallint`, NULL = the year alone ("Sep 2018 – Jun 2021"), with
`education_entries_start_month_check` / `education_entries_end_month_check` (NULL or `BETWEEN 1 AND
12`) and `education_entries_end_month_year_check` (`end_month IS NULL OR end_year IS NOT NULL`); the
end-before-start order is the save door's check. Zod mirrors: `EducationEntrySchema` (`tabs.ts`,
`startMonth` / `endMonth`) and `EducationEditSchema` (`edit.ts`).

### Profile directories (Decision #694)

The institutions an Experience row can **match** — a school, an employer, a certificate's issuer and
the certifications it awards — plus the words the Add dialogs suggest. A match is a logo and a known
name, **never a verification**: picking "Google" proves nothing about having worked there, so no
match sets a verified flag (`org.certifications.verified` stays the platform's own check) and no
table here is called "verified". Public reference data: `anon` and `authenticated` hold `SELECT`
only (one `FOR SELECT USING (true)` policy each, [Policies.md](Policies.md)), and only the seed and
`service_role` write — a directory any signed-in user could add to would let anyone mint a "known"
institution, so an owner's own school or employer stays text on their row. Searched through the
`org.lookup_*` functions ([Functions.md](Functions.md#profile-directory-lookups-00001041-decision-694)).

**Logos** (`logo_path` · `logo_checked_at` on the first three tables): the institution's icon,
fetched once by the server from its own site and re-hosted in `public_assets`; `NULL` path with a
`logo_checked_at` = tried, none usable; both `NULL` = never tried.

| Table                          | Columns                                                                                                                                                       | Keys and source                                                                                                                                                                                                                         |
| :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `org.directory_universities`   | `id` · `name` · `country` · `alpha_two_code` · `state_province` · `domains text[]` (lowercase, the first is the primary one and the logo's key; `CHECK` ≥ 1) · `web_page` · logo columns | `UNIQUE (name, alpha_two_code)` — not a domain: the source lists several domains for some institutions and lets campuses share one. Hipo's `university-domains-list` (MIT), 10,259 institutions, seeded whole in `00005081` by `scripts/directory-universities.ts`, which merges same-name-same-country rows and carries the licence. |
| `org.directory_organizations`  | `id` · `name` · `domain` · `web_page` · `industry` · logo columns                                                                                             | `UNIQUE (name)`, `UNIQUE (domain)`. 59 curated employers (`00005080`). A Projective business is matched from `org.business_profiles` itself, never copied in.                                                                          |
| `org.directory_cert_issuers`   | `id` · `name` · `domain` (`NOT NULL`) · `web_page` · `category` · logo columns                                                                                 | `UNIQUE (name)`, `UNIQUE (domain)`; `category` ∈ `platform` · `cloud_dev` · `design` · `course_provider` · `university` (groups suggestions; not a rating). 18 issuers.                                                                     |
| `org.certification_catalog`    | `id` · `issuer_id` (FK, `ON DELETE CASCADE`) · `name`                                                                                                          | `UNIQUE (issuer_id, name)`. 108 certifications, as each issuer names them. Figma awards none, so it is an issuer with an empty catalogue.                                                                                                 |
| `org.directory_terms`          | `id` · `kind` · `label` · `aliases text[]` ("Bachelor of Science" finds "BSc") · `sort_rank smallint` (lower is offered first among equal matches)              | `UNIQUE (kind, label)`; `kind` ∈ `qualification` · `field_of_study` · `role_title`. 133 terms. Suggestions only — the row stores text, so a word outside the list is as valid as one in it.                                                |

Indexes (`00004001`): a trigram GIN on `lower(name)` for the four named tables, a GIN on
`directory_universities.domains`, and `(kind, sort_rank, label)` on the terms. Zod mirrors:
`DirectoryKind`, `DirectoryLookupQuerySchema`, `DirectoryOptionSchema`,
`DirectoryLookupResultSchema` (`@projective/types/profile`, `directory.ts`) — the lookup's answer,
not the rows.

### `org.profile_links`

Social and portfolio links for both profile types. A link must be an `https` URL (`mailto:`, `tel:`,
`sms:` refused) and is refused when its host is a payment, messaging or booking service or another
freelance marketplace; any other host, a portfolio site, is allowed (Decision #622 (A), which rules
#147 flag (a)); a social profile (LinkedIn, Instagram, Facebook, X, TikTok, Snapchat, Threads)
passes and its DM addresses (`ig.me`, `fb.me`, `m.me`, `messenger.com`) do not (Decision #634).
Enforced by `trg_profile_links_public_link` (`00001895`; T&S P2a). No door writes these rows yet.

```sql
CREATE TABLE org.profile_links (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    profile_type text NOT NULL, -- 'freelancer' or 'business'
    profile_id uuid NOT NULL,
    kind text NOT NULL, -- 'github', 'linkedin', etc.
    url text NOT NULL,
    is_public boolean NOT NULL DEFAULT true,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT profile_links_pkey PRIMARY KEY (id)
);
```

---

## ⭐ Saved — bookmarks and collections (Decision #180)

The bookmark half of the one saved system (`SavedBackendService`, `/api/saved`). A save lives in the
store its kind already had: listings, people and project channels are bookmark rows here; a project
is its star (`projects.user_preferences.is_starred`), a conversation its participant star
(`comms.dm_participants.is_starred`), a message a `comms.message_favorites` row, a file its owner's
`files.items.starred`. Zod SSOT: `packages/types/org/saved.ts` (`SavedEntityType`, `SavedToggle`,
`SavedItem`, `SavedCollection`).

### `org.user_bookmark_collections`

A user's named collection. A bookmark sits in at most one; deleting a collection unfiles its
bookmarks (the FK sets them `NULL`), never deletes them.

| Column       | Type        | Notes                                                                         |
| :----------- | :---------- | :---------------------------------------------------------------------------- |
| `id`         | uuid        | PK.                                                                           |
| `user_id`    | uuid        | FK → `org.users_public.user_id` (CASCADE).                                    |
| `name`       | text        | 1–60 characters after trimming. `UNIQUE (user_id, name)` — a 409 on a repeat. |
| `created_at` | timestamptz | `NOT NULL DEFAULT now()` — collections list oldest first.                      |

`UNIQUE (id, user_id)` exists only as the target of `user_bookmarks`' composite FK.

### `org.user_bookmarks`

| Column          | Type                       | Notes                                                                                                                                                                                                     |
| :-------------- | :------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | uuid                       | PK.                                                                                                                                                                                                       |
| `user_id`       | uuid                       | FK → `org.users_public.user_id` (CASCADE).                                                                                                                                                                |
| `entity_type`   | `org.bookmark_entity_type` | What it points at — see the enum below.                                                                                                                                                                   |
| `entity_id`     | uuid                       | Polymorphic by `entity_type`, so no FK. `UNIQUE (user_id, entity_type, entity_id)` — saving twice is idempotent.                                                                                         |
| `collection_id` | uuid                       | Nullable (`NULL` = unfiled). FK `(collection_id, user_id)` → `user_bookmark_collections (id, user_id)` `ON DELETE SET NULL (collection_id)`: a bookmark can only sit in its owner's own collection. |
| `created_at`    | timestamptz                | Default `now()` — the saved-at instant `/saved` sorts by.                                                                                                                                                 |

```sql
CREATE TYPE org.bookmark_entity_type AS ENUM (
    'service_blueprint', 'product', 'article', 'user', 'team', 'business', 'enterprise', 'project_channel'
);
```

People use the follow graph's vocabulary — `'user'`, never `'freelancer'`/`'client'` — so one person
is one saveable target (Decision #180 replaced `'freelancer'`). `'project'` was removed: a project's
save is its star. `'project_channel'` is the channel star (Decision #181). Indexes:
`idx_user_bookmarks_lookup (user_id, entity_type)` and `idx_user_bookmarks_collection (collection_id)`,
partial on non-null.

---

## ⚙️ Preferences

### `org.user_preferences`

Per-user preferences (one row per user, seeded by the `org.seed_user_preferences` trigger — Decision
#47 — which starts it from the supported sign-up hints, Decision #207, else the column DEFAULTs). Zod SSOT in
`packages/types/org/preferences.ts`. The email/push notification toggles are NOT here — their one
source is `comms.notification_prefs` (Decision #204).

| Column                       | Type                   | Notes                                                                                                                                                                                                                                                                                                          |
| :--------------------------- | :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`                    | uuid                   | PK, FK → `auth.users.id` (CASCADE).                                                                                                                                                                                                                                                                            |
| `theme`                      | text                   | `system` (default) / `light` / `dark` — `CHECK` (`user_preferences_theme_check`, 2026-10-06; nullable). `system` follows `prefers-color-scheme` live.                                                                                                                                                         |
| `locale`                     | text                   | BCP-47 locale (language + region), default `en-GB`; sign-up seeds the browser's locale when `org.supported_locales` lists it (Decision #207). **This is the language source.**                                                                                                                                                                                                                           |
| `preferred_display_currency` | char(3)                | **Additive (`20260723090000`).** Presentational display-conversion target (ISO-4217), `DEFAULT 'GBP'`, `CHECK ~ '^[A-Z]{3}$'`; `NULL` = follow origin (an explicitly cleared preference, distinct from the default). Sign-up seeds the browser region's currency when it is offered (Decision #207). Never affects stored/settled amounts. Stamped into the JWT by `custom_access_token_hook`. |
| `layout_direction`           | `org.layout_direction` | **Additive.** `auto` (default) / `ltr` / `rtl`. Chosen INDEPENDENT of language; `auto` → the locale's natural direction, resolved from its script (`localeDirection`, Decision #156: `ar` · `he` · `fa` · `ur` … and any `-Arab` · `-Hebr` subtag lay out right to left). See `DESIGN_SYSTEM.md` §A.6.                                                                                       |
| `ui_settings`                | jsonb                  | `NOT NULL DEFAULT '{}'`. Client UI preferences, keys as stored (`UiSettingsSchema`, `@projective/types/org`; Decision #371): `show_tooltip_shortcuts` boolean (absent = `false`) and `disabled_shortcuts` — an array of `ToggleableShortcutId` (absent = `[]`; a protected shortcut can never appear); and, Decision #388, `calendar_inspect_mode` (`panel` or `popover`, absent = `panel`) and `calendar_reminders`, a person's default alerts (`EntryRemindersSchema`; absent = 10 minutes in-app, `[]` = none), which `scheduling.fn_event_alerts` reads; and, Decision #804, `reduce_transparency` boolean (absent = `false`): the header, bottom bar and sheets drawn solid. Written only through `PATCH /api/user/preferences`, merged key by key; read through `resolveUiSettings`, which drops an id the enum no longer knows. |
| `contrast`                   | text                   | **2026-10-06.** `NOT NULL DEFAULT 'standard'`, `CHECK IN ('standard','high')`. `high` forces the AAA overlay.                                                                                                                                                                                                 |
| `font`                       | text                   | **2026-10-06.** `NOT NULL DEFAULT 'sans'`, `CHECK IN ('sans','dyslexic')`. `dyslexic` remaps every family to OpenDyslexic (`DESIGN_SYSTEM.md` §A.5).                                                                                                                                                         |
| `cvd`                        | text                   | **2026-10-06.** `NOT NULL DEFAULT 'none'`, `CHECK IN ('none','protan','deutan','tritan')`. The colour-vision shift; mirrors `@projective/ui/system` `CvdMode`.                                                                                                                                                 |
| `motion`                     | text                   | **2026-10-06.** `NOT NULL DEFAULT 'standard'`, `CHECK IN ('standard','reduced')`. `reduced` forces reduced motion on every device.                                                                                                                                                                            |
| `date_format`                | text                   | **Decision #156.** Nullable, `CHECK IN ('dmy','mdy','ymd')` (`user_preferences_date_format_check`). `NULL` follows the locale's own numeric date order; a value is an explicit override that survives a language change. Stamped into the JWT (`active_context.dateFormat`) by `custom_access_token_hook`.             |
| `personalised_promotions`    | boolean                | **Decision #770.** `NOT NULL DEFAULT true`. Whether the person's own activity may choose the promoted listings on their Explore home. Read by `marketplace.promotion_viewer_state`; saved from Settings → Privacy through `PATCH /api/user/promotions`. It matters only while `promo_personal_enabled` is on. |
| `country`                    | char(2)                | **FINANCE DB9 (ruling M5 (b)).** Nullable, `CHECK ~ '^[A-Z]{2}$'`. The country the person confirmed at sign-up (ISO 3166-1 alpha-2; the browser only pre-fills it), written by `org.fn_seed_user_preferences` from the sign-up metadata. Every team, business and listing they create is priced in `org.fn_currency_for_country(country)`; `NULL` maps to the platform base. Changing it re-prices nothing that exists. Stamped into the JWT (`active_context.country`, read as `UserContext.homeCurrency`). |

> **The appearance overlays (`theme` · `contrast` · `font` · `cvd` · `motion`, 2026-10-06).**
> `standard` / `sans` / `none` mean **no overlay**, not "force the default": the reader's OS media
> queries (`prefers-contrast`, `prefers-reduced-motion`, and `prefers-color-scheme` under
> `theme = 'system'`) still apply. This row is the durable cross-device copy; the `pj.a11y` cookie is
> its per-device mirror, and that cookie is what server rendering reads so the overlays paint in the
> first byte. Zod: `AppearancePreferencesSchema` / `DEFAULT_APPEARANCE`.

> **Reconciliation (flagged, root `CLAUDE.md` §8):** `locale` already carries the BCP-47 locale, so
> **no** separate `preferred_locale`/`language` column was added (avoids duplication);
> `layout_direction` is deliberately independent of it. RLS (migration 0213: view/update/insert own)
> is table-level and already covers the new columns. The seed trigger picks up the new DEFAULTs
> automatically — no trigger change was required.

---

### `org.user_presence`

A person's status (Decision #701, amending #676 (A); Decision #718): one of five, a separate switch
for whether it follows the calendar and working hours, a note, a time a hand-set status lapses, and
whether other people see it. One row per user, written only through `org.set_my_presence`
([Functions.md](Functions.md#a-persons-status-00001042-decision-701)); a person with no row reads as
synced and shown (Available when the calendar and hours say nothing). Zod SSOT in `packages/types/org/presence.ts`.

| Column                     | Type        | Notes                                                                                                                                  |
| :------------------------- | :---------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`                  | uuid        | PK, FK → `auth.users.id` (CASCADE).                                                                                                    |
| `availability_status`      | text        | `NOT NULL DEFAULT 'available'`, `CHECK IN ('available','busy','tentative','focus','not_working')` (`ck_user_presence_status`, Decision #718: there is no `auto`). While synced with no clear time it is only the last status picked. |
| `availability_note`        | text        | Nullable; 1–80 characters (`ck_user_presence_note`). Plain text shown under the status ("Back after lunch").                           |
| `availability_until`       | timestamptz | Nullable. When a hand-set status and its note lapse: back to the calendar while synced, else to Available. `NULL` keeps them until changed. |
| `auto_from_calendar`       | boolean     | `NOT NULL DEFAULT true` (Decision #718). On, the status follows the calendar and working hours (Available when neither says anything) unless a hand-set status with a clear time stands. A status picked with no clear time turns it off. |
| `show_availability_status` | boolean     | `NOT NULL DEFAULT true`. Off, anyone but the owner gets no presence document at all (the privacy gate, Decision #701 (B)).             |
| `updated_at`               | timestamptz | `NOT NULL DEFAULT now()`.                                                                                                              |

> RLS: the owner reads their own row; nobody writes it directly. Everyone else reads it through
> `org.fn_profile_presence` (inside `get_profile_view`), which withholds the whole document while
> the status is hidden or the person is a minor (Decision #208). See [Policies.md](Policies.md#orguser_presence-decision-701).

---

### `org.supported_locales`

The formatting locales the platform offers (Settings → Language & region) — reference data seeded in
`00005050`, the same list as `SUPPORTED_LOCALES` in `packages/types/org/locales.ts` and the Settings
`LOCALES` (both pinned by tests). Sign-up keeps a browser locale only when it is listed here
(`org.fn_supported_locale`, Decision #207). Readable by everyone, written only by the seed
([Policies.md](Policies.md#-orgsupported_locales--public-reference-data)).

| Column | Type | Notes |
| :-- | :-- | :-- |
| `tag` | text | PK. BCP-47 language + region, `CHECK (tag ~ '^[a-z]{2,3}-[A-Z]{2}$')`. |

`org.user_preferences.locale` carries no FK onto it: a Settings write is not checked against the
list (Decision #207 flag).

## 🏢 Enterprises (client/buyer-only)

Added in `supabase/migrations/0314_enterprises.sql`; Zod SSOT in
`packages/types/org/enterprises.ts`. An **Enterprise** is a corporate **client/buyer** entity —
it registers only to hire/buy and **cannot offer services**. It is deliberately **distinct** from
`org.business_profiles` (also buyer-side — a Client with multiple members, root `CLAUDE.md` §8
Decision #61; the distinction is scale and structure, not side of market): different table,
different purpose, no service/product surface. Multi-tenancy is a membership join table, **not** a `users.enterprise_id`
column, because a user can belong to several enterprises.

### `org.enterprises`

| Column                | Type                                  | Notes                                                                                 |
| :-------------------- | :------------------------------------ | :------------------------------------------------------------------------------------ |
| `id`                  | uuid                                  | PK.                                                                                   |
| `owner_user_id`       | uuid                                  | FK → `auth.users.id`. The creator/ultimate controller.                                |
| `legal_name`          | text                                  | Registered legal company name (required).                                             |
| `trading_name`        | text                                  | Brand / trading name, if different.                                                   |
| `handle`              | text                                  | UNIQUE `@handle` for the org namespace.                                               |
| `registration_number` | text                                  | CRN / EIN / VAT / Tax ID.                                                             |
| `corporate_email`     | text                                  | Primary corporate contact (required).                                                 |
| `corporate_phone`     | text                                  | Corporate phone.                                                                      |
| `website`             | text                                  | Corporate website / domain. Held to the public-link rule (`trg_enterprises_public_link`, T&S P2a, #634): `https` only, never a payment, messaging, booking or marketplace host. |
| `address_line_1`      | text                                  | Registered address.                                                                   |
| `address_city`        | text                                  | —                                                                                     |
| `address_postcode`    | text                                  | —                                                                                     |
| `address_country`     | text                                  | —                                                                                     |
| `employee_scale`      | `org.employee_scale`                  | Headcount tier: `1-50` / `51-200` / `201-500` / `500+`.                               |
| `primary_industry`    | text                                  | Industry slug from the onboarding set.                                                |
| `industry_other`      | text                                  | Free-text sector; **required by CHECK** when `primary_industry = 'other'`.            |
| `departments`         | text[]                                | Initial departments (presets + custom-typed).                                         |
| `purpose`             | text[]                                | Optional stated goals.                                                                |
| `status`              | `org.enterprise_status`             | `draft` (default) / `active` / `suspended` / `archived`. Nothing is hard-deleted.     |
| `verification_level`  | `org.enterprise_verification_level` | `unverified` (default) → `email_verified` → `kyb_pending` → `verified`. KYB deferred. |
| `logo_file_id`        | uuid                                  | FK → `files.items.id` (ON DELETE SET NULL).                                           |
| `billing_email`       | text                                  | Invoicing contact.                                                                    |
| `default_currency`    | text                                  | NOT NULL, no default: `public.create_enterprise` writes its registered country's currency (`org.fn_currency_for_country`, ruling M5 (b), FINANCE DB9). CHECK `^[A-Z]{3}$` (FINANCE DB8). |
| `created_at` / `updated_at` | timestamptz                     | `NOT NULL DEFAULT now()`.                                                             |

### `org.enterprise_members`

Join table mapping users to enterprises with a role — the multi-tenant link.

| Column            | Type                    | Notes                                                           |
| :---------------- | :---------------------- | :-------------------------------------------------------------- |
| `id`              | uuid                    | PK.                                                             |
| `enterprise_id` | uuid                    | FK → `org.enterprises.id` (ON DELETE CASCADE).                |
| `user_id`         | uuid                    | FK → `auth.users.id` (**ON DELETE RESTRICT**, was CASCADE; IW-M10, Decision #410 (c) ruled in #614): deleting a GoTrue identity that holds a seat is refused, never a silent erasure of the seat. A seat ends as `left`. |
| `role`            | `org.enterprise_role` | `owner` / `admin` / `member`.                                   |
| `status`          | text                    | Default `active`; `CHECK IN ('active','left')` (`ck_enterprise_member_status`, IW-M10), the seat vocabulary of the team and business rosters. Every reader matches `active`. Zod `EnterpriseMemberStatus`. |
| `departments`     | text[]                  | `NOT NULL DEFAULT '{}'`. The departments the member sits in: names from the parent's `enterprises.departments` (no FK on an array element; the application keeps them in step). A member in N departments is listed under each. |
| `invited_by`      | uuid                    | FK → `auth.users.id` (ON DELETE SET NULL).                      |
| `joined_at` / `created_at` | timestamptz    | `NOT NULL DEFAULT now()`.                                       |
| UNIQUE            | —                       | `(enterprise_id, user_id)` — one membership per user per org. |

Zod row schemas: `EnterpriseSchema` / `EnterpriseMemberSchema` (`@projective/types/org`,
`enterprises.ts`). `status` is the `EnterpriseMemberStatus` enum, matching `ck_enterprise_member_status`.

---

## 🏅 Standing, Mastery & Progression (the EARNED ladder)

Added in `supabase/migrations/20260724111000_standing_reputation.sql`; Zod SSOT in
`packages/types/org/standing.ts`.

**Standing is the discretised rung of the continuous Reliability Index ($R_i$)** already specified
in `PRODUCT_SPEC.md` §Reputation & Discovery. It does **not** fork or replace $R_i$ —
`entity_standing.score` _is_ the composite, and `level` is the ladder derived from it. The existing
caches (`org.users_public.rating_average`, `org.freelancer_profiles.rating_*`, `finance.ratings`,
`security.penalties`) are untouched and are the **inputs** this layer reads.

> ⚠️ **Standing can never be purchased.** No subscription plan, entitlement grant or payment writes
> to any table below — every mutating function is `SECURITY DEFINER` and revoked from `public`. The
> paid ladder (`finance.plans`) accelerates _capacity_; only delivery moves a rung. Keeping the two
> ladders strictly separate is what makes the rung a trustworthy signal to a client.

### `org.standing_levels`

The tunable ladder: what each rung needs and what it earns. No rung lowers a commission
(`finance.standing_commission_tiers` is 8% at every one, Decision #764).

| Column                 | Type         | L1    | L2          | L3      | L4     | L5    |
| :--------------------- | :----------- | :---- | :---------- | :------ | :----- | :---- |
| `level` (PK)           | smallint     | 1     | 2           | 3       | 4      | 5     |
| `code` / `label`       | text         | New   | Established | Trusted | Expert | Elite |
| `min_score`            | numeric(5,2) | 0     | 55          | 70      | 82     | 92    |
| `min_completed_stages` | integer      | 0     | 5           | 20      | 50     | 120   |
| `listing_base`         | integer      | 10    | 15          | 20      | 30     | 50    |
| `proposal_bonus`       | integer      | 0     | +10         | +20     | +30    | +40   |
| `discovery_weight_bp`  | integer      | 10000 | 10500       | 11000   | 11500  | 12000 |
| `clearing_days`        | smallint     | 7     | 7           | 5       | 4      | 3     |
| `earned_placements`    | smallint     | 0     | 0           | 1       | 2      | 3     |

`clearing_days` (NOT NULL `DEFAULT 7`, 0–60) is how long a stage's money clears after the client presses
Approve themself, capped at `pending_release_days`; every automatic release keeps the platform's window
(`finance.fn_clearing_days`, `finance-model.md` §7). `earned_placements` (NOT NULL `DEFAULT 0`, 0–50) is
how many Promoted placements the rung earns each calendar quarter (`marketplace.fn_earned_promotions`,
`finance-model.md` §16.7).

`min_completed_stages` is a **volume floor** — a flawless single engagement must not vault a subject
to the top of the ladder.

### `org.entity_standing`

One row per earning subject (`subject_type` ∈ `user` | `freelancer` | `team`; UNIQUE on
`(subject_type, subject_id)`). Buyers are deliberately **not** ranked here — they carry the separate
Client Trust Score.

| Column                                  | Type         | Notes                                                               |
| :-------------------------------------- | :----------- | :------------------------------------------------------------------ |
| `level`                                 | smallint     | FK → `org.standing_levels.level`. Default `1`.                      |
| `score`                                 | numeric(5,2) | 0–100 composite.                                                    |
| `stages_completed`                      | integer      | Volume, for the floor above: stages the subject held a seat on that completed. A person's also counts those they delivered work on through a team, each once (Decision #772). |
| `completion_rate`                       | numeric(5,4) | 0–1: delivered ÷ (delivered + dropped + lapsed claims at 0.25), older work counting for less (Decision #767). |
| `on_time_rate`                          | numeric(5,4) | 0–1: the plain share sent by the end of the due day, over `on_time_samples`. What a profile shows. |
| `on_time_score`                         | numeric(5,4) | _(Decision #767)_ 0–1: the same work graded by how late each was (`org.fn_lateness_credit`), older work counting for less (`org.fn_recency_weight`). What the Reliability Index scores. Default `0`. |
| `client_rating_avg` / `peer_rating_avg` | numeric(3,2) | `client_rating_avg`: the Bayesian mean of the subject's revealed client reviews, written by `org.fn_refresh_standing_reviews` on every review change (Decision #489); 0 until the first. `peer_rating_avg`: reserved, never written or read. |
| `dispute_rate`                          | numeric(5,4) | 0–1.                                                                |
| `tenure_days`                           | integer      | —                                                                   |
| `penalty_severity`                      | numeric(6,2) | The subject's active, unlapsed `trust_score` penalties (`security.fn_standing_penalty`; Standing counts no other penalty type, Decision #629), subtracted at recompute. Written by the `security.penalties` trigger (`security.fn_recalc_penalty_aggregates`) on every penalty write, reversal and expiry, which then recomputes the subject (T&S R5), and by `org.fn_refresh_delivery_inputs` (the Standing sweep). |
| `delivery_samples`                      | integer      | _(PM-WP5b, Decision #609)_ Stages of tickets delivered (Decision #767). While both this and `on_time_samples` are below `standing_min_delivery_history` (5) every efficiency term reads the platform baseline. Default `0`. |
| `on_time_samples`                       | integer      | _(PM-WP5b)_ Deliveries that had a due day, and overdue work not yet sent (Decision #767): the on-time rate's denominator (work with no due day counts neither way). Default `0`. |
| `estimate_accuracy`                     | numeric(5,4) | _(PM-WP5b)_ 0–1: the claim estimate against the first sent submission, averaged. NULL until a delivery carried an estimate. |
| `load_resilience`                       | numeric(5,4) | _(PM-WP5b)_ 0–1: median hours per promised day delivering alone ÷ the same alongside another project, over dated work, capped at 1. NULL until both kinds exist. |
| `busy_until`                            | timestamptz  | _(Decision #769)_ When the work in hand is expected to be done at `delivery_pace`. NULL with nothing in hand. Every signed-in person can read it, as the rest of the row. |
| `delivery_pace`                         | numeric(6,3) | _(Decision #769)_ NOT NULL `DEFAULT 1`, CHECK `> 0`. Promised days delivered per day spent delivering, over the latest deliveries with a due day. 1 until there are `standing_min_delivery_history` (5). |
| `delivery_ratio`                        | numeric(6,3) | _(Decision #769)_ NOT NULL `DEFAULT 1`, CHECK `> 0`. The median of days taken ÷ days promised over the same deliveries. 1 until there are 5. All three are written by `org.fn_refresh_delivery_inputs`, order search by a client's date through `org.profiles_index`, and weigh nothing in Standing. |
| `reliability_efficiency`                | numeric(5,4) | _(PM-WP5b; read by COMMS SR4's ranking, Decision #587)_ The efficiency composite: on time, estimate accuracy and load resilience, each at its own figure or the baseline, weighted by their Standing dials (on time alone while the other two weigh 0). Written by `org.fn_recompute_standing`. Default `0.5`. |
| `delivery_refreshed_at`                 | timestamptz  | _(PM-WP5b)_ When `org.fn_refresh_delivery_inputs` last read the delivery record; NULL until then. |
| `components`                            | jsonb        | Per-component contribution, for the "why am I this rung" surface.   |
| `active_adornments`                     | text[]       | The earned trust signals — at most one slug per dimension (below). Default `'{}'`. |
| `verification_stamp`                    | text         | `none` · `id_verified` · `vault_verified` · `corporate_verified`. Default `none`. |
| `level_changed_at` / `computed_at`      | timestamptz  | —                                                                   |

> **Every input is client-valued.** Raw earnings and raw proposal counts are deliberately absent:
> ranking by spend or by volume is exactly the pay-to-win trap this ladder exists to avoid.

**Trust signals (Decision #155).** Both columns are DERIVED and definer-written only — a client has
SELECT on this table (`"Read standing"`) and nothing else.

- `active_adornments` is materialised by `org.fn_refresh_active_adornments`, which
  `org.fn_recompute_standing` calls at the end of every recompute, so the Standing sweep keeps it
  current. Six dimensions of three tiers; a dimension contributes the HIGHEST tier whose own evidence
  holds, so the array never exceeds six slugs. `ck_entity_standing_active_adornments` limits it to the
  eighteen registered slugs (`AdornmentSlugSchema`). Ranking and the public cap of three are the
  profile read's (`rankAdornments`), never stored. A `user` subject is always empty — buyers are not
  gamified.
- `verification_stamp` is a PERSON's strongest verification authority, kept on their `freelancer`
  row by `trg_freelancer_profiles_verification_stamp` (00001830) and re-derived on every recompute:
  `vault_verified` needs KYC **and** a verified payout account (the `finance.fn_freelancer_payout_ready`
  pair), `id_verified` KYC alone. A row is created only when there is a stamp to hold. The CHECK
  admits `corporate_verified` so the vocabulary is one type, but no person's row ever holds it: a
  business or enterprise has no Standing row, and `org.get_profile_view` derives its stamp from its
  own KYB (`business_profiles.kyb_status = 'verified'` / `enterprises.verification_level =
  'verified'`).

| Dimension     | Tier 1                                   | Tier 2                                        | Tier 3                                          |
| :------------ | :--------------------------------------- | :-------------------------------------------- | :---------------------------------------------- |
| communication | `quick_replies` — median first reply < 4 h | `fast_replies` — < 1 h                        | `instant_dispatch` — < 15 min                   |
| turnaround    | `on_schedule` — on-time streak ≥ 10      | `rapid_turnaround` — mean claim → accepted < 48 h | `same_day_delivery` — < 24 h                    |
| integrity     | `first_pass_approved` — 10 stages, no revision round | `dispute_free` — streak ≥ 20      | `flawless_execution` — 50 stages in the subject's own seat, no disputed escrow |
| retention     | `repeat_favorite` — `repeat_client` award | `high_retention` — > 40% of ≥ 5 engagements from returning clients | `retained_partner` — still on a Pipeline joined > 6 months ago |
| sentiment     | `rated_4_8` — ≥ 4.80 over ≥ 5 reviews    | `top_reviews` — ≥ 4.95 over ≥ 10              | `100_percent_recommended` — 50 stages in the subject's own seat, no review below 5 |
| mastery       | `create_specialist` — one category > 60% share, ≥ 5 stages in it | `squad_verified` — team, ≥ 10 stages, a payout split | `architect_tier` — the `architect` designation |

Communication reads `search.talent_signals.response_time_hours` and requires a live `fast_response`
streak of at least five as evidence; turnaround spans run from the ticket's first `claimed` /
`in_progress` history row to its accepted submission, over at least five delivered tickets.

### `org.standing_refresh_queue`

_(PM-WP5b, Decision #609.)_ The subjects whose delivery record changed since their Standing was last
refreshed: `id` (identity), `subject_type`, `subject_id`, `marked_at`. A settled ticket
(`trg_ticket_mark_standing`), a completed stage (`trg_stage_mark_standing`) or a due day that passed
(`org.fn_mark_overdue_standing`, daily) only appends rows
here, so no money door runs Standing math (Decision #489). The `org-refresh-standing` job drains it
every 15 minutes through `org.fn_refresh_marked_standing`, deleting exactly the rows it read.
Append-only and never unique, so a mark never waits on a sweep. RLS on with no policy: definers and
the service role only. Index `idx_standing_refresh_queue_subject`.

### `org.standing_events`

Append-only progression audit (`recomputed` / `promoted` / `demoted` / `penalty_applied` /
`manual_review`) with `from_level`, `to_level`, `score`, `components`. Private to the subject — it
carries the score internals; the level itself is public via `entity_standing`.

### `org.create_mastery`

Specialisation **derived** from delivered work, never self-declared. UNIQUE on
`(subject_type, subject_id, category)` over `org.create_category` (`create` · `run` · `educate` ·
`advise` · `test` · `empower` — `PRODUCT_SPEC.md` §The CREATE Framework).

| Column                | Type          | Notes                                                                      |
| :-------------------- | :------------ | :------------------------------------------------------------------------- |
| `stages_completed`    | integer       | —                                                                          |
| `tickets_delivered`   | integer       | NOT NULL, CHECK `>= 0`. The tickets delivered in those stages (Decision #769). |
| `on_time_rate`        | numeric(5,4)  | Running average.                                                           |
| `share_bp`            | integer       | This category's share of the tickets delivered (0–10000).                  |
| `mastery_level`       | smallint      | 0–5.                                                                       |

`share_bp` is a real **matching** signal: it routes Create-heavy stages to proven Create
specialists. No other marketplace can compute this, because none have the stage taxonomy.

### `org.achievements` + `org.entity_achievements`

Catalogue + awards. `tier` ∈ `milestone` | `bronze` | `silver` | `gold` | `designation`, where
`designation` carries **real capability** — the `architect` row is the "Architect" designation of
`PRODUCT_SPEC.md` §Reliability Index (unlocks leading Team-based stages and authoring Marketplace
stage templates). Awards are idempotent (UNIQUE on `(subject_type, subject_id, achievement_code)`).
Seeded: `first_payout`, `first_five_star`, `repeat_client`, `squad_ten_stages`, `dispute_free_year`,
`architect`.

### `org.quality_streaks`

Consecutive good outcomes over `org.streak_kind` (`on_time_delivery` · `fast_response` ·
`dispute_free` · `client_repeat`) with `current_count` / `best_count` / `last_event_at` /
`broken_at`.

> **There is deliberately no login/attendance streak kind.** A streak must celebrate good work,
> never mere presence — the guilt mechanic is hostile to freelancer wellbeing and attracts exactly
> the behaviour this platform is trying to avoid.

### 🏷 Enums

```sql
CREATE TYPE org.standing_subject  AS ENUM ('user', 'freelancer', 'team');
CREATE TYPE org.create_category   AS ENUM ('create', 'run', 'educate', 'advise', 'test', 'empower');
CREATE TYPE org.streak_kind       AS ENUM ('on_time_delivery', 'fast_response', 'dispute_free', 'client_repeat');
CREATE TYPE org.achievement_tier  AS ENUM ('milestone', 'bronze', 'silver', 'gold', 'designation');
```

---

## 🚫 Blocks between two people (Decision #749)

One person's boundary with another (PRODUCT_SPEC §Messaging 1.D). The doors and the gate every
guarded door calls are in [Functions.md § Blocking between two people](Functions.md); Zod:
`packages/types/org/blocks.ts` (`PersonBlockRowSchema`, pinned by `blocks.contract.test.ts`).

### `org.person_blocks`

A block works both ways whoever made it. A row is never deleted while both accounts stand: an unblock
stamps `lifted_at`, and blocking again writes a new row. An erasure deletes every row naming the
person (Functions.md § Account lifecycle).

| Column            | Type        | Notes                                                                     |
| :---------------- | :---------- | :------------------------------------------------------------------------ |
| `id`              | uuid        | PK, `DEFAULT gen_random_uuid()`.                                          |
| `blocker_user_id` | uuid        | Who blocked. FK → `org.users_public.user_id` `ON DELETE CASCADE`.         |
| `blocked_user_id` | uuid        | Who is blocked. FK → `org.users_public.user_id` `ON DELETE CASCADE`.      |
| `created_at`      | timestamptz | `DEFAULT now()`. When the block was made.                                 |
| `lifted_at`       | timestamptz | `NULL` while the block stands; when the blocker unblocked.                |

Checks: not oneself (`person_blocks_not_self_check`); `lifted_at` not before `created_at`. Indexes
(`00004001`): `ux_person_blocks_live` (one live block per blocker and blocked) and
`idx_person_blocks_blocked_live` (the reverse lookup `org.is_blocked` makes). RLS: the blocker reads
their own rows only ([Policies.md](Policies.md)); nobody writes it but the definer doors.

## 🔖 Discovery signals — saves and viewing history

What a signed-in person has saved and opened: the inputs of their own Explore Home rails ("Because
you viewed", "Picked for you", "Saved") and, aggregated past a floor of three people, of the shared
Trending rail (`search.trending_entities`, [search/Functions.md](../search/Functions.md)). Both are
polymorphic over the discovery entities by a bare `entity_id` (no FK) and are read-own. The discovery
service reads them under the person's own JWT in a per-request viewer pass that is never cached
(`packages/backend/services/explore/viewer-signals.ts`, Decision #178). Zod:
`packages/types/explore/signals.ts`.

### `org.user_bookmarks`

A person's saved items — a card's Star (`/api/explore/bookmark`). Policy "Users manage own bookmarks"
(`FOR ALL`, own rows).

| Column        | Type                       | Notes                                                                                 |
| :------------ | :------------------------- | :------------------------------------------------------------------------------------ |
| `id`          | uuid                       | PK.                                                                                   |
| `user_id`     | uuid                       | FK → `org.users_public.user_id` `ON DELETE CASCADE`.                                  |
| `entity_type` | `org.bookmark_entity_type` | `project` · `service_blueprint` · `freelancer` · `business` · `team`.                 |
| `entity_id`   | uuid                       | The saved entity (a blueprint, project, or profile entity id). No FK: polymorphic.    |
| `created_at`  | timestamptz                | `DEFAULT now()`. "Saved" reads newest first (`idx_user_bookmarks_user_created`); Trending counts the window's saves (`idx_user_bookmarks_created`). |

`UNIQUE (user_id, entity_type, entity_id)` — a save is idempotent.

### `org.recent_views`

A person's discovery history: ONE row per person per entity, so it grows with what they have opened,
never with how often. **Read-own and clear-own; definer-written.** Policies "Users can view their own
recent views" (SELECT) and "Users can clear their own recent views" (DELETE), both `user_id =
auth.uid()`; `INSERT`/`UPDATE` revoked from the client roles and nothing at all for `anon` (00002520).
The only writer is `search.record_view` (00001400), which takes the person from `auth.uid()` and
stamps both times itself — a client-written `viewed_at` in the future would hold an item inside the
Trending window forever.

| Column            | Type        | Notes                                                                                         |
| :---------------- | :---------- | :-------------------------------------------------------------------------------------------- |
| `id`              | uuid        | PK.                                                                                           |
| `user_id`         | uuid        | FK → `org.users_public.user_id` `ON DELETE CASCADE`.                                          |
| `entity_type`     | text        | `recent_views_entity_type_check`: the bookmark vocabulary plus `product` · `article` · `user` (things a person can open but not save). A CHECK rather than widening the enum, which would make them bookmarkable. |
| `entity_id`       | uuid        | The opened entity. No FK: polymorphic.                                                        |
| `view_count`      | integer     | `NOT NULL DEFAULT 1`, `≥ 1`. A repeat view increments it.                                     |
| `first_viewed_at` | timestamptz | `NOT NULL DEFAULT now()`.                                                                     |
| `viewed_at`       | timestamptz | `NOT NULL DEFAULT now()`, `≥ first_viewed_at`. The latest opening — "Because you viewed" reads a person's newest (`idx_recent_views_user_viewed`); Trending scans the window (`idx_recent_views_viewed`). |

`UNIQUE (user_id, entity_type, entity_id)` (`uq_recent_views`) — the upsert key.

`idx_recent_views_entity (entity_id, entity_type)` serves the reverse lookup: who has opened one
entity. `org.get_my_profile_reach` (00001040, Decision #680) reads one profile's viewers through it on
every Home Analytics load. The table holds no per-view history, only each viewer's first and latest
view, so that read answers window totals and no daily series ([Functions.md](Functions.md)).

---

## 🔎 `org.profiles_index` — the public profile directory (view)

Migration [`00003001_views_profiles_business.sql`](../../../supabase/migrations/00003001_views_profiles_business.sql).
Every card, owner attribution and profile header a visitor sees is read from this view — the
discovery catalogue (`packages/backend/services/explore/live-catalog.ts`) reads it with the anon
client.

It is a VIEW rather than a policy set because RLS is row-level: a policy that let a visitor see a
user's row would let them see every column on it, including `users_public.dob` and a business's
billing details. The view runs as its owner and projects only public facts — the column-level
answer.

**Visibility is the view's own job.** Users appear when `visibility IN ('public','unlisted')`,
businesses when `status = 'active'` and `visibility IN ('public','unlisted')` (BB5, Decision #230 (h);
`invite_only` is absent), teams when `status = 'active'` and public or unlisted; anything
else is absent. `listed` separates the two: `public` rows are ranked and shown by discovery,
`unlisted` rows resolve by handle (the profile page) but are never listed.

Columns appended on 2026-09-22 (after the original set, never reordered — `CREATE OR REPLACE VIEW`
may only add trailing columns):

| Column                              | Meaning                                                                                              |
| :---------------------------------- | :--------------------------------------------------------------------------------------------------- |
| `listed`                            | Shown by discovery (public), versus reachable by handle only (unlisted). For a business, `visibility = 'public'` (it was always `true` before BB5). |
| `city`                              | The location line's city.                                                                            |
| `avatar_bucket` / `avatar_path`     | The avatar's storage object — only for a file that is itself `public`. Never a URL: the URL is a deployment fact built by `packages/backend/core/storage-url.ts`. |
| `banner_bucket` / `banner_path`     | Same, for the banner.                                                                               |
| `verified`                          | KYC/KYB passed (the "Verified only" filter); the crest drawn is `verification_stamp`.                                                                                  |
| `skills`                            | `org.skills` slugs.                                                                                  |
| `joined_at`                         |                                                                                                      |
| `verification_tier`                 | Users: their KYC tier once verified; businesses: 3 when KYB-verified; teams: NULL.                  |
| `language_codes`                    | Upper-cased codes from `org.user_languages`, native first; `'{}'` for businesses and teams (a code is never guessed from a name). |
| `delivered_count`                   | Completed `projects.stage_assignments` for the freelancer or the team; 0 for a business.            |
| `showcase_bucket` / `showcase_path` | _(appended 2026-09-23)_ Showcase **slot 1** — the profile's primary thumbnail — as a storage object: the `org.profile_showcase_items` row at position 1, joined to a live, `public` file. The discovery card leads with it and falls back to the banner (`live-catalog.ts`); NULL when the slot is empty. |
| `standing_level` / `standing_label` | _(appended 2026-09-23)_ A SELLER's earned Standing rung (a freelancer or a team) from `org.entity_standing` joined to `org.standing_levels`. `org.entity_standing` is readable only by a signed-in caller, so this is how a guest sees the rung a listing and a card print. Same rule as `org.get_public_profile`: a seller with no computed row reads as level 1 ("New"); a buyer-only account and a business carry NULL. |
| `discovery_weight_bp`               | _(appended 2026-10-12, Decision #178)_ The seller's rung's discovery multiplier (`org.standing_levels.discovery_weight_bp`, 10000 = 1.0×), which scales their discovery score. NULL for a buyer and a business. |
| `verification_stamp`                | _(appended 2026-10-12, Decision #227)_ The owner's verification crest (Decision #155): a person's `org.entity_standing.verification_stamp` (`none` when no row exists, read whether or not they sell), a business's `corporate_verified` once its KYB is `verified`, and `none` for a team. The same rule `org.get_profile_view` applies, so explore cards, review bylines and listing seller lines draw the crest the profile hero draws (resolves Decision #155(g)). |
| `contact_handle` / `contact_name`   | _(appended 2026-11-18, Decision #422 (b))_ Who a Message to the entity reaches when that is not the entity itself: a team's or a business's **owner** (`owner_user_id` → `org.users_public.username`, and first + last name, NULL when blank), the `contact` `org.get_profile_view` answers (#244 (C)); NULL for a person, who is their own recipient. Discovery reads it as `ExploreOwner.messageTo`, so a card's Message and a brief's Message client never address `dm-{slug}`. Probe `explore_owner_contact.sql`. |
| `reliability_efficiency`            | _(appended 2026-11-30, COMMS SR4, Decisions #587, #615)_ A seller's delivery-efficiency composite, 0–1, which the ranking's efficiency term weighs (`ranking.ts`, `reliability_efficiency` 1.75). Projected for the reason the rung is: a guest cannot read `org.entity_standing`. A freelancer's is their own `org.entity_standing.reliability_efficiency` (Standing's baseline below its minimum history); a team's is its ACTIVE members' mean, each member at their row or the newcomer's baseline, falling back to the team's own row when it has no active member; a seller with no Standing row reads the newcomer's baseline (`org.fn_reliability_efficiency_baseline`, each efficiency term at the platform median; #609, closing #615 flag (a)), as one reads rung 1. NULL for a buyer and a business. |
| `busy_until` / `delivery_pace` / `delivery_ratio` | _(Decision #769)_ What orders search when a client gives a date, projected because a guest cannot read `org.entity_standing`. A freelancer's are their own row's, and with no row NULL · 1 · 1. A team's come from its ACTIVE members, each without a row at pace 1 and ratio 1: pace is their sum, ratio their mean, and `busy_until` is now plus their queues weighed by pace, NULL when nobody has work in hand. NULL for a buyer and a business. |
| `avatar_suggestive` / `banner_suggestive` / `showcase_suggestive` | _(appended 2026-12-03, Decision #686)_ The publication gate's suggestive mark on the avatar, banner and showcase picture (`files.fn_public_suggestive`): true only for a public, live picture that is marked, false otherwise. A read shared across viewers (the explore catalogue, read once as `anon`) carries it so its viewer pass can leave a marked picture out for a viewer under 18 (`live-catalog.ts` `withheldCatalog`). The three picture joins also take `NOT files.fn_withheld_from_caller(…)`, so a read made under a withheld viewer's own session projects no bucket or path for a marked picture at all (and its mark reads false). |

---

## 🚩 Refactor Notes & Suggestions

- **DRY Violations**: `headline`, `description`, `languages`, and `timezone` are currently
  duplicated across `users_public`, `freelancer_profiles`, and `business_profiles`.
  - _Suggestion_: Move shared attributes to `users_public` and only keep persona-specific data in
    the profiles.
- **Team Roles**: resolved 2026-09-28 — `org.team_roles` / `org.business_roles` store an
  `org.workspace_capability[]` (a real enum array, not `jsonb`), and the preset bundles are an SQL
  twin of `PRESET_GRANTS` pinned by `packages/types/workspace/workspace.contract.test.ts`.
- **Email Management**: `org.user_emails` allows for secondary emails but the auth linkage remains
  strictly on the primary `auth.users` record.
  - `verified_at` is the app-owned mirror of GoTrue's `auth.users.email_confirmed_at`. Because the
    email/password profile is provisioned at signup (before confirmation), the
    `on_auth_user_confirmed` trigger (`public.handle_email_confirmed`,
    `migrations/0312_email_verification_sync.sql`) advances `verified_at` on the NULL→timestamp
    transition so it stays trustworthy. GoTrue still owns the single-use confirmation token for the
    SIGN-IN address. The `/verify` page's poll (`/api/auth/verification-status`) does NOT read this
    table: since Decision #185 it answers only for the account named by the browser's signed
    pending-verification cookie, from GoTrue's `email_confirmed_at`.
  - _Since 2026-10-06_ a SECONDARY address is verified by the app's own token handshake
    (`org.email_verification_tokens`, hash-only — see above), because GoTrue knows nothing about
    secondary addresses. The table is read-only to clients; see `org.user_emails` above.
  - _Open:_ a GoTrue **email change** (new sign-in address) is not mirrored — `handle_email_confirmed`
    fires only on the first `email_confirmed_at`, so the old sign-in row stays and `is_sign_in`
    (`org.get_my_emails`) then marks no row. No email-change flow exists in the app yet.
