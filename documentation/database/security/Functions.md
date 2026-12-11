# security: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute only `security.is_admin()`. The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

Context resolution + JWT claim stamping for the `security` schema, and the penalty record
(§ Penalties).

## `security.is_admin() → boolean`

Whether the CALLER is a platform operator (`auth.uid()` in `ops.admin_users`). `STABLE`,
`SECURITY DEFINER` because `ops.admin_users` is readable by no client role; it answers only about
`auth.uid()`, so it is no oracle. **`search_path = ''`** and **`EXECUTE` granted by name** to
`anon`, `authenticated` and `service_role`, revoked from `PUBLIC` (`00002510`, IW-M8, 2026-10-30).
Until then it resolved names through the caller's path and was executable by every role in the
cluster. Both client roles keep it because it is an arm of policies they are evaluated against
(`integrations.plugins` for a guest; most `org`, `projects` and `ops` read policies). Probe:
`supabase/probes/identity_schema_guards.sql`, which also holds every `org` / `security` definer to a
pinned `search_path`.

## Context switching & the access-token hook

These functions are the origin of **User Context Hydration** (root [`CLAUDE.md`](../../../CLAUDE.md)
Decisions #16/#17). `security.session_context` holds the acting context; the switch RPCs mutate it;
the access-token hook copies it into every issued JWT so both Row-Level Security and the web chrome
read one consistent source.

**The switches are the only writers of `security.session_context`** (rewritten 2026-09-28, migration
`00001001` §2, root `CLAUDE.md` §8 Decision #61). The table carries a SELECT-only client policy
([Policies.md](Policies.md)) and `ck_session_context_one_slot` makes a second active slot
unrepresentable. Every switch is `SECURITY DEFINER`, `SET search_path = ''`, refuses an anonymous
caller (`42501`), re-checks the membership it claims, and then **UPSERTS** through one shared writer
— a user with no row yet (nothing had seeded one) used to UPDATE zero rows, return success and stay
exactly where they were. `EXECUTE` on the four public switches is `authenticated` only (revoked from
`PUBLIC` and `anon`, `00002510`). Refusals are `42501 'context: …'` / `22023 'context: …'`.

### `security.fn_set_session_context(p_type, p_profile, p_team, p_enterprise, p_audit_entity)` — internal

The shared writer: one upsert of all four slots (so every switch sets the slot it names and clears
the rest in one statement) plus a `session.switch_context` row in `security.audit_logs`. **Not
reachable by any client role** — it trusts its arguments, and every switch re-checks membership
before calling it.

### `security.switch_session_context(p_type public.profile_type, p_id uuid)`

A **freelancer** profile (the caller's own and live — `p_id` must be the caller's user id, a
`org.freelancer_profiles` row must exist and `users_public.is_freelancer` must be on, so a profile
given up and waiting out its 90-day window is refused, IW-L2) or a **business** the caller is an
ACTIVE member of and that is **not archived**. Anything else → `22023` ("choose a freelancer profile
or a business").

### `security.switch_team_context(p_team_id uuid)` — new

A **team** the caller is an active member of and that is not archived. The hook always read
`active_team_id`; before this nothing wrote it (a team switch in the app returned a hard 501).

### `security.switch_enterprise_context(p_enterprise_id uuid)`

An **enterprise** the caller owns or is an active member of (the buyer-only entity, Decisions
#9/#10) and that is **not archived** (IW-L1, 2026-10-30), the rule the team and business switches
already applied and the list `ContextBackendService.enterprises` offers. (Migration
`20260715120000`; rewritten onto the shared writer 2026-09-28.)

### `security.clear_session_context()` — new

Back to **personal** (every slot `NULL`), for anybody — including a client with no freelancer
profile, who previously had no way home once they had switched into a business (returning to
personal meant `switch_session_context('freelancer', …)`, which raises without a freelancer
profile).

### `security.current_context()`

`STABLE` SQL helper reading the active-context claims back out of `auth.jwt()` —
`active_profile_type` / `active_profile_id` / `active_team_id` / `active_enterprise_id` — for use
in RLS policies. These claims are only populated once the access-token hook below is enabled.
(Migration 0099; extended `20260715120000` to expose `active_enterprise_id`.)

### `public.custom_access_token_hook(event jsonb) → jsonb`

The GoTrue **custom access token hook** (wired in `supabase/config.toml` under
`[auth.hook.custom_access_token]`). Runs before each access token is signed, resolves the acting
context from `security.session_context` (+ membership/handle lookups), and stamps two consumers into
the token's claims:

1. **Raw top-level claims** — `active_profile_type`, `active_profile_id`, `active_team_id`,
   `active_enterprise_id` — the exact keys `security.current_context()` reads for RLS.
2. **`app_metadata.active_context`** — the resolved presentation object
   `{ type, id, role, handle, isClient, isFreelancer, isOperator, onboarded, isRestricted, termsDue, belongsToTeam, belongsToBusiness, businessHeadroom, twoStep, displayCurrency, locale, dateFormat, country, layoutDirection, timezone }` the web
   app decodes for chrome (`@projective/types/auth` `ActiveContextClaim` / `resolveUserContext`).
   `type` is the four-context matrix (`personal` | `team` | `business` | `enterprise`); `role`
   is `admin` for the owner and admin presets (the member row's derived `role`, maintained by
   `org.fn_member_role_sync`), else `member` — the chrome's coarse answer, while capability checks
   ask `org.fn_member_can` (since 2026-09-28; before it read a hard-coded
   `owner`/`admin`/`manager` role list plus an ownership check); `isClient`/`isFreelancer` are
   resolved authoritatively from `org.users_public.is_freelancer` / `is_operator` and the active
   context — except that an `enterprise` **or `business`** context is always stamped
   `isClient = true`, `isFreelancer = false` (a business is buyer-side, Decisions #61 / #230 (a)):
   a freelancer acting as a business buys, never sells, and their own persona returns on the
   switch back. `displayCurrency` + `locale` are read from `org.user_preferences`
   (`preferred_display_currency` / `locale`, defaulting to `GBP` / `en-GB` when no preferences row
   exists yet) so the very first SSR byte formats every money figure in the viewer's own currency —
   they ride this claim rather than a second one because a figure that paints in one currency and
   corrects itself after hydration is a worse failure than a stale symbol. `layoutDirection`
   (`org.user_preferences.layout_direction`, `auto` with no row) and `timezone`
   (`org.users_public.timezone`, JSON `null` when blank or unset) complete the presentation set
   (Decision #341, ruling E1 Q9): the account chrome (`UserBackendService.me` / `.preferences`)
   reads currency, locale, date order and direction from the token and selects the preferences row
   only for a token that lacks `layoutDirection` (one minted before the claim). A
   `PATCH /api/user/preferences` that changes any of the four re-issues the session
   (`touchesTokenClaims`). None of the presentation keys grants anything, and the claim carries no
   key beyond this list (`supabase/probes/access_token_claims.sql` pins the set and that the largest
   seeded token still fits the `sb-access-token` cookie).

> **`onboarded` — the profile-existence claim.** `true` when `org.users_public` holds a row for the
> user, `false` when the hook looked and found none. It exists because a federated sign-up is
> authenticated the moment GoTrue returns and stays **profile-less** until `/join` calls
> `public.complete_onboarding` — `public.handle_new_user` cannot provision it, since OAuth supplies
> neither `username` nor `dob` and both columns are `NOT NULL`. Until the profile exists, every
> table that attributes a row to `org.users_public(user_id)` (`projects.projects`,
> `projects.tickets`, the `catalogue` tables) has a foreign key that cannot be satisfied, so a write
> fails on a constraint name rather than a sentence. Stamping the fact here is what lets
> `routes/(dashboard)/_middleware.ts` route those accounts back to finish **without a query on every
> authenticated request**.
>
> Because the hook returns the event unchanged on any error, a failure OMITS the claim rather than
> asserting an account is un-onboarded, and `resolveUserContext` treats an absent claim as
> `onboarded: true`. Only a confirmed `false` gates anything — a legacy or un-stamped token must
> never walk a fully set-up user back through onboarding. The hook re-runs on the **refresh** grant,
> so a profile created after a token was minted is picked up by one renewal (which is exactly what
> the guard does before acting on a `false`).

> **`isRestricted` — the 13–17 claim (Decision #190).** `org.fn_is_minor(user_id)` at mint time,
> `false` for a profile-less account. Derived from `users_public.dob` on every mint, so it clears at
> the first refresh after the 18th birthday. Chrome only, like the rest: `resolveUserContext` reads
> only an explicit `true`, and `org.fn_assert_adult` (`PM403`) is what refuses in every buy/sell door.

> **`role` — the two-step hold (PRD-C40, Decision #736).** The one top-level claim the hook may
> change. For a person with a VERIFIED authenticator, a token that is not `aal2` (the `aal1` token
> GoTrue mints after the password or Google) leaves with `role = two_step_pending` instead of
> `authenticated` (`security.fn_two_step_hold`, below). Unlike every chrome claim this one is not
> skipped on failure: the hook's error path returns the event through the hold too.

### `security.fn_two_step_hold(p_event jsonb) → jsonb`

PRD-C40, Decision #736 (`00001700`). Returns the hook's event with `claims.role` set to
`two_step_pending` when the claims' role is `authenticated`, the `aal` is neither `aal2` nor
`aal3`, and `auth.mfa_factors` holds a `verified` factor for the event's `user_id`; otherwise the
event unchanged (an `anon` or service token, a person with no factor or only an unverified one,
a session that gave the code). A malformed `user_id` is never held and never raises.
`two_step_pending` (`00000001`) is a `NOLOGIN` role with no privilege on any schema, table or
function; `00002500` makes `authenticator` and `postgres` its members, so PostgREST and Storage
answer a held token `42501`. Realtime accepts a held token's subscription but sends it no row: its
per-change filter (`realtime.apply_rls`) answers an insert or update with `Error 401:
Unauthorized` and a delete with no column, because the role may select no column. The app never
makes a held token a session (`two-step-signin.ts` keeps it for the
factor routes, which call GoTrue only), so this closes the other door: a token minted straight
from GoTrue with the password alone. `STABLE`, `SECURITY DEFINER`, `search_path = ''`; called only
by the hook, no client grant. Proven by `supabase/probes/two_step_token_role.sql`.

> **`twoStep` — the two-step claim (Decision #612 (C)).** True when `auth.mfa_factors` holds a
> VERIFIED factor for the user; an unverified one (an enrolment not yet confirmed) does not count. An
> account fact, the same in every context. It decides routing only: the sign-in code step asks an
> `aal1` session that carries it for a code before anything serves it. The hook never touches
> GoTrue's own `aal`, `amr` and `session_id` claims, which it keeps through `jsonb_set`; a door that
> needs `aal2` reads those from the verified token (proved by `supabase/probes/mfa_reset.sql`).

> **`termsDue` — the re-accept claim (Decision #446).** `org.fn_needs_reacceptance(user_id)` at mint
> time, `false` for a profile-less account: the person has accepted no version of the Terms or the
> Acceptable Use Policy, or only versions older than the newest **material** one in effect
> (`org.legal_document_versions.material`). The dashboard guard sends a `true` to
> `/join?complete=terms` after one renewal; `public.accept_current_terms` clears it at the next mint.
> Chrome only: `resolveUserContext` reads only an explicit `true`, and no door refuses on it.

> **`belongsToTeam` · `belongsToBusiness` · `businessHeadroom` — account facts (BUSINESSES_AUDIT
> BF3, BB1).** The same in every context the person acts in: an `active` seat in a non-archived
> `org.teams` / `org.business_profiles` row, and whether
> `finance.fn_footprint_usage('user', uid, 'businesses_owned')` is below
> `finance.fn_effective_limit(…)` (`NULL` limit = unlimited) — the allowance
> `org.get_workspace_roster` meters and `org.create_workspace` enforces. Stamped `false` / `false` /
> `true` for a profile-less account. They replace the shell's hard-coded capability fixture: the
> sidebar's Businesses entry and the Create Business item read them
> (`apps/web/features/shell/core/account-facts.ts`), and a token that carries none (a stub /
> `dev:mock` session) reads the `dev:mock` fixture. `POST /api/workspace/create` re-issues the
> session after a business is created so the new seat and the spent allowance reach the chrome at
> once; other membership changes reach it at the next refresh. Chrome only — every door re-checks.
> Probe: `supabase/probes/business_context_flags.sql`.

> **`isOperator` — operator mode (Decision #228 (A)).** `org.users_public.is_operator` at mint time.
> `isClient` alone cannot say why a freelancer is acting as a client, and the Teams persona rule needs
> the reason: `/teams*`, the Create Team action and the Teams rail entry are hidden from an operator
> who is not acting as a team (`canUseTeams`, `apps/web/features/shell/core/restricted-surfaces.ts`).
> Chrome only: `resolveUserContext` reads only an explicit `true` (never in an enterprise context),
> and `org.fn_assert_team_persona` (`PK403`) is what refuses.

> **Presentation, never settlement.** `displayCurrency` selects a **formatting** target only. Every
> stored amount keeps its origin `(amount_minor, currency)`, and every settlement reproduces the
> `(fx_rate, fx_base, fx_as_of)` snapshot written on its own `finance.transactions` /
> `finance.escrows` row. Nothing in this hook — and nothing on any read path — rewrites a ledger
> amount.

> **A stored context is only a PREFERENCE** (2026-09-28). The hook honours `session_context` only
> while the membership it names still holds, re-checked at **every mint** with exactly the switch's
> question: an enterprise the user no longer owns or actively belongs to, or that is archived (IW-L1);
> a team they are no longer an active member of or that is archived; a business likewise; or a
> freelancer slot that is not the user's own live profile (`is_freelancer` off, IW-L2) — is dropped,
> back to personal, raw claims included. So a member
> removed from a team, or a team archived, stops acting as it at the next token refresh instead of
> carrying the claim (and the RLS inputs `security.current_context()` reads) until they happen to
> switch.

`SECURITY DEFINER` (reads org/security tables past RLS), `SET search_path = ''` (fully-qualified
identifiers, hijack-hardened), and wrapped so it **never raises** — any failure returns the event
unchanged so a chrome-only claim can never break login. `EXECUTE` is granted only to
`supabase_auth_admin` and revoked from `authenticated`/`anon`/`public`. (Migration
`20260715120000`.)

> **Security boundary.** These claims decide chrome + feed RLS inputs; they are not themselves an
> access grant beyond what the RLS policies enforce. The web app treats the decoded
> `app_metadata.active_context` as a read-only visual guide (it decodes the JWT **unverified**), so
> a tampered client only changes what that browser draws — RLS and the `(dashboard)` guard remain
> the real gates.

---

## Route slugs — `security.mint_slug` and `security.fn_slug_guard`

Every public route on this platform addresses a row by an opaque, prefixed, immutable slug:
`prj-pkksys2xhd` (project), `stg-…`, `svc-…`, `ssn-…`, and `tkt-…` (a ticket, carried by the
`?tkv=` deep link rather than by a path segment). These two functions are the database half of
that contract; the format itself is stated once in `packages/types/slugs/slug.ts`.

They live in `security` rather than beside any one table because two schemas mint slugs across five
tables (`projects.projects`, `projects.project_stages`, `projects.tickets`, `projects.session_events`,
`marketplace.service_blueprints`), and a copy per table is a copy per table to keep in step.

| Function                       | Returns | Notes                                                        |
| :----------------------------- | :------ | :----------------------------------------------------------- |
| `security.mint_slug(p_prefix)` | text    | `VOLATILE`, `search_path = ''`. Prefix + 10 uniform symbols. |
| `security.fn_slug_guard()`     | trigger | `SECURITY DEFINER`, `search_path = ''`. `BEFORE INSERT OR UPDATE`; prefix arrives as `TG_ARGV[0]`. |

**`VOLATILE` is load-bearing.** `gen_random_bytes` is not stable, and a mislabelled `IMMUTABLE` or
`STABLE` would let the planner evaluate the call once and hand the same slug to every row of a
multi-row insert — which the unique index would then refuse, on a statement that looks correct.

**`% 32` is uniform** because 256 is a whole multiple of 32, which is why the alphabet excludes
exactly four characters (`0`, `1`, `i`, `l`) and lands on 32 rather than 31. One member of each
confusable group is dropped, not the whole group: `o` is unambiguous precisely because `0` is gone.
A 31-symbol alphabet would need rejection sampling, and the modulo written without it is silently
biased toward the first symbols — a biased address still routes, so nothing would ever report it.

**The trigger does two jobs, and the first is what lets the columns be `NOT NULL` with no
`DEFAULT`.** On INSERT it fills a slug nobody supplied, and a `BEFORE ROW` trigger runs before
constraints are checked, so the column never needs to be nullable or defaulted (verified by
execution, not assumed). On UPDATE it **raises** on any change to an existing slug rather than
silently pinning the old value: an ordinary write never mentions the column, so the only way to
reach the exception is to genuinely try to move an address — and absorbing that would let the caller
believe the write landed.

**Neither is callable over PostgREST.** `security` is an exposed schema and `CREATE FUNCTION` grants
`EXECUTE` to `PUBLIC` by default, so both are explicitly `REVOKE`d.

**`fn_slug_guard` is `SECURITY DEFINER`, and that is what makes the revoke survivable.** A TRIGGER
DOES NOT EXECUTE AS THE TABLE OWNER — this page said it did, and the guard was `SECURITY INVOKER` on
that reasoning. Postgres checks `EXECUTE` on a trigger **function** once, at `CREATE TRIGGER` time,
against the trigger's creator; the body then runs as the **invoking** role, so a call it makes to
another function is privilege-checked at runtime against whoever fired it. The guard calls
`security.mint_slug`, which is revoked — so every `INSERT` into a slugged table by `authenticated`
**or** `service_role` failed with `permission denied for function mint_slug`, raised from inside a
function the caller never named, on a statement mentioning no slug at all. Running the guard as its
owner breaks that cycle while handing no client role `EXECUTE`.

**Do not answer that error with a `GRANT`.** Granting `EXECUTE` on `mint_slug` makes
`POST /rpc/mint_slug` callable by anyone signed in, and by `anon`, which is precisely the surface the
`REVOKE` exists to remove. `slug.contract.test.ts` pins both halves: the guard must be a definer, and
no migration may grant the minter to a client role.

Definer is safe on this particular function because its body is closed: it touches no table, runs no
dynamic SQL, and takes exactly two inputs — `TG_ARGV[0]`, fixed at `CREATE TRIGGER` time and so
settable only by someone who already owns the table, and `NEW.slug`, which is compared and, when
`NULL`, overwritten. No value a caller can supply reaches the owner's privileges.

The triggers themselves are declared together in `00001890_triggers_slugs.sql` — one per slugged
table, adjacent on purpose. A table added without one fails loudly against `NOT NULL`; a trigger
given the **wrong prefix** would mint valid-looking addresses in another table's namespace, which is
the failure keeping the five declarations side by side is meant to make visible.

## Column guards (2026-09-23)

Two `BEFORE` trigger functions in [`00001001_functions_security_context.sql`](../../../supabase/migrations/00001001_functions_security_context.sql),
attached by [`00001895_triggers_derived_columns.sql`](../../../supabase/migrations/00001895_triggers_derived_columns.sql).
Both are deliberately **not** `SECURITY DEFINER`: they decide by `current_user`, the role executing
the statement. PostgREST runs a request as `anon` or `authenticated`; a definer function runs its
statements as its owner and the service role as `service_role` — so the rating trigger, the seed and
server-side jobs pass, and only a client write is judged. `EXECUTE` is revoked from `PUBLIC`. **Since
T&S SN4** a seller's write through a catalogue door (`create_listing`, `save_listing`,
`duplicate_listing`, whose bodies were INVOKER and now run as the door's definer) is judged as a client
write too: the door sets `projective.client_write = 'on'` (`security.fn_assume_actor(…, true)`) and
both guards, and `catalogue.trg_published_locks`, read it inline.

### `security.fn_guard_derived_columns()` — trigger arguments: column names

`BEFORE INSERT OR UPDATE`. Refuses (`42501`) a client UPDATE that changes any named column, and a
client INSERT that does not start it **empty**. For the values the platform computes and the
owner's own-row policy would otherwise reach — a seller PATCHing their listing to
`rating_count = 900`, a member inserting a savings pot that already holds money.

"Empty" is decided by the value's JSON type, so one guard covers every column shape: a number must
start at `0`, a boolean at `false`, and anything else (text, a timestamp, an enum, a uuid) at
`NULL`.

| Trigger                          | Table                            | Guarded columns                                            |
| :------------------------------- | :------------------------------- | :--------------------------------------------------------- |
| `trg_service_blueprints_derived` | `marketplace.service_blueprints` | `rating_average`, `rating_count`                           |
| `trg_products_derived`           | `catalogue.products`             | `rating_average`, `rating_count`                           |
| `trg_listings_derived`           | `catalogue.listings`             | `rating_average`, `rating_count`, `view_count`, `order_count` |
| `trg_teams_derived`              | `org.teams`                      | `rating_average`, `rating_count`, `active_project_count`, `total_project_count`, `service_count`, `product_count`, `current_workload_intensity` |
| `trg_wallet_pots_derived` (`00001830`)   | `finance.wallet_pots`   | `balance_cents` |
| `trg_deposit_rules_derived` (`00001830`) | `finance.deposit_rules` | `failure_count`, `last_error` |
| `trg_basket_items_derived` (`00001830`)  | `finance.basket_items`  | `purchased_at`, `discount_amount_minor`, `discount_code`, `original_price_minor` — only checkout marks a line purchased, and only a definer discounts one |

A column a client must never set **at all**, not even on insert, belongs here. A column a client may
set once and never change (a row's parties, its owner) belongs in `fn_guard_immutable_columns`.

### `security.fn_guard_immutable_columns()` — trigger arguments: column names

`BEFORE UPDATE`. Refuses (`42501`) a client UPDATE that changes any named column, of any type — the
parties and subject of a row, which a policy cannot protect because it sees only the post-image.

| Trigger                      | Table                        | Guarded columns                                    |
| :--------------------------- | :--------------------------- | :------------------------------------------------- |
| `trg_quote_requests_parties` | `marketplace.quote_requests` | `requester_user_id`, `host_user_id`, `blueprint_id` |
| `trg_teams_immutable`        | `org.teams`                  | `owner_user_id`, `treasury_wallet_id`, `subscription_tier`, `slug`, `avatar_file_id`, `banner_file_id` (`member_limit` left with the column, 2026-09-28) |
| `trg_enterprises_immutable` | `org.enterprises`         | `owner_user_id`, `status`, `verification_level`, `handle`, `logo_file_id` |
| `trg_wallet_pots_immutable` (`00001830`)     | `finance.wallet_pots`     | `wallet_id`, `currency` |
| `trg_payment_methods_immutable` (`00001830`) | `finance.payment_methods` | `owner_type`, `owner_id`, `method_role`, `provider`, `external_ref`, `brand`, `last4`, `status` |
| `trg_saved_cards_immutable` (`00001830`)     | `finance.saved_cards`     | the owner, the instrument references, brand, last four, expiry, cardholder, BIN and creator |

The finance guards are attached in `00001830_triggers_finance.sql` beside that schema's other
triggers, and the full write posture they complete is in
[`../finance/Policies.md`](../finance/Policies.md#-column-guards-2026-09-23).

**The `org` audit (2026-09-23; updated 2026-09-28).** `org.users_public`, `org.freelancer_profiles`,
`org.business_profiles` and — since 2026-09-28 — `org.teams` carry no client write policy, so
nothing reaches them but a definer (a team is renamed through `org.update_workspace`, which checks
`edit_profile`). The team guards stay as **defence in depth**: a future policy that re-opens the
table must not re-open these columns with it. `org.enterprises` keeps its owner/admin UPDATE policy
and so still genuinely needs its guard. Every writer of the guarded columns was checked and is
`SECURITY DEFINER` — `reviews.recalculate_entity_rating`, `projects.update_entity_project_counts`,
`projects.fn_sync_workload_intensity`, `org.create_workspace` and
`org.transfer_workspace_ownership` (formerly `org.create_team`), `org.save_profile`,
`org.set_profile_avatar`, and `public.create_enterprise` (service role) — so no `INVOKER` trigger
maintains any of them on a client's behalf and the guards refuse only the client. Verified by
execution against the running database, as `authenticated`: a rename still succeeds, `save_profile`
still succeeds, and a forged rating, a counter, a plan tier, a member cap, a handle, an ownership
change (including an enterprise admin naming themselves owner), a verification level, a status
and a borrowed picture are each refused with `42501`. The two client INSERT policies that would have
let those columns be set at birth were removed in the same change (`org/Policies.md`).

## Scheduled erasures (Decision #156)

### `security.purge_due_account_deletions(p_limit integer = 100) → integer` — service role only

**Migration:** [`00001060_functions_org_account_lifecycle.sql`](../../../supabase/migrations/00001060_functions_org_account_lifecycle.sql)
§6 · `SECURITY DEFINER` · **Grant:** `service_role` only (`REVOKE ALL` from `PUBLIC`, `anon`,
`authenticated` in `00002510`). The service role's door to `org.fn_purge_due_deletions` — it holds
`USAGE` on `security` and not on `org`. Called by `POST /api/user/cron/erasures` (bearer
`ACCOUNT_CRON_SECRET`); answers how many requests completed. That route is dispatched daily at 04:10
UTC by the `account-erasures` job (`ops.scheduled_jobs`, pg_cron + pg_net, Decision #203).

### `security.claim_erased_objects(p_limit integer = 100) → TABLE(item_id uuid, bucket_id text, storage_path text)` — service role only

**Migration:** [`00001060_functions_org_account_lifecycle.sql`](../../../supabase/migrations/00001060_functions_org_account_lifecycle.sql)
§6 · `SECURITY DEFINER`, `SET search_path = ''` · **Grant:** `service_role` only (`REVOKE ALL` from
`PUBLIC`, `anon`, `authenticated` in `00002510`). IDENTITY ERA1, Decision #616. The stored files an
erasure let go: a person's own files (`owner_type = 'user'`) once their `account` erasure has
completed, soft-deleted, not yet purged, stored by Projective (`supabase`) and held by nothing
(`org.fn_erasure_file_held`). Up to `p_limit` (1–1000) are stamped FL1's `purged_at` under row locks
(`SKIP LOCKED`), oldest deletion first, and each original and WebP tier is answered. The erasure sweep
(`AccountLifecycleBackendService.sweepDue`, the same `account-erasures` run) deletes them through the
Storage API, because SQL cannot, confirms each one (reported removed, or no longer there), and hands any
file it cannot confirm back with `files.release_purge` for the next run. Sharing FL1's stamp means the
30-day purge (`files.claim_purge`) never takes the same file twice. A failure never un-erases anything.

A file already stamped whose path is still not its id is **taken again** (PRD-C39, Decision
#741): one FL1 purged before the erasure, or one whose path scrub failed, so the erasure confirms
its bytes gone itself before `security.scrub_erased_paths` drops the name. Deleting an object that is
gone only confirms it, and an earlier stamp is kept.

### `security.scrub_erased_paths(p_item_ids uuid[]) → integer` — service role only

**Migration:** [`00001060_functions_org_account_lifecycle.sql`](../../../supabase/migrations/00001060_functions_org_account_lifecycle.sql)
§6 · `SECURITY DEFINER`, `SET search_path = ''` · **Grant:** `service_role` only (`REVOKE ALL` from
`PUBLIC`, `anon`, `authenticated` in `00002510`). PRD-C39, Decision #741. An erased file keeps no
name in its storage path: a library path carries the uploaded name
(`personal/users/<user>/library/<asset>/My CV.pdf`), and FL1 keeps every purged row. Once the erasure
sweep has confirmed **every** object of a claimed file gone, it passes the confirmed ids here: the row's
`storage_path` becomes its id and each WebP tier's (`files.item_variants`) `<id>/<tier>`, both unique per
bucket, so a path names no object and no name. Only rows of a completed `account` erasure that are
stamped, deleted, unheld (`org.fn_erasure_file_held`) and stored by Projective are touched; any other id
is ignored. Runs only after the confirmation, because a scrubbed path can no longer find leftover
bytes; a refusal hands the files back (`files.release_purge`) and the next run confirms them again.
Answers how many file rows changed. Idempotent. A link or mounted row's path is already its id.

### `security.claim_erased_grants(p_limit integer = 50) → TABLE(connection_id, provider_slug, auth_config, key_id, encryption_alg, wrapped_dek, wrapped_dek_nonce, access_token_cipher, nonce, refresh_token_cipher, refresh_token_nonce, attempts)` — service role only

**Migration:** [`00001060_functions_org_account_lifecycle.sql`](../../../supabase/migrations/00001060_functions_org_account_lifecycle.sql)
§6 · `SECURITY DEFINER`, `SET search_path = ''` · **Grant:** `service_role` only (`00002510`). PRD-C38,
Decision #741. The provider grants an erasure left: `org.fn_erase_account` copies each erased
connection's sealed tokens to `integrations.erased_grants` (no person, no API secret), and the erasure
sweep revokes them **after** the erasures of its run. Takes up to `p_limit` (1–500) rows nobody holds,
oldest first, under `SKIP LOCKED`, counts an attempt on each and leases it for 15 minutes; answers the
sealed columns as the vault keeps them plus the provider's non-secret `auth_config` (its
`revoke_url`). First it deletes every row that has failed five times and is not leased, with a
`WARNING` and one `scheduler:account-erasures:grant_abandoned` warn row in `ops.log_entries` (scope
`security.erasure`, naming providers and a count, never a connection): a grant nobody could revoke in
five runs lapses at the provider with its tokens, and its sealed copy must not outlive that.

### `security.settle_erased_grants(p_settled uuid[], p_retry uuid[] = '{}') → integer` — service role only

Same migration and grant. Deletes the `p_settled` rows (revoked, or nothing left to do: the provider
no longer knows the tokens, has no revoke endpoint, or the seal will not open) and clears the lease of
the `p_retry` rows so the next run may try them. Answers how many rows it deleted. What each answer
means is `revokeErasedGrant` (`packages/backend/services/integrations/erased-grants.ts`).

## Retention periods and sweeps (IDENTITY ERA2, Decision #620)

**Migration:** [`00001060_functions_org_account_lifecycle.sql`](../../../supabase/migrations/00001060_functions_org_account_lifecycle.sql)
§7, with the other erasure work (the search track edits `00001400`). The dials are
[Tables.md](Tables.md) § `security.platform_params`'s nine erasure and retention keys
(`finance-model.md` §17, ⚖️ pending counsel).

### `security.fn_retention_period(p_class text, p_country text = NULL) → interval` — internal

`SECURITY DEFINER`, `STABLE`, `search_path = ''`; no client role executes it (`00002510`). The one
reader of the dials. `p_class` is `erasure_freelancer_profile`, `erasure_account`, `ledger`,
`legal_hold`, `tax_reporting`, `dispute`, `consent`, `security_log` or `search_query_log`; anything
else raises `22023 retention_class_unknown`. It answers the country's `by_country` value when the dial
names that country (`p_country` trimmed and upper-cased; anything but two letters reads the default),
else the `default`, as an interval in the unit the key ends in. **NULL** when the value that applies
is missing, not a number, not whole or below 1: an unusable override is not quietly replaced by the
default, so each caller applies its own fallback and says so. A period larger than an interval holds
is clamped, never refused.

### `security.fn_log_retention_fallback(p_job, p_scope, p_key, p_fallback, p_data) → void` — internal

The sweeps' one warning: a `WARNING`, and one `warn` row in `ops.log_entries` (`client_id =
'scheduler:<job>:invalid_dial'`, `scope = p_scope`, `data` = job, reason, key, the dial's value, plus
`p_data`). Called by `search.fn_prune_query_logs` (scope `search.retention`,
[search/Functions.md](../search/Functions.md)) and `security.fn_prune_security_logs`.

### `security.fn_prune_security_logs(p_batch integer = 5000, p_now timestamptz = NULL) → jsonb` — service role only

`SECURITY DEFINER`, `search_path = ''` · **Grant:** `service_role` only (`REVOKE ALL` from `PUBLIC`,
`anon`, `authenticated` in `00002510`). The daily `security-log-retention` job (`00005060`, 04:58 UTC,
registered by name with the `to_regproc` guard) runs `SELECT security.fn_prune_security_logs();`; by
hand, `deno task cron:run security-log-retention`. The period is `retention_security_log_months` (12),
its `default` only; an unusable dial keeps 12 months and warns (scope `security.retention`). Past it:

- **`security.audit_logs`**: `ip` and `user_agent` are set to NULL. The rows stay: some are the consent
  and lifecycle records the consent class keeps (and an erasure keeps, Decision #616).
- **`auth.audit_log_entries`** (GoTrue's sign-in trail): **deleted**. A lawful hard delete under the
  security-log class (`finance-model.md` §17: 12 months), the Decision #156 (a) precedent for GoTrue's
  own rows.

and the four other logs ERA1 classed in the same 12-month class (PRD-C41, Decision #741), each
by its own rule, named in its own schema's `Functions.md`:

- **`ops.log_entries`**: **deleted**. Person detail is spread through free text and jsonb (`user_id`,
  `user_agent`, `url`, `path`, `message`, `request`, `response`, `data`), so no blank could be
  trusted to reach it all; the table's own contract names retention as its one hard delete. Its cutoff
  never passes `now()`, so a future `p_now` cannot reach the run's own warning rows.
- **`integrations.connection_audit`** and **`integrations.plugin_audit`**: **deleted**. The person's own
  consent trail, keyed on a NOT NULL `user_id`, so a row cannot outlive its person column.
- **`scheduling.call_audit`**: `actor_user_id` and `detail` (a cancellation reason in the person's
  words) are set to NULL and the row stays: the call's statuses and times are the other party's
  history too.

Each table goes oldest first in batches of `p_batch` under `FOR UPDATE SKIP LOCKED`, re-checked under
the lock, at most 20 batches a run per table; a run that stops at the cap with rows still due in any
table writes one `scheduler:security-log-retention:backlog` row naming them (`data.tables`) and the
next run carries on. A row with no `created_at` is never touched; `p_now` moves the clock for probes.
Answers `{"audit_logs_blanked", "auth_audit_deleted", "log_entries_deleted",
"connection_audit_deleted", "plugin_audit_deleted", "call_audit_blanked"}`, each a count. Each table
has a `created_at` index for it (`00004002`, `00004007`, `00004008`). Pinned by
`supabase/probes/erasure_windows.sql`.

## The legal hold, the erasure tombstone and the restore replay (IDENTITY ERA4, Decision #631)

**Migration:** [`00001060_functions_org_account_lifecycle.sql`](../../../supabase/migrations/00001060_functions_org_account_lifecycle.sql)
§8 · every function `SECURITY DEFINER`, `SET search_path = ''` · **Grants** (`00002510`): the four
doors `service_role` only (`REVOKE ALL` from `PUBLIC`, `anon`, `authenticated`); the three internal
helpers no role at all, `service_role` included. Decision #336, ruling I1 (a) and its backup
statement, ⚖️ pending counsel. The tables are [Tables.md](Tables.md) § The legal hold and the erasure
tombstone; the runbook is `SYSTEM_ARCHITECTURE.md` §Backups, restores and the erasure replay. Pinned
by `supabase/probes/legal_hold_vault.sql`.

### `security.fn_has_retained_records(p_user uuid) → boolean` — internal

`STABLE`. Whether the person has a record a retention class keeps: an escrow they paid or were paid
from, a ledger row or payout on their own wallets, a payout account, an order they own, or a
verification case. A person with none leaves no hold.

### `security.fn_capture_legal_hold(p_user uuid) → uuid` — internal

Called by `org.fn_erase_account` **first**, before anything is blanked. For a person with retained
records it stores the identity set (legal name, date of birth, country from the confirmed preference
or else the profile, the Stripe payout-account references, the verification-case references) as one
Vault secret (`vault.create_secret`, named `legal-hold:<subject_id>`), and one
`security.legal_hold_identities` row with the jurisdiction (an ISO country only), `relationship_ended_at
= now()`, `ledger_year_ended_at` (the end of the calendar year of the last ledger row), the last
dispute close and `is_seller`. Answers the hold's id; NULL with no retained records. A second call for
the same person changes nothing, so a replayed erasure never writes a second hold.

### `security.fn_legal_hold_due_at(p_hold uuid) → timestamptz` — internal

`STABLE`. When a hold has served every class it applies to, from the **current** dials read with its
`jurisdiction`: `retention_legal_hold_years` from the relationship's end; `retention_ledger_years` from
`ledger_year_ended_at`; for a seller, `retention_tax_reporting_years` from the relationship's end; and
`retention_dispute_years` from `dispute_closed_at`. The latest of them. **NULL (never due)** when a dial
that applies is unusable or the sum overflows: a broken dial keeps a hold, never purges it early.

### `security.fn_purge_legal_holds(p_now timestamptz = NULL) → integer` — service role and scheduler only

The daily `security-legal-hold-purge` job (`00005060`, 05:03 UTC, registered with the `to_regproc`
guard). Each hold due by `p_now` (default `now()`), locked `FOR UPDATE SKIP LOCKED`, loses:

- its **`vault.secrets` row** (the identity set), and
- its **`security.legal_hold_identities` row**.

Both are **lawful hard deletes under the legal-hold class** (`finance-model.md` §17: 5 years after the
relationship ends, or the ledger, tax-reporting or dispute period if longer): the purpose of the hold
is spent, so the identity set is destroyed. One `security.audit_logs` row per purge (`action =
'security.legal_hold_purged'`, the hold's id and its due date, no personal data). Answers how many
were purged. A restore that brings a purged hold back is purged again by the next run.

### `security.replay_erasures(p_since timestamptz) → integer` — service role only

The restore replay. Re-runs every `security.erasure_log` row after `p_since`, oldest first, through the
same idempotent functions the sweep uses (`org.fn_erase_account`, `org.fn_erase_freelancer_profile`),
and marks a request the restore brought back as `scheduled` completed at its logged time. A NULL
`p_since` raises `22023 replay_since_required`. Answers how many tombstones it replayed. The runbook
imports the exported or bucket-held tombstones into the log first.

### `security.claim_unexported_tombstones(p_limit integer = 100) → TABLE(subject_id uuid, scope text, erased_at timestamptz)` — service role only

`STABLE`. The logged erasures with no `security.erasure_log_exports` row, oldest first, at most
`p_limit` (1–1000). The erasure sweep (`account-erasures`, `runErasureSweep`) PUTs each to the
`ERASURE_TOMBSTONE_*` bucket.

### `security.confirm_tombstones_exported(p_rows jsonb) → integer` — service role only

Records the tombstones the bucket accepted: `p_rows` is an array of `{subject_id, scope, erased_at}`;
each that matches a log row exactly gets its `security.erasure_log_exports` row (`ON CONFLICT DO
NOTHING`). Answers how many were new.

## Personal data exports (Decision #450)

**Migration:** [`00001061_functions_org_data_export.sql`](../../../supabase/migrations/00001061_functions_org_data_export.sql)
§3–4 · every door `SECURITY DEFINER`, `SET search_path = ''` · **Grant:** `service_role` only
(`REVOKE ALL` from `PUBLIC`, `anon`, `authenticated` in `00002510`). The export job's doors onto
`org.data_export_requests` and the `org.fn_export_*` collectors, called by
`DataExportBackendService.sweep` from `POST /api/user/cron/data-exports` (bearer
`ACCOUNT_CRON_SECRET`), dispatched at :09, :24, :39 and :54 past every hour by the
`account-data-exports` job.

| Door | Returns | Does |
| :-- | :-- | :-- |
| `security.claim_data_exports(p_limit = 5)` | `jsonb` | Claims up to `p_limit` (≤ 50) open requests oldest first — every `pending`, and a `building` one started over 30 minutes ago — `FOR UPDATE SKIP LOCKED`, counting an attempt; one that has used three fails `build_failed`. `[{id, user_id, attempts, requested_at}]`. |
| `security.collect_data_export(p_request, p_domain)` | `jsonb` | One domain of a `building` request (`P0002 not_building` otherwise; `22023 domain_invalid` for an unknown domain). |
| `security.complete_data_export(p_request, p_path, p_bytes, p_manifest_version)` | `boolean` | Settles a `building` request `ready` for 7 days; the path must be `{user_id}/{id}.zip` (`22023 path_mismatch`). Tells the person in-app (`account.data_export_ready`, linked to `/settings/account#data-export`, never to the archive) and audits it. `false` when the request is no longer building (an erasure failed it), so the job removes what it uploaded. |
| `security.release_data_export(p_request, p_reason)` | `text` | Hands a claim back: `build_failed` with attempts left → `pending`; otherwise (`too_large`, or out of attempts) → `failed` with a notice. NULL when it was not building. |
| `security.due_data_export_expiries(p_limit = 50)` | `jsonb` | `[{id, storage_path}]` — `ready` archives past `expires_at`, oldest first. |
| `security.expire_data_export(p_request)` | `boolean` | Marks a past-expiry archive `expired` once the job has removed its object; the row stays. |

## Email verification tokens (2026-10-06)

### `security.issue_email_verification(p_email_id uuid) → text` — service role only

**Migration:** [`00001050_functions_org_emails.sql`](../../../supabase/migrations/00001050_functions_org_emails.sql)
§3 · `SECURITY DEFINER`, `SET search_path = ''` · **Grant:** `service_role` only — `REVOKE ALL` from
`PUBLIC`, `anon` and `authenticated` (`00002510`; `authenticated` holds `USAGE` on `security`, so the
revoke has to name it).

Mints a verification token for one `org.user_emails` row and returns the **raw** token, once, for the
mailer: 32 bytes from `extensions.gen_random_bytes` as hex (64 chars). Only its SHA-256 (hex) is
stored, in `org.email_verification_tokens`, with `expires_at = now() + 24 hours`
(`EMAIL_TOKEN_TTL_HOURS`); every earlier outstanding token for the address is expired first, so only
the newest link works. An unknown id raises `P0001 'email_not_found'`; an address that is **already
verified returns `NULL`** and issues nothing (there is nothing to prove — `EmailsBackendService`
answers that case itself before calling), unless it bounced hard: a verified address with an active,
non-marketing-only `comms.channel_suppressions` row on `email` may be confirmed again (Settings →
Account's **Confirm again**, COMMS NT3), and redeeming that token lifts the suppression
(`org.confirm_user_email`).

**Why `security`, and why no user id.** The service role holds `USAGE` on `security` and not on `org`,
so this is the one email function that lives here. It takes no identity on purpose: the app decodes
session JWTs without verifying them, so a service-role call must never trust a caller-supplied
identity — and it does not need to. The token is mailed to the row's OWN address and
`org.confirm_user_email` redeems it only for the row's OWN account (`token_wrong_account` otherwise),
so issuing one for someone else's row gains the issuer nothing. `EmailsBackendService` passes only an
id the caller's own token produced (`org.add_user_email`) or listed (`org.get_my_emails`). The rest of
the handshake is in [`../org/Functions.md`](../org/Functions.md#-email-addresses-00001050).

## Penalties (`00001001`)

`security.penalties` ([Tables.md](Tables.md#securitypenalties)) is written only by definers. An actioned
report costs its author Standing through the writer below (T&S R4; Decisions #148 (d), #340 T4, #625);
the workload report and the courtesy no-show have their own writers (`projects`, `scheduling`).

| Function | Grants | What it does |
| :-- | :-- | :-- |
| `security.fn_issue_content_penalty(p_report uuid, p_severity numeric = NULL, p_days integer = NULL) → uuid` | **none** (internal; revoked from `service_role` too) | Called only by R3's resolve door, as the owner, after it moves the report to `actioned`. Locks the report; refuses an unknown one (`P0002`), one that is not `actioned` (`55000`) and a second penalty (`23505`, held by `uq_penalties_report` against a race). Writes ONE `trust_score` row on the report's `reported_user_id`, as `freelancer` when they hold a freelancer profile, else as `user` (a freelancer's Standing row is keyed so; the no-show and workload precedent). `source_type` is `pii_violation` for `contact_leakage` and `evasion_fragmentation`, else `content_report`; `source_id` is the report; `issued_by` its `resolved_by`. A NULL severity or lapse takes the reason's `moderation_penalty_defaults` entry; an explicit one must sit inside `moderation_penalty_max` (above 0, 1..days; `22023 'severity: …'` / `'days: …'`), so a penalty never lapses only when its reason's default says `days: null`. A report whose author's account was erased writes nothing and returns NULL. |
| `security.fn_reverse_penalty(p_penalty uuid, p_note text) → jsonb` | `authenticated` | Operators only (`security.is_admin()`, else `42501`). Requires a note of 1–2000 characters (`22023 'note: …'`), refuses an unknown penalty (`P0002`) and one that is not `active` (`55000`). Sets `status = 'reversed'` and `reversed_at`, deletes nothing, and writes one `security.audit_logs` row (`penalty.reversed`; `metadata`: `note`, `penaltyType`, `sourceType`, `severity`). Any source, not only reports. Returns `{id, status, reversedAt}`. |
| `security.fn_recalc_penalty_aggregates()` | trigger | AFTER INSERT / UPDATE / DELETE on `security.penalties` (`00001800`), so every writer, a reversal and an expiry move the caches at once (T&S R5, Decision #629). Re-sums the subject's active, unlapsed `discovery_rank` severity into `search.profiles_index.discovery_penalty` (read only by the platform's ranking, G15). Writes the Standing sum (`fn_standing_penalty`) to a business's `org.business_profiles.system_penalty_score`, and to a `user`'s, `freelancer`'s or `team`'s `org.entity_standing.penalty_severity`, then calls `org.fn_recompute_standing` (a demotion records `demoted`) — only when the subject holds a Standing row and the sum moved, so a `discovery_rank` penalty never recomputes Standing. `search_path = ''`. |
| `security.fn_standing_penalty(p_subject_type text, p_subject_id uuid) → numeric` | internal | The one Standing penalty sum: the subject's active, unlapsed `trust_score` severity (Decision #629: Standing counts `trust_score` alone; a `discovery_rank` penalty moves the Explore rank only). Read by the trigger above and by `org.fn_refresh_delivery_inputs`, the Standing sweep. `STABLE`, `LANGUAGE sql`. |
| `security.fn_expire_penalties(p_limit integer = 5000) → integer` | **service role only** | The daily `penalty-expiry` job (`00005060`, 02:14): flips every `active` penalty past its `expires_at` to `expired`, oldest first, at most `p_limit`, `SKIP LOCKED`; the trigger then restores the subject's Standing and discovery cache. Returns how many it expired. Every sum already ignores a lapsed penalty, so this makes the record and the caches say so the same day. |

Each is a `SECURITY DEFINER` unless marked `LANGUAGE sql`. Probes: `supabase/probes/content_penalty.sql`,
`supabase/probes/penalty_standing.sql`.

## Two-step resets — a lost authenticator (Decision #612 (A), IDENTITY MFA1; `00001001`)

GoTrue keeps no recovery codes, so a person who lost every authenticator asks for a reset, and a
platform operator removes their factors after re-verifying them. These doors write only
`security.audit_logs` (ids and the method, never an address) and one notice; nothing is deleted
here. The factors themselves are removed by `MfaBackendService.reset` through GoTrue's admin API,
after `security.record_mfa_reset` has recorded the reset.

| Function | Grants | What it does |
| :-- | :-- | :-- |
| `security.record_mfa_reset_request(p_user uuid, p_proofs text[]) → timestamptz` | **service role only** | Records one open request (`user.mfa_reset_requested`, `metadata.proofs`) after the APP checked the person's password and a code mailed to their sign-in address; `p_proofs` must name both (`22023 proofs_missing`), an unknown user is `P0002 user_not_found`. A repeat while one is open returns the open one and records nothing. No client role may call it, so a session calling the database directly can open no request. |
| `security.list_mfa_reset_requests() → TABLE (user_id, handle, display_name, requested_at, proofs jsonb, method)` | `authenticated` | Operators only (`security.is_admin()`, else `42501 not_operator`): every open request, oldest first, with the person's handle and name and the re-verification their reset needs. |
| `security.record_mfa_reset(p_user uuid, p_method text) → void` | `authenticated` (reviewed in `function_grants.sql` (d)) | Operators only (`42501 not_operator`). Refuses a person with no open request (`P0001 no_open_request`) and a method other than theirs (`P0001 method_mismatch`). Writes ONE `user.mfa_reset` row (`metadata`: `method`, `operator_id`, `requested_at`) and the required critical `account.mfa_reset` notice, BEFORE the service removes the factors. A repeat within an hour of the reset records nothing, so a retry after a failed removal can carry on; after the hour, a reset needs a new request, so a stale click cannot remove an authenticator added since. `finance.fn_safety_hold` holds the person's withdrawals for `mfa_reset_hold_hours` (72) from this row, whatever the AML switch says (Decision #612 (B), IDENTITY MFA3); the notice states that wait, and says nothing of one while the dial is 0. |
| `security.fn_mfa_reset_method(p_user uuid) → text` | internal | `payout_kyc` when the person holds a VERIFIED personal payout account (`finance.payout_accounts`, `owner_type` `user`/`freelancer`), else `sign_in_address`. |
| `security.fn_open_mfa_reset_request(p_user uuid) → timestamptz` | internal | When the person's open request was made: their newest `user.mfa_reset_requested` with no `user.mfa_reset` after it, or `NULL`. |

Each function is a `SECURITY DEFINER` with `search_path = ''`. The two operator doors serialise per
person on `pg_advisory_xact_lock(hashtext('mfa-reset:' || user))`. Probe:
`supabase/probes/mfa_reset.sql`.

## Sensitive actions — a live session and a recent code (IDENTITY MFA2, Decision #729; `00001001`)

Six actions need more than a signed-in session (ruling I3 (a), (b); #451): a withdrawal, a
payout-account change, an ownership transfer, a co-owner grant, an erasure and a change of sign-in
address. An access token lives an hour and is verified without the database, so a token whose session
was signed out, or whose person was banned, still acts until it expires; and an enrolled person's
session stays `aal2` for up to 30 days, which proves a code was entered once, not now. The doors ask
two things of the caller's own token.

| Function | Grants | What it does |
| :-- | :-- | :-- |
| `security.fn_session_is_live() → boolean` | `authenticated` | The token's `session_id` is a row of `auth.sessions` for `auth.uid()`, not past `not_after`, and the person is neither banned (`banned_until` still ahead) nor deleted. A token with no `session_id` is not live. True for the service role: a NULL `auth.uid()`, or a `service_role` token acting for a person through `security.fn_assume_actor`. The route guard asks it under the person's JWT (`session-guard.ts`, cached briefly), so a revoked token keeps the cache's window, not the token's hour. |
| `security.fn_assert_step_up(p_factorless_ok boolean = false) → void` | internal | `PT401 session_revoked` when the session no longer stands; then `PT401 two_step_required` when the person has no VERIFIED factor (`auth.mfa_factors`; an unverified one does not count), unless `p_factorless_ok`; then `PT401 step_up_required` unless the token is `aal2` with an `amr` `totp` entry inside `step_up_window_minutes`. DETAIL is the bare reason. PostgREST answers `PT401` with HTTP 401, which `packages/backend/core/step-up.ts` maps to the route's `{ stepUp }` answer. The service role passes, as in `org.fn_assert_adult`. |
| `security.fn_assert_erasure_reauth() → void` | internal | The erasure doors' gate (Decision #743, narrowing #729 (B)): `fn_assert_step_up(true)`, then, for a person with no VERIFIED factor, `P0001 reauth_required` unless the token's `amr` has a `password` or `oauth` entry inside `step_up_window_minutes`: the session the erasure route minted by checking the current password or a Google ID token. An emailed code (`otp`) does not count. The service role passes. Called by `org.schedule_account_deletion` and `org.schedule_freelancer_removal` (explicit). |
| `security.fn_step_up_window_minutes() → integer` | internal | The `step_up_window_minutes` dial (`Tables.md` §platform_params), a whole number 1–60; 10 when missing or malformed. |

The doors ask it last, after their own refusals: `org.transfer_workspace_ownership` and
`org.fn_assert_reserved_change` (a reserved right added) need an authenticator;
`org.schedule_account_deletion`, `org.schedule_freelancer_removal` (the explicit erasure) and
`org.prepare_sign_in_change` admit a person without one, whose route re-checks the password
(`../org/Functions.md`). `finance.begin_payout` and `finance.record_payout_account` ask it first,
after the adult check, and need an authenticator (IDENTITY MFA3). Probe:
`supabase/probes/step_up_guard.sql`.

## Public copy refuses contact and payment details (`00001001`, T&S P2a, Decision #634)

Public copy is refused, never masked: a stranger reads it, it never unlocks (`PRODUCT_SPEC.md`
§Messaging 1.B), and the author must see and fix it (Decision #340, ruling T2 (a)). Each public
table carries a `BEFORE INSERT OR UPDATE OF <its columns>` trigger (`00001895`), so every path is
held: a client's direct PostgREST write, every door, and a door yet to be written. The categories
are P1d's (`comms.fn_pii_categories`, #628): one categoriser for the protected phase and for public
copy, never a second copy of its patterns or host lists.

A refusal is SQLSTATE `22023` with the message `<column>: <sentence>`, DETAIL the column and HINT
`public_copy`. `publicCopyRefusal` (`packages/backend/core/public-copy.ts`) reads it in every write
service and answers a `422` on the column's form field. None of these functions is a client RPC (the
deny-by-default region of `00002510`).

- `security.tg_refuse_public_pii()` — trigger. Every column named in `TG_ARGV` is public free text:
  `fn_assert_public_copy(column, value)`. On `UPDATE` a column is read only when it changed, so a
  row stored before the rule is not frozen by an unrelated edit, while new or changed words are held
  to it, drafts and private briefs included. `SECURITY DEFINER`: the categoriser is no client's to
  call.
- `security.tg_refuse_public_link()` — trigger. Every column named in `TG_ARGV` is a public link,
  refused with `fn_public_link_refusal`'s sentence. Read only when it changed, as above.
- `security.fn_assert_public_copy(p_field text, p_value jsonb) → void` — raises the refusal when
  `fn_public_copy_categories(p_value)` is not empty.
- `security.fn_public_copy_categories(p_value jsonb) → text[]` — the categories any string of one
  stored value carries (`fn_public_copy_strings`), each read as its shown text
  (`fn_public_copy_text`) and with each of its link addresses (`fn_public_copy_links`), in the
  categoriser's pass order, each once.
- `security.fn_public_copy_strings(p_value jsonb) → SETOF text` — the strings of one stored value a
  reader can see: a text column's one string, and every string at any depth of a `jsonb` or array
  column, save a UUID under a key that names an identifier (`id`, `…Id`, `…_id`, such as a file
  manifest's `fileId`). A random UUID reads as a phone number about one time in seven, and a
  reference is never shown as copy; under any other key the same string is judged.
- `security.fn_public_copy_text(p_text text) → text` — the text a stored string shows: markup tags
  removed, so a number split by a `<strong>` run reads whole, and character references decoded
  (`&#64;` is an `@`). `IMMUTABLE`.
- `security.fn_public_copy_links(p_text text) → SETOF text` — every `href`, `src` and `action`
  address in a stored string: a link hides its address from the shown text, so each is categorised
  on its own.
- `security.fn_public_copy_category_words(p_categories text[]) → text` — the plain words a refusal
  names its categories with ("email addresses and phone numbers"): `PII_CATEGORY_NOUNS`'s, in pass
  order, held to `pii.ts` by `packages/types/comms/public-copy.contract.test.ts`.
- `security.fn_public_link_refusal(p_url text) → text` — why a public link is refused, or NULL (#622
  (A), refined by #634): an `https` address only (`mailto:`, `tel:`, `sms:`, `http:` and any other
  scheme refused); never a payment host (Gumroad and Patreon included); never a messaging app, a
  direct-message link, a booking page or another marketplace (the categoriser's `contact_link`). A
  social profile passes like a portfolio site (LinkedIn, Instagram, Facebook, X / Twitter, TikTok,
  Snapchat, Threads); their DM addresses (`ig.me`, `fb.me`, `m.me`, `messenger.com`) do not. The
  host is read as a browser reads it, a user name before an `@` dropped, so `https://me@wa.me` is
  WhatsApp.
- `security.tg_refuse_public_name()` — trigger on `org.users_public` (`trg_users_public_public_name`;
  PRD-D24, Decision #748): a person's first and last name, refused with `fn_public_name_refusal`'s
  sentence on the column it names (the first name's first). Only a changed half is judged.
- `security.fn_public_name_refusal(p_first_name text, p_last_name text, p_first_changed boolean
  DEFAULT true, p_last_changed boolean DEFAULT true) → jsonb` — why a name may not be shown:
  `{first_name: sentence}`, `{last_name: …}`, both, or `{}`. Each changed half alone, then the two
  side by side (`first || ' ' || last`), counting only a category neither half carries alone, refused
  on the half that completes it (the last name, or the first when only it changed).
  `public.provision_user_profile` (which withholds a refused name) and `org.check_public_name` call it
  with both halves.

Twenty-three triggers carry the floor (the twenty-third, a person's own name, since PRD-D24,
Decision #748). Since PRD-D17 and PRD-D18 (Decision #737) they hold the rest of
a public profile (a team's, a business's and an organisation's names; a freelancer's skills; every
role, qualification and certification row, and a certification's `credential_url` by the link rule;
a portfolio piece, its captions and the showcase's alt text) and a listing's tags and a seller's
collections; the tables and their writers are listed in
[org/Functions.md](../org/Functions.md#public-copy-refused-at-the-floor-00001895-ts-p2a-decision-634)
and [catalogue/Functions.md](../catalogue/Functions.md#public-copy-refused-at-the-floor-00001895-ts-p2a-decision-634).
A door that writes a list may judge each item first with `fn_assert_public_copy(<list>.<i>.<column>,
…)`, so the refusal names the row: `org.save_profile` does, and `publicCopyRefusal` keeps the row in
the field (`experience.2.orgName`).

Probe: [`supabase/probes/public_copy_refusal.sql`](../../../supabase/probes/public_copy_refusal.sql)
— every public column against every category (38 × 9), as the platform and as the owner, through
`catalogue.save_listing`, `org.save_profile` and `org.update_enterprise`; markup smuggling; clean
copy (the #622 flag (a) shapes included); the link rule; a legacy row. The PRD-D17 / PRD-D18 columns,
26 × 9 (a person's two names among them), with their clean values, the credential link rule, the doors as the services call them and
the closed client writes, the PRD-D23 doors' grants, and a name split across both halves or
withheld at sign-up (PRD-D24):
[`supabase/probes/public_profile_copy.sql`](../../../supabase/probes/public_profile_copy.sql).

## The acting user of a service-role door (T&S SN4; Decisions #621 (C), #650)

Two internal functions in [`00001001`](../../../supabase/migrations/00001001_functions_security_context.sql)
region 7; no client role executes either.

### `security.fn_assume_actor(p_actor uuid, p_client boolean = false) → text`

Called first by every public-copy door (`org.save_profile`, `org.update_workspace`,
`catalogue.create_listing` / `save_listing` / `duplicate_listing` / `request_sale`,
`projects.create_project` / `save_project_brief`, `marketplace.instantiate_service_blueprint`), which
the write service calls as `service_role` with the person it acts for. Sets `request.jwt.claim.sub` to
`p_actor` for the rest of the transaction, so every predicate the body asks (`org.fn_profile_manages`,
`org.is_active_team_member`, `projects.can_edit_project_details`, `security.is_admin`) answers for
them, and returns the previous value. A NULL actor is nobody: the body refuses that in its own words.
`p_client` (the three catalogue doors, whose bodies were INVOKER) also sets `projective.client_write`,
which the client-only guards and locks read. The pattern is `finance.settle_card_payment`'s (00001230).

### `security.fn_release_actor(p_prior text) → void`

Puts back the `request.jwt.claim.sub` `fn_assume_actor` replaced and clears `projective.client_write`,
so neither outlives the door's call. The service passes the acting user only after verifying it from
that person's own access token (`packages/backend/core/acting-user.ts`).
