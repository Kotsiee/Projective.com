# org: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute only `org.fn_age_years`, `org.fn_today_in`, `org.fn_valid_time_zone`,
`org.fn_profile_visible`, `org.get_profile_cards`, the eight `get_profile_*` reads,
`org.is_active_team_member`, `org.is_active_business_member`, `org.is_enterprise_member`. The full
allowlist, one reason per line, is in `supabase/probes/function_grants.sql`.

Only the functions touched by recent work are documented here; the remaining `org.*` routines
(`set_operator_mode`, …) are still to be backfilled. See `architecture/SYSTEM_ARCHITECTURE.md`'s Database section for the
migration-numbering and RLS conventions.

> **Retired 2026-09-28 (Decision #61) — these no longer exist:** `org.create_team` (it trusted a
> caller-supplied owner and was executable by `anon`), `org.create_business` (it rewrote the
> caller's session context behind their back), `org.get_dashboard_teams` (it answered for any user
> id it was handed) and `org.get_dashboard_businesses`, and the 0309 business-dashboard quartet
> `org.get_business_finance` / `get_business_members` / `get_business_admin_profile` /
> `update_business`. Their replacements are the workspace RPCs in
> [§ The workspace console](#-the-workspace-console-00001020).
>
> **`EXECUTE` is deny-by-default on the whole `org` schema** (`00002510`, its first region): it is
> revoked from `PUBLIC`, `anon` and `authenticated` on every function, the service role keeps them
> all, and every function that SHOULD be reachable is granted back by name. The region runs after
> every function exists, so it closes the schema on every reset, and `00002500` revokes `PUBLIC`
> from the migration role's global default, so a function created later starts closed too
> (Decision #477). `org` is exposed to PostgREST, and Postgres grants `EXECUTE` to `PUBLIC` by default — so
> before this every org function, predicate and internal helper was an RPC anybody could call. The
> three membership predicates the policies are built from (`is_active_team_member`,
> `is_active_business_member`, `is_enterprise_member`) stay executable by both client roles,
> because a policy expression runs as the invoking role.

## `org.enable_freelancer_profile(p_payload jsonb) → jsonb`

**Migration:** `supabase/migrations/00001020_functions_org_entities.sql` (from `0313`) ·
**Security:** `SECURITY DEFINER`, `search_path = ''` (every identifier qualified; it was
`public, org, security, auth` until 2026-10-30, IW-L) · **Grant:** `authenticated` (explicitly
`REVOKE`d from `PUBLIC`, `anon` in `00002510`).

The self-serve "Become a Partner" conversion — how a user who onboarded as a Client/Operator unlocks
a freelancer profile after the fact (persona is no longer fixed at signup; cf.
`provision_user_profile` in `0304`, which only creates a freelancer profile for
`objective = 'freelancer' | 'seller'`). Keyed off `auth.uid()`. Idempotent. Called by
`UserBackendService.enableFreelancer` behind `POST /api/user/freelancer` (the `/become-partner`
page, Decision #150).

`p_payload.skills` is an optional array of **`org.skills` slugs** (the vocabulary
`freelancer_profiles.skills` holds): trimmed, lower-cased and de-duplicated in the order given; more
than ten, or any slug the taxonomy does not hold, raises `22023`. In one transaction it:

1. **Links** the freelancer record —
   `INSERT INTO org.freelancer_profiles (user_id, skills) … ON
   CONFLICT (user_id) DO NOTHING`
   (the table is keyed by `user_id`).
2. **Flips** `org.users_public.is_freelancer = true` (the denormalised flag `getMe` + nav gates
   read).
3. **Activates** the freelancer persona through `security.fn_set_session_context('freelancer',
   uid, NULL, NULL, uid)` — the one session-context writer, which clears the team and enterprise
   slots in the same statement (and audits `session.switch_context`). Until 2026-10-06 this step
   upserted only the profile slot, so a caller acting as a team or an enterprise held two slots
   and `ck_session_context_one_slot` failed the whole conversion.
4. **Audits** a genuine conversion only — `security.audit_logs` `freelancer.unlocked` (written from
   the definer context because `audit_logs` is not granted to `authenticated`; cf. `0205`/`0304`).

Returns `{ freelancer_profile_id, handle, created, is_freelancer }` — `handle` is the person's
`@username` (the client navigates to the profile, `/@handle#about`, to edit it in place); `created` is `false` when the profile
already existed (the call is then a no-op re-activation). Raises `28000` when unauthenticated,
`42501` when the caller has not completed onboarding (no `users_public` row), `PM403` when the
caller is under 18 (`org.fn_assert_adult`, Decision #190) and `22023` for a refused skill list. The access token is NOT re-minted here: `POST /api/user/freelancer`
re-issues the session after it returns so the hook stamps `active_context.isFreelancer = true`
(Decision #193).

> Note: `org.freelancer_profiles` no longer carries an `hourly_rate` column — rates are not a
> platform signalling field (see `org/Tables.md`).

## `org.get_acting_context_details(p_context_type text, p_context_id uuid) → jsonb`

**Migration:** `00001020_functions_org_entities.sql` §5b · **Security:** `SECURITY DEFINER`,
`STABLE`, `SET search_path = ''` · **Grant:** `authenticated` (revoked from `PUBLIC`, `anon`).

The acting entity's display name for the account popover (`UserBackendService.me` →
`workspace.name`). `p_context_type` is `team` · `business` · `enterprise`; answers
`{ context_type, context_id, name, handle, status }` only when the caller holds an **active** seat in that
entity (an enterprise's owner counts), else `NULL` — so it can never read an entity the caller is
not acting inside. It exists because `org.business_profiles` has no client SELECT policy: the
previous RLS read returned nothing for a business member and the header fell back to the slug. An
enterprise's `name` is its trading name, else its legal name. `status` is the entity's lifecycle
(`draft` · `active` · `archived`, an enterprise's also `suspended`): the console drive's read
(`files/live-library.ts` `listWorkspace`) answers an archived entity's drive read-only from it
(Decision #315).

## `org.update_enterprise(p_actor uuid, p_enterprise_id uuid, p_payload jsonb) → jsonb`

**Migration:** `00001020_functions_org_entities.sql` §5c · **Security:** `SECURITY DEFINER`,
`SET search_path = ''` · **Grant:** `service_role` only (revoked from `PUBLIC`, `anon`,
`authenticated`; PRD-D23, Decision #748).

The door: the enterprise service (`workspace/enterprise-writes.ts`) screens the legal and trading
names (Sightengine), then calls it for the verified member, whom `security.fn_assume_actor` makes the
acting user. The rules below are its body's, `org.fn_update_enterprise(p_enterprise_id, p_payload)`,
which no client role executes.

The **only** write door on `org.enterprises` since 2026-10-06 — the table's client UPDATE policy
is gone (`org/Policies.md`). `p_payload` is the camelCase `@projective/types/org`
`UpdateEnterprise` partial:

- **Who:** the owner, an active `admin` member, or a platform admin (`security.is_admin()`);
  otherwise `42501`.
- **Which keys:** `legalName` · `tradingName` · `registrationNumber` · `corporateEmail` ·
  `corporatePhone` · `website` · `addressLine1` · `addressCity` · `addressPostcode` ·
  `addressCountry` · `employeeScale` · `primaryIndustry` · `industryOther` · `departments` ·
  `purpose` · `billingEmail` · `defaultCurrency`. A platform-owned key (`handle`, `status`,
  `verificationLevel`, `ownerUserId`, `logoFileId`, …) raises `42501`; any other unknown key `22023`
  — refused, never ignored. An empty payload is `22023`.
- **Legal identity** (`legalName`, `registrationNumber`, `corporateEmail`): owner (or platform
  admin) only — `42501` for an admin member — and **frozen** while `verification_level` is
  `kyb_pending` or `verified` (`55000`): a verified identity that could be edited afterwards would
  verify nothing.
- **Validation:** every text key is trimmed and bounded exactly as the Zod schema states;
  `legalName` / `corporateEmail` / `defaultCurrency` cannot be blank; emails must look like emails
  (stored lower-cased); `defaultCurrency` is three letters (stored upper-cased); `employeeScale` must
  be an `org.employee_scale` value; `departments` (≤ 60 chars each) and `purpose` (≤ 40) must be
  string arrays; choosing `primaryIndustry = 'other'` without an `industryOther` is `22023`. An empty
  string clears an optional field.
- **Audit:** `security.audit_logs` `enterprise.updated` with `{ fields, as_platform_admin }`.

Returns `{ id, updated_fields }`. Its one service, `updateEnterprise`, has no route or UI yet:
enterprise settings are not built (Decision #150 flag (b)).

## `org.seed_user_preferences() → trigger`

**Migration:** `supabase/migrations/00001010_functions_org_onboarding.sql` §1 (trigger in `00001810`) ·
**Security:** `SECURITY DEFINER`, `SET search_path = ''` · **Trigger:** `on_users_public_created`
(`AFTER INSERT ON org.users_public FOR EACH ROW`).

Seeds a default `org.user_preferences` row whenever a public profile is created, so a fresh account
has preference defaults from the first byte instead of only once it first writes one. Every column
starts at the table's own default (`theme = 'system'`,
`locale = 'en-GB'`, `ui_settings = '{}'`). The email/push toggles are seeded separately, in
`comms.notification_prefs` by `comms.seed_notification_prefs` (Decision #204).

Attaching to `org.users_public` (rather than re-declaring
`provision_user_profile`/`complete_onboarding`) covers **both** signup paths in one place: the
email/password path (the `on_auth_user_created` trigger's `provision_user_profile`) and the OAuth
completion path (`complete_onboarding`). Idempotent — a row that already exists (created lazily
through the INSERT-own-preferences policy, or chosen in Settings) is never touched. Reads/writes for
own preferences remain owner-scoped per `org/Policies.md` (Decision #47).

### Sign-up hints and enterprise owners (Decision #207)

A new row then takes the browser's hints from the sign-up metadata — `locale` and
`display_currency`, sent by `/join` (`preferenceHints` in `@projective/types/org`, validated again
by the join schema) — each kept only when the platform offers it, else left at the column default.
An enterprise owner is provisioned like anyone else, inside `public.create_enterprise` (Decision
#336, ruling I2), from the hints on their GoTrue identity, so these same triggers seed theirs. The
owner-membership trigger that seeded them while owners had no profile (`on_enterprise_owner_created`
→ `org.seed_owner_preferences`) is retired.

| Function | Role |
| :-- | :-- |
| `org.fn_supported_locale(p_locale text) → text` | The `org.supported_locales` tag `p_locale` names, ignoring case and `_` / `-`; else `NULL`. `STABLE`. |
| `org.fn_supported_display_currency(p_code text) → text` | `p_code` upper-cased when it is the platform base (`security.platform_params.base_currency`) or has a seeded `finance.fx_rates` row both ways against it — the `DISPLAY_CURRENCIES` rule; else `NULL`. `STABLE`. |
| `org.fn_signup_meta(p_user_id uuid) → jsonb` | The metadata a person is provisioned from: the payload `public.provision_user_profile` publishes for the transaction (setting `projective.signup_meta`, keyed by user — `complete_onboarding`'s payload never reaches `auth.users`), else `auth.users.raw_user_meta_data`; `'{}'` when neither. `SECURITY DEFINER`. |
| `org.fn_seed_user_preferences(p_user_id uuid, p_meta jsonb) → void` | Inserts the row and, only when it is new, applies the supported hints. It also writes `country`, upper-cased, when the metadata carries an alpha-2 code: the country the person CONFIRMED in the form, which the browser only pre-filled (FINANCE DB9). Called by `org.seed_user_preferences`. |

None is granted to a client role (`org` is deny-by-default, `00002510`). The notification side is
`comms.fn_seed_notification_prefs` ([comms/Functions.md](../comms/Functions.md#triggers)). Probe:
`supabase/probes/signup_preferences.sql`.

## `org.is_enterprise_member(p_enterprise uuid, p_min_role org.enterprise_role = 'member') → boolean`

**Migration:** `supabase/migrations/0314_enterprises.sql` · **Security:** `SECURITY DEFINER`,
`STABLE`, `SET search_path = org, public`.

Returns `true` when `auth.uid()` is an **active** member of enterprise `p_enterprise` at or above
`p_min_role` (the enum ranks `owner` ≥ `admin` ≥ `member`). It exists so the RLS policies on
`org.enterprises` / `org.enterprise_members` can check membership without the policy on one
table triggering the policy on the other — the definer context bypasses RLS on
`org.enterprise_members`, breaking the recursion the Policies doc's Security Notes warn about.
Keyed off `auth.uid()`; safe to call from any policy `USING`/`WITH CHECK` clause.

## `public.create_enterprise(p_owner uuid, p_payload jsonb) → uuid`

**Migration:** `supabase/migrations/00001010_functions_org_onboarding.sql` (from `0315`) · **Security:**
`SECURITY DEFINER`, `SET search_path = public, org, security` · **Grant:** `service_role` only.

Atomic enterprise provisioning, called by `@projective/backend`'s `AuthBackendService`
(service-role) **after** it admin-creates the owner identity in GoTrue. In one transaction it:
provisions the owner's profile (below); inserts `org.enterprises` (owner = `p_owner`; `NULLIF`
collapses the client's empty-string defaults to `NULL`, and the 0314 `industry_other` CHECK still
applies); seeds the owner's `org.enterprise_members` row (`role = 'owner'`); points the owner's
`security.session_context` at the new enterprise; and writes an `enterprise.created` entry to
`security.audit_logs` (definer context, because that table isn't granted to `authenticated` — cf.
`provision_user_profile` in 0304). `p_payload` is the camelCase `@projective/types`
`CreateEnterprise` shape. The enterprise's `default_currency` is its registered country's,
`org.fn_currency_for_country(addressCountry)` (ruling M5 (b), FINANCE DB9; GBP when it is not a
settlement currency's country). Returns the new org id.

**The owner is a person** (Decision #336, ruling I2; IW-H2, IW-M7). `p_payload.owner` —
`{ firstName, lastName, username, dob, timeZone }` (`EnterpriseOwnerSchema`) — is provisioned FIRST
through `provision_user_profile`, with the identity's GoTrue email (unconfirmed at sign-up),
`objective = 'client'`, `visibility = 'private'`, and the `locale` / `display_currency` hints the
identity's metadata carries; that metadata holds no `username` or `dob`, so `handle_new_user` left
the identity profile-less. So the owner gets a `users_public` row with a date of birth, the
corporate email as the primary `user_emails` row, and preferences from the profile triggers. The
`username` is derived from the owner's name by the service (step 1.6 asks for none) and re-checked
here with `org.fn_handle_refusal`: `23505` taken, `22023` any other refusal. A refusal unwinds the
whole call, so nothing is left behind and the service can still delete the GoTrue user: under 13 →
`PM422` (`org.fn_check_dob`); 13–17 → `PM403` at the owner seat (`trg_workspace_member_adult`).
Without an `owner` block, `p_owner` must already hold a profile: a profile-less owner is still
refused `PM403` at the seat, because `org.fn_is_minor` fails closed. The session context is written
directly, as `provision_user_profile` writes it, because `security.fn_set_session_context` acts for
`auth.uid()` and this service-role call has none. So the first token after confirmation carries the
enterprise context (`onboarded = true`, boolean `isClient` / `isFreelancer`, Decision #87 (c)), and
`switch_enterprise_context` / `clear_session_context` work for the owner: `session_context` keys
onto `org.users_public`, so they used to fail `23503`. Probe:
`supabase/probes/enterprise_owner_profile.sql`.

**Handles share one namespace** (2026-10-06): the handle is trimmed and lower-cased, then checked
with `org.fn_handle_refusal` BEFORE the insert — the same rule (3–40 chars, lowercase letters,
digits and hyphens, not reserved, not taken by any person, team, business or enterprise) and the
same sentence the create forms' availability probe shows. It is checked after the owner's profile is
written, so an enterprise handle equal to the owner's is taken too. A taken handle raises `23505`,
any other refusal `22023`. On a `23505`, `AuthBackendService` calls again with the owner's next
derived handle. Any other refusal gets its generic enterprise refusal, with a 422. The `UNIQUE`
on `enterprises.handle` only ever saw other enterprises, so before this an enterprise could claim a
person's `@username` and the two fought over `/{handle}`.

**Grant:** `service_role` only, and explicitly `REVOKE`d from `PUBLIC`, `anon` and `authenticated`
(`00002510`) — it trusts the `p_owner` it is handed, and Postgres grants a new `public` function to
`PUBLIC`, so until 2026-10-06 any signed-out caller could mint an enterprise owned by anybody.
Owner-only (buyer) by construction — enterprises carry no service/product surface.

## Onboarding provisioning (`public`, `00001010`)

`public` is deny-by-default too (`00002510`, its first region): every app-owned function
there is revoked from `PUBLIC`, `anon` and `authenticated` and granted to `service_role`, then
granted back by name. PostgREST always exposes `public`, and Supabase's default privileges hand
every function `postgres` creates there to `anon` and `authenticated` as well as `PUBLIC`. The
extension members (pgvector, pg_trgm) are owned by `supabase_admin` and keep their grants. All four
functions below are `SECURITY DEFINER` with `SET search_path = public, org, pg_temp`.

| Function                                                                                                             | Role                                                                                                                                                                                                                              | `EXECUTE`                                                                                                                                            |
| :------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public.provision_user_profile(p_user_id uuid, p_email text, p_email_confirmed_at timestamptz, p_meta jsonb) → void` | Creates `users_public` (`unlisted`, or `private` when the metadata's `visibility` says so — sign-up metadata never makes a profile public), the primary `user_emails` row, the freelancer profile (objective `freelancer`/`seller`), `security.session_context` and the `user.onboarded` audit entry for the uid it is handed. Trusts every argument but `dob`, which `org.fn_check_dob` refuses before any write: `22023` missing, in the future or before 1900; `PM422` under 13 (Decision #190); and `username`, which `org.fn_is_reserved_handle` refuses next, `22023` `That handle is reserved.`, so neither sign-up door mints a person at a route word (Decision #444 flag (c)). Then the whole namespace, as every create and rename door asks it. Under the create doors' per-handle `pg_advisory_xact_lock`, `org.fn_handle_taken` refuses a handle any person (in any case), team, business or enterprise holds, or one released in the last 90 days, with `23505` `That handle is taken.` A person ranks first in `fn_resolve_profile`, so a sign-up on a team's handle would otherwise make the team's page unreachable (PRD-C25, probe `signup_handle_namespace.sql`). The username's shape stays `USERNAME_RE`, not the namespace pattern; the owner left that for a later decision (2026-11-18). | `service_role` only, explicitly `REVOKE`d from `PUBLIC`, `anon`, `authenticated`. Its callers are the two definers below and `public.create_enterprise` (an enterprise's owner, `private`), which run it as its owner. |
| `public.handle_new_user() → trigger`                                                                                 | `on_auth_user_created`: provisions at once when the sign-up metadata carries `username` and `dob` (the email/password wizard), with the legal acceptance from its `legal_acceptance` stamp (Decision #446; a missing or forged stamp aborts the sign-up, `22023`); OAuth sign-ups stay profile-less. An under-13 `dob` aborts the GoTrue sign-up itself (`PM422`; GoTrue answers "Database error saving new user"), so a direct GoTrue sign-up cannot skip the age floor. | trigger, revoked from every client role.                                                                                                             |
| `public.complete_onboarding(p_payload jsonb) → void`                                                                 | `/join` completion for an OAuth sign-up: `28000` signed out, `23505` already onboarded, `22023` without `username`/`dob`; then provisions `auth.uid()` with the GoTrue email — so `PM422` for a `dob` under 13 — and records the legal acceptance (`22023` without a current stamp, Decision #446). | `authenticated`, `service_role`.                                                                                                                     |
| `public.handle_email_confirmed() → trigger`                                                                          | Mirrors GoTrue's first `email_confirmed_at` into `org.user_emails.verified_at`.                                                                                                                                                   | trigger, revoked from every client role.                                                                                                             |

### Legal acceptance (`00001010` region "Legal acceptance", Decision #446)

Every sign-up door records the Terms, Acceptable Use and Privacy versions inside the transaction that
creates the profile, so the record and the profile commit or roll back together. The versions are the
server's (`currentLegalVersions()` in `@projective/types/legal`), stamped by `AuthBackendService` as the
sign-up metadata's `legal_acceptance` (email, OAuth, owner completion) or the `create_enterprise`
payload's `legalAcceptance`, and re-checked here: a missing stamp, a forged version or a stale one is
`22023` and the whole door unwinds. An under-13 `dob` is refused (`PM422`) before any of this runs.

| Function | Role | `EXECUTE` |
| :------- | :--- | :-------- |
| `org.fn_legal_version_key(p_version text) → integer[]` | `MAJOR.MINOR` as integers, so `1.10` sorts after `1.9`. | `service_role` (org deny-by-default). |
| `org.fn_current_legal_version(p_slug text) → text` | The version in effect today (UTC): the newest whose `effective_date` has arrived, else the oldest. | `service_role`. |
| `org.fn_legal_acceptance_kind(p_slug text) → org.legal_acceptance_kind` | `shown` for `privacy`, else `accepted`. | `service_role`. |
| `org.fn_legal_commit_surface(p_slug text) → org.legal_acceptance_surface` | `IMMUTABLE`. The door that asks for a commit document (Decision #534): `claim` for `ip-transfer-deed`, `fund` for `escrow-terms`, `NULL` for a sign-up document. Mirrored by `COMMIT_LEGAL_DOCUMENTS` (pinned by `manifest.contract.test.ts`). | `service_role`. |
| `org.fn_require_legal_acceptance(p_slug text, p_legal jsonb) → void` | `SECURITY DEFINER`, `search_path = ''`. The first-commit gate (Decision #534, LG3). Returns when `auth.uid()` has accepted the version of `p_slug` in effect; records it (`accepted`, surface `fn_legal_commit_surface`) when `p_legal ->> p_slug` is that version; otherwise refuses `PN409` `legal_acceptance_required: …` with DETAIL `{"document", "version"}`, a stale, unpublished or forged version included. A signed-out caller and a 13–17 account (`fn_is_minor`) pass and record nothing; a sign-up slug is `22023`. `PERFORM`ed last, in the same transaction, by `projects.claim_ticket` (a held escrow on a non-personal project), the client funding doors `projects.fund_stage` / `fund_ticket` / `fund_paid_revision` (their `p_legal` overloads), `finance.fund_with_conversion` and `finance.begin_card_payment` (`escrow_lock`). | `service_role` only; `REVOKE`d from every client role by name. |
| `org.fn_record_legal_acceptance(p_user uuid, p_legal jsonb, p_surface org.legal_acceptance_surface, p_enterprise uuid = NULL) → integer` | `SECURITY DEFINER`. Refuses (`22023`) unless `p_legal` names today's version of every sign-up document (a commit document is not one: `fn_legal_commit_surface` is `NULL`), then writes one row per document not already recorded at that version (for `p_enterprise`, when given); returns the count. Trusts `p_user`, so it is internal to its definer callers: `handle_new_user` (`join`), `complete_onboarding` (`join_oauth`, or `join_enterprise` for a caller that owns an enterprise), `create_enterprise` (`join_enterprise`) and `accept_current_terms` (`reaccept`). | `service_role` only; `REVOKE`d from every client role by name. |
| `org.fn_needs_reacceptance(p_user uuid) → boolean` | `SECURITY DEFINER`. `true` when the person has a profile and, for the Terms or the Acceptable Use Policy (never a commit document), no accepted version or only versions older than the newest `material` one in effect. The access-token hook stamps it as `termsDue`. | `service_role`. |
| `public.accept_current_terms(p_legal jsonb) → integer` | `SECURITY DEFINER`. The re-accept door (`/join?complete=terms`): `28000` signed out, `42501` without a profile, `22023` for a stamp that is not today's; records `auth.uid()`'s acceptance on surface `reaccept`. Called by `LegalAcceptanceBackendService.reaccept` under the user's JWT. | `authenticated`, `service_role`. |
| `org.trg_legal_acceptances_append_only() → trigger` | `BEFORE UPDATE OR DELETE` on `org.legal_acceptances`: refuses every rewrite, `55000`. | trigger. |

`supabase/probes/legal_acceptance.sql` proves every door, every refusal, the read and write grants and
the re-accept cycle.

`supabase/probes/function_grants.sql` asserts that no client role can execute
`provision_user_profile` and that every `SECURITY DEFINER` in `public` and `projects` pins its
`search_path`.

## Age guardrails (`00001010` region 3, Decision #190)

PRODUCT_SPEC §Age guardrails, held in the database: under 13 cannot hold an account; 13–17 is
**restricted** — no buying and no selling — until the 18th birthday; 18 and over is unrestricted. The
thresholds mirror `MIN_AGE` / `ADULT_AGE` in `@projective/types/auth/age.ts`. Restriction is never
stored: it is derived from `users_public.dob` at every read, so it lifts on the birthday with nothing
to run. Ages are whole years on today's date **in the person's own zone** (`users_public.timezone`,
UTC when unknown — Decision #192): the same rule `computeAge` applies in the join form and the API, so
every layer turns a birthday over at the same moment. Provisioning stores the browser's zone from the
sign-up metadata (`timezone`, dropped when Postgres does not recognise it). Nothing that reads a stored
date of birth is granted to a client role (`org` is deny-by-default), so no caller can ask whether
somebody else is a minor. The three pure date helpers (`fn_valid_time_zone`, `fn_today_in`,
`fn_age_years`) are granted to `anon` and `authenticated`: they compute only on their arguments, and
`org.profiles_index` — whose function calls are checked against the reader — masks a minor's location
with `fn_age_years(dob, timezone) < 18`, `fn_is_minor`'s rule spelled out.

| Function                                     | Role                                                                                                                                         |
| :------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| `org.fn_valid_time_zone(p_zone text) → text` | `p_zone` when Postgres resolves it, else `NULL` — a bad zone degrades to UTC rather than raising. |
| `org.fn_today_in(p_zone text DEFAULT NULL) → date` | Today's calendar date in `p_zone` (UTC when absent or unknown). |
| `org.fn_age_years(p_dob date, p_zone text DEFAULT NULL) → integer` | Whole years since `p_dob` on `fn_today_in(p_zone)` (`age()`, so a 29 February birthday turns over on 1 March). `STABLE`. |
| `org.fn_check_dob(p_dob date, p_zone text DEFAULT NULL) → void` | The one date-of-birth rule: `22023` when missing, in the future (in `p_zone`) or before 1900; `PM422` under 13. Called by `provision_user_profile` and the trigger below. |
| `org.trg_users_public_dob_guard() → trigger` | `trg_users_public_dob_guard`, BEFORE INSERT / UPDATE OF `dob` on `org.users_public`: runs `fn_check_dob(NEW.dob, NEW.timezone)` on every write path.                |
| `org.fn_is_minor(p_user uuid) → boolean`     | Whether the person is **not provably 18** today: 13–17 in their own zone, or an identity (`auth.users` row) with no profile row and so no date of birth. It **fails closed** (IW-H2, 2026-10-30, whatever audits/rulings.md F4 rules): it used to answer `false` without a profile row, so a profile-less enterprise owner passed every `fn_assert_adult` door. An id naming no identity (a team or business id passed polymorphically, e.g. `trg_project_joiner_adult`'s participant) and `NULL` (the service role) stay `false`. F4 is ruled (Decision #336, ruling I2): `public.create_enterprise` provisions the owner's profile with a date of birth before it seats them, and a profile-less owner is still refused at the seat (`trg_workspace_member_adult`, `PM403`). `SECURITY DEFINER`. Read by `public.custom_access_token_hook` (`isRestricted`), the seller-persona rule in `provision_user_profile` (a minor who chose "freelancer" starts as a client) and `fn_compute_profile_setup_progress` (never suggests `become_partner` to a minor). |
| `org.fn_assert_adult(p_user uuid) → void`    | The one buy/sell gate: raises `PM403` for a minor; a `NULL` user (the service role) passes. `SECURITY DEFINER`.                              |
| `org.fn_minor_proxy_enabled() → boolean`     | Whether the adult-proxy model for 13–17 is on: the `security.feature_flags` row `org.minor_workspace_proxy`, seeded **off** (`00005001`) in every environment until counsel approves it (Decision #336, ruling I4 ⚖️; IDENTITY MIN2). Anything but an enabled row reads off. `SECURITY DEFINER`, internal; read by `trg_workspace_member_adult`. |

`org.fn_assert_adult` is called with the acting person by every door that spends, earns, sells or
takes paid work: `org.enable_freelancer_profile`, `projects.apply_to_project`,
`projects.fund_stage` / `fund_ticket` / `fund_paid_revision`, `finance.place_wallet_order` (and so
`place_on_account_order`), `finance.begin_card_payment` and `finance.begin_payout`; with the person
being given the work by `projects.fn_assign_ticket_core` (claim, manual, round-robin and parallel
assignment) and `projects.assign_from_application`; and with the listing's owner by
`catalogue.trg_listings_publish_age_gate` on any move to `published`. The API routes mirror it
(`apps/web/utils/age-gate.ts`) and the services map `PM403` to one 403
(`packages/backend/core/age-gate.ts`). Probe: `supabase/probes/age_guardrails.sql`.

**Age policy v2 (Decision #208).**
`public.discard_underage_signup(p_dob date, p_zone text) → boolean` (`authenticated`) deletes the
CALLER's `auth.users` row — only while it has no `users_public` row and only for a date of birth
under 13 in `p_zone` (a future or 13+ date answers `false`); `/api/auth/join` calls it when an OAuth
sign-up gives an under-13 date. `org.trg_workspace_member_adult(column)` (BEFORE INSERT / UPDATE of
the person column on `team_members`, `business_members`, `enterprise_members`, `org_invitations`
and `org_join_requests`, and of `role_id` and `granted_capabilities` on `business_members`)
refuses a minor (`PM403`). While `org.fn_minor_proxy_enabled()` is on (the minors' proxy, seeded
**off** until counsel approves it; Decision #336, ruling I4 ⚖️; IDENTITY MIN2), it admits a minor
to one kind of seat only, a business's: a team's and an enterprise's stay `PM403` (#611 (A)). The
business's owner must be an adult and its `kyb_status` `verified`; the role must rank as a member
(`fn_preset_rank` = 1); no right in `org.fn_money_capabilities()` may be granted. An invitation's
and a join request's offered role meet the same rule, and so does a role edit or a grant on the
seat. Whatever the seat says, `fn_member_capabilities` strips its money rights and
`fn_vault_capabilities_for` projects it to `view`. With the switch on, the two doors that assert an
adult before a seat or a request, `fn_admit_workspace_member` and `redeem_workspace_invite_link`,
leave a business seat's age rule to this trigger. `create_workspace` and accepting through
`respond_to_workspace_invitation` assert an adult first. `org.trg_users_public_minor_visibility`
refuses a minor's profile going `public` (`PM403`). `fn_compute_profile_setup_progress` returns
`not_applicable_keys` (`["working_hours"]` for a minor, who publishes no hours), takes the score over
the remaining 80 points and never suggests `publish_hours` or `become_partner` to one.
`get_profile_view` answers `city` / `country` / `timezone` as `NULL` for a minor's profile to anyone
but its owner, as `org.profiles_index` does for everyone. Probe: `supabase/probes/age_policy_v2.sql`.

A minor's projects are **personal** and a minor never joins anyone else's project — see
[projects/Functions.md § Personal projects](../projects/Functions.md#personal-projects-and-under-18-accounts-00001130-decisions-192-208)
and `supabase/probes/personal_projects.sql` (Decision #192).

---

## 📧 Email addresses (`00001050`)

**Migration:** `supabase/migrations/00001050_functions_org_emails.sql` (trigger in `00001815`) ·
**Zod:** `packages/types/org/user-emails.ts` · **Service:** `EmailsBackendService`
(`packages/backend/services/user/`) · **Routes:** `/api/user/emails/*`.

`org.user_emails.verified_at` unlocks the invitations sent to an address, so the table is read-only to
a client ([Tables.md](Tables.md#orguser_emails), [Policies.md](Policies.md#orguser_emails)) and these
definers are its write doors (with `public.provision_user_profile` and `public.handle_email_confirmed`).
All are `SECURITY DEFINER`, `SET search_path = ''`, resolve the caller from `auth.uid()` and touch only
the caller's own rows; `EXECUTE` is `authenticated` only (`00002510` — the org schema is deny-by-default).
The per-person writes take `pg_advisory_xact_lock(hashtext('user-emails:' || uid))`, so concurrent
adds cannot both pass the limit and concurrent primary switches cannot race the one-primary index.

**Refusals** are raised as the exception MESSAGE with SQLSTATE `P0001`, the message being exactly one
`EmailRefusal` code — `email_invalid` · `email_exists` · `email_limit` · `email_not_found` ·
`email_unverified` · `email_is_primary` · `email_is_sign_in` · `email_in_use` · `token_invalid` ·
`token_expired` · `token_used` · `token_wrong_account` · `sign_in_already` · `sign_in_unverified` ·
`sign_in_limit` · `sign_in_unavailable` · `account_closing` · `password_required` (the service adds
`password_incorrect` itself, from GoTrue's password grant). Two conditions carry their own SQLSTATE instead:
no signed-in subject → `28000 'not_authenticated'`; no `org.users_public` row yet (an OAuth sign-up mid
onboarding) → `42501 'profile_required'` (`add_user_email` only). Every write appends a
`security.audit_logs` row (`user.email_added` · `user.email_removed` · `user.email_primary_changed` ·
`user.email_verified` · `user.sign_in_changed`) carrying no address.

| Function | Returns | Does / refuses |
| :-- | :-- | :-- |
| `org.get_my_emails()` | `TABLE (id, email, is_primary, verified_at, is_sign_in, undeliverable, created_at)` | The caller's rows, primary first then oldest. `is_sign_in` = the address equals `auth.users.email` (case-insensitive) — a different fact from `is_primary`. `undeliverable` = an active `comms.channel_suppressions` row for the address on `email` that is NOT `marketing_only`, i.e. a hard bounce (COMMS NT3, Decision #339 ruling N3 (b)); an unsubscribe or a complaint is not shown. `LANGUAGE sql STABLE`; empty for no subject. |
| `org.add_user_email(p_email text)` | `uuid` | Trims + lower-cases; files the address **unverified, not primary**. `email_invalid` (not `x@y.z`-shaped, or > 254 chars) · `email_exists` (already the caller's, case-insensitively — also the `uq_user_emails_user_email` race) · `email_limit` (the caller already has 5 — `MAX_USER_EMAILS`). Deliberately NOT refused when another account holds the address verified: that would make this door a lookup of who is registered under which address; that refusal waits for `confirm`, when the caller has proved they hold the inbox. |
| `org.remove_user_email(p_email_id uuid)` | `void` | Deletes one of the caller's secondary addresses (its tokens cascade). `email_not_found` (also for another person's row — one answer, so ids cannot be probed) · `email_is_primary` · `email_is_sign_in`. |
| `org.set_primary_email(p_email_id uuid)` | `void` | Clears the old primary FIRST, then sets the new one (`uq_user_emails_one_primary` is partial, so never deferrable). The current primary again is a no-op. `email_not_found` · `email_unverified`. |
| `org.confirm_user_email(p_token text)` | `uuid` (the address id) | Lower-cases + trims the token; anything not 64 hex chars is `token_invalid` without hashing. Looks up `sha256(token)` and checks, in order: `token_invalid` (no such hash) → `token_used` → `token_expired` → `token_wrong_account` (`token.user_id <> auth.uid()`) → `email_in_use` (another account holds the address VERIFIED; checked under an advisory lock on the lower-cased address so two accounts cannot both win). On success stamps `verified_at = now()` (only if NULL), consumes EVERY outstanding token of the address, and lifts a hard-bounce suppression on it (`comms.channel_suppressions` `lifted_at`, `lifted_reason = 'reverified'`, COMMS NT3: the token arriving proves the inbox receives mail). A marketing-only suppression (an unsubscribe or a complaint) is consent, not deliverability, and stays. A refusal consumes nothing. |
| `org.prepare_sign_in_change(p_email_id uuid)` | `TABLE (target_email text, current_email text)` | Step 1 of moving the sign-in address (Decision #451; `EmailsBackendService.makeSignIn`). `STABLE`, writes nothing. Checks, in order: `email_not_found` (not the caller's row) → `sign_in_already` (it equals `auth.users.email`) → `sign_in_unverified` → `sign_in_unavailable` (another non-SSO `auth.users` row holds it, mirroring GoTrue's `users_email_partial_key`, whose admin update reports the clash only as an opaque 500; said generically, to someone who has proved the inbox) → `account_closing` (a scheduled `account` row in `org.deletion_requests`) → `password_required` (`auth.users.encrypted_password` empty: a Google-only account) → `sign_in_limit` (two `user.sign_in_changed` audit rows in the last 3 days; DETAIL = when the second-newest leaves the window, ISO 8601 UTC; `SIGN_IN_CHANGE_LIMIT`) → the step-up, a person without an authenticator admitted (`security.fn_assert_step_up(true)`, `PT401`; Decision #729). Returns the address to move to and the current sign-in address, which the service re-authenticates against with GoTrue's password grant. |
| `org.record_sign_in_change(p_email_id uuid, p_previous_email_id uuid, p_make_primary boolean DEFAULT false)` | `void` | Step 2, after the service's GoTrue admin update. Takes the per-person advisory lock. `email_not_found` (the row, or a non-NULL previous row, is not the caller's) → `sign_in_unavailable` unless `auth.users.email` now IS the address (so a direct call records nothing that did not happen). Once per move (skipped when the newest `user.sign_in_changed` row already names this address): one `user.sign_in_changed` audit row, metadata `{ previous_email_id, made_primary }`, and `comms.fn_notify(…, 'account.sign_in_changed', …)` (critical, required, in-app, catalogued with `audit = false` so the move leaves exactly one audit row). `p_make_primary` then runs `org.set_primary_email` (its own `user.email_primary_changed` row). |

### `org.trg_user_emails_guard() → trigger`

`BEFORE INSERT OR UPDATE ON org.user_emails FOR EACH ROW` (trigger `user_emails_guard`, `00001815`).
**INVOKER** on purpose — inside a definer `current_user` is the function's owner, so the doors above,
provisioning, the GoTrue mirror, the service role and the seed all pass, and only a client role's own
statement is judged. For `anon`/`authenticated` it refuses (`42501`) an INSERT with `verified_at` set or
`is_primary = true`, and an UPDATE that changes `verified_at`, `email`, `is_primary` or `user_id`.
Defence in depth: the grants and policies already refuse every client write. Not executable by any
client role (trigger functions are checked at `CREATE TRIGGER`).

The token MINT is not here: `security.issue_email_verification` returns a raw token, so it is service
role only and lives in `security`, where the service role holds `USAGE`
([security/Functions.md](../security/Functions.md#securityissue_email_verificationp_email_id-uuid--text--service-role-only)).

---

## 🪪 Account lifecycle (`00001060`)

**Migration:** `supabase/migrations/00001060_functions_org_account_lifecycle.sql` · **Zod:**
`packages/types/org/account-lifecycle.ts` · **Service:** `AccountLifecycleBackendService`
(`packages/backend/services/user/`) · **Routes:** `/api/user/handle`, `/api/user/lifecycle`,
`/api/user/cron/erasures` (Decision #156).

All `SECURITY DEFINER`, `SET search_path = ''`; the doors resolve the caller from `auth.uid()` and act on
the caller alone, `EXECUTE` to `authenticated`; the `fn_*` helpers are definer-internal (the org schema
is deny-by-default). **Refusals** are the exception MESSAGE with `P0001`, one `AccountRefusal` code —
`handle_unchanged` · `handle_locked` · `handle_refused` (DETAIL = the namespace rule's sentence) ·
`account_closing` · `confirmation_mismatch` · `already_scheduled` · `not_freelancer` · `blocked` (DETAIL
= blocker codes) · `not_scheduled` · `scope_invalid`; no subject → `28000`, no profile → `42501
'profile_required'`. Writes take `pg_advisory_xact_lock` on the person (and, for a handle, on the handle).

| Function | Returns | Does / refuses |
| :-- | :-- | :-- |
| `org.fn_handle_change_policy(p_user uuid)` | `jsonb` | The policy clock: two changes inside a three-day window, then a 90-day lock after the window's second change. `{remaining (2·1·0), window_ends_at, locked_until, last_changed_at, total_changes}`. Mirrors `HANDLE_POLICY`. |
| `org.fn_handle_is_own_hold(p_handle, p_user)` | `boolean` | The handle is free in the four tables and held only by `p_user`'s own change in the last 90 days — they may take it back. |
| `org.get_handle_policy()` | `jsonb` | The caller's policy plus `handle`. |
| `org.change_username(p_handle text)` | `jsonb` | Lower-cases + trims; refuses `handle_unchanged` · `account_closing` · `handle_locked` · `handle_refused` (`fn_handle_refusal`, except the caller's own hold; a racing `unique_violation` too). Writes `users_public.username`, a `handle_changes` row and `user.handle_changed` to the audit log; answers the new policy + `previous`. The token carries the handle, so the caller renews the session. |
| `org.fn_account_blockers(p_user, p_scope, p_final = false)` | `text[]` | `escrow_held` (payee as a freelancer; payer too for `account`) · `live_work` (a live stage assignment on an active / on-hold project) · `wallet_balance` (a `freelancer` wallet; a `user` one too for `account`; a balance below the smallest withdrawal does not stop a closure being scheduled, since the closing wallet may then withdraw all of it, Decision #764, but the erasure, `p_final`, waits for an empty wallet) · for `freelancer_profile` only, `owns_teams` (an active owner seat on a team that is not archived: a team needs the freelancer persona, #610 (A), ERA3) · for `account` only, `active_projects` (owned, active / on hold) and `owns_workspaces` (an active owner seat on a live team, business or enterprise). |
| `org.get_account_lifecycle()` | `jsonb` | `{is_freelancer, has_freelancer_profile, freelancer_removal, account_deletion, freelancer_blockers, account_blockers, windows: {freelancer_profile_days, erasure_days}}`; a request reads `{id, scope, status, requested_at, scheduled_for, explicit}` (`org.fn_deletion_request_json`). `windows` is what scheduling would wait now (`org.fn_erasure_window`), so Settings states the dials, never a constant. `seats` is `{freelancer_profile, account}`, each a list of `{kind, handle, name}` from `org.fn_erasure_seats`: the seats each scope would leave (ERA3, #623). `erasure_check` says how an erasure asks the person to confirm it is them (Decision #743): `code` with a verified factor, else `password` with a password, else `google` with a Google identity, else `password`; `security.fn_assert_erasure_reauth` is the gate. |
| `org.schedule_freelancer_removal(p_confirmation, p_explicit boolean DEFAULT false)` | `jsonb` | Requires `CONFIRM`; `already_scheduled` · `not_freelancer` · `blocked`. Pauses the person's own published listings and unpublishes their own services (ids recorded in `metadata`), sets `is_freelancer = false`, returns the session context to personal, leaves every team seat (`org.fn_leave_all_seats`, #610 (A); the business and enterprise seats stay), and schedules the erasure. `p_explicit` false is a switch to client, restorable, after the `erasure_freelancer_profile_days` dial (**90**); true is an explicit erasure of the seller data, after `erasure_account_days` (**30**, never longer), recorded as `metadata.explicit` (Decision #336, ruling I1 (b); ERA2, Decision #620). `metadata` also records `window_days`, `window_fallback` and `seats_left`. The explicit erasure asks, after the blockers, `security.fn_assert_erasure_reauth()`: the step-up (`PT401`; Decision #729), and for a person without an authenticator a password or Google sign-in from the step-up window (`P0001 reauth_required`; Decision #743); a switch to client asks nothing. |
| `org.schedule_account_deletion(p_confirmation)` | `jsonb` | Requires `CONFIRM`; `already_scheduled` · `blocked`. Leaves every team, business and enterprise seat (`org.fn_leave_all_seats`, ruling I1 (c); `metadata.seats_left`), pauses listings, hides the profile (`visibility = 'private'`, the prior value recorded) and schedules the erasure after the `erasure_account_days` dial (**30**, never longer; `window_days`, `window_fallback` in `metadata`). After the blockers it asks `security.fn_assert_erasure_reauth()`: the step-up (`PT401`; Decision #729), and for a person without an authenticator a password or Google sign-in from the step-up window (`P0001 reauth_required`; Decision #743), which the route makes when they confirm. Erasure is never behind turning two-step on. |
| `org.fn_erasure_window(p_user, p_class)` | `jsonb` | `{days, fallback}` for `erasure_freelancer_profile` or `erasure_account` (any other class raises `22023`): `security.fn_retention_period` with the person's confirmed country (`org.user_preferences.country`) as the override key. A missing or invalid dial gives **30** days, and so does an `erasure_account` dial above 30 (GDPR Art. 12(3)); either way `fallback` is true. `STABLE`; internal. |
| `org.cancel_deletion_request(p_scope)` / `org.fn_cancel_deletion(p_user, p_scope)` | `jsonb` / `boolean` | Republishes exactly what was paused, restores the persona (freelancer scope) or the visibility (account scope), and marks the request `cancelled`. `not_scheduled` · `scope_invalid`. |
| `org.fn_pause_personal_listings` / `org.fn_restore_personal_listings` | `jsonb` / `void` | The pause and its inverse — personal listings only (`owner_team_id IS NULL`); team listings belong to the team. |
| `org.fn_erase_freelancer_profile(p_user)` | `void` | The seller half. Archives the personal listings (terminal), unpublishes services, clears the seller profile's skills, hire intake and identity reference, sets it unavailable, deletes the portfolio (`org.portfolios`), and forgets the seller row in search (`fn_erase_search_profile`, `freelancer`). Standing, reviews and money records stay. Idempotent. |
| `org.fn_erase_account(p_user)` | `void` | First the legal hold (`security.fn_capture_legal_hold`, ERA4, Decision #631: the identity set into Vault before anything is blanked, for a person with money or KYC records), then the seller half, then everything the classification below marks ERASE (ERA1, Decision #616): profile content, saved lists, follows (both directions), preferences, handle history and verification tokens are deleted; seat titles cleared; the newsletter rows on the person's addresses deleted, or blanked and made ineligible where the provider holds a contact (so `newsletter-provider-sync` deletes the provider's copy); messages, files, community posts, connections and search history (helpers below); the profile becomes an anonymous tombstone (`deleted-<id>` handle, names, copy, location, photos cleared, private, DOB `1900-01-01`), addresses anonymised; in GoTrue the email, phone, metadata, password hash and every pending token are scrubbed, the account banned, and identities, sessions, refresh tokens, MFA factors, one-time tokens, flow state and any WebAuthn and OAuth rows deleted. Data exports (Decision #450): an open request fails `account_erased`, a ready archive's `expires_at` comes forward to now so the export job removes it; the same for each audit pack the person requested (LEGAL LG5, #646). HOLD and KEEP-ANONYMISED rows are untouched. Every step re-checks what it changes, so a second run changes nothing. |
| `org.fn_erase_messages(p_user)` | `void` | Outside a dispute hold, each message the person sent reads as deleted (body, formatting, attachments flag, audio, contact flags cleared; `deleted_at` set; its pin removed), its attachment links are deleted, and the words of its revisions emptied: the one change `comms.tg_message_revisions_append_only` allows, while this sets `org.erasure_subject` for its transaction (owner ruling, #616). Deletes the person's reactions, pins, favourites, read marks, auto-replies, address suppressions, devices, notifications, deliveries, queue rows, digests and notification settings. |
| `org.fn_erase_files(p_user)` | `void` | The person's own files (`owner_type = 'user'`) that nothing holds: soft-deleted, with display and original names set to `erased`, metadata, star and link facet cleared. The storage path stays until the erasure sweep has confirmed the file's bytes gone (it needs the path to find them), then `security.scrub_erased_paths` makes it the row's id and each WebP tier's `<id>/<tier>` (PRD-C39, Decision #741). Their folders are soft-deleted and renamed `erased`; every share link they made is revoked. |
| `org.fn_erase_search_profile(p_user, p_types text[])` | `void` | Ruling I1 (d), SEC G16: the person's `search.profiles_index` rows of the types named leave discovery (`is_active` false) with no vectors, text or metadata; their `search.talent_signals` are deleted. |
| `org.fn_erasure_message_held(p_table, p_message_id)` | `boolean` | A stage room's message once that stage has a dispute (the Evidence Vault freezes those rooms). A DM is never held. |
| `org.fn_erasure_file_held(p_item_id)` | `boolean` | `files.fn_item_bytes_held` (FL1's list), or a project's file (`projects.project_attachments`, a ticket's file in `projects.ticket_attachments` (Decision #679), a project's NDA, a project's custom contract in `projects.project_terms` (Decision #671), `comms.channel_files`), or an attachment of a held message. |
| `org.fn_purge_due_deletions(p_limit = 100)` | `integer` | The sweep: every due `scheduled` request (`FOR UPDATE SKIP LOCKED`); one whose blockers came back is deferred (`metadata.deferred_by`), not forced. Each completed request writes its tombstone to `security.erasure_log` in the same transaction (ERA4, Decision #631). Reached by the service role through `security.purge_due_account_deletions`; the erased files' bytes through `security.claim_erased_objects` (`security/Functions.md`). |

`org.enable_freelancer_profile` cancels an open `freelancer_profile` request (becoming a freelancer again
inside the window restores everything) and refuses while an `account` deletion is scheduled.

### What an erasure reaches (ERA1, Decision #616)

Decision #336 ruling I1 and `finance-model.md` §17 (⚖️ pending counsel) set the classes;
`supabase/probes/account_erasure_scope.sql` holds the same lists and is the contract. It fails on any
foreign key onto `org.users_public`, `auth.users` or `org.freelancer_profiles` (outside GoTrue's own
schema) that the lists do not name, so a new table cannot dodge erasure: classify it here and in the
probe, and make the erasure reach it if it is ERASE.

- **ERASE**: the person's own rows. Deleted when nothing else hangs off them, otherwise blanked in place
  so other people's threads, boards and ledgers keep their shape.
- **HOLD**: kept whole for its retention class, linked only to the tombstone. Money (ledger, escrow,
  payouts, invoices, orders, fees: 7 years after the financial year), the AML signals (#529), disputes
  with their evidence and the stage rooms they freeze (6 years after close), consent and acceptances
  (`org.legal_acceptances`, #446, #534: the life of the account plus 6 years), security and audit logs
  (12 months: `security-log-retention` blanks `security.audit_logs`' network detail and deletes GoTrue's trail, ERA2, #620, and since PRD-C41 (Decision #741) deletes `ops.log_entries`, `integrations.connection_audit` and `integrations.plugin_audit` rows and blanks `scheduling.call_audit`'s person and words, each rule named in its schema's Functions.md), presence, moderation records (`ops.reports`) and sent `/contact` requests
  (FL1's legal record, #564). The last two have no period yet (⚖️ counsel).
- **KEEP-ANONYMISED** (`KEEP` in the probe): other people's evidence, kept and naming the person only by
  the tombstone: reviews and Standing (#156 (a)), and the work, rooms, quotes and workspaces they took
  part in.
- **CAPTURE** (IDENTITY ERA4, Decision #631): rows the erasure itself writes. `org.fn_erase_account`
  first captures the legal hold (`security.legal_hold_identities` plus one Vault secret holding the
  identity set, for a person with money or KYC records; `security.fn_capture_legal_hold`), and the sweep
  logs the tombstone (`security.erasure_log`, then `erasure_log_exports` once the external bucket
  confirms it). The hold is destroyed by `security-legal-hold-purge` when its classes have passed
  ([security/Functions.md](../security/Functions.md) § The legal hold, the erasure tombstone and the
  restore replay); the tombstone holds no personal data. No class check of the probe reads them;
  `supabase/probes/legal_hold_vault.sql` is their contract.

**The lawful hard deletes**, each under the §17 class "messages, files and profiles not under a hold:
erased with the account" unless noted: `org.education_entries`, `experience_entries`, `certifications`,
`user_languages`, `user_skills`, `portfolios`, `profile_links`, `profile_showcase_items`,
`profile_settings`, `user_bookmarks`, `user_bookmark_collections`, `recent_views`, `profile_follows`, `person_blocks`,
`user_preferences`, `handle_changes`, `email_verification_tokens`; `projects.user_preferences`,
`view_reads`; `reviews.review_reminders`; `scheduling.event_reminders`; `comms.message_attachments` (an
erased message's links), `message_pins`, `message_reactions`, `message_favorites`,
`project_channel_reads`, `auto_responses`, `channel_suppressions`, `notification_queue`,
`notification_deliveries`, `notifications`, `notification_digests`, `notification_type_mutes`,
`notification_category_prefs`, `notification_prefs`, `device_tokens`; `community.newsletter_subscriptions`
(a row the provider never received); `integrations.user_connections` (its secrets, sync state, webhook
subscriptions and event mirrors cascade) and `consent_states`; `security.session_context`;
`search.query_logs` (§17 "search query logs: erased with the account"), `search.user_affinity` and
`search.talent_signals` (derived data, the §5.4 exception); `ops.refusal_counts` (the person's own
Tier 1 refusal counts, T&S P1d); and GoTrue's credentials (#156 (a)):
`auth.identities`, `sessions`, `refresh_tokens`, `mfa_factors` (their `mfa_challenges` cascade),
`one_time_tokens`, `flow_state`, and `webauthn_credentials`, `webauthn_challenges`,
`oauth_authorizations` and `oauth_consents` where the GoTrue version has them. Deleting a connection
ends Projective's own access; before it does, the erasure copies the connection's sealed OAuth tokens
to `integrations.erased_grants`, which names no person, and the erasure sweep revokes the grant at the
provider after the run's erasures, then deletes the copy (PRD-C38, Decision #741). An API secret
is never copied.

**The classification.** One row per table. `†` marks a person column with no foreign key (a polymorphic
owner or subject). Columns not listed are not people.

| Table | ERASE | HOLD | KEEP-ANONYMISED | Why |
| :---- | :---- | :--- | :-------------- | :-- |
| `analytics.daily_rollups` |  |  | `subject_id†` | derived counters, recomputed |
| `analytics.events` |  |  | `actor_user_id`, `subject_id†` | other people's record that names the person |
| `catalogue.articles` |  |  | `owner_user_id` | the catalogue buyers' orders and saves reference (the seller half archives or unpublishes it) |
| `catalogue.collections` |  |  | `owner_user_id` | the catalogue buyers' orders and saves reference (the seller half archives or unpublishes it) |
| `catalogue.entitlements` |  | `holder_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `catalogue.listings` |  | `takedown_by` | `owner_user_id` | the catalogue buyers' orders and saves reference (the seller half archives or unpublishes it); the operator who set a copyright takedown hold is a moderation record (MARKETPLACE SC8) |
| `catalogue.products` |  |  | `owner_user_id` | the catalogue buyers' orders and saves reference (the seller half archives or unpublishes it) |
| `catalogue.sale_requests` |  |  | `client_user_id`, `decided_by`, `requested_by` | a quote or sale others negotiated |
| `comms.auto_responses` | `user_id` |  |  | the person's words (blanked outside a dispute hold) |
| `comms.channel_suppressions` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `comms.device_tokens` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `comms.dm_messages` | `sender_user_id` |  |  | the person's words (blanked outside a dispute hold) |
| `comms.dm_participants` |  |  | `user_id` | a conversation's membership and shape |
| `comms.dm_thread_projects` |  |  | `brought_in_by`, `taken_out_by` | a conversation's membership and shape |
| `comms.dm_threads` |  |  | `created_by_user_id`, `owner_entity_id†` | a conversation's membership and shape |
| `comms.message_favorites` | `user_id` |  |  | preferences and saved lists (deleted) |
| `comms.message_pins` | `pinned_by_user_id` |  |  | preferences and saved lists (deleted) |
| `comms.message_reactions` | `user_id` |  |  | the person's words (blanked outside a dispute hold) |
| `comms.message_revisions` | `revised_by` |  |  | the person's words (blanked outside a dispute hold) |
| `comms.notification_category_prefs` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `comms.notification_deliveries` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `comms.notification_digests` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `comms.notification_prefs` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `comms.notification_queue` | `user_id` |  | `actor_user_id†` | notifications, devices and settings (deleted); other people's record that names the person |
| `comms.notification_type_mutes` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `comms.notifications` | `user_id` |  | `actor_user_id` | other people's record that names the person; notifications, devices and settings (deleted) |
| `comms.project_channel_participants` |  |  | `profile_id†` | a conversation's membership and shape |
| `comms.project_channel_reads` | `user_id` |  |  | preferences and saved lists (deleted) |
| `comms.project_messages` | `sender_user_id` |  |  | the person's words (blanked outside a dispute hold) |
| `community.feedback_ideas` | `author_id` |  | `team_response_by` | community posts (blanked) and newsletter (deleted, or blanked for the provider sync); an operator's action |
| `community.feedback_votes` |  |  | `user_id` | derived counters, recomputed |
| `community.help_feedback` | `user_id` |  |  | community posts (blanked) and newsletter (deleted, or blanked for the provider sync) |
| `community.newsletter_subscriptions` | `user_id` |  |  | community posts (blanked) and newsletter (deleted, or blanked for the provider sync) |
| `files.download_events` |  |  | `actor_user_id` | other people's record that names the person |
| `files.publication_screenings` |  |  | `actor_user_id` | the publication gate's audit of a refusal (T&S SN3) |
| `files.folders` | `owner_user_id` |  | `owner_entity_id†` | the person's library (soft-deleted, names cleared, bytes swept); a workspace's own record |
| `files.item_grants` |  |  | `granted_by`, `revoked_by` | other people's record that names the person |
| `files.items` | `owner_user_id` |  | `owner_entity_id†` | the person's library (soft-deleted, names cleared, bytes swept); a workspace's own record |
| `files.share_links` | `created_by` |  |  | share links (revoked) |
| `files.storage_usage` |  |  | `owner_id†` | derived counters, recomputed |
| `finance.allowance_ledger` |  | `subject_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.allowance_periods` |  | `subject_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.aml_signals` |  | `subject_user_id` |  | AML signals (#529) |
| `finance.baskets` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.buyer_details` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.card_refunds` |  | `requested_by` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.contribution_agreements` |  | `member_user_id` |  | split history (RESTRICT, #614) |
| `finance.deposit_rules` |  | `created_by` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.dispute_evidence` |  | `submitted_by` |  | dispute record and evidence (6 years after close) |
| `finance.dispute_messages` |  | `sender_user_id` |  | dispute record and evidence (6 years after close) |
| `finance.dispute_offers` |  | `accepted_by`, `proposed_by` |  | dispute record and evidence (6 years after close) |
| `finance.disputes` |  | `resolved_by`, `opened_by_profile†` |  | dispute record and evidence (6 years after close) |
| `finance.entitlement_grants` |  | `granted_by`, `subject_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.escrows` |  | `payer_user_id`, `payee_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.fx_conversions` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.fx_quotes` |  | `created_by`, `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.inbound_payments` |  | `created_by` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.income_smoothing` |  | `user_id` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.invoices` |  | `issue_from_profile†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.ledger_audit` |  | `actor_user_id` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.negotiated_rates` |  | `approved_by`, `subject_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.orders` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.payment_methods` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.payout_accounts` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.payout_schedules` |  | `created_by`, `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.payout_splits` |  | `member_user_id` |  | split history (RESTRICT, #614) |
| `finance.pot_movements` |  | `actor_user_id` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.processor_customers` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.ratings` |  | `rater_profile†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.saved_cards` |  | `created_by_user_id`, `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.spend_approvals` |  | `approver_user_id`, `requested_by` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.spending_limits` |  | `member_user_id` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.split_rules` |  | `finder_user_id` |  | split history (RESTRICT, #614) |
| `finance.statements` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.stripe_reconciliation_items` |  | `resolved_by` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.subscription_events` |  | `subject_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.subscriptions` |  | `profile_id†`, `subject_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.tax_calculations` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.vault_permissions` |  | `granted_by`, `member_user_id` |  | split history (RESTRICT, #614) |
| `finance.verification_cases` |  | `subject_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `finance.wallets` |  | `owner_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `integrations.connection_audit` |  | `user_id` |  | security and audit log (12 months; `security-log-retention` deletes the row, PRD-C41) |
| `integrations.consent_states` | `user_id` |  |  | connections and their secrets (deleted) |
| `integrations.plugin_audit` |  | `user_id` |  | security and audit log (12 months; `security-log-retention` deletes the row, PRD-C41) |
| `integrations.plugin_installations` | `installer_user_id`, `owner_id†` |  |  | personal plugin installs (revoked) |
| `integrations.plugin_versions` |  |  | `reviewed_by` | an operator's action |
| `integrations.plugins` |  |  | `developer_user_id` | other people's record that names the person |
| `integrations.user_connections` | `user_id` |  |  | connections and their secrets (deleted; the sealed OAuth tokens wait in `integrations.erased_grants` for the provider's revocation, PRD-C38) |
| `marketplace.promotion_daily` · `promotion_slots` · `promotion_rate_cards` |  |  |  | no person in them |
| `marketplace.promoted_placements` |  | `sponsor_user_id`, `entity_id†` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `marketplace.promotion_events` | `viewer_user_id` |  |  | viewing history (blanked in place: a click stays as the seller's count and charge, with nobody named) |
| `marketplace.promotion_mutes` | `viewer_user_id` |  | `entity_id†` | preferences and saved lists (deleted) |
| `marketplace.quote_events` |  |  | `actor_user_id` | a quote or sale others negotiated |
| `marketplace.quote_offers` |  |  | `author_user_id` | a quote or sale others negotiated |
| `marketplace.quote_requests` |  |  | `host_user_id`, `requester_user_id` | a quote or sale others negotiated |
| `marketplace.service_blueprints` |  |  | `freelancer_profile_id` | the catalogue buyers' orders and saves reference (the seller half archives or unpublishes it) |
| `ops.admin_users` |  |  | `granted_by`, `user_id` | an operator's action |
| `ops.contact_requests` |  | `user_id` |  | a sent /contact request (FL1 #564 legal record; ⚖️ period with counsel) |
| `ops.log_entries` |  | `user_id` |  | security and audit log (12 months; `security-log-retention` deletes the row, PRD-C41) |
| `ops.refusal_counts` | `user_id` |  |  | the person's own Tier 1 refusal counts, no text (deleted; T&S P1d, ruling T4) |
| `ops.reports` |  | `counter_notice_by`, `reported_user_id`, `reporter_user_id`, `resolved_by`, `reported_subject_id†` |  | moderation record, a seller's counter-notice included (MARKETPLACE SC8) (⚖️ period with counsel) |
| `org.business_members` |  |  | `invited_by`, `user_id` | workspace seat or ownership history (titles cleared; the seat is left when the erasure is scheduled, ERA3, #623) |
| `org.business_profiles` |  |  | `owner_user_id` | a workspace's own record |
| `org.certifications` | `user_id` |  |  | profile content (deleted) |
| `org.create_mastery` |  |  | `subject_id†` | reviews and Standing (#156 (a)) |
| `org.data_export_requests` |  |  | `user_id` | the record that an erasure or an export ran |
| `org.deletion_requests` |  |  | `user_id` | the record that an erasure or an export ran |
| `org.education_entries` | `user_id` |  |  | profile content (deleted) |
| `org.email_verification_tokens` | `user_id` |  |  | credentials and tokens (deleted) |
| `org.enterprise_members` |  |  | `invited_by`, `user_id` | workspace seat or ownership history (titles cleared; the seat is left when the erasure is scheduled, ERA3, #623) |
| `org.enterprises` |  |  | `owner_user_id` | a workspace's own record |
| `org.entity_achievements` |  |  | `subject_id†` | reviews and Standing (#156 (a)) |
| `org.entity_standing` |  |  | `subject_id†` | reviews and Standing (#156 (a)) |
| `org.experience_entries` | `user_id` |  |  | profile content (deleted) |
| `org.freelancer_profiles` | `user_id` |  |  | the tombstone itself, blanked |
| `org.handle_changes` | `user_id` |  |  | profile content (deleted) |
| `org.legal_acceptances` |  | `user_id` |  | consent and acceptances (#446, #534; life of the account + 6 years) |
| `org.org_invitations` |  |  | `inviter_user_id`, `revoked_by`, `target_user_id` | a workspace's own record |
| `org.org_invite_links` |  |  | `created_by`, `revoked_by` | a workspace's own record |
| `org.org_join_requests` |  |  | `requester_user_id`, `responded_by` | a workspace's own record |
| `org.person_blocks` | `blocked_user_id`, `blocker_user_id` |  |  | preferences and saved lists (deleted; Decision #749) |
| `org.portfolios` | `user_id` |  |  | profile content (deleted) |
| `org.profile_follows` | `follower_user_id`, `target_entity_id†` |  |  | preferences and saved lists (deleted) |
| `org.profile_links` | `profile_id†` |  |  | profile content (deleted) |
| `org.profile_settings` | `owner_id†` |  |  | preferences and saved lists (deleted) |
| `org.profile_showcase_items` | `created_by`, `owner_id†` |  |  | profile content (deleted) |
| `org.quality_streaks` |  |  | `subject_id†` | reviews and Standing (#156 (a)) |
| `org.recent_views` | `user_id` |  | `entity_id†` | preferences and saved lists (deleted); other people's record that names the person |
| `org.standing_events` |  |  | `subject_id†` | reviews and Standing (#156 (a)) |
| `org.standing_refresh_queue` |  |  | `subject_id†` | reviews and Standing (#156 (a)) |
| `org.team_members` |  |  | `invited_by`, `user_id` | workspace seat or ownership history (titles cleared; the seat is left when the erasure is scheduled, ERA3, #623) |
| `org.teams` |  |  | `owner_user_id` | a workspace's own record |
| `org.user_bookmark_collections` | `user_id` |  |  | preferences and saved lists (deleted) |
| `org.user_bookmarks` | `user_id` |  | `entity_id†` | preferences and saved lists (deleted); other people's record that names the person |
| `org.user_emails` | `user_id` |  |  | the tombstone itself, blanked |
| `org.user_languages` | `user_id` |  |  | profile content (deleted) |
| `org.user_preferences` | `user_id` |  |  | preferences and saved lists (deleted) |
| `org.user_presence` | `user_id` |  |  | the hand-set status and its note (deleted, #741) |
| `org.user_skills` | `user_id` |  |  | profile content (deleted) |
| `org.users_public` | `user_id` |  |  | the tombstone itself, blanked |
| `projects.cohort_memberships` |  |  | `user_id` | the work other people did (projects, tickets, stages, history) |
| `projects.cohort_seat_holds` |  |  | `user_id` | the work other people did (projects, tickets, stages, history) |
| `projects.cohorts` |  |  | `opened_by` | the work other people did (projects, tickets, stages, history) |
| `projects.fair_exit_windows` |  | `opened_by` |  | money: ledger, escrow, payouts, invoices, orders, fees (7 years after the financial year) |
| `projects.audit_packs` |  |  | `requested_by`, `subject_user_id` | the record that an audit pack was asked for (LEGAL LG5, #646); an open one fails and a ready one's archive is removed at erasure |
| `projects.ip_transfer_deeds` |  | `assignee_user_id`, `assignor_user_id` |  | IP chain of title: the signed transfer records (LEGAL LG4, #643; held as contract evidence, life of the account + 6 years) |
| `projects.lesson_progress` |  |  | `user_id` | the work other people did (projects, tickets, stages, history) |
| `projects.maintenance_contracts` |  |  | `freelancer_profile_id` | the work other people did (projects, tickets, stages, history) |
| `projects.project_activity` |  |  | `actor_user_id`, `entity_id†` | the work other people did (projects, tickets, stages, history) |
| `projects.project_applications` |  |  | `applicant_user_id`, `applicant_profile_id†` | the work other people did (projects, tickets, stages, history) |
| `projects.project_attachments` |  |  | `carried_by` | the work other people did (projects, tickets, stages, history) |
| `projects.project_invitations` |  |  | `inviter_user_id`, `target_user_id` | the work other people did (projects, tickets, stages, history) |
| `projects.project_participants` |  |  | `profile_id†` | the work other people did (projects, tickets, stages, history) |
| `projects.project_status_history` |  |  | `actor_user_id` | the work other people did (projects, tickets, stages, history) |
| `projects.project_terms` |  | `contract_acknowledged_by` |  | consent and acceptances: the custom-contract statement the client confirmed (#778; life of the account + 6 years, as `org.legal_acceptances`) |
| `projects.projects` |  |  | `client_user_id`, `owner_user_id` | the work other people did (projects, tickets, stages, history) |
| `projects.service_instantiations` |  |  | `owner_user_id` | the work other people did (projects, tickets, stages, history) |
| `projects.session_attendance` |  | `user_id` |  | presence (13 months, its own job) |
| `projects.session_file_reveals` |  |  | `revealed_by` | the work other people did (projects, tickets, stages, history) |
| `projects.stage_assignments` |  |  | `assigned_by`, `freelancer_profile_id` | the work other people did (projects, tickets, stages, history) |
| `projects.stage_invite_links` |  |  | `created_by`, `revoked_by` | the work other people did (projects, tickets, stages, history) |
| `projects.stage_revision_requests` |  |  | `requested_by` | the work other people did (projects, tickets, stages, history) |
| `projects.stage_submissions` |  |  | `reviewed_by`, `submitted_by` | the work other people did (projects, tickets, stages, history) |
| `projects.ticket_attachments` |  |  | `added_by` | the work other people did (projects, tickets, stages, history) |
| `projects.ticket_history` |  |  | `actor_id` | the work other people did (projects, tickets, stages, history) |
| `projects.tickets` |  |  | `current_assignee_id`, `owner_user_id`, `pinned_assignee_id` | the work other people did (projects, tickets, stages, history) |
| `projects.user_preferences` | `user_id` |  |  | preferences and saved lists (deleted) |
| `projects.view_reads` | `user_id` |  |  | preferences and saved lists (deleted) |
| `projects.waitlists` |  |  | `user_id` | the work other people did (projects, tickets, stages, history) |
| `reviews.client_trust_consents` |  | `user_id`, `subject_id†` |  | consent and acceptances (#446, #534; life of the account + 6 years) |
| `reviews.client_trust_scores` |  |  | `subject_id†` | reviews and Standing (#156 (a)) |
| `reviews.entity_reviews` |  |  | `hidden_by`, `reply_user_id`, `reviewer_user_id`, `target_entity_id†` | reviews and Standing (#156 (a)) |
| `reviews.review_reminders` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `scheduling.call_attendance` |  | `user_id` |  | presence (13 months, its own job) |
| `scheduling.call_audit` |  | `actor_user_id` |  | security and audit log (12 months; `security-log-retention` blanks `actor_user_id` and `detail`, PRD-C41) |
| `scheduling.discovery_calls` |  |  | `host_user_id`, `requester_user_id` | other people's record that names the person |
| `scheduling.event_attachments` |  |  | `added_by` | other people's record that names the person |
| `scheduling.event_attendees` |  |  | `user_id` | other people's record that names the person |
| `scheduling.event_history` |  |  | `actor_user_id` | other people's record that names the person |
| `scheduling.event_reminders` | `user_id` |  |  | notifications, devices and settings (deleted) |
| `scheduling.event_reschedules` |  |  | `decided_by_user_id`, `opened_by_user_id` | other people's record that names the person |
| `scheduling.events` |  |  | `created_by` | other people's record that names the person |
| `scheduling.presence_events` |  | `user_id` |  | presence (13 months, its own job) |
| `scheduling.reschedule_proposals` |  |  | `proposed_by_user_id` | other people's record that names the person |
| `scheduling.room_registrants` |  | `user_id` |  | presence (13 months, its own job) |
| `scheduling.schedules` |  |  | `owner_id†` | other people's record that names the person |
| `search.interest_events` | `user_id` |  | `entity_id†` | search history and vectors (I1 (d)); derived counters, recomputed |
| `search.profiles_index` | `entity_id†` |  |  | search history and vectors (I1 (d)) |
| `search.query_logs` | `user_id` |  |  | search history and vectors (I1 (d)) |
| `search.talent_signals` | `entity_id†` |  |  | search history and vectors (I1 (d)) |
| `search.user_affinity` | `user_id` |  |  | search history and vectors (I1 (d)) |
| `security.audit_logs` |  | `user_id`, `actor_profile_id†`, `entity_id†` |  | security and audit log (12 months: `security-log-retention` blanks the IP and device, ERA2, #620) |
| `security.erasure_log` |  |  |  | CAPTURE `subject_id†`: the erasure tombstone, no personal data (ERA4, #631) |
| `security.erasure_log_exports` |  |  |  | CAPTURE `subject_id†`: the bucket's confirmation of a tombstone (ERA4, #631) |
| `security.legal_hold_identities` |  |  |  | CAPTURE `subject_id`: the legal hold, captured before the erasure and purged under the legal-hold class (ERA4, #631) |
| `security.penalties` |  | `issued_by`, `subject_id†` |  | moderation record (⚖️ period with counsel) |
| `security.session_context` | `user_id`, `active_profile_id†` |  |  | session state (deleted) |

---

## 📦 Data export (migration `00001061_functions_org_data_export.sql`, Decision #450)

A person's copy of their own data. The two person doors are `SECURITY DEFINER`, act on `auth.uid()`
alone and are granted to `authenticated`; every `fn_*` helper and collector is service-role only
(the job reaches them through the `security` doors, `security/Functions.md`). Refusals are the
exception message under SQLSTATE `P0001` (`DataExportRefusal`): `account_closing` · `already_pending` ·
`rate_limited` (DETAIL = when the next may be filed) · `reauth_required`; no subject → `28000`, no
profile → `42501 'profile_required'`. The request door takes the same `account-lifecycle` advisory lock
as scheduling an erasure, so the two never interleave. Constants mirrored by `DATA_EXPORT_POLICY`.

| Function | Returns | Does / refuses |
| :-- | :-- | :-- |
| `org.fn_session_signed_in_at()` | `timestamptz` | The newest `amr[].timestamp` on the verified access token (`auth.jwt()`): when the session signed in, by any method. A refresh keeps it; NULL without `amr`. |
| `org.fn_data_export_state(p_user)` | `jsonb` | `{latest, next_request_at, sign_in_fresh, account_closing}`. `latest` is the newest request; a `ready` one past `expires_at` reads `expired`. `next_request_at` is the newest non-failed request + 24 h while in the future. `sign_in_fresh` = signed in within 10 minutes. |
| `org.get_data_export()` | `jsonb` | The caller's state. |
| `org.request_data_export()` | `jsonb` | Files a `pending` request and audits `account.data_export_requested`; refuses, in this order, `account_closing` (an account erasure is scheduled) · `already_pending` (one is `pending`/`building`) · `rate_limited` (a non-failed request inside 24 h) · `reauth_required` (no sign-in in the last 10 minutes) — the sign-in is asked for only once nothing else refuses. Minors may request. Answers the state. |
| `org.fn_fail_data_export(p_request, p_reason)` | `void` | Fails an open request, tells the person in-app (`account.data_export_failed`, unless `account_erased`) and audits it. |
| `org.fn_export_own_project_ids(p_user)` | `SETOF uuid` | Projects held personally: owned outside any workspace, or bought as the client. |
| `org.fn_export_<domain>(p_user)` | `jsonb` | One collector per archive domain — `profile` · `emails` · `preferences` · `projects` · `contributions` · `messages` · `files` · `wallet` · `invoices` · `reviews` · `saved` · `calendar` · `notifications` · `search` · `security` — each selecting its columns by name (`DATA_EXPORT_DOMAIN_SCHEMAS`; `profile`'s roles and education carry `start_month` / `end_month` beside their years, its certifications `issued_month` / `expires_month` (Decision #695) and `credential_id` and `certificate_file_id` — the attached proof, named by the `id` of its entry in `files`, Decision #694). Never: credentials or secrets (tokens, hashes, passcodes, share slugs, provider references, embeddings, storage paths), other people's messages, or another person's id on a shared row; other people appear only as thread participants' @handles. `messages` is what the person sent plus the metadata of every conversation they are in; `wallet` is their own `user`/`freelancer` wallets only; `files` lists their personal files with checksums, never bytes; `reviews` is everything they wrote, and only the VISIBLE reviews others wrote about them or their listings (a withdrawn or hidden review leaves the public part, Decision #487). |

---

## 🏅 Standing & progression (migration `20260724111000_standing_reputation.sql`)

All four mutating functions are `SECURITY DEFINER` with a pinned `search_path`, **`REVOKE`d from
`public`, and granted to `service_role` only** — Standing is earned, never client-written. The two
read helpers are granted to `authenticated`.

### Read helpers

- **`org.fn_level_for_score(score numeric, stages integer) → smallint`** — `STABLE`. The highest
  rung whose `min_score` **and** `min_completed_stages` are both satisfied; falls back to `1`.
  Mirrored exactly by the pure `levelForScore()` in `packages/types/org/standing.ts`.
- **`org.fn_standing_level(subject_type, subject_id) → smallint`** — `STABLE`, `SECURITY DEFINER`.
  The subject's current rung (default `1`). This is the single read the finance entitlement resolver
  uses to scale a plan value.

### Mutators

- **`org.fn_recompute_standing(subject_type, subject_id) → smallint`** — recomputes the composite
  from the stored inputs, persists `score`/`level`/`components`, appends an `org.standing_events`
  row (`promoted` / `demoted` / `recomputed`) and emits `standing.recomputed` (+
  `standing.level_changed` on a transition). Creates the `entity_standing` row on first call.

  Every weight is a `security.platform_params` dial (`standing_weight_*`, PM-WP5b, Decision #597 (C)),
  surfaced as points in `components` so the profile can explain the rung and the magnitudes can be
  re-fitted against `analytics.events`. A term's points are its weight's share of the weights' total,
  times 100, times its 0–1 figure (owner, #597 flag (c), Decision #609): while the seeded weights sum
  to 100 that is the weight itself, and raising a dial scales the others down rather than lifting the
  ceiling.

  | Component           | Seeded weight | Source                                                                  |
  | :------------------ | ------------: | :---------------------------------------------------------------------- |
  | `completion`        |            25 | `completion_rate`                                                       |
  | `on_time`           |            35 | `on_time_score` from the minimum history, else the baseline (efficiency; #767) |
  | `reviews`           |            20 | `client_rating_avg / 5` (the client track alone, Decision #489)         |
  | `dispute_free`      |            15 | `1 - dispute_rate`; 0 until the subject's first escrow (#489 (b))       |
  | `tenure`            |             5 | `min(tenure_days / 365, 1)`                                             |
  | `estimate_accuracy` |             0 | `estimate_accuracy` from the minimum history, else the baseline         |
  | `load_resilience`   |             0 | `load_resilience` from the minimum history, else the baseline           |
  | `penalty`           |             — | minus `penalty_severity`: active `trust_score` penalties (#629)         |

  An efficiency term reads the subject's own figure once the larger of `delivery_samples` and
  `on_time_samples` (which counts overdue work not yet sent, #767) reaches
  `standing_min_delivery_history` (5) and the deliveries carry it (a deadline, an estimate, both
  single and concurrent work); otherwise `org.fn_efficiency_baseline`. The same three terms at their
  weights write `reliability_efficiency` (on time alone while the others weigh 0), the composite COMMS
  SR4 ranks on. `peer_rating_avg` is reserved and never read or written (#489): a perfect record past
  the minimum history scores 100 and reaches Elite (92). `SECURITY DEFINER` pinned to
  `search_path = ''`, every name qualified; no client role executes it. Probes:
  `standing_reviews.sql`, `reliability_inputs.sql`.

- **`org.fn_refresh_standing_reviews(subject_type, subject_id) → smallint`** (Decision #489) — writes
  `client_rating_avg`, the Bayesian mean of the subject's visible, revealed reviews as a `freelancer`
  (or as a `team`: a team's and its members' reviews stay apart, #489 (c)) with finance-model §16.7's
  cold-start prior of 5 reviews at the provider-track corpus mean, and 0 until the first one (#489
  (a)); then runs `fn_recompute_standing` and returns the rung. A review write calls it for the
  reviewed subject only, through `reviews.fn_after_review_change` (`00001670`): a one-way submit, the
  reveal of a blind pair (`fn_reveal`, the second submit or the `reviews-reveal` job), and an edit,
  withdrawal or hide of a revealed review. No money door calls it (#58 (e), narrowed for reviews).
  The seed's first sweep (`11_standing.sql`) runs it for every subject. `SECURITY DEFINER`,
  `search_path = ''`; no client role executes it. Probe: `supabase/probes/standing_reviews.sql`.

- **`org.fn_award_achievement(subject_type, subject_id, code, source_ref) → boolean`** — idempotent.
  Returns `true` only on the **first** grant, so the caller can fire a celebration exactly once.
  Emits `achievement.awarded`.
- **`org.fn_touch_streak(subject_type, subject_id, kind, success) → integer`** — extends on a good
  outcome, resets to `0` on a bad one; maintains `best_count`. Emits `streak.extended` /
  `streak.broken`. Quality events only — there is no attendance streak.
- **`org.fn_record_mastery(subject_type, subject_id, category, p_tickets integer DEFAULT 1, p_on_time boolean DEFAULT true) → smallint`** —
  records one delivered stage and the tickets delivered in it against a CREATE category, then re-derives every category's `share_bp`
  (weighed by tickets, so specialisation reflects work delivered rather than stage count) and
  `mastery_level`. Emits `mastery.progressed`.

> **Marked, then swept (Decision #609, over #58 (e)'s daily sweep).** No trigger on the project tables
> runs Standing math: recomputing a composite inside a stage-approval transaction would couple money
> movement to reputation math (#489). A settled ticket or a completed stage only appends its providers
> to `org.standing_refresh_queue`, and the `org-refresh-standing` job refreshes them every 15
> minutes. A review recomputes its subject at once (#489). `standing_recompute_interval_hours` (24)
> is not read; `standing_demotion_grace_days` (default 30) is reserved for the anti-flapping guard on
> demotions.

### The delivery record and the Standing sweep (`00001030` §10 — PM-WP5b, Decision #609)

All `SECURITY DEFINER`, `SET search_path = ''`, revoked from `PUBLIC` · `anon` · `authenticated`;
the refresh and the sweep are also granted to `service_role`. Probes:
`supabase/probes/reliability_inputs.sql`, `reliability_lateness.sql`.

- **`org.fn_standing_dial(key, default) → numeric`** — a `security.platform_params` dial as a number,
  or the default.
- **`org.fn_efficiency_baseline(term) → numeric`** — an efficiency term's baseline (`on_time`,
  `estimate_accuracy`, `load_resilience`): the platform median over the subjects whose
  `delivery_samples` reach the minimum history and whose record carries the term, else
  `standing_efficiency_baseline` (0.5).
- **`org.fn_reliability_efficiency_baseline() → numeric`** — the newcomer's efficiency composite:
  each efficiency term at its baseline, weighted as `fn_recompute_standing` weighs them (on time alone
  while the other two weigh 0), so it equals what a recompute writes below the minimum history.
  `org.profiles_index` reads it for a seller with no Standing row (closing #615 flag (a)); a view's
  function calls are checked against its reader, so it is granted to `anon` and `authenticated`. It
  reads only platform-wide figures. Probe: `reliability_inputs.sql` region 11.
- **`org.fn_lateness_credit(days_late, days_promised) → numeric`** (`IMMUTABLE STRICT`, Decision #767) —
  the credit one delivery earns for its timing: 1 by the end of the due day, else
  1 ÷ (1 + days late ÷ √days promised), the promise counted as at least a day. `latenessCredit`
  (`@projective/types/org`) restates it, pinned by the contract test.
- **`org.fn_recency_weight(days_older, half_life, floor) → numeric`** (`IMMUTABLE`, Decision #767) — how
  much a past event counts beside the provider's latest delivery: 1 for it and anything since, halving
  every `half_life` days before it, never below `floor`; a half-life of 0 switches it off.
  `recencyWeight` restates it.
- **`org.fn_delivery_legs(subject_type, subject_id) → TABLE`** (Decision #767) — every stage of work the
  provider holds or delivered, one row per (ticket, stage), with `projects.fn_stage_work_clock`'s start,
  first submission and due day, whether it is delivered or overdue, and its days late. Two sources: the
  tickets they hold now (a team: the tickets on its seats), and stages a ticket has left whose base
  escrow was released to them (a person paid through a team: the stage they submitted), outside a Fair
  Exit and a paid revision. `working` marks work still in hand: `claimed` or `in_progress` on an active
  project (Decision #769). A personal project's work is never here. Probe: `reliability_lateness.sql`.
- **`org.fn_mark_overdue_standing() → integer`** (Decision #767) — appends the holder of every overdue
  ticket, and the teams seated on its stage, to `org.standing_refresh_queue`, since nothing else writes
  on the day a due date passes. Run by `org-mark-overdue-standing` (`9 0 * * *`, `00005060`).
- **`org.fn_refresh_delivery_inputs(subject_type, subject_id) → integer`** — re-derives a provider's
  delivery inputs from `org.fn_delivery_legs` and writes them (the backfill #58 (h) left open; the
  definitions the seed's first sweep uses). A `user` subject has no delivery record. Completion is
  delivered ÷ (delivered + dropped + lapsed claims × `standing_lapsed_claim_weight`), dropped being a
  Fair Exit with `past_due` set and no dispute; `on_time_score` is the mean `fn_lateness_credit`; both
  weigh each event by `fn_recency_weight`, and `on_time_rate` is the unweighted share sent on time.
  `stages_completed` counts the completed stages the subject held a seat on; a person's also counts the
  completed stages a team of theirs held a seat on where they have a delivered leg of their own, each stage
  once (Decision #772). Nothing else of the team's crosses over: `dispute_rate` reads only the escrows paid
  to the subject itself. Probe: `team_stage_credit.sql`.
  Writes `stages_completed`, `completion_rate`, `on_time_rate`, `on_time_score`, `dispute_rate`, `tenure_days`, `penalty_severity` (from
  `security.fn_standing_penalty`, the same sum the penalty trigger writes, Decision #629),
  `delivery_samples`, `on_time_samples`, `estimate_accuracy`, `load_resilience`, `busy_until`,
  `delivery_pace`, `delivery_ratio` and `delivery_refreshed_at`; returns the delivered tickets counted.
  It never recomputes the score.

  **The forecast inputs (Decision #769)**, read by search when a client gives a date and weighed nowhere
  in Standing:
  - `delivery_pace`: promised days delivered per day spent delivering, over the newest
    `delivery_forecast_sample` (20) deliveries that had a due day. A day with several in hand counts
    once, so somebody who works in parallel reads above 1. Clamped 0.25–10.
  - `delivery_ratio`: the median of days taken ÷ days promised over the same deliveries. Clamped 0.25–4.
    Both are 1 below `standing_min_delivery_history` (5) such deliveries.
  - `busy_until`: now plus the days of work still in hand ÷ `delivery_pace`; NULL with none. A dated
    piece counts the days left to its due day, at least one and never more than it was promised; an
    overdue one the days it is late, held to the same ceiling; an undated one `delivery_undated_work_days`
    (5) less the days it has been held, at least one.

  Probe: `supabase/probes/delivery_forecast.sql`.
- **`org.fn_record_settled_mastery(subject_type, subject_id) → integer`** — PM-WP5b step 6 (Decisions
  #416, #417): `org.fn_record_mastery` once for each of the subject's seats on a completed stage with
  a `create_category`, then stamps `stage_assignments.mastery_recorded_at`. It counts the tickets
  the subject delivered there (a person who delivered nothing records nothing, a team at least one); on time when none of
  their deliveries on the stage was late (Decision #767).
- **`org.fn_mark_ticket_standing()`** (trigger, `trg_ticket_mark_standing`) — a ticket whose status,
  holder, stage or archive changed, or a held ticket whose due date changed, appends its holder before and after, and every team seated on its stage,
  to the queue. A personal project marks nothing.
- **`org.fn_mark_stage_standing()`** (trigger, `trg_stage_mark_standing`) — a stage's first
  `completed_at` appends its seat holders and, for a team's seat, each member who sent work on the stage or
  holds a ticket on it (Decision #772).
- **`org.fn_refresh_marked_standing(limit) → integer`** — the sweep: for up to `limit` (200) marked
  subjects, oldest first, refresh the delivery inputs, record settled mastery and recompute, then
  delete exactly the marks it read. A transaction-scoped advisory lock holds one subject per sweep; a
  subject whose refresh fails keeps its marks and is logged as a WARNING. `NULL` sweeps them all.
  Run by `org-refresh-standing` (`12,27,42,57 * * * *`, `00005060`).

### Trust signals (`00001030` §9 — Decision #155)

All `SECURITY DEFINER`, `SET search_path = ''`, revoked from `PUBLIC` · `anon` · `authenticated` and
granted to `service_role` only. `org.fn_recompute_standing` calls the two refreshers at the end of
every recompute (the stamp for a `freelancer` subject only), so the sweep keeps both columns current.

- **`org.fn_refresh_active_adornments(subject_type, subject_id) → text[]`** — derives the earned
  trust signals from the delivery record (thresholds in [Tables.md](Tables.md#orgentity_standing)),
  stores the highest tier per dimension on `entity_standing.active_adornments` (only when it changed)
  and returns them. A `user` subject is cleared and returns `{}` — buyers are not gamified. The two
  50-stage signals count a person's stages from their own seats, not `stages_completed`: they promise a
  clean record of disputes and reviews, and a team's are not its member's (Decision #772).
- **`org.fn_verification_stamp(user_id) → text`** — `STABLE`. `vault_verified` when
  `freelancer_profiles.kyc_status = 'verified'` AND `payout_ready`; `id_verified` on KYC alone; else
  `none` (also for a person with no seller row).
- **`org.fn_refresh_verification_stamp(user_id) → text`** — writes that stamp onto the person's
  `freelancer` Standing row: an `INSERT … ON CONFLICT DO UPDATE` when there is a stamp to hold (so a
  row is never created just to say `none`), an `UPDATE` back to `none` otherwise. A row it creates
  has never been scored, so it also marks the subject in `org.standing_refresh_queue`: the Standing
  sweep replaces the `reliability_efficiency` default (0.5) with the baseline within 15 minutes
  (Decision #609, closing #615 flag (a)). Probe: `reliability_inputs.sql` region 10.
- **`org.trg_freelancer_profiles_verification_stamp() → trigger`** — attached `AFTER INSERT OR UPDATE
  OF kyc_status, payout_ready ON org.freelancer_profiles` (00001830); calls the refresher, so the
  crest moves in the same statement as the KYC webhook or `finance.sync_payout_account`.

---

## 🧭 Profile setup progress (`00001010` §2 — Decision #155)

- **`org.fn_compute_profile_setup_progress(user_id uuid) → jsonb`** — `STABLE`, `SECURITY DEFINER`,
  `SET search_path = ''`; granted to `authenticated` and `service_role`, revoked from `PUBLIC` and
  `anon`. The ONE completeness rule (reversing Decision #149(A)'s TypeScript rule). A caller may read
  only their own id (`42501` otherwise); the service role (no `auth.uid()`) may read anyone's. `NULL`
  when the person has no `org.users_public` row. Answers
  `{ score int, completed_keys text[], next_suggested_action text|null }`:

  | Key              | Weight | Done when                                                                                  |
  | :--------------- | -----: | :----------------------------------------------------------------------------------------- |
  | `account`        |     20 | a first or last name, a date of birth, and an address on the `auth.users` identity         |
  | `email_verified` |     10 | an `org.user_emails` row with `verified_at`                                                |
  | `skills`         |     10 | `freelancer_profiles.skills` or `users_public.interests` non-empty                         |
  | `avatar`         |     20 | `org.fn_has_profile_picture`: an uploaded photo or a renderable sign-in picture (#687 (h)) |
  | `profile_copy`   |     20 | a non-blank `headline` and `org.fn_bio_has_text(bio)`                                      |
  | `working_hours`  |     20 | a published `scheduling.schedules` row (`owner_type = 'user'`) with an active band         |

  The first three are what `/join` collects, so a finished sign-up reads **40**. The next action is
  the first that applies of: `verify_email` · a seller's `verify_identity` · `add_payout` (the
  No-Forever-Escrow earning gate) · `add_photo` · `write_profile` · `publish_hours` · `add_skills` ·
  `complete_account` · a buyer's `become_partner`; `NULL` when nothing is left.
- **`org.fn_bio_has_text(bio jsonb) → boolean`** — `IMMUTABLE`. Whether a story holds any text across
  the three stored shapes (`{ text }`, a Quill Delta `{ ops }`, `{ html }`) — the SQL twin of the
  profile service's `bioText`.
- **`org.fn_bio_text(bio jsonb) → text`** — `IMMUTABLE`, `search_path = ''`. The story as plain text
  across the same three shapes: tags and `&nbsp;` stripped, whitespace collapsed, trimmed; `''` when
  there is none. #670's Discovery Readiness measured a story's length with it; the Discovery Score
  (Decision #675) asks only `org.fn_bio_has_text`, so nothing in `search` calls it now.

---

## 👤 The public profile (`00001040`)

**Migration:**
[`00001040_functions_org_profiles.sql`](../../../supabase/migrations/00001040_functions_org_profiles.sql)
· **Grants:** [`00002510`](../../../supabase/migrations/00002510_permissions_function_grants.sql).

`/[handle]` resolves one of four entity kinds — an individual (`org.users_public`), a team, a business
or an enterprise — and paints the same page for all of them. Everything it reads and writes comes
through the definer functions below, and that is the security model, not a convenience: the entity
rows hold far more than a visitor may see (`users_public.dob`, a business's billing email, a team's
payout model) and RLS is ROW-level, so any policy that admits a visitor to a row admits them to every
column on it. These functions project only the public facts and decide visibility themselves. On the
write side, `org.users_public` and `org.freelancer_profiles` carry counters, ratings, KYC state and
capability flags beside the handful of owner-editable fields, and a row-level UPDATE policy cannot
tell `headline` from `rating_average` — so their client write policies are gone
([Policies.md](Policies.md)) and `org.save_profile` is the one door.

The owner vocabulary everywhere is `'user' · 'team' · 'business' · 'enterprise'`. Every function
pins `SET search_path = ''`. Every function returns **raw facts** (a bio document, skill labels,
language codes, storage **references**); the fat service maps them onto the `ProfileView` Zod SSOT, so
labels, tiers and URLs are decided once, in TypeScript
(`packages/backend/services/profile/live-profile.ts`).

### Predicates

| Function                                   | Grant                     | Answers                                                                                                                                                                                                                                                                                                               |
| :----------------------------------------- | :------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fn_profile_manages(owner_type, owner_id)` | revoked from every client | May the caller EDIT this profile? A user their own; a team or a business whoever holds the `edit_profile` workspace capability there (`org.fn_member_can` — the owner and admin presets, or a custom role or override that grants it; since 2026-09-28); an enterprise its owner or an admin member; a platform admin any. Deliberately narrower than membership.                                                                                                   |
| `can_manage_profile(owner_type, owner_id)` | `authenticated`           | The same predicate as an RPC, so the fat service can refuse an unauthorised media upload **before** it spends a decode on it.                                                                                                                                                                                         |
| `fn_profile_visible(owner_type, owner_id)` | `anon` · `authenticated`  | May the caller SEE it? Whoever manages it, plus: a `public`/`unlisted` individual; an `active` team that is `public`/`unlisted`, or its active member (Teams P1 pins it — a draft, archived or `invite_only` team is missing to everyone outside it on every reader, `supabase/probes/team_profile_visibility.sql`); an `active` business that is `public`/`unlisted`, or its active member (BP1, Decision #244 — a draft, archived or `invite_only` business is missing to everyone outside it, on its profile, every section read, `get_profile_cards` and its public schedule; probe `supabase/probes/business_public_profile.sql`); an `active` enterprise or its member. The enterprise arm answers `true` for any active enterprise id, so it confirms that one exists; that is **intended** (IW-L6, IDENTITY LOW1 item 8): an enterprise has no `visibility` column and no private page, so every active enterprise's `/@handle` page is public and the arm tells a caller nothing that page does not. A private enterprise page would need a visibility arm here, as teams and businesses have, and a ruling first. It is also the SELECT predicate on the profile ledgers (education, experience, languages, certifications, showcase, settings), and — through `scheduling.fn_schedule_is_public` (since 2026-09-28) — the reason a hidden profile's published schedule is not visitor-readable. |
| `fn_party_visible(user_id)`                | revoked from every client | May the caller see this person's identity CARD (name, handle, picture)? `fn_profile_visible('user', …)`, or a conversation, a notification they caused, a team, business or enterprise, or a project the two share (PRD-C26, Decision #481; the table under `get_party_cards` below). |
| `fn_resolve_profile(handle)`               | revoked from every client | `@handle` → `(owner_type, owner_id)`. Leading `@`s and case are ignored. The four namespaces are separate `UNIQUE` columns, so the tie-break is fixed: a person, then a team, a business, an enterprise. It ignores visibility, which is why it is internal.                                                         |

### Reads (`anon` · `authenticated`)

Every read answers **`NULL` for an unknown handle and for a profile the caller may not see alike**,
so a private profile's existence is never disclosed by a different answer. The fat service maps
`NULL` to 404 and a failed call to 503: "we could not ask" is never rendered as "nobody is here".

| Function                             | Returns                                                                                                                                                                                                                                                                                                                  |
| :----------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get_profile_owner(handle)`          | `{owner_type, owner_id}` — the cheap resolution the scheduling readers use to find an owner's schedule without the whole document.                                                                                                                                                                                       |
| `get_profile_view(handle)`           | The whole profile chrome in one call: identity, avatar and banner references (a person also answers `oauth_avatar` — the sign-in provider's picture, `avatar_url` then `picture` from `auth.users.raw_user_meta_data`, RAW, only while no photo is uploaded; the service renders it only through `resolveAvatarUrl`'s provider-host allowlist, so `/[handle]` shows the same picture the top bar does, Decision #687), the showcase (slot order, alt, references), the context-bar facts, the metrics strip and earned Standing, `client_trust` (`reviews.fn_client_trust_shown` for a business or a person, NULL below 3 provider reviews; Decision #486 (D)), the `verification_stamp` (a person's stored stamp; a business's or enterprise's `corporate_verified` derived from its own KYB; a team `none`) and a seller's unranked `adornments` (always `[]` for a buyer, business or enterprise — the service ranks and caps them), the owner's presentation switches, the seller's hire intake, a person's `presence` (`org.fn_profile_presence`: the whole document for the owner, `NULL` for anyone else while the status is hidden or the person is a minor; Decision #701), and the **viewer's** relationship to the profile (owner, follows). A business also answers its real `visibility`, a `workspace` object — `hidden_reason` (`archived` · `draft` · `invite_only`, in that precedence; `NULL` while anybody may open it, so only a member is ever told) and `viewer_edits` / `viewer_settings` (the viewer's OWN seat's `edit_profile` / `manage_settings` through `fn_member_can`, never the platform-admin arm) — and `contact` (`handle`, `name`): its owner, whom a Message reaches because a DM is person-to-person (BP1, Decision #244; probe `supabase/probes/business_public_profile.sql`). A team answers the same `workspace` (its own `hidden_reason` precedence over `org.teams`; `viewer_edits` = `edit_profile`, the owner and admin presets or a custom role that grants it, Decision #250 (b)) and `contact` (its owner) (Teams P1). A person and an enterprise carry neither key. A team's `standing` also carries `factors` — `stages_completed`, `completion_rate`, `on_time_rate`, `dispute_rate` from the team's own `org.entity_standing` row — once `stages_completed` reaches the volume floor of the ladder's first earned rung (`org.standing_levels` level 2's `min_completed_stages`, 5 in the seed), so one flawless engagement never publishes "100% on time"; absent below it, when the team has no row yet (its rung falls back to level 1), and always for a person, whose rates are not published (Teams P1). |
| `get_profile_experience(handle)`     | Career, education and certifications (individuals only). A role answers `start_year` · `start_month` · `end_year` · `end_month` · `is_current` (a month is 1–12 or `null` for the year alone); education answers `start_month` / `end_month` and a certification `issued_month` / `expires_month` beside their years the same way (Decision #695). Each row also answers its directory match (Decision #694): `organization_id` / `business_id`, `university_id`, `issuer_id` / `catalog_id`, with the match's `logo_domain` + `logo_path` (a public business's own `business_logo` and `business_slug`); a certification answers `credential_id`, and its `proof` `{id, name, mime_type}` to the OWNER alone — a visitor never learns a certificate file exists.                                                                                                                                                                                                                                                                 |
| `get_profile_reviews(handle, limit)` | The latest reviews of the profile (default 60), each with its author's card. A team's are the reviews whose subject is the team (`target_entity_type = 'team'`) — never a member's personal reviews (Teams P1, probe D). Visible reviews only, each with the listing it was bought from (`listing_title`, `listing_slug`) and the reply (`reply_comment`, `replied_at`, `reply_edited_at`) (Decision #487).                                                                                                                                                                                                                                              |
| `get_profile_roster(handle)`         | A team's, business's or enterprise's members. A team member's row is PUBLIC facts only (Teams P1): `role` is the base preset's label (`Owner` · `Admin` · `Lead` · `Member`) — a custom role reads as its base preset, since its name is member-only under `org.team_roles` RLS and no role carries a "public" flag; never the member's `title` — plus `since` (`joined_at`) and `skills` (the member's first two `freelancer_profiles.skills`, by `org.skills` label — `[]` unless the member's own profile admits the caller, `fn_profile_visible('user', …)`, so a private member's skills stay off the team page as they are off their own); no stake, no count of their work. A business member's is their `title`, else the base preset's label (`Owner` · `Admin` · `Member`) — never a custom role's name, which `org.business_roles` RLS keeps to members — and a business row carries `since` (the membership's `joined_at`) (BP1, Decision #244). Ordered by preset rank then join date.                                                                                                                  |
| `get_profile_portfolio(handle)`      | The "Selected work" pieces (Decision #688): each piece's `items` in order (`{kind, position, caption, media}`, `media` the public reference), its optional `cover` still, `description`, `is_public` and `created_at` (the owner also reads their private ones, and alone reads each item's and the cover's file id, which their editor keeps an item by). A piece written before items existed draws its cover as its one item. An item whose rendition is gone or withheld from this viewer is left out; a piece left with no item, or an archived one, is omitted, never drawn empty. |
| `get_profile_past_projects(handle)`  | Up to 24 **completed** projects the profile posted or delivered on (a delivery assignment that was not declined, cancelled or never funded), only where the project is `public` **and** its `portfolio_display_rights = 'allowed'`, newest first.                                                                        |

### `org.get_own_private_profile()` — the owner's own date of birth and zone

`STABLE` · `SECURITY DEFINER` · `search_path = ''` · granted to `authenticated` (not `anon`).
Returns `(dob, timezone)` for `auth.uid()`'s own row, and nothing for anyone else's. Clients hold
no column grant on `users_public.dob · city · country · timezone` (`Policies.md` § `org.users_public`),
so this is how Settings → Account reads the date of birth and how the calendar, the wallet and the
listing heatmap read the zone they draw in.

### `org.get_my_profile_reach(p_days integer DEFAULT 30)` — the owner's own reach

`STABLE` · `SECURITY DEFINER` · `search_path = ''` · granted to `authenticated` (not `anon`)
(Decision #680). It returns one row, `(window_days, floored, viewers, returning_viewers)`, about the
caller's OWN person profile over the last `p_days`, clamped to 1..30. The Home Analytics tab's reach
tile reads it through `ProfileBackendService.ownReach`.

- **Subject:** always `auth.uid()`, read under either entity type a person's profile renders as
  (`freelancer` or `user`). It is never a parameter, so no caller can read anyone else's reach.
- **`viewers`:** distinct signed-in people whose LATEST view (`org.recent_views.viewed_at`) falls in
  the window. The owner's own views are left out.
- **`returning_viewers`:** how many of those had also viewed before the window opened: their earliest
  `first_viewed_at` across both entity types is before the window's start.
- **Floor:** below three distinct viewers the window is `floored` and both figures are `NULL`, so no
  lone visit can be read back. This is the floor `search.trending_entities` reads behind.
- **What it cannot answer:** `org.recent_views` keeps one row per viewer and profile (the first view,
  the latest, a count), so these two window figures are all it holds exactly. There is no per-day
  series. A viewer who cleared their history is absent, and so is a minor, since
  `search.record_view` records nothing for one.
- **Why a definer:** the table is read-own ([Policies.md](Policies.md) § discovery signals). Only the
  counts leave it.
- **Probe:** `supabase/probes/home_analytics.sql` covers the floor, the caller-only subject, the
  window and its clamp, the returning definition, and the read-only transaction PostgREST runs a
  `STABLE` door in.

### `org.get_party_cards(p_user_ids uuid[])` — the identity door for every other surface

`STABLE` · `SECURITY DEFINER` · granted to `authenticated` (not `anon`). Returns
`(user_id, username, first_name, last_name, is_freelancer, avatar, oauth_avatar)` for at most **500**
ids, where `avatar` is `files.fn_public_media_ref(avatar_file_id)` and `oauth_avatar` is the sign-in
provider's picture from `auth.users.raw_user_meta_data` (`avatar_url`, else `picture`; `NULL` when
neither). `oauth_avatar` is the second rung of the avatar rule (`@projective/types/user` avatar.ts),
shown only when there is no uploaded photo. It is **user-writable** metadata, so it leaves the
function raw and the caller renders it only after the provider-host allowlist (`safeOAuthAvatarUrl`)
accepts it; no other metadata key is projected. It is the one place a person's display facts
are resolved for any surface that shows OTHER people — project rosters and feeds, message senders,
contact pickers, the nav's own account button — so an avatar change reaches every one of them on its
next read instead of living in a dozen copies, and it is the one door that reads other people's
`users_public` rows without exposing `dob` and the rest.

**Who is answered (PRD-C26, Decision #481, ruled by the owner).** Only a person
`org.fn_party_visible(user_id)` admits: an id the caller may not see is simply absent, so the
callers' existing "Unknown" fallback covers it and no caller changed. "Private" hides a person's
page and directory entry, not their name where they act, so the predicate is
`org.fn_profile_visible('user', id)` (self, an admin, a `public` or `unlisted` person) **or a
context the two share**:

| Context                    | Counts when                                                                                                                                                                                                                                                                  |
| :------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A conversation             | Both are participants of one `comms.dm_participants` thread (a DM or a group).                                                                                                                                                                                               |
| A notification             | The person is the `actor_user_id` of a `comms.notifications` row addressed to the caller.                                                                                                                                                                                    |
| A team, business, enterprise | Each is its owner, an `active` member, or (team and business) the target of a `pending` `org.org_invitations` row to it. A member who has `left` and a revoked or declined invitation do not count.                                                                       |
| A project                  | The person is a party to it (owner or client, a freelancer participant, the owner of a business participant, a live stage seat directly or through an active team, a live cohort seat, a `pending` or `accepted` invitation either way, or an application), and the caller passes `projects.has_project_access` or holds their own `pending` / `accepted` invitation or application there. A declined invitation does not count. |

`fn_party_visible` is `STABLE` · `SECURITY DEFINER` · `search_path = ''`, granted to no client role
(`get_party_cards` calls it as its owner), and PL/pgSQL because `projects.has_project_access` is
created later, in `00001100`. The cheap arms run first and a visible person never reaches the
context arms; the project arm walks only that person's own projects. Pinned by
`supabase/probes/definer_visibility.sql` (a stranger account given one context at a time). RLS1
moves the remaining invoker readers of other people's names onto this door, so it is also the rule
they inherit.

Wrapped caller-side by `packages/backend/services/profile/party-cards.ts` (`fetchPartyCards` /
`fetchPartyRows`, chunked to the 500 cap). Every party reader in `projects/` and `messaging/` resolves
through it, and falls back to names alone if it cannot be read. PL/pgSQL rather than SQL so its body
resolves `files.fn_public_media_ref` at run time — that function is created later, in `00001160`.

### `org.fn_has_profile_picture(p_user_id uuid)` — is the person shown with a picture of their own?

`STABLE` · SQL · INVOKER · `search_path = ''`, granted to no client role. The setup ladders' photo
step (Decision #687 (h), ruled by the owner): `true` for an uploaded photo (`avatar_file_id`), or for
the sign-in provider's picture (`avatar_url`, else `picture` — the value `oauth_avatar` sends) when the
renderer would draw it: https on an `OAUTH_AVATAR_HOSTS` host (`@projective/types/user` avatar.ts;
`avatar.test.ts` pins the SQL list to it). The host is read stricter than a browser's URL parser (no
userinfo, no percent-encoded or bracketed host), so a picture that would not render never counts.
Read by `org.fn_compute_profile_setup_progress` (`avatar`) and
`search.fn_compute_freelancer_discovery_score` (the `photo` part), as their owner, so the account ring
and the Discovery Score agree. Pinned by `supabase/probes/profile_oauth_avatar.sql`.

### `org.get_profile_cards(p_types text[], p_ids uuid[])` — the same identity for any profile kind

`STABLE` · `SECURITY DEFINER` · granted to `anon`, `authenticated` and `service_role` (Decision #180).
Pairs are `(p_types[i], p_ids[i])` over the polymorphic owner vocabulary (`user` · `team` · `business` ·
`enterprise`), at most **500**. Returns `(owner_type, owner_id, kind, handle, name, avatar,
oauth_avatar)` — `kind` is `freelancer` / `client` for a person, else the entity kind; `avatar` a
`files.fn_public_media_ref`; `oauth_avatar` a person's raw sign-in picture (rendered only through the
allowlist, as for `get_party_cards`). **A pair the caller may not see (`org.fn_profile_visible`) is
absent**, so a private profile never surfaces through someone's `/saved` page or a followers /
following list. `anon` may call it because a follow is a public edge and the lists are public. Wrapped
by `packages/backend/services/profile/live-follows.ts` (`fetchProfileCards`).

### The owner write path (`authenticated`)

All three are `VOLATILE` · `SECURITY DEFINER` and check `org.fn_profile_manages` first
(`owner: you cannot edit this profile`). They raise **`22023` with a `<field>: <reason>` message**, so
the fat service pins each refusal to the input that caused it. The friendly validation is the
route's (Zod); these re-check every hard limit, because a definer function is the last thing between
a crafted request and the row.

- **`org.save_profile(p_actor, owner_type, owner_id, patch jsonb) → jsonb`** — the door since T&S SN4
  (#621 (C)): `service_role` only; the profile service screens the headline and the story
  (Sightengine), then calls it for the verified owner, and it runs the body `org.fn_save_profile` as
  them (`security.fn_assume_actor`). What follows is the body. One transaction. `patch`
  carries only the sections being changed (an absent key is untouched); list sections REPLACE the
  whole list.
  - Individual: `first_name` / `last_name`, `headline` (≤ 160), `story` (≤ 4,000), location,
    `timezone` (checked against the server's zone list), `visibility` (`public` / `unlisted` /
    `private`), `languages` (≤ 12, a 2–3 letter code and a proficiency each), `skills` (≤ 15, 1–40
    characters), `experience` (≤ 30), `education` (≤ 20), `certifications` (≤ 20, https-only links;
    `verified` is preserved on an unchanged row and **cleared** when the name or issuer changes).
    A role (`experience[i]`) needs a 1–120 character employer and role and a four-digit
    `start_year` (`end_year` four digits or absent), and may carry `start_month` / `end_month`: a
    JSON integer 1–12, or `null` / absent for the year alone. It refuses, as `experience.<i>: …`,
    any other month value (a string, a fraction, 0 or 13 — `check the months`), an `end_month` with
    no `end_year` (`an end month needs an end year`), and, when both years are equal and both months
    are present, an end month before the start month (`the end date can't be before the start
    date`). A current role (`is_current`) stores no end year and no end month.
    **Qualification and certification months (Decision #695).** An education row may carry
    `start_month` / `end_month` and a certification `issued_month` / `expires_month`, checked as a
    role's: `education.<i>: check the months` / `an end month needs an end year` / `the end date
    can't be before the start date`, and `certifications.<i>: check the months` / `an expiry month
    needs an expiry year` / `it can't expire before it was issued`. A row with no months stores
    `NULL`s and reads as its years alone.
    **Directory matches (Decision #694).** A role may carry `organization_id` (a
    `org.directory_organizations` row) or `business_id` (an `active`, `public` business), an
    education row `university_id`, a certification `issuer_id` and `catalog_id`. Each is KEPT only
    while the row's text equals the matched row's name (and the catalogue certification belongs to
    the matched issuer); otherwise it is dropped silently, never refused, so a person who picks
    "Google" and then edits the name keeps a plain text row. A match is a logo, never a
    verification: it never touches `verified`. A certification may also carry `credential_id`
    (trimmed, ≤ 120 — `the credential ID is up to 120 characters`) and `proof_file_id`: a NEW proof
    must be the owner's own `uploaded`, unarchived file (`attach a certificate from your own
    files`); the one already on the row is kept as it is.
    **Public copy on every row (PRD-D17, Decision #737).** Before a row is written its public words
    are judged by `security.fn_assert_public_copy`: a role's `org_name`, `role` and `summary`, an
    education row's `school`, `credential` and `field`, and a certification's `name` and `issuer`.
    A contact or payment detail is refused as `<list>.<i>.<column>: Public text can't include …`
    (`22023`, DETAIL the same path, HINT `public_copy`). A certification's `credential_url` takes
    the structured-link rule (`security.fn_public_link_refusal`) instead, so an issuer's
    verification page passes and a messaging, booking, payment or marketplace link is refused as
    `certifications.<i>.credential_url: A link …`. The profile service answers each on the row's
    own field (`experience.2.orgName`). `credential_id` is an issuer's identifier, not copy, and is
    not judged.
  - Team: `name` (≤ 80), headline, story, `visibility` (`public` / `unlisted` / `invite_only`).
  - Business: name, headline, story, city, country, timezone.
  - Enterprise: trading name, city, country.
  - Every kind: `settings` (`allow_avatar_expand`, `show_location`, `show_local_time`), upserted into
    `org.profile_settings`.
- **`org.set_profile_avatar(owner_type, owner_id, file_id) → jsonb`** — points the profile photo at
  a new **avatar rendition**. It re-checks the file rather than trusting where the id came from: a
  live, public, `uploaded` row with `purpose = 'avatar'` in the `avatars` bucket, owned by this
  profile's owner (`file: not a processed profile photo for this profile`). It writes
  `users_public.avatar_file_id`, `teams.avatar_file_id`, or the business's or enterprise's
  `logo_file_id`, and retires the previous rendition (a soft delete — it leaves every listing, and its
  bytes stay). Returns `{ok, file_id, previous}`.
- **`org.save_showcase(actor, owner_type, owner_id, slots jsonb) → jsonb`** — `service_role` only
  since PRD-D23 (Decision #748): the profile service screens the slots' alternative text, then calls
  it for the verified owner, and its body `org.fn_save_showcase` runs as them. It replaces the whole
  six-slot grid (`[{position, file_id, alt}]`; an absent slot is emptied). Each file must be a live, public
  `showcase` rendition of this owner, and **slot 1 must be an image** — it is the thumbnail every card
  of the profile leads with. Renditions that drop out of the grid are retired.
- **`org.save_portfolio_piece(actor, owner_type, owner_id, piece jsonb) → jsonb`** (Decisions #439,
  #688; `service_role` only since PRD-D23, #748: the profile service screens the piece's title,
  client, category, description and captions first, and the body is `org.fn_save_portfolio_piece`) —
  creates or edits ONE "Selected work" piece:
  `{id?, title, client?, category?, description?, is_public, cover_file_id?, media?}`. A freelancer's
  profile only (`owner: only a freelancer's profile has a portfolio`); the freelancer row is locked so
  the cap and the order hold under concurrent saves, and an edited piece's own row is locked so two
  saves cannot interleave their item lists. No `id` is a new piece: it needs `media`
  (`media: add a picture, a video or a 3D model`), at most 60 live pieces
  (`piece: up to 60 portfolio pieces`), and it is stored first in the order. An `id` must be one of
  the caller's live pieces (`piece: not one of your portfolio pieces`) and every field is replaced.
  **Items** (`media`, one to five `{file_id, kind?, caption?}` in order): an edit without `media`
  keeps the items, one with it REPLACES the list. A `file_id` already one of this piece's items (or,
  on a piece written before items existed, its cover) is kept with the kind it was stored as; any
  other must be a live, public `showcase` rendition of this person, of the stated kind (`image/*` ·
  `video/*` · `model/gltf-binary` ⁄ `model/gltf+json`), held by no showcase slot, listing, other
  piece or other item (`media: that file is already in use`). Refusals: `media: add between one and
  five pictures, videos or 3D models`, `media: the same file is in the piece twice`, `media: that
  file is not the kind it was added as`, `media: not processed media for this profile`, `caption:
  must be 200 characters or fewer`. **Cover** (`cover_file_id`, the optional still over the tile):
  absent keeps it, `null` clears it, an id sets it (held to the same rules, and a still); a cover
  that is also one of the items is dropped as a cover — which is how a legacy piece moves its cover
  into its first item. Limits: title 1–120 after trimming, client ≤ 120, category ≤ 60,
  description ≤ 2,000; an empty client or category is stored as `NULL`. A cover must be a live,
  public, `uploaded` **still** (`image/*`) with `purpose = 'showcase'` in the `showcase` bucket, owned
  by this person, and held by no showcase slot, listing media row or other piece
  (`cover: that picture is already in use`) — so retiring it later can never take a picture off
  another surface. Whatever the write stops holding (a dropped item, a replaced or cleared cover) is
  retired (soft delete). Returns `{ok, id}`. Granted to `authenticated`; the backend cuts every new
  item and cover through the pipeline first (a still or video through `showcase-rendition.ts`, a glTF
  model through `model-rendition.ts`) and retires them all again if this refuses.
- **`org.archive_portfolio_piece(owner_type, owner_id, piece_id) → jsonb`** (Decision #439) — takes
  one live piece off the profile: stamps `archived_at` (never a delete) and retires its cover and
  every item's rendition (Decision #688; the item rows stay with the archived piece). Any
  piece that is not the caller's live one is `piece: not one of your portfolio pieces`. Returns
  `{ok}`. Granted to `authenticated`.

### A person's status (`00001042`, Decision #701)

The status a person shows — one of Available · Busy · Tentative · Focus · Not working, with a
separate calendar sync (Decision #718) — has one read and one write. Zod SSOT: `packages/types/org/presence.ts` (`PresenceDocumentSchema`,
`SetPresenceInputSchema`). Table: [`org.user_presence`](Tables.md#orguser_presence).

- **`org.fn_presence_calendar_now(p_user_id uuid) → jsonb`** (internal, `SECURITY DEFINER`). This is
  what holds the person's time at this moment, as `{state, until}`, or `NULL` when nothing does. It
  reads with `scheduling.fn_detect_event_clashes`'s rule: their entries, the meetings they said they
  are coming to, their discovery calls and their time off. Time off (a blackout, or an
  `out_of_office` entry) outranks `busy`, which outranks `tentative`. Within a state, the span that
  runs longest wins. It answers a state and a moment, never a title, an id or a kind. Only the
  definers in this file may execute it.
- **`org.fn_profile_presence(p_user_id uuid, p_viewer_is_owner boolean) → jsonb`** (internal,
  `SECURITY DEFINER`). The presence document as the viewer may see it. The owner gets the stored
  settings as they stand, including a lapsed status so the picker can show what lapsed, plus
  `show_publicly`. Anyone else gets `NULL` while the status is hidden or the person is a minor
  (Decision #208). Otherwise they get the status, with a lapsed hand-set status (and its note)
  already folded to `available` with no clear time, and no visibility flag. Both answers carry
`auto_from_calendar` and `calendar_now`.
  `get_profile_view` returns it as `presence`.
- **`org.set_my_presence(p_changes jsonb) → jsonb`** (`authenticated`, `service_role`). The one
  write, and only to the caller's own row. A key left out stays as it is, so the status picker and
  the visibility switch never overwrite each other. The keys are:
  - `status`: `available` · `busy` · `tentative` · `focus` · `not_working` (`auto` is refused).
  - `note`: up to 80 characters; blank or null clears it.
  - `until`: a future moment within 30 days, or null for "until I change it".
  - `auto_from_calendar` (Decision #718).
  - `show_publicly`.

  Turning `auto_from_calendar` on clears `until`, so the calendar takes over. A hand-set status left
  with no clear time (picked without one, or a standing one told "Don't clear") turns it off. Probe:
  `supabase/probes/presence_calendar_sync.sql`. It returns the owner's document and raises `check_violation`
  "Status refused: <reason>". The service door is `UserBackendService.setPresence`, behind
  `PUT /api/user/presence`.

### Profile directory lookups (`00001041`, Decision #694)

What the Add education ⁄ Add a role ⁄ Add a certification dialogs suggest as the owner types. Every
lookup is `STABLE SECURITY DEFINER`, reads only the directory tables
([Tables.md](Tables.md#profile-directories-decision-694)) and calls nothing outside the database;
`GET /api/lookup/[kind]` (`packages/backend/services/profile/directory.ts`) calls them in the
signed-in user's JWT context. Granted to `authenticated` and `service_role`, never `anon`.

**Ranking.** `org.fn_directory_rank(name, term, like)` → 0 exact · 1 prefix · 2 a word starts with
the term (after a space, `-`, `(` or `/`) · 3 anywhere · 4 none; an empty term ranks 1. Results order
by rank, then the shorter name, then the name. `org.fn_directory_like(q)` lowercases, trims and
escapes `\` `%` `_`; `org.fn_directory_limit(n)` clamps to 1–20 (default 8).

| Function                                                     | Answers                                                                                                                                                                                                                                                                  |
| :----------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `org.lookup_universities(q, limit)`                          | ≥ 2 characters. A name substring, or a domain: `bolton.ac.uk` exactly, or its first label (`mit` → `mit.edu`), ranked 0 so an acronym finds its institution first. `{id, name, country, alpha_two_code, domain (the primary one), logo_path}`.                          |
| `org.lookup_organizations(q, limit)`                         | Directory employers (≥ 1 character, or an exact domain) UNION public, `active` Projective businesses (≥ 2 characters). `{source ('directory' ⁄ 'business'), id, name, domain, industry, logo_path, logo (a business's public media ref), slug}`. plpgsql: its body names `files.fn_public_media_ref`, which a later file creates, and a `LANGUAGE sql` body is validated at create time. |
| `org.lookup_cert_issuers(q, limit)`                          | An empty `q` lists every issuer; otherwise the name, the domain or its first label. `{id, name, domain, category, logo_path}`.                                                                                                                                            |
| `org.lookup_certifications(q, issuer_id, limit)`             | With an issuer: that issuer's certifications (an empty `q` lists them all). Without: ≥ 2 characters across every issuer. `{id, name, issuer_id, issuer_name, issuer_domain, logo_path}` — the issuer's logo.                                                            |
| `org.lookup_directory_terms(kind, q, limit)`                 | `kind` ∈ `qualification` · `field_of_study` · `role_title`; the label or any alias, ordered by rank, `sort_rank`, length. `{id, label}`.                                                                                                                                   |
| `org.directory_logo_source(domain)` *(service_role)*         | The first row (any directory) whose primary domain is `domain`, a row WITH a logo first: `{web_page, logo_path, logo_checked_at}`.                                                                                                                                       |
| `org.set_directory_logo(domain, path)` *(service_role)*      | Records a re-hosted logo (or `NULL` = none usable) on every directory row with that primary domain and stamps `logo_checked_at`.                                                                                                                                          |

**Logos are fetched once, by the server.** `GET /api/lookup/logo/[domain]`
(`directory-logo.ts`) reads `directory_logo_source`; a stored path is a 302 to the platform's own
`public_assets` copy. A domain never tried (or last tried over 7 days ago) is fetched within an 8 s
budget through `guardedFetch` in `link-scan.ts`'s order — the 128 px favicon service, then
`/apple-touch-icon.png`, then the icon the home page declares — sniffed, re-hosted at
`platform/directory-logos/<sha>.<ext>` and recorded; none usable records `NULL` and answers 404. The
service answers with the size it holds, often a 16 px favicon, so a PNG under 64 px
(`SHARP_LOGO_PX`) keeps the search going and is kept only if nothing larger answers. A store that
fails records nothing, so the next request tries again. A visitor's browser only ever loads
Projective's own URL.

> **The derived- and identity-column guards** that stop a client writing `org.teams` /
> `org.enterprises` ratings, counters, plan, ownership, verification, handle or media ids directly
> are `security.fn_guard_derived_columns` / `fn_guard_immutable_columns`, bound in `00001895` — see
> [`../security/Functions.md`](../security/Functions.md). These functions pass them because a
> definer's `current_user` is its owner.

---

## 🏢 The workspace console (`00001020`)

**Migration:**
[`00001020_functions_org_entities.sql`](../../../supabase/migrations/00001020_functions_org_entities.sql)
§6–§17 · **Grants:** [`00002510`](../../../supabase/migrations/00002510_permissions_function_grants.sql)
(the workspace region at the end) · **Decision:** root `CLAUDE.md` §8 #61 (Teams & Businesses goes
live). Tables: [Tables.md § Workspace membership](Tables.md#-workspace-membership-teams--businesses).

Every function below pins `SET search_path = ''` and is `SECURITY DEFINER`: `org.business_profiles`
carries no policy at all, a member cannot read a teammate's tickets, and an invitee cannot read the
entity inviting them, so neither the reads nor the writes can run as the caller. Each resolves the
caller from `auth.uid()` — never a caller-supplied id — and gates on a **workspace capability**
(`org.fn_member_can`), never on a role name: five hand-written role-name lists that disagreed with
the TypeScript is what this replaced.

**Refusal convention** (every write RPC): `RAISE … ERRCODE '22023', MESSAGE '<field>: <reason>'`
for a bad input (the fat service maps it to a 422 with `fieldErrors[field]`), `42501` not allowed,
`P0002` not found, `23505` duplicate, `55000` refused by state (money held, plan full, already
answered, role in use), `23514` an integrity CHECK. The part after `<field>: ` is the human sentence.

### §6 — The permission engine's SQL twin

The SQL twin of `@projective/types/workspace` (`capabilitiesForKind`, `PRESET_GRANTS`, `roleRank`,
`effectivePermissions`), pinned by `packages/types/workspace/workspace.contract.test.ts`, which reads
this file. **All internal** (service role only): each answers for an arbitrary user, so exposing one
would be a capability oracle.

| Function                                               | Answers                                                                                                                                                                                                         |
| :----------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fn_kind_capabilities(kind)`                           | `IMMUTABLE`. The capabilities a kind renders, in enum order. A team never has `purchase` · `hire` · `contribute_funds` · `approve_spend` (its `manage_billing` is its plan's, #618 (5)); a business never has `bind_seat` · `publish_listings`. |
| `fn_preset_capabilities(preset, kind)`                 | `IMMUTABLE`. A preset's bundle, kind-filtered. `owner` = everything the kind renders; `admin` = everything but `withdraw_funds` · `manage_billing` · `archive_entity` (a business's owner-reserved rights, §7b); `lead` = invite · calendar (`manage_calendar`, Decision #725) · bind seat · projects · listings · purchase · contribute · spend · analytics; `member` = contribute · analytics. |
| `fn_preset_rank(preset)`                               | `IMMUTABLE`. owner 4 · admin 3 · lead 2 · member 1 · else 0. A custom role ranks as its `base_preset`.                                                                                                    |
| `fn_role_capabilities(kind, preset, caps)`             | `IMMUTABLE`. A role row's resolved set — the preset bundle, or the custom list kind-filtered, so a stale capability on a custom row cannot leak into a kind that does not render it.                       |
| `fn_money_capabilities()`                              | `IMMUTABLE`. The rights that move, commit or bill money: `purchase` · `hire` · `contribute_funds` · `spend_funds` · `withdraw_funds` · `manage_finances` · `approve_spend` · `manage_billing`. A seat of a person under 18 never carries them (IDENTITY MIN2). |
| `fn_member_capabilities(kind, entity, user)`           | A member's EFFECTIVE set: `role ∪ granted − revoked`, kind-filtered, **revocation wins**. A person under 18 (`fn_is_minor`; a seat only the minors' proxy admits) has every `fn_money_capabilities()` right revoked. Empty for anybody who is not an ACTIVE member. |
| `fn_member_can(kind, entity, cap)`                     | Does the CALLER hold `cap`? The one predicate every write RPC gates on.                                                                                                                                         |
| `fn_member_seat(kind, entity, user)`                   | The active membership row as `(member_id, preset, rank)`; no row when not a member.                                                                                                                             |
| `fn_assert_role_below(actor_rank, role_base, field)`   | `IMMUTABLE`. **The rank rule** (SA "only someone you outrank"; IW-H4, IW-M4, 2026-10-30): raises `42501 <field>: that role does not rank below yours` unless `fn_preset_rank(role_base) < actor_rank`. Equal is refused as well as higher, and so is no seat (`NULL`). Asked by `invite_workspace_member`, `respond_to_join_request`, `update_workspace_member` (`roleId`) and `upsert_workspace_role` (`basePreset`, and `role` on an edit). Internal: no client `EXECUTE`. TS twin: `grantableRoles` / `baseOptions` / `roleLock` (`apps/web/features/workspaces/core/`), pinned by `workspace.contract.test.ts`. |
| `is_team_lead(team_id)`                                | **Redefined:** "lead" is no longer a role name — it is holding `bind_seat` on the team (the owner, admin and lead presets carry it; a custom role may). Still read by `projects.apply_to_seat` and `scheduling.fn_owner_manages`. |

### §7 — Money authority is DERIVED from the workspace capabilities

`finance.vault_permissions` is what every money function enforces (`transfer_funds`,
`distribute_vault`, `decide_spend_approval`, the basket and simulator predicates). It used to be a
second, hand-maintained authority that only the seed wrote — a newly created entity's owner could not
spend and a removed member kept `withdraw`. It is now a **projection** of the workspace capabilities:

| Workspace fact      | Vault capability                    |
| :------------------ | :---------------------------------- |
| every active member | `view`                              |
| `contribute_funds`  | `add_funds`                         |
| `spend_funds`       | `spend`                             |
| `manage_finances`   | `distribute`                        |
| `withdraw_funds`    | `withdraw`                          |
| `approve_spend`     | `approve_spend` (new enum value)    |
| the entity's owner  | `manage_members` + `manage_billing` |
| `manage_billing` (business only — the owner's grant to a named admin, §7b; a team admin's grant reaches the team's plan, never its vault or payouts, #618 (5)) | `manage_billing` |

- **`fn_vault_capabilities_for(kind, entity, user)`** — the table above; `'{}'` for anyone who is not
  an active member (their row is KEPT, inert, never deleted). An **archived** entity projects every
  active member to `view` alone (IW-M5, ARC1): its history stays readable and no money moves.
  `set_workspace_status` re-syncs the whole entity on an archive and on a restore, which projects
  from the capabilities again; the backstop triggers below keep it so while it stays archived. A
  person under 18 (a seat the minors' proxy admits; IDENTITY MIN2) projects to `view` alone too.
- **`fn_sync_vault_permissions(kind, entity, user = NULL)`** — rewrites the projection for one
  member (or, with `NULL`, every member) across every wallet the entity holds; an upsert that only
  touches a row whose capabilities changed. Called by every RPC below that changes who holds what,
  and by the `finance.wallets` insert trigger (`finance.fn_sync_vault_on_wallet`), so a wallet
  opened in a new currency is governed from birth. It is the ONLY writer of
  `finance.vault_permissions`.
- **`fn_trg_sync_vault_member()` / `fn_trg_sync_vault_role()` / `fn_trg_sync_vault_owner()`** — the
  backstop (Decision #226 (e); the owner half audits/finance.md V2), six `AFTER … FOR EACH ROW` triggers
  bound in `00001895`, so a write path that forgets the explicit call cannot leave a stale grant (a
  revoked `withdraw_funds` still projecting `withdraw`, or a former owner keeping `manage_members`):
  - `trg_team_members_sync_vault` / `trg_business_members_sync_vault` — on `INSERT`, and on an
    `UPDATE OF` `role_id`, `status`, `granted_capabilities` or `revoked_capabilities`, of the member
    table; re-projects that member.
  - `trg_team_roles_sync_vault` / `trg_business_roles_sync_vault` — on an `UPDATE OF` `capabilities`
    or `base_preset` of the role table; re-projects every ACTIVE holder of the role.
  - `trg_teams_sync_vault_owner` / `trg_business_profiles_sync_vault_owner` — on an `UPDATE OF`
    `owner_user_id` of `org.teams` / `org.business_profiles` that changes it; re-projects every member,
    since `manage_members` and `manage_billing` follow the owner (the ownership transfer also syncs
    explicitly). Probe: `supabase/probes/finance_doors.sql` §6.

  The RPCs keep their explicit calls; a trigger that finds the projection already matching writes
  nothing (the upsert's `IS DISTINCT FROM` guard). A member who leaves is rewritten to `'{}'`, never
  deleted. Probe: `supabase/probes/vault_sync_backstop.sql`.
- **`fn_set_member_capability(kind, member, cap, want)`** — moves a member's override so their
  EFFECTIVE set does or does not hold `cap`, as the smallest honest override (a grant only when the
  role lacks it, a revocation only when the role has it). The spend-policy editor and the member
  drawer both write through it, so "can spend" is one fact with one representation.

### §7b — Owner-reserved rights — Decision #230 (d), (d.1); a team's billing right, #618 (5)

A business's `withdraw_funds`, `manage_billing` and `archive_entity` are the **owner's**: the owner
preset holds them, the admin preset does not (`PRESET_GRANTS` unchanged). The owner — and only the
owner — hands them on, one named member at a time: the **billing right** to an admin seat, and all
three to an admin seat to make a **co-owner** (the owner's exact set on an admin seat; never a second
owner seat — `fn_member_role_sync`'s `23514` stands). Transferring ownership stays the owner's act.

A **team** reserves only `manage_billing` (Decision #618 (5)): its owner preset holds it, its admin
preset does not, and it moves exactly as a business's billing right does, for the team's plan
(`finance.fn_plan_billing_subject` reads it). It reaches the plan only: the team's vault and payout
account stay the owner's (`fn_vault_capabilities_for` projects a team's `manage_billing` to the owner
alone), and the team's withdrawal and archiving keep their own rules.

- **`fn_reserved_capabilities(kind)`** — `IMMUTABLE`. The three on a business; `manage_billing` on a
  team (#618 (5)). Twin: `reservedCapabilities` (`@projective/types/workspace`, contract-tested).
- **`fn_assert_reserved_change(kind, entity, before, after, confirm)`** — when a member's EFFECTIVE
  hold on the reserved set differs between `before` and `after`: the caller must be the owner
  (`42501 reserved:`), and a newly held right must be answered with the typed `CONFIRM` the
  console's warning asks for (`22023 confirm:`; `RESERVED_GRANT_CONFIRMATION` in
  `@projective/types/workspace`). Taking a right away needs no confirmation. A newly held right
  then asks, last, for the owner's step-up (`security.fn_assert_step_up`: a live session and a code
  from the last `step_up_window_minutes`, else `PT401`; Decision #729): a co-owner grant is one of
  the six sensitive actions. Probe: `supabase/probes/step_up_guard.sql`.

The rules every door answers (probes `supabase/probes/business_vault_alignment.sql` §4 and, for a
team, `supabase/probes/team_billing_right.sql`):

| Act | Rule |
| :-- | :-- |
| Grant (`update_workspace_member` `granted`) | Owner only, with `confirm`; `manage_billing` only to an admin seat (`22023`). |
| Pass on | Nobody: a co-owner or billing admin holds the rights but cannot grant them (Decision #230 (d.1)). |
| Revoke | The owner; or the holder gives a grant up (`relinquish`). An admin rewriting another member's overrides must leave their reserved grants as they are. |
| Role | Never: `upsert_workspace_role` refuses a business role carrying any of the three, or a team role carrying the billing right (`22023`). |
| Move off an admin seat | The billing grant goes with the move (refused if the same patch grants it). |
| Leave / removal | Overrides cleared, as for every grant. |
| Ownership transfer | Every reserved grant on the entity is cleared; the new owner grants afresh. |

### §8 — Membership integrity

- **`fn_member_role_sync()`** — trigger function, `BEFORE INSERT OR UPDATE` on both member tables
  (`trg_team_members_role_sync` / `trg_business_members_role_sync`, bound in `00001895`). Sets `role`
  from the held role row's `base_preset`, and enforces the single-owner invariant row-level: an
  owner-preset seat for anyone but `owner_user_id` → `23514`; the owner holding another role →
  `23514`; the owner leaving → `23514` ("transfer ownership first"). Every writer, the seed included,
  passes through it.

### §9 — Handles: one namespace across people and entities

Four columns hold a public `@handle` (`users_public.username`, `teams.slug`,
`business_profiles.slug`, `enterprises.handle`), each `UNIQUE` only within itself, and
`org.fn_resolve_profile` ranks a person above a team above a business — so an entity could claim a
handle a person held and be unreachable at `/@handle` forever. Every create now asks the whole
namespace under a `pg_advisory_xact_lock` on the handle.

- **`fn_is_reserved_handle(handle)`** — `IMMUTABLE`; the SQL twin of `RESERVED_HANDLES`
  (`@projective/types/profile`), pinned by the contract test. The two lists change together, edited
  in place in `00001020_functions_org_entities.sql`; the latest entries are `invite` and `saved`
  (Teams P1), found by the namespace guard — the same contract test fails when any top-level segment
  under `apps/web/routes/` is missing from the list — and `changelog`, `feedback` and `features`,
  the public editorial routes and the landing track's `/features` (2026-10-17, probed by
  `supabase/probes/reserved_handles.sql`), and `newsletter`, the newsletter link pages (2026-11-18,
#480); the reasons per entry are in `ROUTING.md`
  §Reserved-handle precedence. The 68 words from `analytics` on are `PLANNED_SEGMENTS` (2026-11-18,
  Decision #444 flag (c)): reserved ahead of any route file, with each word's source beside it in
  `reserved.ts`. The contract test requires every one in both lists, and the probe pins `analytics`,
  `disputes` and `connections` at the team door and at both doors that mint a person.
- **`fn_handle_taken(handle)`** — case-insensitively taken in any of the four tables, or **held**:
  given up by a person in the last 90 days (`org.handle_changes`, Decision #156), so nobody can step
  into a renamed person's old links. Only the previous owner may take it back (`org.change_username`).
  `public.provision_user_profile` reads it too, so a sign-up asks the same question (PRD-C25).
- **`fn_handle_refusal(handle)`** — why a handle cannot be claimed (3–40 chars,
  `^[a-z0-9][a-z0-9-]*[a-z0-9]$`, reserved, taken) or `NULL`.
- **`check_handle(handle) → {handle, available, reason}`** — `authenticated`. The create form's
  probe; signed-in only because an availability answer is an existence oracle (the rate limit is the
  thin route's).

### §10 — Creating a team or business (Draft-First)

- **`fn_seed_preset_roles(kind, entity)`** — inserts the preset rows (Owner · Admin · [Lead] ·
  Member), each with its one-line summary. A business's Admin and Member are worded for a business:
  the Admin "everything but withdrawing, billing and archiving, unless the owner grants them", the
  Member buyer-side (Decision #249 (m); the seed's `emit-entities.ts` writes the same words).
  Internal.
- **`fn_refresh_membership_flags(user)`** — keeps `users_public.has_team` / `has_business` true to
  ACTIVE membership. Internal.
- **`fn_assert_team_persona(user) → void`** — Teams are freelancer-only (Decision #228 (A)). Passes
  only a user with an `org.freelancer_profiles` row (the row `finance.fn_freelancer_payout_ready`
  reads) **and** `users_public.is_freelancer` (a scheduled freelancer removal keeps the row but drops
  the persona, and that account is a client) **and** `is_operator IS NOT TRUE`. Otherwise raises
  `PK403`, MESSAGE `persona_not_freelancer: Teams are for freelancer accounts` (the caller) or
  `persona_not_freelancer: only freelancer accounts can join a team` (someone else), HINT `self` /
  `other`, DETAIL `client` / `operator`. Called **before** the earning gate so the refusal names the
  real reason, at four sites: `create_workspace` (`team`), `invite_workspace_member` (a `team`
  invitee named by handle; an email invitee is asked at accept), `respond_to_workspace_invitation`
  (accepting a `team`'s) and `transfer_workspace_ownership` (a `team` successor, §14). Business kinds
  are never asked. Internal (no client grant; `org` is deny-by-default). The API maps it to a `403`
  with `details.reason = 'persona'` (`packages/backend/core/team-persona-gate.ts`). Probe:
  `supabase/probes/teams_persona_gate.sql`.
- **`create_workspace(actor, kind, name, handle) → {id, kind, handle}`** — `service_role` only
  since PRD-D23 (Decision #748): the workspace service screens the name (Sightengine) and calls it
  for the verified creator; its body is `org.fn_create_workspace(kind, name, handle)`. A `team` needs
  its creator to pass `fn_assert_team_persona` (`PK403 persona_not_freelancer`, Decision #228 (A)) and
  then be payout-ready (`finance.fn_assert_payout_ready`, `PK403 payout_not_ready`, Decision #196). The ONE create
  door. Requires a `users_public` row; name 2–80; the handle passes `fn_handle_refusal` under the
  advisory lock; the plan's `teams_owned` / `businesses_owned` entitlement (`fn_effective_limit` vs
  `fn_footprint_usage`) → `55000` when full. In one transaction: the entity row at **`draft`** and
  `visibility = 'invite_only'` (out of the directory until the owner chooses, Decision #230 (h); set
  through `update_workspace`), the
  preset roles, the owner's owner-preset seat, a wallet (and for a business its `default_currency`)
  in the owner's confirmed country's currency, `fn_currency_for_country(user_preferences.country)`,
  never the display currency (ruling M5 (b), FINANCE DB9; §10b) — whose insert trigger projects the owner's vault
  authority — and for a team `treasury_wallet_id` + the owner's **100% payout stake**
  (`finance.contribution_agreements`, `10000` bp). Audits `{kind}.created`. **No wallet is credited**
  (the demo opening credit is gone — `../finance/Functions.md`).

### §10b — Entity currency (Decision #337, ruling M5 (a), (b); #423 (B); FINANCE DB9)

An entity's currency comes from its owner's confirmed country through ONE map, and nothing is priced
outside the nine settlement currencies. Probe: `supabase/probes/entity_currency.sql`.

| Function | Role |
| :-- | :-- |
| `org.fn_currency_for_country(p_country text) → text` | The country's own currency when `settlement_currencies` holds it (a euro territory is EUR), else `base_currency` (GBP): AE, IN and NG fall to GBP. Mirrors `currencyForCountry` (`packages/types/finance/fx.ts`), pinned by `entity-currency.contract.test.ts`. `STABLE`; internal to the definers that call it (`create_workspace`, `public.create_enterprise`, `fn_entity_currency`). |
| `org.fn_entity_currency(p_team uuid, p_business uuid, p_enterprise uuid) → text` | The currency a new priced thing defaults to when its door names none: a team's treasury wallet's, a business's or an enterprise's `default_currency`, else the caller's own (`fn_currency_for_country` of their `user_preferences.country`). `SECURITY DEFINER`, `authenticated` (the INVOKER `catalogue.create_listing` reads it); read by `projects.create_project` too. |
| `org.trg_settlement_currency() → trigger` | BEFORE INSERT OR UPDATE OF `currency` on `projects.projects`, `catalogue.listings`, `catalogue.products` and `marketplace.service_blueprints` (`00001830`): refuses a currency outside `settlement_currencies` with 22023 `currency` ("Projective prices in …"), for a door, a direct write and the seed alike. `SECURITY DEFINER` (reads `security.platform_params`). |

### §11 — Lifecycle: draft → active → archived (nothing is hard-deleted)

- **`fn_assert_business_active(business) → void`** — only a published business transacts
  (BUSINESSES_AUDIT BF7, BB5). Refuses `55000 business_not_active: publish the business first` (or
  `…: this business is archived — restore it first`) with DETAIL `{business_id, status}`; `P0002`
  when the row does not exist; **NULL passes** (no business — a personal project, an individual
  buyer), so a door may call it unconditionally. Called by `projects.create_project` (a business
  project), `finance.fn_assert_business_spend` (so every money door and escrow hold that routes
  through the spend gate inherits it), `finance.place_wallet_order` (a business basket),
  `projects.fn_assert_business_actor` for `hire` (every hiring door), `finance.pay_invoice` and
  `finance.set_invoicing_terms`. Internal. Probe: `supabase/probes/business_lifecycle.sql`.
- **`fn_assert_business_not_archived(business) → void`** — money INTO a business wallet (Decision
  #248 (k)): an archived business takes nothing in, a draft or active one does (a draft's setup asks
  for money before Publish, #236 (f)). Refuses `55000 business_not_active: this business is archived —
  restore it first` (`fn_assert_business_active`'s archived wording) with DETAIL `{business_id,
  status}`; `P0002` when the row does not exist; NULL passes. `VOLATILE`: it locks the business row
  `FOR SHARE` until the caller's transaction ends, so an archive racing a credit
  (`set_workspace_status` locks `FOR UPDATE` before counting blockers) either waits and then sees the
  money (`wallet_balance`) or wins and the credit sees `archived`. Called by
  `finance.begin_card_payment` (`wallet_topup`), `finance.transfer_funds` (a business destination),
  `finance.create_deposit_rule` and `finance.simulate_wallet_transaction` (a business destination);
  `finance.settle_card_payment` and `finance.fn_deposit_charge_target` read the same status inline
  (`../finance/Functions.md`). Each door asks it before its `add_funds` check, which an archive
  narrows to `view`, so the refusal says why (IW-M5). Internal. Probe:
  `supabase/probes/business_archived_topup.sql`.
- **`fn_assert_team_not_archived(team) → void`** — money INTO a team wallet (IW-M5, ARC1): an
  archived team takes nothing in, a draft or active one does. Refuses `55000 team_not_active: this
  team is archived — restore it first` with DETAIL `{team_id, status}`; `P0002` when the row does not
  exist; NULL passes. `VOLATILE`: it locks the team row `FOR SHARE`, the business helper's race
  guarantee. Called, before the `add_funds` check, by `finance.begin_card_payment` (`wallet_topup`,
  and a replay a card could still pay), `finance.transfer_funds` (a team destination: a
  contribution), `finance.create_deposit_rule`, `finance.update_deposit_rule` (a change that can
  lead to a charge) and `finance.simulate_wallet_transaction`; `finance.fn_deposit_charge_target`
  reads the same status inline and pauses the rule. Not yet `finance.settle_card_payment`: a card
  captured after its team was archived is still credited (a finance follow-up). Internal. Probe:
  `supabase/probes/team_archive_money.sql`.
- **`fn_business_archive_blockers(business) → jsonb`** — `[{code, count}]`, in this order, one entry
  per kind that applies (`[]` when none): `escrow_held` (held escrows it funded) · `live_projects`
  (`client_business_id`, `active`/`on_hold`) · `pending_approvals` (pending, unlapsed spend requests
  on its wallets) · `unpaid_invoices` (`issued`/`overdue`) · `on_account_owed` (currencies where
  `finance.fn_on_account_owed > 0`) · `wallet_balance` (wallets with a positive balance) ·
  `pending_payouts` (`pending` payouts from its wallets). Read by `set_workspace_status` and
  `get_workspace_detail`. Internal.
- **`fn_team_archive_blockers(team) → jsonb`** — a team's twin, in the same `[{code, count}]` shape
  and order (`[]` when none): `escrow_held` — `held` escrows owed to the team (payee type `team`),
  or on a stage the team is assigned to (`projects.stage_assignments.team_id`, joined on
  `escrows.project_stage_id`, assignment not `declined`/`cancelled`/`released`) that are **unbound**
  (a Decision #197 prepaid ticket escrow) or bound to one of its **members** (payee type
  `freelancer`, the team-seat payee rule of #197 flag (b)); a non-member's escrow on a shared stage
  does not count (TEAMS_AUDIT S3) — then `live_assignments` — its `projects.stage_assignments` rows
  not `declined`/`cancelled`/`released`/`completed` on an `active`/`on_hold` project (S4) — then
  `wallet_balance` (its wallets above 0, in any currency), `pending_funds` (`finance.pending_releases`
  into its wallets still `pending` or `on_hold`; a matured one is not) and `pending_payouts`
  (`pending` payouts from its wallets), since an archived team's members hold only `view` (IW-M5,
  ARC1). Read by `set_workspace_status` and `get_workspace_detail`. Internal (Teams C6; probes
  `supabase/probes/team_archive_blockers.sql`, `team_archive_money.sql`).
- **`fn_workspace_restore_target(kind, id) → text`** — where restoring an archived entity lands
  (Decision #250 (c); a business's by #236 (d)): `active` when its `security.audit_logs` trail
  (`{kind}.status_changed` on `org.teams` / `org.business_profiles`, metadata `{from, to}`) ever
  touched `active` — `active → draft` is refused, so that is exactly "it was published once" — else
  `draft`. An entity with **no** status trail (a seeded or hand-written row) has no evidence of ever
  being published and restores to `draft`. `STABLE`; read through `idx_audit_logs_entity`. Internal
  (probe `supabase/probes/team_restore_target.sql`).
- **`fn_publish_blocker(kind, id) → jsonb`** — what a draft must finish before it is published
  (Decision #720): the first open part of its profile, in the score's order, as `{key, label, href}`,
  or `NULL` when nothing is left (or the entity is unknown). A business reads the `profile` step's
  `parts` from `fn_compute_business_setup_score` (`brand_mark` · `headline` · `description` ·
  `location`; `href` `/businesses/:slug/profile#photo` · `#headline` · `#story` · `#location`); a
  team reads `setup_team_profile`'s `parts` from `search.fn_compute_team_discovery_score` (`photo` ·
  `headline` · `bio` · `showcase`, each with its own `href` on `/teams/:slug/profile`). It does not
  look at the status: the callers do. `STABLE`, `SECURITY DEFINER`, internal (no client grant;
  probe `supabase/probes/publish_blocker.sql`).
- **`set_workspace_status(kind, id, status) → {id, status}`** — `authenticated`. `status` is `draft`
  · `active` · `archived` · **`restore`**. Publishing (`draft → active`) needs `manage_settings`;
  archiving or restoring (to or from `archived`) needs `archive_entity`. A published entity never
  goes back to `draft`. **Publishing is refused (`55000`) while `fn_publish_blocker` answers**
  (Decision #720): MESSAGE `publish_incomplete: finish the {kind}'s profile before publishing it —
  {part}`, DETAIL `{"next": {key, label, href}}`; the API answers `409` with `details` `{reason:
  "publish_incomplete", key, label, href}` (`statusRefusal`). A restore is never held by it. **Restore** lands where `fn_workspace_restore_target` says: `restore`
  resolves to it, naming that target outright is accepted, and naming the other is refused `22023`
  with a `restore_target:` message and DETAIL `{"target": …}` (the API answers `409` with `details`
  `{reason: "restore_target", target}`); `restore` on an entity that is not archived is refused
  `22023` ("only an archived … is restored"). The answer's `status` is the one it landed on.
  **Archive is refused (`55000`)** on every blocker the kind's list names — a team's
  `fn_team_archive_blockers` (each with its `status:` sentence: "money is held in escrow for this
  team — let it release first" for `escrow_held`, "this team is still assigned to live work — finish
  or hand it back first" for `live_assignments`, "the team wallet still holds money — distribute or
  withdraw it first" for `wallet_balance`, "money is still clearing into the team wallet — let it
  clear, then move it out first" for `pending_funds`, "a withdrawal from the team wallet is still in
  flight — let it settle first" for `pending_payouts`; probes `team_archive_escrow_guard.sql`,
  `team_archive_blockers.sql`, `team_archive_money.sql`), a business's `fn_business_archive_blockers` (the MESSAGE led by the
  first blocker's code — `escrow_held:`, `live_projects:`, …) — refused on the first, with DETAIL
  `{"blockers": [...]}` for both kinds. The API answers `409` with `details` `{reason, blockers}`,
  `reason` the first code (`packages/backend/services/workspace/live-writes.ts` `statusRefusal` for
  a team, `live-support.ts` `refusalFrom` for a business). Audits `{kind}.status_changed`
  `{from, to}`, `to` the status it landed on. An archive or a restore re-syncs the entity's vault
  (`fn_sync_vault_permissions(kind, id)`, same transaction): `view` alone while archived, the
  capabilities' projection again once restored (IW-M5).
- **`update_workspace(p_actor, kind, id, patch) → {id}`** — `service_role` since T&S SN4 (#621 (C)): the
  workspace service screens the tagline (the headline) and calls it for the verified member; the body
  `org.fn_update_workspace` needs `edit_profile`. Patch keys
  `name` (2–80), `headline` (≤ 160, refused as `tagline:`) and `visibility` (`public` · `unlisted` ·
  `invite_only`, either kind; else `22023 visibility:`; Decision #230 (h)). Pictures move through the
  media pipeline (`org.set_profile_avatar`), status through `set_workspace_status`.

### §12 — Invitations: named people, plus the ask-to-join link (§12b)

- **`fn_role_of_entity(kind, entity, role)`** — the role row, resolved capabilities and `archived`
  flag, scoped to the entity. Internal.
- **`fn_team_seats_used(team) → integer`** — what holds a team's seats: its active members **plus
  its pending, unexpired invitations**. The one count `fn_assert_seat` checks and
  `get_workspace_detail`'s `seats.used` answers (Teams C2). `STABLE`, internal.
- **`fn_assert_seat(kind, entity, extra)`** — a team's seat cap is its plan's `team_seats`
  entitlement (`NULL` = unlimited; a business has none). Active members **plus pending, unexpired
  invitations** count (`fn_team_seats_used`), or an owner could over-invite and have acceptances
  refused. `55000` when full.
- **`fn_business_role_is_manager(business, role)`** /
  **`fn_business_member_is_manager(business,
  user)`** — does a role, or an active member's
  effective capabilities, count against the business's `business_managers` cap (Decision #230 (b)):
  admin-ranked, or holding `manage_projects`; never the owner. Internal. A business's manager cap is
  not a seat cap: it is the plan gate
  `finance.fn_assert_business_entitlement(business, 'business_managers', extra)`, `PK402`, behind
  `business_plan_gates_enforced` — checked by `invite_workspace_member` (a manager's role, +1),
  `respond_to_workspace_invitation` (accepting one, +0 — the invitation is counted),
  `update_workspace_member` (a change that makes the member a manager) and `upsert_workspace_role`
  (an edit that adds managers). See [`../finance/Functions.md`](../finance/Functions.md) § Business
  plan gates. `update_workspace_member` also refuses a non-null spend ceiling without
  `pooled_wallet_full`.
- **`invite_workspace_member(kind, entity, handle, email, role, note) → {id}`** — `authenticated`,
  needs `invite_members`. Exactly one of `handle` / `email`; the entity must not be archived; the
  role must be a live role of THIS entity, never owner-ranked ("ownership moves only by transfer"),
  and — because offering a role is granting it (`mayGrant`) — carry nothing the caller lacks and
  rank strictly below the caller's own seat (`fn_assert_role_below`, `42501 roleId:`). A handle must
  resolve, not be the caller, not already be a member, not be in a block with the caller (`PB403`,
  Decision #749), and for a `team` pass
  `fn_assert_team_persona` (HINT `other`); an email must look like one (≤ 160) and is
  persona-checked only at accept. Seat cap checked. Inserts `pending` with a fresh 48-hex token and
  **`expires_at = now() + 14 days`**; a second pending offer collides on the partial unique index →
  `23505` ("they already have a pending invitation"). Notifies a platform invitee with
  `{kind}.invite`. Audits `{kind}.member_invited`.
- **`fn_is_invitee(invitation)`** — is the caller the addressee: by identity, by handle, or by one
  of their **VERIFIED** `org.user_emails` (never an unverified one — registering someone else's
  address must not intercept their invitations). Internal.
- **`respond_to_workspace_invitation(invitation, accept) → {status, kind, id, handle?, member_id?}`**
  (accepting a TEAM invitation needs the invitee to pass `fn_assert_team_persona` —
  `PK403
  persona_not_freelancer`, Decision #228 (A) — and then be payout-ready —
  `PK403 payout_not_ready`, Decision #196; declining is never gated) — `authenticated`, invitee only
  (anyone else gets `P0002`). Refuses an answered (`55000`) or expired (`55000`) invitation. Decline
  → `declined` + `responded_at`. Accept seats through **`fn_admit_workspace_member`** with **0**
  seats added (the invitation already holds a counted seat), marks the row `accepted` and notifies
  the inviter with `{kind}.member_joined`.
- **`fn_admit_workspace_member(kind, entity, user, role, by, extra, subject) → member_id`** — the
  ONE admission (Decision #318): an accepted invitation and an approved join request both seat
  through it, so the two cannot apply different guards. In order: `fn_assert_adult`, an entity that
  is not archived (`55000`), a finished account (`42501`), for a team `fn_assert_team_persona` and
  `finance.fn_assert_payout_ready`, a live role (`55000`), `fn_assert_seat(…, extra)` and a
  business's manager cap (`fn_assert_business_entitlement(…, 'business_managers', extra)`). Inserts
  or **reactivates** the membership at the role with cleared overrides (for a team, a **0 bp**
  stake), then re-projects the vault and the membership flags. `extra` is 0 for an invitation, 1 for
  a request (which holds no seat); `subject` (`invitation` · `request`) words the refusals.
  Internal.
- **`revoke_workspace_invitation(invitation) → {id, status}`** — `authenticated`, needs
  `invite_members` on the inviting entity (else `P0002`, the same as not found). Pending only →
  `revoked` + `revoked_at` / `revoked_by`.
- **`resend_workspace_invitation(invitation) → {id, status}`** — same gate; pending only. Re-mints
  the token and **renews `expires_at` to now + 14 days** (a lapsed pending row is resendable —
  expiry is derived, not a status); re-notifies a platform invitee.

### §12b — Invite links & join requests (Decision #318)

The 2026-09-28 cut of workspace share links and join requests is reversed on a **stage invite link's
terms** (Decision #145): a link only lets its holder ASK. Tables:
[`org_invite_links`](Tables.md#orgorg_invite_links) · [`org_join_requests`](Tables.md#orgorg_join_requests).

- **`fn_new_invite_link_token() → text`** — `w-` + 18 random bytes as unpadded base64url
  (`extensions.gen_random_bytes`, schema-qualified). Internal.
- **`fn_org_invite_link_state(link, actor) → text`** — the ONE rule for what a link means to a
  person, read by both `resolve_workspace_invite_link` and `redeem_workspace_invite_link`, so the page
  never offers a request the redeem would refuse: `revoked` (turned off, or its role retired) ·
  `archived` (the entity) · `member` · `invited` (an open, unexpired invitation addressed to them by
  identity, handle or a verified address) · `requested` (a pending request) · `persona` (a team takes
  freelancers only — `fn_assert_team_persona`'s predicate, answered rather than raised) · `open`.
  `STABLE`, internal.
- **`fn_invite_link_json(link) → {id, token, role_id, created_at}`** — the console's shape. Internal.
- **`get_workspace_invite_link(kind, entity, role = NULL, rotate = false) → {id, token, role_id,
  created_at}`** — `authenticated`, needs `invite_members` (`42501`); refused on an archived entity
  (`55000`). Mints on first use at `role` (default the **Member** preset); with an active link, a
  different `role` **re-points** it (same URL — the "Anyone with the link can ask to join as …"
  picker) and `rotate` revokes it and mints a replacement in one transaction ("Reset link"), keeping
  its role unless `role` names another. The role must be a live role of the entity, never owner-ranked
  (`22023`), and carry nothing the caller lacks (`42501`, `mayGrant` — offering it is granting it).
  A concurrent first mint that loses `uq_org_invite_links_active` re-reads the winner. Audits
  `{kind}.invite_link_created` · `.invite_link_role_changed` · `.invite_link_revoked`.
- **`revoke_workspace_invite_link(kind, entity) → boolean`** — `authenticated`, `invite_members`.
  TRUE when a link was active; FALSE when there was nothing to revoke (not an error). Audits.
- **`resolve_workspace_invite_link(token) → jsonb`** — `authenticated` (the landing page is a
  signed-in route). `{state, kind, workspaceName, workspaceHandle, workspaceAvatarFileId, roleName,
  sharedByName, sharedByHandle}`; an unknown token answers `{"state":"invalid"}` only (a 144-bit
  token is not guessable).
- **`redeem_workspace_invite_link(token, message = NULL) → {id, kind, workspaceHandle, status}`** —
  `authenticated`. Advisory-locked per entity + person, so a double-press cannot stack requests. Every
  state but `open` is refused with its sentence and `DETAIL 'state=…'` — `23505` for `member` ·
  `invited` · `requested`, `23514` otherwise; an unknown token `P0002`. Then `fn_assert_adult` and, for
  a team, `finance.fn_assert_payout_ready` (asked up front, as a stage link does). Inserts a
  `pending` request at the link's role carrying `invite_link_id`, notifies every active member holding
  `invite_members` with `{kind}.join_request` (action URL `…/members?view=pending`), audits
  `{kind}.join_requested`. Seats nobody.
- **`respond_to_join_request(request, accept, role = NULL) → {id, status, kind, entity,
  member_id?}`** — `authenticated`, needs `invite_members` on the request's entity (anyone else
  `P0002`, the same as not found); pending only (`55000`). Decline → `declined` + `responded_at` /
  `responded_by`, notifies the requester `{kind}.join_request_declined`. Approve seats them at `role`
  (default the role they asked for) — the role passes the invitation test for the APPROVER (live,
  never owner, nothing they lack, ranked strictly below them) — through `fn_admit_workspace_member`
  with **1** seat added (a request holds none, so a full team refuses `55000 plan:`); records the
  seated role, notifies `{kind}.join_request_accepted`, audits `{kind}.member_joined`
  (`via: join_request`).
- **`withdraw_join_request(request) → {id, status}`** — `authenticated`, the requester only (anyone
  else `P0002`); pending only → `withdrawn`.

`archive_workspace_role` additionally refuses (`55000`) while the active link offers the role; a
pending request that asked for it is not a blocker (the approval picks a live role).

### §13 — Changing a member

- **`fn_rebalance_departed_stake(team, user)`** — internal. Zeroes a departing member's stake and
  redistributes it over the remaining UNHELD active stakes in proportion to their size (`policy.ts`
  `rebalanceSplit`; a held stake is immovable), the rounding remainder to the largest absorber; with
  nobody to absorb it, the owner does. The split still totals exactly 10000.
- **`fn_erasure_seats(user, kinds text[]) → TABLE(kind, seat_id, entity_id, handle, name)`** — internal,
  `STABLE`. Every ACTIVE seat of the person, of the kinds named (`team`, `business`, `enterprise`), in a
  workspace they do not own, with its handle and display name. Read by `get_account_lifecycle` so
  Settings lists the seats before the typed CONFIRM (IDENTITY ERA3, Decision #623).
- **`fn_leave_all_seats(user, kinds text[]) → jsonb`** — internal; called only by the two schedule doors
  in their transaction (Decision #336 ruling I1 (c), #610 (A)). Each of `fn_erasure_seats`' seats is left
  with a self-leave's effects: `status 'left'` (with `left_at`, grants and revokes cleared, `reports_to`
  cleared on the seat and on every seat that reported to it, for a team or a business); a team's stake
  through `fn_rebalance_departed_stake` (M10 (b)); the vault re-projected; the membership flags
  refreshed; one audit row per seat, `<kind>.member_left` with `metadata.reason = 'erasure_scheduled'`; no
  notification. An unknown kind raises `22023 seat_kinds_invalid`. Returns the seats left. A cancelled
  erasure does not restore them.
- **`update_workspace_member(kind, member, patch) → {id}` or `{id, status: 'left'}`** —
  `authenticated`. Patch keys: `role_id`, `granted` / `revoked` (text[]), `title`, `reports_to`
  (member id or null), `can_spend`, `spend_limit_minor`, `per_transaction_minor`, `period`,
  `remove`, `confirm` (the typed word a reserved grant needs) and `relinquish` (text[]).
  - **`relinquish`** (the caller's OWN seat — the one change to one's own permissions): drops the
    listed owner-reserved grants (§7b; on a team, the billing right, #618 (5)). Anything else listed →
    `22023`; someone else's seat or the owner's → `42501`. Re-projects the vault; audits
    `{kind}.reserved_relinquished`.
  - **`remove`**: the owner can never leave or be removed here (`55000`, "transfer ownership
    first"); anyone may remove THEMSELVES (leave); removing someone else needs `remove_members`
    **and** `manage_roles` **and** to outrank them. The row goes `left` with `left_at`, overrides
    and the reporting edge cleared, direct reports re-rooted; a team departure calls
    `fn_rebalance_departed_stake`. Vault re-projected (the departed member's row goes inert), flags
    refreshed, `{kind}.member_removed` notified (not on self-leave).
  - Everything else changes somebody ELSE's standing: never your own row (`42501`), never the
    owner's, and only with `manage_roles` over someone you **outrank**. A new role must be a live,
    non-owner role of the entity carrying nothing you lack and ranking strictly below you
    (`fn_assert_role_below`, IW-M4); a grant must apply to the kind and be held by you; a revocation
    must apply to the kind.
  - Spend envelope (business only; needs `manage_finances`): `can_spend` moves the `spend_funds`
    override through `fn_set_member_capability` (granting needs you to hold `spend_funds`);
    `spend_limit_minor` / `per_transaction_minor` / `period` (`weekly`·`monthly`·`total`, default
    monthly) upsert `finance.spending_limits` on every business wallet — `NULL` limit = no ceiling.
  - `title` ≤ 80; `reports_to` must be an active member of the entity and must not close a loop (the
    RPC walks the chain up to 64 levels).
  - Business: the billing grant is dropped from a seat that is no longer an admin's; then the whole
    patch's effect on the member's reserved rights answers `fn_assert_reserved_change` (§7b).
  - Re-projects the vault; a business member is notified with `business.permission_changed`. Audits
    `{kind}.member_updated`.

### §14 — Ownership transfer (one act)

- **`transfer_workspace_ownership(kind, entity, successor_member, leave = false) → {id, owner_user_id}`**
  — `authenticated`, the current owner only. Exactly one owner (product decision 2026-09-28). The
  successor must be another ACTIVE member. A **team** successor must also pass
  `fn_assert_team_persona` (a freelancer account, not an operator — Decision #228 (A)) and then
  `finance.fn_assert_payout_ready('freelancer', successor)` (Decision #196), both `PK403` before
  anything moves: the team's withdrawer and its verification follow the owner (§16). A business
  transfer is not gated. Last, either kind asks for the owner's step-up (`security.fn_assert_step_up`,
  `PT401`, Decision #729): a live session and a code from the last `step_up_window_minutes`, and
  `two_step_required` for an owner with no authenticator. Probes:
  `supabase/probes/ownership_transfer_gate.sql`, `step_up_guard.sql`. Order is
  load-bearing: `owner_user_id` moves FIRST (so the row-level check sees the new owner), the
  outgoing owner is re-seated to the **Admin** preset (or, with `leave`, to Admin and `left` in the
  same transaction, a team stake rebalanced), and only then the successor takes the owner seat with
  cleared overrides — the one-owner partial index is not deferrable. On a business every
  owner-reserved grant (§7b) is then cleared from every member and the whole vault re-projected.
  Both vault projections re-synced; `{kind}.ownership_transferred` notified.

### §15 — Custom roles

- **`upsert_workspace_role(kind, entity, role, name, summary, capabilities, base_preset = 'member') → {id}`**
  — `authenticated`, needs `manage_roles`. `role = NULL` creates; otherwise updates a live custom
  role (a preset is read-only → "duplicate it to a custom role"). Name 1–48 (unique among live roles
  → `23505`), summary ≤ 160; `base_preset` is `admin` · `lead` · `member` (no `lead` on a business)
  and must rank strictly below the caller (`basePreset:`); an edit must also find the role as it
  stands ranked below the caller (`role:`), so an admin cannot demote the admin-ranked role a peer
  holds and then remove the peer (IW-H4), nor edit the role they hold themselves. The capability
  list is kind-filtered and may carry nothing the caller lacks, and on a business none of the
  owner-reserved rights (§7b, `22023`). An update re-touches every holder (so `fn_member_role_sync`
  re-derives `role`) and re-projects the vault — a role edit flows to its holders.
- **`archive_workspace_role(kind, entity, role) → {id, archived}`** — `authenticated`, needs
  `manage_roles`. Custom roles only; refused (`55000`) while any ACTIVE member holds it or a PENDING
  invitation offers it. Sets `archived_at` (the role-delete path is gone — nothing is hard-deleted).
  Both refusals are readable before the press: `get_workspace_detail` answers each role's
  `member_count` and, to a `manage_roles` holder, its `pending_invites`.

### §16 — Reads, as raw facts

Both are `authenticated` (the roster `STABLE`; the detail `VOLATILE`, because its team allowance read
opens the week) and return RAW facts (ids, file refs, codes, instants); the fat
`WorkspaceBackendService` maps them onto `@projective/types/workspace` once, resolving faces through
`org.get_party_cards` and media through `files.get_public_media`.

- **`fn_workspace_verification(kind, entity)`** — internal. A business's KYB (`kyb_status`); a
  team's is its **OWNER's** KYC (`freelancer_profiles.kyc_status`), product decision 2026-09-28 — the
  owner is the person accountable for the team. `unverified | pending | verified`.
- **`get_workspace_roster(kind) → {items, invitations, create_limit, create_used}`** — the caller's
  ACTIVE memberships of that kind (owned first, then by name), each with its role, owner flag,
  `created_at` and `updated_at` (the row's own; the roster table's Updated column, Teams R1),
  verification, member count, up to five face user ids (by rank, then join date), pending-invite
  count, active projects, 30-day money by currency (team: payout splits + vault retention credited;
  business: debits other than `transfer_out`, answered only to a viewer who may open Finance —
  `contribute_funds` · `spend_funds` · `manage_finances`, the predicate `get_workspace_detail`
  answers `money_tiles` under — and JSON `null`, WITHHELD rather than `[]`, to anybody else; BU1
  review, `supabase/probes/business_roster_spend.sql`), the setup facts (`logo` · `bio` · `money` ·
  `funded` · `limits_offered` — the last two as `get_workspace_detail` answers them) and an
  unseen-notification flag; plus the caller's own PENDING, unexpired invitations to non-archived
  entities of that kind (via `fn_is_invitee`); plus the create entitlement's limit and usage.
- **`fn_compute_business_setup_score(business_id) → jsonb`** — a business's **Readiness Score**
  (Decision #715): `{ subject_id, score, max_score: 100, phase, delta_week, steps }`, `NULL` for an
  unknown id. `STABLE` · plpgsql · INVOKER · `search_path = ''`, granted to no client role — read
  only inside `get_workspace_detail`'s definer. Six steps in four phases (Decision #719, superseding
  #715 (B)'s seven), each `{ key, label, points, earned, completed, auto_credited, phase,
  required_capability, parts }`: **1 Profile & trust** — `profile` 25, earned part by part (`parts`
  is `[{ key, label, points, completed }]`: `brand_mark` 10 for `logo_file_id` set, `headline` 5
  for a non-blank headline, `description` 5 for `fn_bio_has_text(bio)`, `location` 5 for a
  non-blank country; `completed` only when `earned = points`), then `kyb` 30
  (`kyb_status = 'verified'`, the owner's step: `required_capability = 'owner'`); **2 Team** —
  `invite_colleague` 15 (more than one active member, or a pending unexpired invitation); **3 Money**
  — `fund_wallet` 15 (any `add_funds` `finance.ledger_audit` row on its wallets), `spend_rules` 5
  (`approval_threshold_cents > 0`; **auto-credited** when the plan does not offer spend rules — the
  same `limits_offered` test as the setup facts above); **4 Go live** — `publish` 10
  (`status = 'active'`). Every other step's `parts` is `[]`. `score` is the sum of earned points; `phase` the lowest phase with an
  open step (4 when none is open); `delta_week` is `NULL` until score history is kept. It ranks
  nothing: the score is a setup guide on the console, never a discovery input (a team's pill reads
  `search.fn_compute_team_discovery_score` instead). Probe
  `supabase/probes/business_readiness_score.sql`.
- **`get_workspace_detail(kind, handle_or_id) → jsonb`** — the console for one entity, addressed by
  handle (the URL) or row id (a write knows only the id). `{status: 'not_found'}` for a reference no
  entity of that kind holds; `{status: 'forbidden', id}` for one the caller is not an active member
  of (the public profile already discloses it exists; the console discloses nothing else). Otherwise
  `status: 'ok'` with identity + pictures (file ids), `entity_status`, owner, verification, the
  `viewer` (member id, role id, EFFECTIVE capabilities), the ACTIVE members (role id, derived rank,
  overrides, title, reports-to, `is_self`, **email for the caller's own row only**, availability,
  `tickets` — how many `claimed` / `in_progress` / `in_review` tickets the member holds anywhere;
  a team member also carries `share_bp` / `share_held` from `finance.contribution_agreements` —
  **only when the viewer holds `manage_finances`**, the `payout` block's gate (Decision #233), else
  `null` for every member, their own included; probe `supabase/probes/workspace_member_stakes.sql`;
  and a team member also carries `payout_ready`, `finance.fn_freelancer_payout_ready` (KYC verified
  AND a payout-ready account, nothing else about their verification; Decision #337, ruling M4, FBP
  SV7) — for every member **when the viewer holds `invite_members` or `bind_seat`** (the people
  `fn_assert_payout_ready` names unready shareholders to), else for the viewer's own row only,
  `null` for the rest and for every business member; probe
  `supabase/probes/workspace_detail_payload.sql`), the
  live roles with RESOLVED capabilities and holder counts — each role also carrying `pending_invites`,
  how many PENDING invitations offer it, counted exactly as `archive_workspace_role`'s refusal counts
  them, **only when the viewer holds `manage_roles`** (else `null`), so a role manager without
  `invite_members` still sees that refusal before pressing Archive (Teams C3 review; probe
  `supabase/probes/workspace_role_pending_invites.sql`) — the outgoing pending invitations (a team's
  each with the invitee's `payout_ready`, `null` for an address with no account yet; M4), the
  active ask-to-join link (`invite_link`, `fn_invite_link_json`) and the pending join requests
  (`join_requests`, oldest first: `id` · `requester_user_id` · `role_id` · `message` · `via_link` ·
  `created_at`; Decision #318) **only when the viewer holds `invite_members`**, a team's Standing label, the projects (team: via its stage
  assignments not `declined` / `cancelled`, excluding `archived` (Decision #723's ruling), each with
  its client business's `client` face; business: as client, excluding `draft`/`archived`, each with `provider_user_ids` and `provider_teams` faces — faces are
  `org.profiles_index` name + avatar bucket/path), the 30 most recent activity events (joins and
  `finance.ledger_audit` money movements), and the setup facts (`logo` · `bio` · `invite` · `money`,
  plus for a business — `false` for a team — `funded`: any `add_funds` `finance.ledger_audit` row on
  its wallets, so the Overview's Add money stays done once the wallet is spent; and
  `limits_offered`: `NOT (fn_business_plan_gates_enforced() AND NOT fn_business_gate_flag(id,
  'pooled_wallet_full'))`, the negation of the spend block's `limits_plan_gated` — Decision #248;
  probe `supabase/probes/business_overview_setup.sql`). A business also carries `readiness` —
  `fn_compute_business_setup_score(id)`, `null` for a team (Decision #715; `readiness` in
  `WorkspaceDetail`, parsed by `businessReadinessOf`).
  Both kinds carry `visibility`, and `archive_blockers` — `fn_team_archive_blockers` /
  `fn_business_archive_blockers` **only when the viewer holds `archive_entity`**, else `[]` — so
  Settings lists what to clear before the archive confirm (BB5; Teams C6; `archiveBlockers` in
  `WorkspaceDetail`), and `restore_target` — `fn_workspace_restore_target` while the entity is
  `archived`, else `null` — so Restore says where it lands (`restoreTarget`), and `publish_blocker`
  — `fn_publish_blocker` while the entity is a `draft`, else `null` — so Publish opens the part left
  before it asks to confirm (Decision #720; `publishBlocker`, parsed by `publishBlockerOf`). Both
  kinds also carry
  `channels` (Decision #306) — the entity's live chat channels from `comms.fn_entity_channel_list`,
  default first then by slug, each `{ id, slug, topic, is_default, unread, last_activity_at }` with the
  VIEWER's unread count — to every active member (`channels` in `WorkspaceDetail`; see
  [comms/Functions.md](../comms/Functions.md#entity-channels-00001300--00001840-decision-306)).
  A **business** also answers, every flag and figure decided here so no screen recomputes policy
  (BB9; always `null` / `[]` for a team; probe `supabase/probes/business_console_read.sql` — narrowed
  per viewer, the draft preview priced against the real spend):
  - `spend` — **only when the viewer may open Spend** (`spend_funds` · `manage_finances` ·
    `approve_spend`), else `null`: the policy wallet's `currency` (the business's `default_currency`),
    its own `approval_threshold_minor` and the `platform_threshold_minor` (`vault_approval_threshold_cents`)
    the gate falls back to, `approver_user_ids` / `contributor_user_ids` (effective `approve_spend` /
    `contribute_funds`), `limits` from `finance.fn_business_envelopes` (the caller's own envelope unless
    `finance.fn_reads_wallet_envelopes` — BB6's spending_limits policy, mirrored), `contributed` (each
    member's all-time `add_funds` on the policy wallet), the 40 latest `contributions` and `debits`
    (`transfer_out` excluded), and `approvals {pending, decided}` — the requests the caller may read
    (their own unless `fn_reads_wallet_envelopes`): every open one, and the 30 latest approved /
    rejected / expired / withdrawn — each with `ref_table`, `ref_id`, `ref` (what it is for and whether
    the caller may open it, `finance.fn_spend_ref`, resolved only for the rows answered) and `consumed`.
    For the Spend editor (BU2, Decision #246) the block also answers `editable_member_ids` — the active
    members whose limits and grants the caller may change by `finance.save_spend_policy`'s own rules
    (a `manage_finances` holder only; never the owner, never themselves, only somebody they outrank by
    preset rank; `[]` otherwise) — `approver_gap` (no active member besides the owner holds
    `approve_spend`, so the owner's own over-threshold or over-limit spend has nobody to decide it,
    #239 (e)) and `limits_plan_gated` (`fn_business_plan_gates_enforced()` and no
    `pooled_wallet_full` — setting a threshold or a ceiling would be refused `PK402` now). For the
    Members table (BU7, Decision #249) it answers `reads_all_envelopes` — whether `limits` holds every
    member's envelope or only the caller's own: exactly `fn_business_envelopes`' own rule
    (`fn_reads_wallet_envelopes(policy wallet)`, or `manage_finances` / `approve_spend` while the
    business has no wallet in its currency), so the Spending column shows only where every envelope
    arrived (pinned equal by `workspace.contract.test.ts`).
  - `managers` — **to every member** (BU7, Decision #249; `null` for a team): `used`, the managers
    `finance.fn_footprint_usage('business', id, 'business_managers')` counts — active members other
    than the owner who sit as an admin or whose effective capabilities hold `manage_projects`
    (`fn_business_member_is_manager`), plus pending, unexpired invitations to such a role
    (`fn_business_role_is_manager`) — and `limit`, `finance.fn_business_gate_limit(id,
    'business_managers')` while `fn_business_plan_gates_enforced()` (Business Free 2, Business Pro 15,
    the development `free` header Business Free's), else `null` (the gates are off: nothing would
    refuse). The two reads `fn_assert_business_entitlement` refuses `PK402 entitlement:
    business_managers` on, so the Members header and the invite / drawer notices say the cap before
    the press. Probe `supabase/probes/business_members_roles.sql`.
  - `money_tiles` — **only when the viewer may open Finance** (`contribute_funds` · `spend_funds` ·
    `manage_finances`), else `[]`: one row per business wallet, the policy currency first —
    `available_minor` (balance), `pending_minor` (`pending_releases` still clearing), `committed_minor`
    (the whole hold of the escrows it funded, the service fee included, `held`/`funded`),
    `awaiting_approval_minor` (open requests), `spent_30d_minor`
    (debits of 30 days, `transfer_out` excluded). Each in its own currency; nothing is converted.
  - `viewer_can` — `edit_policy` (`manage_finances`) · `decide` (`approve_spend`, KYB) ·
    `request_spend` (vault `spend`, active) · `pay_invoice` (`manage_billing`, KYB, active) ·
    `start_kyb` (`manage_billing`) · `hire` / `manage_projects` (the capability, active) · `purchase`
    (`purchase` + vault `spend`, KYB, active) · `archive` (`archive_entity`, not archived, no blocker).
    "Active" is `org.fn_assert_business_active`'s rule and "KYB" `finance.fn_business_kyb_verified`.
  - `kyb` — `status` (`finance.kyc_status`), `verified_at`, `has_account` (a `finance.payout_accounts`
    row exists) and `requirements_due`: `[]` once verified, else ONE of `kyb_rejected` · `kyb_expired` ·
    `connect_account` (no Connect account yet) · `provider_restricted` (restricted / disabled) ·
    `finish_onboarding`. The provider's field-level requirement list is not stored, so it is not
    answered. Probe `supabase/probes/business_kyb_surface.sql` (BU4 — `viewer_can.start_kyb` against
    `finance.payout_account_for('business', …)`, and `requirements_due` as the account moves).
  For a **team** it also answers (Decision #233 — the console's ONE read; the service makes no other
  read of the entity):
  - `payout` — **only when the caller holds `manage_finances`**, else `null` (every member holds
    vault `view`, so that is not the gate): `rule` (the active `finance.split_rules` row: `rule_type`,
    `vault_bp`, `finder_user_id`, `finder_bp`, or `null`), `wallet` (the treasury wallet, else the
    fullest: `id`, `currency`, `available_minor` = `balance_cents`, `pending_minor` = Σ
    `amount_cents − recovered_cents` of its `pending` `finance.pending_releases`, both integer minor
    units), `preview` (`finance.preview_team_split`'s answer), `unlocked_templates` (the
    `finance.split_rule_type`s whose `split_template_<type>` flag `finance.fn_has_entitlement` grants
    the team, in enum order — the gate `finance.save_split_rule` applies, Decision #234, so the
    Payouts module offers a locked template disabled before a save) and `vault_capabilities` (one
    `{user_id, capabilities}` per ACTIVE member, `capabilities` = `fn_vault_capabilities_for('team',
    team, user)` — the §7 projection `finance.vault_permissions` holds; the Payouts module's "Who can
    move money", Teams C4).
  - `engagements` — the team's live `projects.stage_assignments` (status not `declined` /
    `cancelled` / `released` / `completed`; project `active` or `on_hold`), one per stage:
    `project_slug` (`prj-…`), `title`, `stage_slug` (`stg-…`), `stage_title`, `assignment_status`,
    `project_status`, `tickets` (the `claimed` / `in_progress` / `in_review` tickets its active members
    hold on the stage) and `assignees` (each of those members, most tickets first: `user_id`,
    `tickets`). No other uuid; the service resolves assignees to faces and drops their ids.
  - `allowance` — `finance.get_proposal_allowance(team)`'s answer (incl. `team_status`,
    `team_member_count`, `can_bind_seat` for the caller).
  - `seats` — `{used, limit}` for every member (Teams C2 — the Members header and the invite
    dialog): `used` = `fn_team_seats_used` (active members + pending, unexpired invitations, the
    count `fn_assert_seat` checks), `limit` = `finance.fn_effective_limit('team', team,
    'team_seats')`, `NULL` when unlimited (`seats` in `WorkspaceDetail`).
  A business answers `engagements = []`, `payout = null`, `allowance = null`, `seats = null`.
  **VOLATILE**: the allowance read opens the week and pays out the lazy drip.

### §17 — The business bench (Talent — Decision #230 (i), #241)

- **`get_business_bench(handle_or_id) → jsonb`** — `authenticated`, `STABLE`. The Talent module's
  ONE read: who this business has hired. Resolves the business by slug (any case) or row id, then
  answers `{status: 'not_found'}` for a reference no business holds, `{status: 'forbidden'}` for
  anybody who is not an active member holding `hire` (`fn_member_can`, the capability the console's
  Talent gate asks — a non-member and a member without it alike), else `{status: 'ok', entries}`. A
  signed-out caller is refused `42501`.
  - **What counts.** Every freelancer and team holding a `projects.stage_assignments` seat that is
    not `declined` / `cancelled` / `released`, on a non-draft project whose `client_business_id` is
    this business, where the engagement is **completed** (the stage `approved` or `paid` — what
    `projects.approve_stage` writes — the assignment `completed`, or the project `completed` with
    work begun on the stage: `in_progress` / `submitted` / `revisions`; a seat on a stage nobody
    started is a cancelled booking) or **live** (the assignment in the live set — not `released` /
    `cancelled` / `declined` / `completed` — on an `active` or `on_hold` project, the stage not
    `approved` / `paid` / `cancelled`). An engagement is a PROJECT: one per project, however many of
    its stages the party held. A freelancer whose account was erased (a `completed` account
    `org.deletion_requests` row) is left out.
  - **Each entry:** `kind` (`freelancer` | `team`), `handle` (username or team slug), `name`,
    `avatar_bucket` / `avatar_path` (the public avatar object, else `null`), `contact_handle` /
    `contact_name` (the freelancer, or a team's OWNER — a DM is between two people), `engagements`,
    `live_now`, `last_worked_at` (the latest paid stage's `completed_at`, else `null`),
    `rating_average` (the mean of the visible `reviews.entity_reviews` the BUSINESS gave the party —
    written by one of its members, any membership status, on one of its own projects — 2 dp, `null` at
    none; Decision #487),
    `rating_count`, and two flags evaluated for the CALLER: `profile_visible`
    (`org.fn_profile_visible` — whether `/@handle` opens for them: a team is created invite-only, a
    person may go private, an archived team is hidden; such a row stays on the bench, its client
    drops the profile link and Add to project) and `viewer_manages` (`org.fn_profile_manages` — their
    own profile, or a team they own or administer, where the profile offers no Add-to-project picker).
    Ordered live first, then the latest delivery, then by name.
  - No row id is a field of the answer; an avatar object path keeps the storage bucket's owner-id
    prefix (the platform's avatar layout, as every avatar URL does). Backs
    `GET /api/workspace/bench` and the `/businesses/[businessHandle]/talent` first paint; indexes
    `idx_projects_client_business` and `idx_stage_assignments_stage`
    ([projects Tables.md](../projects/Tables.md)). Probe:
    [`supabase/probes/business_bench.sql`](../../../supabase/probes/business_bench.sql).

### §17a — A console's Projects (Decision #724)

- **`get_workspace_projects(kind, handle_or_id) → jsonb`** — `authenticated`, `STABLE`. The Projects
  module's ONE read (`EntityProjectsScreen` and its peek). Resolves the team or business by slug
  (any case) or row id, then answers `{status: 'not_found'}` for a reference no entity of the kind
  holds, `{status: 'forbidden'}` for anybody without an active seat (`fn_member_seat`), else
  `{status: 'ok', sees_money, sees_drafts, projects}`. A signed-out caller is refused `42501`, an
  unknown kind `22023`.
  - **Which projects.** A team: every project it holds a `projects.stage_assignments` seat on that is
    not `declined` / `cancelled` (the set `get_workspace_detail`'s `projects` names). A business: every
    project whose `client_business_id` it is; a `draft` only when the caller holds `manage_projects`
    (`sees_drafts` — the capability `projects.create_project` asks of a business draft). `archived`
    projects are absent for both kinds. Live work (`active`, `on_hold`) first, then by last activity.
  - **Each project:** `slug`, `title`, `status`, `format`, `personal`, `currency`, `last_activity_at`
    (`last_activity_at`, else `updated_at`), `due` (the earliest `file_due_date` / `session_end_date`
    among the stages in scope that are not completed or cancelled), `stages_total` / `stages_done`
    (unarchived stages; done = display status `completed`), `tickets` (the `claimed` / `in_progress` /
    `in_review` tickets on the stages in scope — a team's by its own active members only), `held_minor` and `value_minor` (see Money), `stages`, `assignees` and
    `counterparties`. "In scope" is a team's own seats and a business's every stage.
  - **Each stage**, in `sort_order`: `slug`, `name`, `display_status` and `blocked`
    (`projects.fn_stage_display_status` over the same children `get_stage_display_statuses` reads —
    the tickets on the stage plus those whose escrow for it was released), `ours` (the team holds a
    seat on it; always `true` for a business), `due`, `tickets` (`null` off a team's seats) and
    `held_minor`.
  - **Each assignee** (a person holding live tickets in scope, most tickets first): `handle`, `name`,
    `avatar_bucket` / `avatar_path`, `tickets` on the project, and `tickets_total`, everything they hold
    anywhere — the figure `get_workspace_detail` answers for its members; `null` for a business.
  - **Counterparties:** a team's client (the business's `org.profiles_index` face, else the client or
    owner as a person); a business's providers (teams by face, then freelancers; a `released` seat is
    no provider). Faces only: `kind`, `name`, `avatar_bucket` / `avatar_path`.
  - **Money.** `held_minor` sums `finance.escrows` `held` + `reserved` (the figure every other read
    sums) and `value_minor` sums `project_stages.unit_price_cents`, both in the project's currency and,
    for a team, over its own stages only. Answered only when `sees_money`: a team's `manage_finances`;
    a business's `contribute_funds` · `spend_funds` · `manage_finances` (`canOpenFinance`). Everyone
    else reads `null`, never a zero (Decision #233).
  - No row id is a field of the answer. Backs the `/teams/[teamHandle]/projects` and
    `/businesses/[businessHandle]/projects` first paint (`WorkspaceBackendService.projects`).

## 🚫 Blocking between two people (`00001043`, `00001816`, Decision #749)

A person blocks another person (PRODUCT_SPEC §Messaging 1.D, PJ-78). One table
(`org.person_blocks`, [Tables.md](Tables.md)), one predicate, one gate every guarded door calls, and
three client doors. Service `BlocksBackendService` (`packages/backend/services/user/`), route
`/api/user/blocks`; Zod `packages/types/org/blocks.ts`. Probe: `supabase/probes/person_blocks.sql`.

| Function | Kind · who executes | What it does |
| :------- | :------------------ | :----------- |
| `org.is_blocked(p_a uuid, p_b uuid) → boolean` | `sql STABLE` definer, `search_path = ''` · internal | Whether a live block stands between the two, either way round. `FALSE` for a `NULL` or the same person. |
| `org.fn_refuse_if_blocked(p_actor uuid, p_other uuid, p_action text, p_party uuid DEFAULT NULL) → void` | plpgsql `STABLE` definer · internal | **The one gate.** Raises `PB403` when a block stands between `p_actor` and `p_other`, or between `p_party` (a project's owner, whose block a delegate's invitation must not route around) and `p_other`. To the person who blocked: HINT `blocked_by_you`, "You blocked {name}. Unblock them to {action}." To anyone else: HINT `unavailable` and the action's neutral sentence, which never says "block" (`message` · `share` · `invite` · `apply` · `quote` · `follow`; the TS twin `NEUTRAL_BLOCK_REFUSAL`, pinned by `blocks.contract.test.ts`). The backend maps it through `packages/backend/core/block-gate.ts` (403). |
| `org.block_person(p_user uuid) → jsonb` | plpgsql definer · `authenticated`, `service_role` | Blocks as `auth.uid()` under a per-pair advisory lock. Idempotent: a second press answers the block that stands. Revokes every live person grant (`files.item_grants`, by stamping `revoked_at` / `revoked_by`) on a file either owns or granted to the other, and deletes each one's follow of the other. Answers `{ blocked, userId, blockedAt, revokedGrants, removedFollows }`. `42501` signed out · `22023` oneself · `P0002` nobody by that id. |
| `org.unblock_person(p_user uuid) → jsonb` | plpgsql definer · `authenticated`, `service_role` | Stamps `lifted_at` on the caller's own live block. Idempotent. Restores no grant or follow. Answers `{ blocked: false, userId }`. |
| `org.list_blocked_people() → jsonb` | plpgsql `STABLE` definer · `authenticated`, `service_role` | The caller's live blocks, newest first: `{ userId, handle, name, avatar, oauthAvatar, blockedAt }` (Settings → Privacy). |
| `org.tg_refuse_blocked_follow() → trigger` | `BEFORE INSERT ON org.profile_follows` (`trg_profile_follows_refuse_blocked`, `00001816`) · internal | A follow of a person in a block with the follower is refused (`follow`). |

**The guarded doors**, each calling the gate before it writes: `files.set_item_access` (`share`, each
named person, with the file's owner as `p_party`) · `comms.get_or_create_dm_thread` (`message`, only
when no thread exists yet; an existing one still opens to be read) · `comms.trg_dm_block_shield`
(`BEFORE INSERT ON comms.dm_messages`, `00001840`: a sender in a `dm` or `service_inquiry` thread
with the other participant; quote and auto-response messages are exempt) · `projects.invite_to_project`
(`invite`, the owner as `p_party`) · `projects.apply_to_project` and `projects.apply_to_seat` (`apply`,
against the owner and the client) · `org.invite_workspace_member` by handle (`invite`) ·
`marketplace.request_quote` (`quote`) · the follow trigger. Rooms, stage and project channels, team
and business channels and groups, tickets, submissions, escrow, disputes and reviews are not guarded
(#749 (B)). Neither helper has a client grant (`00002510`): asked directly, either would answer "has
this person blocked me".

**Not guarded yet (FLAGS on #749):** calendar invitations (`scheduling.invite_to_event`) and discovery
calls; adding a blocked person to a new group conversation; `projects.invite_by_email` and the accept
doors (an invitation sent before the block can still be accepted).

## Public copy refused at the floor (`00001895`, T&S P2a, Decision #634)

`security.tg_refuse_public_pii` holds the public profile's `headline` and `bio` on
`org.users_public` (`trg_users_public_public_copy`), `org.teams` (`trg_teams_public_copy`) and
`org.business_profiles` (`trg_business_profiles_public_copy`): `org.save_profile` writes all three,
and the trigger holds it and any door after it (the profile form's `story` is stored as `bio`).

**The rest of a public profile (PRD-D17, Decision #737).** The same trigger holds every other word a
visitor reads:

| Table                        | Trigger                                  | Columns                                           | Writers                                                         |
| :--------------------------- | :--------------------------------------- | :------------------------------------------------ | :-------------------------------------------------------------- |
| `org.teams`                  | `trg_teams_public_copy`                  | `name`, `headline`, `bio`, `hire_intake`          | `create_workspace`, `update_workspace`, `save_profile`          |
| `org.business_profiles`      | `trg_business_profiles_public_copy`      | `name`, `headline`, `bio`                         | `create_workspace`, `update_workspace`, `save_profile`          |
| `org.enterprises`            | `trg_enterprises_public_copy`            | `legal_name`, `trading_name`                      | `public.create_enterprise`, `update_enterprise`, `save_profile` |
| `org.freelancer_profiles`    | `trg_freelancer_profiles_public_copy`    | `skills`, `hire_intake`                           | `save_profile` (skills)                                         |
| `org.experience_entries`     | `trg_experience_entries_public_copy`     | `org_name`, `role`, `summary`                     | `save_profile` (judges each row first)                          |
| `org.education_entries`      | `trg_education_entries_public_copy`      | `school`, `credential`, `field`                   | `save_profile` (judges each row first)                          |
| `org.certifications`         | `trg_certifications_public_copy`         | `name`, `issuer`                                  | `save_profile` (judges each row first)                          |
| `org.portfolios`             | `trg_portfolios_public_copy`             | `title`, `description`, `client_name`, `category` | `save_portfolio_piece`                                          |
| `org.portfolio_media`        | `trg_portfolio_media_public_copy`        | `caption`                                         | `save_portfolio_piece`                                          |
| `org.profile_showcase_items` | `trg_profile_showcase_items_public_copy` | `alt`                                             | `save_showcase`                                                 |

**A person's own name (PRD-D24, Decision #748).** `security.tg_refuse_public_name`
(`trg_users_public_public_name`, BEFORE INSERT OR UPDATE OF `first_name`, `last_name`) refuses each
changed half alone, then the two side by side as every surface shows them, on the half that
completes a split number (`security.fn_public_name_refusal`); `save_profile` answers on
`first_name` / `last_name`. Sign-up never fails on it: `public.provision_user_profile` withholds a
refused name (the profile is created with none, the person shows as their `@handle`, and the
onboarding audit says `name_withheld`), and `/join` asks first:

- **`org.check_public_name(first_name, last_name) → jsonb`** — `service_role` only. The floor's
  sentence under `first_name`, `last_name`, both, or `{}` when the name may be shown
  (`PublicNameRefusalSchema`). `STABLE`; writes nothing.

**Screened as well (PRD-D23, Decision #748).** Every column above except a person's name is also
screened for hate, abuse and threats (Sightengine) by the service that writes it, before the door it
calls as the service role (`create_workspace`, `update_workspace`, `save_profile`,
`save_portfolio_piece`, `save_showcase`, `update_enterprise`, and `public.create_enterprise` at
sign-up); no client role executes any of them. Neither `hire_intake` has a writer yet; the rule
waits for one.

`security.tg_refuse_public_link` holds the structured links: `org.profile_links.url`
(`trg_profile_links_public_link`; no writer yet), `org.enterprises.website`
(`trg_enterprises_public_link`, written by `public.create_enterprise` at signup and
`org.update_enterprise`; signup answers a refused website on its field) and
`org.certifications.credential_url` (`trg_certifications_public_link`, PRD-D17: an issuer's
verification page passes, a messaging, booking, payment or marketplace link does not). A refusal is
`22023` naming the column (DETAIL) with HINT `public_copy`, which the write service answers as a
`422` on that field (a ledger row's on the row's own field, `experience.2.orgName`; a portfolio
piece's `client_name` on `client`; an organisation's `trading_name` on `name`); the functions are
documented in
[security/Functions.md](../security/Functions.md#public-copy-refuses-contact-and-payment-details-00001001-ts-p2a-decision-634).
Probe:
[`supabase/probes/public_copy_refusal.sql`](../../../supabase/probes/public_copy_refusal.sql); the
rest of the profile, column by column:
[`supabase/probes/public_profile_copy.sql`](../../../supabase/probes/public_profile_copy.sql).
