# search: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute only `search.fn_log_query`, `search.fn_nearest`, `search.fn_nearest_to_entity`,
`search.ranking_weights`, `search.trending_entities`; `search.fn_nearest_for_viewer` is
`authenticated` only (Decision #585). The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

Declared in `00001400_functions_search.sql`; the triggers that fire them are in
`00001800_triggers_core_search.sql`. Tables: [Tables.md](Tables.md) · Policies:
[Policies.md](Policies.md).

Documented here: the **index-sync triggers**, `fn_log_query`, its retention sweep
`fn_prune_query_logs` (declared in `00001060`, not here), the **discovery-signal** functions
(`ranking_weights`, `trending_entities`, `record_view`) and the **embedding** functions
(`fn_set_embedding`, `fn_nearest`, `fn_nearest_to_entity` — Decision #179 — and the viewer-scoped
`fn_nearest_for_viewer`, Decision #585). The other query and
admin RPCs (`fn_search_analytics`, `fn_get_weights`, `fn_set_weight`, `is_admin`) are not yet
written up. `fn_mock_embedding` is deleted, and so are `fn_search_entities` and `fn_search_global`
(Decision #340, Q0.2 (f)): uncalled definers that joined `org.users_public` and `projects.projects`
past their RLS (SECURITY_MODERATION_AND_AI_GAPS E5, G11). Discovery ranks in the app
(`ExploreBackendService`). `fn_norm`, whose only caller was `fn_search_entities`, is deleted too
(COMMS SR1); the app clamps its own factors (`ranking.ts`).

`search.is_admin(p_user_id uuid DEFAULT auth.uid())` answers for any user id it is handed, so no
client role executes it (Decision #477, PRD-C6). Its callers are the three weight and analytics
definers, and the "Admins read weights" policy asks `security.is_admin()`, which reads only
`auth.uid()`.

---

## The index-sync triggers

Eight `AFTER INSERT OR UPDATE` triggers keep `search.*_index` in step with the source rows, so a title
edit is searchable without a rebuild.

| Function                          | Fires on                  | Writes to               |
| :-------------------------------- | :------------------------ | :---------------------- |
| `search.sync_team_to_index`       | `org.teams`               | `search.profiles_index` |
| `search.sync_freelancer_to_index` | `org.freelancer_profiles` | `search.profiles_index` |
| `search.sync_project_to_index`    | `projects.projects`       | `search.projects_index` |
| `search.sync_user_to_index`       | `org.users_public`        | `search.profiles_index` |
| `search.sync_business_to_index`   | `org.business_profiles`   | `search.profiles_index` |
| `search.sync_service_to_index`    | `marketplace.service_blueprints` | `search.services_index` |
| `search.sync_product_listing_to_index` | `catalogue.listings` (product rows) | `search.catalogue_index` |
| `search.sync_article_to_index`    | `catalogue.articles`      | `search.catalogue_index` |
| `search.fn_listing_tags_touch`    | `catalogue.listing_tags` (`trg_listing_tags_touch`, INSERT/UPDATE/DELETE) | the listing's `services_index` or `catalogue_index` row (`tags`, `fts`) |

Each is an upsert keyed on the source id, so re-running one is idempotent and a row can never be
duplicated by a second write. The bindings in `00001800` are named for their source:
`trg_sync_team_search` (`org.teams`), `trg_sync_freelancer_search`, `trg_sync_project_search`,
`trg_sync_user_search`, `trg_sync_business_search` (`org.business_profiles`),
`trg_sync_service_search`, `trg_sync_product_listing_search` and `trg_sync_article_search`.

All eight are `SECURITY DEFINER` with `search_path = ''`, every object named by its schema
(`pg_catalog.to_tsvector`, `search.fn_listing_fts`, …) and the index table aliased for its
`ON CONFLICT` arm (SEC G18, T&S P2d). A definer that resolved bare names through a path starting with
`public` would run whatever a role had created there under the same name, with the owner's rights.
Probe: `supabase/probes/trust_p2_grants.sql` (each one pinned, and a write to each source re-syncs its
row).

### Index visibility is directory visibility (SEC E6 / G12)

`is_active` is what makes a profile or project index row discoverable: the anon `SELECT` policies,
the column grants and `search.fn_nearest` / `fn_nearest_to_entity` all answer from rows where it is
true. So each sync writes the source's own LISTED predicate — the one the public directory
(`org.profiles_index`, `00003001`) and the project policies apply — on insert and on every update:

| Row | `is_active` |
| :-- | :-- |
| `user` | `users_public.visibility = 'public'` |
| `freelancer` | `search.fn_freelancer_listed(user_id)`: the person's `visibility = 'public'` and `is_freelancer` |
| `team`, `business` | `status = 'active' AND visibility = 'public'` |
| project | `status = 'active' AND visibility = 'public'` (the "Public can view active published projects" policy) |

`unlisted` is reachable by handle and never discoverable; a draft, archived, completed or cancelled
source is not listed. Before this a team row was always active, a freelancer or business row kept
the value it was born with, and every non-draft public project was listed, so a direct REST or RPC
caller could see more than the directory shows. A freelancer row's visibility lives on
`org.users_public`, so `search.sync_user_to_index` also re-derives the person's freelancer row (a
profile turned private takes it out). `search.fn_freelancer_listed` is `STABLE SECURITY DEFINER`,
`search_path = ''`. Erasure of search data (G16) is the identity track's. Probe:
`supabase/probes/trust_p1_comms_search.sql`.

### A team's live W_i (Decision #235, closing #233 FLAG (a))

A team row's `current_workload_intensity` is its active members' **live** W_i — Σ
`projects.tickets.workload_intensity` over the `claimed` / `in_progress` / `in_review` tickets whose
`current_assignee_id` is an active `org.team_members` row, rounded — the same figure
`org.profiles_index`'s team `workload` computes. The dead `org.teams.current_workload_intensity` is
never read (#233 (a)). No SQL ranking reads the index figure since `search.fn_search_entities` was
deleted (Decision #340, Q0.2 (f)); discovery ranks on `org.profiles_index`'s `workload`.

| Function | Kind | What it does |
| :-- | :-- | :-- |
| `search.fn_team_live_workload(p_team_id uuid) → integer` | `STABLE` SQL, `INVOKER`, `search_path = ''` | The team's live W_i, `0` when nobody holds a live ticket. |
| `search.fn_refresh_team_workload(p_team_ids uuid[]) → void` | `SECURITY DEFINER`, `search_path = ''` | Re-sums each listed team's search row; NULL ids skipped, an unchanged figure writes nothing, `updated_at` (the `recent` sort key) left alone — a load change is not a profile edit. |
| `search.fn_team_members_workload_touch()` | trigger, `SECURITY DEFINER` | `trg_team_members_search_workload` (`00001895`), `AFTER INSERT OR DELETE OR UPDATE OF team_id, user_id, status ON org.team_members`: re-sums the old and new team. |

`search.sync_team_to_index` writes `fn_team_live_workload(NEW.id)` on every team insert or update, and
`projects.fn_sync_workload_intensity` (`00001140`, on a ticket's assignee, status or intensity change)
re-sums every team the old or new holder actively sits on. Both helpers are revoked from `anon` and
`authenticated` (`00002510`) — triggers maintain the figure, no client calls it. Probe:
`supabase/probes/team_search_workload.sql`.

---

## ⚠️ An `INVOKER` sync trigger is a WRITE BLOCKER on its source table

`00002500` grants `authenticated` only `SELECT` on schema `search`, and every `*_index` table has
RLS enabled with a **SELECT-only** policy ([Policies.md](Policies.md)). So an `INVOKER` sync trigger
cannot write its index row on an ordinary client's behalf, and the caller's own statement fails:

```
ERROR:  permission denied for table projects_index
CONTEXT: PL/pgSQL function search.sync_project_to_index() line 3 at SQL statement
```

The error names a table the caller never mentioned, inside a statement they never wrote, on a table
their own RLS policy explicitly permits — which is what makes it expensive to diagnose. **Widening
the grant does not fix it**: with `INSERT`/`UPDATE` granted the trigger then raises
`new row violates row-level security policy for table "projects_index"`. Two layers, both blocking.

`SECURITY DEFINER` is the correct fix, and it is what every other function in
`00001400_functions_search.sql` already is. The search index is derived, internal and nobody's
row-level property: it is maintained **by the platform**, not by whoever happened to trigger it.

### Current state

- ✅ All eight sync functions are `SECURITY DEFINER` with `search_path = ''` (T&S P2d, SEC G18).
  `search.sync_project_to_index` was corrected first, because a client write to `projects.projects`
  is a live path (the engagement editor's `PATCH /api/projects/[id]`) and was measurably failing on
  it; the team, freelancer, user, business, service, product-listing and article syncs followed as
  definers, and P2d pinned all eight to an empty path. A new sync trigger is written the same way.

---

## `search.fn_log_query` — discovery query telemetry

`(p_query text, p_entity_type text, p_filters jsonb, p_result_count integer, p_duration_ms integer,
p_candidate_pool integer DEFAULT NULL, p_query_embedding vector(1024) DEFAULT NULL) RETURNS void`:
`SECURITY DEFINER`, `search_path = ''`, executable by `anon`, `authenticated` and `service_role`
(granted by name with no argument list in `00002510`).

Inserts one `search.query_logs` row (see [Tables.md](Tables.md)), deriving `matched_density` as
`p_result_count / p_candidate_pool` (NULL when the pool is 0 or absent), and the `voyage-4` query
vector when semantic ranking ran (`p_query_embedding`; NULL otherwise, and the app then omits the
argument entirely). Its only caller is `logDiscoveryQuery` (`packages/backend/services/search/query-log.ts`),
which `ExploreBackendService.search` fires without awaiting on the first page of a search. The
call runs as the reader (their JWT, else `anon`).

**The row is the caller's and nobody else's** (Decision #462). The function takes no user id: it
writes `auth.uid()`, which is NULL for a guest, and NULL with no query vector for a minor
(Decision #208, evaluated on `auth.uid()`). A call that names `p_user_id` is refused as an unknown
function (`42883`, PostgREST `PGRST202`). It is also the table's only writer: no client role holds
`INSERT` on `search.query_logs`, and the table has no INSERT policy ([Policies.md](Policies.md)).
Pinned by `supabase/probes/search_query_log_attribution.sql` (PRD-C8, SEC G13).

---

## `search.fn_prune_query_logs` — query-log retention (OPS4, PRD-G5)

`(p_batch integer DEFAULT 5000, p_now timestamptz DEFAULT NULL) RETURNS integer`: `SECURITY
DEFINER`, `search_path = ''`, service role only (`00002510`; no client role executes it). Declared
in `00001060_functions_org_account_lifecycle.sql` §7 with the other retention and erasure work,
because the search track edits `00001400` (IDENTITY_BUILD_PROMPTS §0.3).

Deletes the `search.query_logs` rows whose `created_at` is older than the
`retention_search_query_log_days` dial ([security/Tables.md](../security/Tables.md);
finance-model.md §17, ⚖️ pending counsel), and returns how many it deleted. The scheduler's
`search-query-log-retention` job runs `SELECT search.fn_prune_query_logs();` daily at 04:36
(`00005060` registers the row once a function of this exact name exists). By hand:
`deno task cron:run search-query-log-retention`.

- **The dial.** Every retention period has the shape `{"default": n, "by_country": {"XX": n}}`, read
  through `security.fn_retention_period('search_query_log')` (IDENTITY ERA2, Decision #620;
  [security/Functions.md](../security/Functions.md)). A query log has no country, so only
  `"default"` applies.
- **An invalid dial never widens the sweep.** If the dial is missing, its `"default"` is not a whole
  number, or it is below 1, the run raises a `WARNING`. It also writes one `warn` row to
  `ops.log_entries`: `scope = 'search.retention'`, `client_id =
  'scheduler:search-query-log-retention:invalid_dial'`, with `data` holding the job, reason, key,
  value and `fallback_days`. Then it keeps §17's 90 days. A period longer than the calendar reaches
  back keeps every row.
- **Batches.** Rows go oldest first, in batches of `p_batch`. Each batch is locked `FOR UPDATE SKIP
  LOCKED` and re-checked under the lock, so two overlapping runs never delete a row twice. The run
  stops when a batch comes back short, or after 20 batches. A run that stops at the cap with rows
  still due writes the same kind of row (`…:backlog`), and the next run carries on.
- A row with no `created_at` has no age and is never deleted. Its only writer, `fn_log_query`, always
  takes the column's `DEFAULT now()`.
- `p_now` moves the clock for probes.

Pinned by `supabase/probes/query_log_retention.sql`.

---

## Discovery signals — the quality score and the personalised Home (Decision #178)

The discovery catalogue (`packages/backend/services/explore/live-catalog.ts`) is read as `anon` and
cached for every visitor, so whatever it needs beyond public rows comes through a definer that
projects only what is safe to show anyone. The viewer's own signals are read under their JWT
(`viewer-signals.ts`) — see [org/Tables.md](../org/Tables.md) §Discovery signals.

### `search.ranking_weights()`

`RETURNS TABLE (key text, weight numeric, is_active boolean)`: `STABLE SECURITY DEFINER`, executable
by `anon`, `authenticated`, `service_role`. Every `search.search_weights` row's coefficient and
switch, nothing else — the table itself stays admin-read (its rows also carry labels and
`updated_by`). The catalogue resolves the keys `ranking.ts` reads (`review_sentiment`,
`review_count`, `workload`, `discovery_boost`, `penalty`, `interest_history`, and `text_relevance`
for Best match, Decision #459): an inactive key scores
0, and a missing one scores 0 and is logged once per process.

### `search.trending_entities(p_days integer DEFAULT 7, p_limit integer DEFAULT 24)`

`RETURNS TABLE (entity_type text, entity_id uuid, people integer, score numeric)`: `STABLE SECURITY
DEFINER`, executable by `anon`, `authenticated`, `service_role`. Per entity, the DISTINCT people who
viewed it (`org.recent_views.viewed_at`) or saved it (`org.user_bookmarks.created_at`) inside the
window — a view counts 1, a save 2 — **only where at least three distinct people stand behind it**,
so no row can be traced back to one person's history. Window clamped to 1–30 days, rows to 1–100,
ordered by score, then people. The catalogue resolves each row to a live item and drops the rest.

### `search.record_view(p_entity_type text, p_entity_id uuid, p_topics text[] DEFAULT '{}')`

`RETURNS void`: `VOLATILE SECURITY DEFINER`, `SET search_path = org, search, public`. **Executable by
`authenticated` and `service_role` only** (revoked from `PUBLIC` and `anon` after the schema-wide
grant), and it refuses a NULL `auth.uid()` with `42501` regardless.

- Upserts the caller's `org.recent_views` row on `(user_id, entity_type, entity_id)`: a first view
  inserts, a repeat moves `viewed_at` to `now()` and increments `view_count`. The caller is always
  `auth.uid()`, never a parameter, and the times are always the server's — it is the table's only
  writer for exactly that reason. An unknown `entity_type` fails the table's CHECK (`23514`); an
  account with no `org.users_public` row fails its FK (`23503`).
- Leans the caller's `search.user_affinity` toward each topic (lowercased, trimmed, de-duplicated, at
  most 8 of 60 characters): an existing score is decayed with a 14-day half-life from its
  `updated_at`, then incremented by 1.

Its only app caller is `ExploreBackendService.recordView`, which resolves the item against the
PUBLISHED catalogue first and skips the viewer's own work, so an id that names nothing never reaches
it and nobody can push their own listing toward Trending.

---

## Embeddings (Decision #179)

Voyage AI `voyage-4` vectors: 1024 dimensions, unit length — inner product ranks as cosine, and the
HNSW indexes use `vector_ip_ops` (`00004004`). The columns are in [Tables.md](Tables.md) §Embeddings.

### `search.fn_set_embedding(p_entity_type text, p_entity_id uuid, p_embedding vector(1024), p_model text, p_hash text)`

`RETURNS boolean`: `VOLATILE SECURITY DEFINER`, `search_path = ''`. **Executable by `service_role`
only** — revoked from `PUBLIC`, `anon` and `authenticated` after the schema-wide grant (`00002510`).
The only writer of the embedding columns: it sets `embedding`, `embedding_model`, `embedding_hash`
and `embedded_at = now()` on the entity's index row (`service_blueprint` → `services_index`,
`project` → `projects_index`, `user` · `freelancer` · `team` · `business` → `profiles_index`,
`product` · `article` → `catalogue_index`) and returns whether there was a row to set. Refuses
(`22023`) a vector that is not 1024 wide, a blank model or hash, and an unknown entity type. Refuses
(`PV422`, `EMBEDDING_SQLSTATE.notUnitLength`) a vector whose L2 norm is not 1 ± 1e-3
(`EMBEDDING_NORM_TOLERANCE`), because inner product ranks as cosine only on unit vectors (CAS S3);
the row keeps the vector it had. Callers: `deno task embeddings:backfill`, the post-commit re-embed
and the hourly `search-embeddings-backfill` job (`runScheduledBackfill`, at most 50 stale items a
run, COMMS SR2); the last two live in `packages/backend/services/search/embedding-sync.ts`. All
three use the service-role key. On `PV422` the sync logs the entity by kind and id, counts it
`rejected` and goes on with the rest; any other refusal stops the sync.

### `search.fn_nearest(p_embedding vector(1024), p_types text[] DEFAULT NULL, p_exclude uuid[] DEFAULT '{}', p_limit integer DEFAULT 24)`

`RETURNS TABLE (entity_type text, entity_id uuid, score double precision)`: `STABLE SECURITY DEFINER`,
executable by `anon`, `authenticated`, `service_role`. The public entities nearest `p_embedding`, best
first; `score` is the cosine similarity. A definer because `anon` cannot read a vector; it applies each
index's own public rule — the USING clause of its anon SELECT policy (`is_active` on profiles and
projects, `is_public` on services and the catalogue) — so it returns nothing anon could not already
read, and never a vector. `p_types` narrows to entity kinds (NULL = all), `p_exclude` drops ids,
`p_limit` is clamped to 1–100, and a NULL vector returns nothing. Caller: `ExploreBackendService.search`
with the query vector, as `anon`.

It pins `search_path = ''` and names the pgvector operator as `OPERATOR(public.<#>)` (SEC G18), and
it sets its own HNSW scan: `hnsw.ef_search = 200` and `hnsw.iterative_scan = relaxed_order`
(Decision #339 ruling N4; the image ships pgvector 0.8.2). HNSW filters after its candidate scan, so
at pgvector's default of 40 candidates a narrow ask starved: 20 teams asked of 700 users and 300
teams came back 13, and of 1,960 users and 40 teams, 2 (CAS S7, S11). The iterative scan keeps
walking the graph until each branch has `p_limit` rows that pass its filter, up to
`hnsw.max_scan_tuples` (default 20,000). `relaxed_order` may hand a branch its rows slightly out of
distance order; the outer `ORDER BY score` ranks them exactly. A caller's own `SET hnsw.*` does not
reach inside. `supabase/probes/search_recall.sql` proves both scales.

### `search.fn_nearest_to_entity(p_entity_type text, p_entity_id uuid, p_types text[] DEFAULT NULL, p_exclude uuid[] DEFAULT '{}', p_limit integer DEFAULT 24)`

The same answer, seeded with one entity's STORED vector, read inside the database so it never
crosses the wire and a public page needs no service-role read (Decision #178(b)). The entity must
itself be public; it is always excluded from its own answer; the answer is empty while it has no
vector. It carries `fn_nearest`'s settings: `search_path = ''`, `hnsw.ef_search = 200`,
`hnsw.iterative_scan = relaxed_order`. Caller: the `/view` "Similar" rail (`semanticSimilarTo`,
`packages/backend/services/explore/live-view.ts`), which also excludes everything the item's owner
published.

### `search.fn_nearest_for_viewer(p_types text[] DEFAULT NULL, p_exclude uuid[] DEFAULT '{}', p_limit integer DEFAULT 24)`

`RETURNS TABLE (entity_type text, entity_id uuid, score double precision)`: `STABLE SECURITY DEFINER`
plpgsql, executable by `authenticated` only (Decision #585): a guest has no context, and the service
role has no `auth.uid()` to rank for. The public entities nearest the CALLER's own context, best first.
The context is computed inside the function and never returned or stored: it reads only
`auth.uid()`'s own `search.interest_events` of the last 90 days whose `event_type` is `click`,
`save`, `view`, `hire`, `apply` or `message` (today only `click` and `view` are written; the other
four are reserved, [Tables.md](Tables.md)), weights each by `weight × 0.5^(age / 14 days)` (the
topic-affinity half-life, `finance-model.md` §16.7), sums those weights per entity, and averages the
matching public rows' stored vectors (`service` / `service_blueprint` → `services_index`, `project` →
`projects_index`, the four profile kinds → `profiles_index`, `product` / `article` →
`catalogue_index`, each under its public rule) into one vector, normalised with
`public.l2_normalize`. Below 5 such events, or with no public vector among them, it returns nothing.
The caller's own entities are excluded: their user id, their active teams and businesses, the
services and products they or their teams list, and the projects they or their teams own or are
the client of; `p_exclude` adds more. Each kind of `p_types` (NULL = all eight) runs through
`search.fn_nearest` with `p_limit` clamped to 1–100 **per kind**, so one kind cannot crowd another
out of a Home feed. It pins `search_path = ''` and carries `fn_nearest`'s HNSW settings. Caller:
`viewerContext` (`packages/backend/services/explore/context-ranking.ts`), under the viewer's token,
cached per tenant in memory for 5 minutes. `supabase/probes/context_ranking.sql` proves the lean, the
minimum, the window, the own-entity exclusion, the refusals and that no result column is a vector.

### Listing fts and tags (Decision #217(f))

`search.fn_listing_fts(p_title, p_tags, p_body) → tsvector` (IMMUTABLE) is the one recipe for a
listing's index row: the title at weight A, the seller's tags at B, the body at C, so a tag match
outranks a passing mention in the description but never the title. `search.fn_listing_tags(p_listing)`
returns a listing's tags in a stable (case-insensitive) order. `sync_service_to_index` and
`sync_product_listing_to_index` write both `tags` and that `fts`; `search.fn_listing_tags_touch`
(definer, `trg_listing_tags_touch` in `00001800`) re-syncs the row when only the tags change, since
neither the blueprint nor the listing trigger sees `catalogue.listing_tags`. The embedding input text
is the backend's (`embedding-text.ts`) and is not changed by these; it reads the same tags, and the
listing's `seo_description`, from the discovery load (`ListingSearchTerms`).

### `search.sync_product_listing_to_index` · `search.sync_article_to_index`

The two `search.catalogue_index` sync triggers in the table above — `SECURITY DEFINER`, like the other
sync functions in `00001400`. They upsert the title, `fts` and `is_public` and leave the embedding
columns alone: a changed text is caught by its hash on the next backfill or re-embed.

## Profiling off for under-18 accounts (Decision #208)

UK Children's Code: no behavioural profile of a minor. `search.record_view` records nothing for one
(no `org.recent_views`, no `search.user_affinity`), `search.trg_interest_events_minor`
(`trg_interest_events_minor` BEFORE INSERT on `search.interest_events`, `00001800`) drops a minor's
events silently, and `search.fn_log_query` stores a minor's search with no `user_id` and no query
vector. Personalised discovery therefore has nothing to read for a minor.

## `search.trg_interest_events_view()` — a listing's page views (MARKETPLACE SC5)

`SECURITY DEFINER`, `search_path = ''`, `00001400`; fired by `trg_interest_events_view` (BEFORE
INSERT on `search.interest_events` `WHEN (NEW.event_type = 'view')`, `00001800`), after
`trg_interest_events_minor` (triggers fire in name order). The seller's listing analytics count
`view` rows (`analytics.fn_rollup_listings`), and every row passes here whoever writes it (the app
through `search.fn_record_interest_events` below, a seed or probe as the owner), so the rules that
keep the count honest sit here. It returns NULL (the row is dropped, never refused) for:

- a view with no `entity_id`, or no visitor at all (`user_id` and `session_id` both NULL);
- a view by the listing's seller or an active member of the team that owns it — the viewer is
  `user_id` (the door's verified `p_actor`), or `auth.uid()` when a privileged writer sends the row
  unattributed under someone's claims (under the service role it is NULL) — matched through
  `catalogue.listings.service_blueprint_id` / `product_id` (`idx_listings_blueprint`,
  `idx_listings_product`, `00004012`);
- a repeat: a `view` of the same entity by the same visitor (`user_id`, else `session_id`) within 30
  minutes either side of the new row's `created_at` (`idx_interest_events_views`, `00004004`). A
  transaction-scoped advisory lock on (entity, visitor) makes two racing beacons one view.

Every other event type passes untouched. A definer because it reads other people's events and the
owning team's roster; no role is granted `EXECUTE` (a trigger needs none).

## `search.fn_record_interest_events` — discovery telemetry has one writer (PRD-C36)

`(p_actor uuid, p_events jsonb) RETURNS integer`: `SECURITY INVOKER`, `search_path = ''`,
`00001400`; executable by `service_role` only (`00002510`). It is the one writer of
`search.interest_events` ([Tables.md](Tables.md)): no client role holds `INSERT` there and the table
has no INSERT policy ([Policies.md](Policies.md)), so a script holding fresh session keys cannot
write a listing's impressions, clicks or page views around `POST /api/explore/events` (Decision
#739, closing #506 flag (a)).

Its one caller is `writeInterestRows` (`packages/backend/services/search/interest-writer.ts`), which
`InterestBackendService.record` runs after the route's bot filter, the Zod batch, the rate limit and
the catalogue check. The door takes `p_actor` on trust, so the service proves it first from the
viewer's own access token (`core/acting-user.ts`, the T&S SN4 rule of Decisions #621 (C) and
#650 (A)). A guest, a token that does not verify or names someone else, or keys that cannot be read
give NULL, and the batch is still written, unattributed.

- **Stamped, not taken.** Each row's `user_id` is `p_actor` and its `created_at` is `now()`. Any
  other key in an element (`id`, `user_id`, `created_at`) is ignored, so a caller can neither name
  another viewer nor backdate an event, and the view trigger's 30-minute window runs on the
  server's clock.
- **Checked whole.** `p_events` is an array of 1 to 50 objects (`DISCOVERY_BATCH_MAX`), each
  `{ session_id, event_type, entity_id, entity_type, query, weight, context }` as `toInterestRows`
  builds it: an `event_type` the route writes (`impression` · `click` · `rail_depth` · `view`) at
  that type's weight (`v_weight`, the mirror of `EVENT_WEIGHT`, which `interest-writer.test.ts`
  holds equal), a session key of 8 to 64 characters, a `query` of at most 200, a `context` object,
  no entity for `rail_depth`, a service or product for `view`, and one of the catalogue's entity
  types otherwise. One malformed event refuses the whole batch (`22023`); the service answers
  `503`, which the beacon never reads.
- **The triggers still rule.** `trg_interest_events_minor` drops a minor's rows and
  `trg_interest_events_view` a seller's own view and a repeat; the function returns the rows they
  kept.
- **INVOKER, deliberately.** The INSERT runs with the caller's own privilege, which only
  `service_role` (and the owner) holds, so an `EXECUTE` granted by mistake would still be refused.

Pinned by `supabase/probes/interest_events_door.sql`: the grants and the absent policy; a guest's
and a signed-in user's direct INSERT and door call, each `42501`; attribution and stamping; the
triggers' drops through the door; and every refusal. `listing_view_events.sql` keeps testing the
view rules with backdated rows written as the owner, which a door that stamps `now()` cannot write.

## Discovery Score (Decisions #670, #675)

A seller's one earned 0–100 score, for a freelancer or a team. For a seller it replaces the setup
checklist (Decision #155), #670's 0–100 Discovery Readiness checklist and the account popover's setup
percentage; a buyer-only account keeps `org.fn_compute_profile_setup_progress`. The business rule is
PRODUCT_SPEC §Reputation & Discovery 2, "Discovery Score"; every weight, tier and threshold is
finance-model.md §16.7.

- **Phase 1, setup (0–40):** four checklist steps. **Phase 2, growth (+60):** four factors, each a
  set of signals, counted **only once every step is complete**, so a score under 40 always means
  setup is unfinished.
- **Tiers** (`search.fn_discovery_tier`): `foundation` under 50, `emerging` from 50, `established`
  from 75, `top_tier` from 90. A finished setup alone (40) is still `foundation`.
- **Whole points.** Every step and signal earns an integer. A count signal worth half a point or
  less per unit rounds **down** (integer division), so it is full exactly at the count its title
  names; a share-based signal is `round()`ed to the nearest point. The splits that do not divide
  evenly are marked **bold** in the tables below.
- **The gate** (`is_marketplace_eligible`) stays binary (#675 ruling (c)); its unmet conditions are
  `blockers`. The step that opens it carries its points (`unlocks: 'explore'`).
- `rail_eligible` = gate ∧ score ≥ `discovery_rail_min_score` (platform param, **50**: the Emerging
  floor, so Phase 1's 40 and ten growth points; #675, re-ruled 2026-12-03). Neither moves the
  ranking (#670 ruling A).
- **Earned only:** no function here reads a plan, entitlement, subscription, billing, wallet or
  promotion. The contract test and the probe scan their bodies, and the probe proves a Pro
  subscription moves no point.

All `00001400`, `search_path = ''`. Only `search.get_discovery_readiness` is a client door; the
function and table names keep #670's.

### The score document

`search.fn_discovery_doc(subject_type, subject_id, handle, blockers, checklist, factors) → jsonb`
(`IMMUTABLE`) assembles what both compute functions return: `{ subject_type, subject_id, handle,
score, tier, phase ('setup' | 'growth'), setup_points, growth_points, is_marketplace_eligible,
blockers, checklist, factors }`, the score clamped to 0–100. `setup_points` is every step's
`earned`. **Setup is complete (`phase = 'growth'`) when every step set is done**: a step with no
`group` is a set of its own, and a group is done once ANY of its steps is complete (`GROUP BY
COALESCE(group, 'step:' || id)`, `bool_or` within a set, `bool_and` across them; Decision #689).
The score is `setup_points`, plus `growth_points` once setup is complete — so a freelancer who
finished setup on one 4-point first offer is in growth at 31 setup points, and a first offer
skipped then still adds its points when it is done.

- **`search.fn_discovery_step(id, title, subtitle, points, earned, href, unlocks DEFAULT NULL, parts DEFAULT '[]', group DEFAULT NULL, stage DEFAULT NULL)`**
  — one checklist step `{ id, title, subtitle, points, earned, completed, href, unlocks, parts,
  group, stage }`; `earned` clamped to `0..points`, `completed` = `earned = points`; `parts` is the
  step's atomic parts when it is scored part by part, else `[]` (Decision #687); `group` names a set
  of ALTERNATIVE steps, any one of which completes setup, else `NULL` for a step setup always needs
  (Decision #689). Only the freelancer's `first_offer` group exists today. `stage` is the journey
  phase the owner meets the step in (Decision #690): `account` (Phase 1), `trust` (Phase 2, Profile &
  trust), `go_live` (Phase 3). Every step either score function emits carries one. It orders and
  reveals steps only, and never changes what a step earns or when setup is complete.
- **`search.fn_discovery_part(id, title, points, done, href)`** — one atomic part of a composite
  step `{ id, title, points, done, href }`: a single thing to do and the address that opens its one
  editor (Decision #687). Only the freelancer's `setup_profile` carries parts today.
- **`search.fn_discovery_signal(id, title, points, earned, href)`** — one Phase 2 signal; a `NULL`
  `href` is earned only by doing the work (reviews, Standing) and is never offered as an action.
- **`search.fn_discovery_factor(id, title, points, signals)`** — a factor and its signals' sum,
  capped at its points.

### `search.fn_compute_freelancer_discovery_score(p_user_id uuid) → jsonb`

`STABLE`, `SECURITY DEFINER`. `NULL` unless the person `is_freelancer` and has an
`org.freelancer_profiles` row. **Gate**, in order: `identity` (`kyc_status` ≠ `verified`), `payout`
(not `payout_ready`), `availability` (`unavailable` or `hidden`), `visibility` (profile not
`public`).

| Step                | Points | Earned                                                                                                    |
| :------------------ | -----: | :-------------------------------------------------------------------------------------------------------- |
| `setup_account`     |      5 | 3 for a verified `org.user_emails` row, 2 for a full name and a date of birth; stage `account`           |
| `setup_profile`     |     10 | 2 each: photo, headline, bio (`org.fn_bio_has_text`), a skill, published working hours; stage `trust`    |
| `setup_identity`    |      6 | KYC verified; `unlocks: 'explore'`; stage `trust`; href `/settings/verification#identity-check` (once done `/settings/verification`) |
| `setup_payout`      |      6 | `payout_ready`; `unlocks: 'explore'`; stage `trust`; href `/settings/verification#payouts` (once done `/settings/verification`) |
| `setup_first_service`  |   5 | a published `service` listing of the person's own; group `first_offer`; stage `go_live`; href `/catalogue?create=service` (once done `/catalogue?type=service`) |
| `setup_first_product`  |   4 | a published `product` listing of the person's own; group `first_offer`; stage `go_live`; href `/catalogue?create=product` (once done `/catalogue?type=product`) |
| `setup_first_proposal` |   4 | a sent `projects.project_applications` row (`applicant_type = 'freelancer'`); group `first_offer`; stage `go_live`; href `/explore?category=projects` |

The steps are emitted in the journey's order (Decision #690). `setup_identity` and `setup_payout`
replaced one 12-point `setup_payouts` step (6 for KYC, 6 for `payout_ready`). The split keeps the
same points and the same gate, and gives each half its own row and its own link. The three first
offers replaced one 13-point `setup_first_offer` step (Decision #689): 5 + 4 + 4 is the 13 it
carried, so setup's maximum stays 40. Any one completes setup; the others stay open for their
points.

The account and profile facts are `org.fn_compute_profile_setup_progress`'s own, so a step done for
one counts for the other.

`setup_profile` lists its five parts (`search.fn_discovery_part`, Decision #687), each worth 2 and
each opening its own editor on the owner's page: `photo` Add a profile photo (`/@handle#photo`; an upload or a renderable sign-in picture, read by
`org.fn_has_profile_picture`, #687 (h)) ·
`headline` Write your headline (`#headline`) · `bio` Tell your story (`#story`; the two are separate
blocks since Decision #689) · `skills` Choose your
skills (`#skills`) · `hours` Publish your working hours (`#availability`). The step's own `href` is
its first open part's (`#photo` while there is no photo).

| Factor (points)                  | Signals (points)                                                                                                                                    |
| :------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalog` Catalogue & offerings (20) | `catalog_listings` 2 per published listing up to four (8) · `catalog_portfolio` public portfolio pieces, `round(5 × min(n, 3) ÷ 3)`: 2 · 3 · 5 (5) · `catalog_media` the share of listings with a cover, rounded (4) · `catalog_rated` the share of services with a rating, rounded (3, no href) |
| `ratings` Ratings & buyer reviews (18) | `ratings_average` 4.0★ → 0 to 4.8★ → 9, rounded · `ratings_volume` **`min(reviews, 10) ÷ 2`, rounded down: full at ten** (5) · `ratings_repeat` a 30% repeat-buyer rate, rounded (4); none has an href |
| `standing` Standing & delivery (14) | `standing_score` round(Standing × 6 ÷ 100), 0 under a penalty · `standing_delivery` on-time and estimate accuracy once the delivery history is long enough, rounded (5) · `standing_stages` **`3 × min(stages, 10) ÷ 10`, rounded down: 1 at four, 2 at seven, 3 at ten** (3); none has an href |
| `search` Search & responsiveness (8) | `search_skills` **`min(skills, 6) ÷ 2`, rounded down: full at six** (3) · `search_available` available 2, limited 1 · `search_response` median first reply under 24 h 3, **under 48 h 2** (half of 3, rounded up), no sample yet 3 |

The catalogue, ratings and Standing factors are shared with teams
(`search.fn_discovery_{catalog,ratings,standing}_factor`). A `#anchor` href is on the owner's own
`/@handle` page.

### `search.fn_compute_team_discovery_score(p_team_id uuid) → jsonb`

`STABLE`, `SECURITY DEFINER`. A **ready member** is an `active` `org.team_members` row whose person
passes `finance.fn_freelancer_payout_ready`. **Gate**: `inactive` (team not `active`), `visibility`
(not `public`), `members` (fewer than two ready members).

| Step                  | Points | Earned                                                                                 |
| :-------------------- | -----: | :------------------------------------------------------------------------------------- |
| `setup_team_profile`  |      8 | 2 a part (Decision #719), each a `fn_discovery_part` opening `/teams/:slug/profile#…`: `photo` (`avatar_file_id` set), `headline` (non-blank), `bio` (`fn_bio_has_text`), `showcase` (two or more `org.profile_showcase_items`); the step's href is its first open part's, its subtitle "Still to add: …"; stage `trust` |
| `setup_roster`        |     12 | 4 per ready member up to two, 4 for two distinct roles; `unlocks: 'explore'`; stage `trust` |
| `setup_team_payout`   |      4 | an active `finance.split_rules` row; `/teams/:slug/payouts`; stage `trust` |
| `setup_team_publish`  |      3 | the team `active` and `public`; `/teams/:slug/settings`; stage `go_live` |
| `setup_first_offer`   |     13 | a published team listing, or a team proposal (one step, no `group`: Decision #689 (b)); stage `go_live` |

#719 replaced #689's `setup_team_identity` (a cover, the showcase and the split): no surface sets a
team's cover, so its 3 points could never be earned. The `org.teams` trigger watches
`avatar_file_id` (the team photo) in place of `banner_file_id`.

A team has no `account` stage: its journey starts at Profile & trust (Decision #690).

The same three shared factors (the team's listings, its showcase as the work), and its own search
factor, scored as a freelancer's: `search_skills` catalogue skills across the team,
`search_available` the best member's availability, `search_response` the members' median reply. `handle` is the team's slug; hrefs are `/teams/:slug/…`.

### Helpers

- **`search.fn_discovery_tier(score) → text`** — `IMMUTABLE`; the tier above.
- **`search.fn_discovery_rail_min_score() → integer`** — `STABLE`; the `discovery_rail_min_score`
  param, 50 when unset.
- **`search.fn_median_first_response_hours(user_id) → numeric`** — the median hours to the person's
  first reply on `dm` / `service_inquiry` threads others opened in the last 90 days; an unanswered
  thread older than a day counts as a miss; `NULL` with no sample (the signal is then earned).
- **`search.fn_discovery_week_delta(subject_type, subject_id, score) → integer`** — `STABLE`,
  definer; the score against the latest history row at least seven days old, else the earliest row
  before today; `NULL` with no earlier row.

#670's `fn_readiness_item`, `fn_last_active_at` and `fn_standing_health_points` are gone.

### Keeping the cache current

- **`search.fn_refresh_discovery_readiness(subject_type, subject_id)`** — `VOLATILE`, definer.
  Computes and upserts `search.discovery_readiness` (`rail_eligible` = gate ∧ score ≥ threshold) and
  the day's `search.discovery_score_history` row, or deletes the cache row when the subject no longer
  qualifies.
- **`search.fn_refresh_discovery_readiness_for_user(user_id)`** — the person's row and every active
  team they belong to (a member's earning gate is the team's `members` gate).
- **`search.fn_sweep_discovery_readiness() → integer`** — every freelancer, every team and every
  existing row, then history older than 35 days is pruned. Run daily by the
  `discovery-readiness-sweep` job (`41 3 * * *`, `00005060`) for the facts no trigger watches
  (response time, repeat buyers, listing covers, listing review aggregates), and once by
  `seeds/14_discovery_readiness.sql`.
- **`search.fn_readiness_subjects(kind, row) → (subject_type, subject_id, cascade)`** and the trigger
  function **`search.trg_discovery_readiness(kind)`** — map a changed row to the subjects it scores.
  The `00001800` triggers fire on `org.users_public`, `org.user_emails`, `org.freelancer_profiles`,
  `scheduling.schedules`, `org.portfolios`, `org.profile_showcase_items`, `catalogue.listings`,
  `projects.project_applications`, `reviews.entity_reviews`, `org.entity_standing`,
  `org.team_members`, `org.teams` and `finance.split_rules`; an `UPDATE` fires only when a column
  the score reads changed.

None of these is granted to a client role.

### `search.get_discovery_readiness(p_subject_type text, p_team_id uuid DEFAULT NULL) → jsonb`

`STABLE`, `SECURITY DEFINER`; `EXECUTE` to `authenticated` only (`00002510`). The owner's door:
computes fresh, so an edit shows before the cache catches up.

- `'freelancer'` — the caller's own score (`auth.uid()`; no id is taken); `NULL` for a person who is
  not a freelancer.
- `'team'` — the team's, when `org.fn_member_can('team', p_team_id, 'edit_profile')`; otherwise
  `42501`, worded the same whether the team exists or not.
- No session → `42501`; another subject type → `22023`.

Answers the score document plus `rail_min_score`, `rail_eligible` and `week_delta`. Parsed by
`DiscoveryScoreDocSchema` (`@projective/types/explore`, `discovery-score.ts`), whose contract test
pins every step, signal, factor, weight and tier above to the SQL and forbids a plan, billing, wallet
or promotion read. Read by `DiscoveryScoreBackendService.forOwner`.
