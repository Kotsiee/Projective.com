# search: Tables

_Not yet documented._ This file is scaffolded to match the domain/kind structure described in
[../README.md](../README.md), but no Tables content has been written for the `search` schema yet.

See `architecture/SYSTEM_ARCHITECTURE.md`'s Database section for the general migration-numbering and RLS conventions this
domain follows once populated.

## `search.platform_stats` — the landing hero's proof points (view)

Migration [`00003004_views_finance_integrations_analytics.sql`](../../../supabase/migrations/00003004_views_finance_integrations_analytics.sql);
`SELECT` granted to `anon` and `authenticated` in `00003005`.

A one-row definer view of AGGREGATES only — four numbers and a currency, nothing a visitor could use
to identify a person, project or payout. It replaces three figures the landing page used to
hardcode ("$4.2M", "3,800+", "19k").

| Column              | Meaning                                                                                      |
| :------------------ | :------------------------------------------------------------------------------------------- |
| `helpers`           | Listed freelancers and teams in `org.profiles_index`.                                        |
| `stages_delivered`  | `projects.stage_assignments` with `status = 'completed'`.                                   |
| `projects_live`     | `projects.projects` that are `active` or `completed`.                                        |
| `paid_out_minor`    | Sum of settled (`paid`) `finance.payouts` in the base currency, minor units.                |
| `paid_out_currency` | `USD`. A payout in another currency is left out rather than converted at an arbitrary rate. |

The landing page (`ExploreBackendService.stats`) hides any figure that is still zero, so a new
deployment shows fewer proof points rather than "$0 paid out".

## `search.query_logs` — one row per executed discovery query

Migration [`00000018_tables_search.sql`](../../../supabase/migrations/00000018_tables_search.sql).
Written only through `search.fn_log_query` (see [Functions.md](Functions.md)), which
`ExploreBackendService.search` calls fire-and-forget on the **first page** of every search, from
both the `/explore` SSR and `GET /api/explore/search`. A later page of the same feed is not a new
search and is not logged. Gated by `EXPLORE_BACKEND_LIVE` (off ⇒ nothing is written). This is the
`discovery.search` event of `analytics.event_catalogue`.

| Column            | Meaning                                                                                      |
| :---------------- | :------------------------------------------------------------------------------------------- |
| `user_id`         | `auth.uid()` of the caller, NULL for a guest (the RPC resolves it; the app never passes it). |
| `search_query`    | The trimmed `?q=`; `''` for a category browse.                                               |
| `query_embedding` | The `voyage-4` query vector (1024) when semantic ranking ran, NULL otherwise (Decision #179). Not selectable by `anon`/`authenticated`. |
| `filters_applied` | The rest of `ExploreParams` (`category`, `sort`, `filters`), the facets under `EXPLORE_FACET_KEYS` only (COMMS SR2, CAS S37; `query-log.ts` `filtersApplied`). |
| `entity_type`     | The searched category (`all`, `services`, `freelancers`, …).                                 |
| `duration_ms`     | Catalogue load + filter + rank, measured in the fat service.                                 |
| `result_count`    | Matching items (`SearchPayload.count`).                                                      |
| `matched_density` | `result_count / candidate pool`: the pool is the searched category's catalogue size.       |

## `search.interest_events` — discovery impressions, clicks, rail depth and listing page views

Migration [`00000018_tables_search.sql`](../../../supabase/migrations/00000018_tables_search.sql);
RLS in `00002014`, grants in `00002520`; its one writer `search.fn_record_interest_events`
(`00001400`) and the BEFORE INSERT triggers `trg_interest_events_minor` and
`trg_interest_events_view` (`00001800`, [Functions.md](Functions.md)); indexes in `00004004`. Zod
SSOT: `@projective/types/explore` (`DiscoveryEventBatchSchema`, `packages/types/explore/telemetry.ts`).

Written by `InterestBackendService.record` (`packages/backend/services/search/`) from two
`POST /api/explore/events` beacons: the `ImpressionTracker` island on the discovery surfaces, and
the `ListingViewBeacon` island on a service or product page (`/view/:slug`, `/:handle/view/:slug`;
MARKETPLACE SC5). Rows are written **only through `search.fn_record_interest_events`**, which the
service calls as `service_role` after the route's rate limit and the catalogue check (PRD-C36,
Decision #739): no client role holds `INSERT` and there is no INSERT policy, so nobody can write
impressions, clicks or page views around the route. `user_id` is the viewer once their own access
token verifies (`core/acting-user.ts`), else NULL: a guest, or a beacon sent from `pagehide` that
outlived its session. `created_at` is the server's clock, never the caller's. The route stores nothing for a crawler, headless browser or scripted client (`isAutomatedAgent`, a
`User-Agent` filter) and answers `202`. Gated by `EXPLORE_BACKEND_LIVE`: off ⇒ the batch is
validated and acknowledged with no write. Two readers: `analytics.fn_rollup_listings`, and
`search.fn_nearest_for_viewer`, which reads only its signed-in caller's own rows (90 days; Decision
#585, [Functions.md](Functions.md)).

| Column        | Meaning                                                                                                                 |
| :------------ | :---------------------------------------------------------------------------------------------------------------------- |
| `user_id`     | The viewer, proven from their own token by the service; NULL for a guest or a token that does not verify.               |
| `session_id`  | Anonymous per-tab key (`sessionStorage` `pj.session.explore.discoverySession`). Joins one browsing session's events.    |
| `event_type`  | `impression` · `click` · `rail_depth` from the tracker; `view` — a service or product page was shown (`ListingViewBeacon`), stored at most once per viewer per listing per 30 minutes and never for the listing's seller or its owning team (`trg_interest_events_view`); the rollup counts distinct sessions per listing per day (Decision #217(k), aggregates only). `search` · `save` · `hire` · `apply` · `message` are reserved.  |
| `entity_id`   | The listing/profile **uuid**. Cards carry public slugs/handles; the service resolves them against the cached public catalogue and **drops** any id the catalogue does not hold. NULL for `rail_depth`. |
| `entity_type` | `service` · `product` · `article` · `project` · `user` · `freelancer` · `team` · `business`, taken from the catalogue, never from the client. NULL for `rail_depth`. |
| `query`       | The results page's active `?q=` when the event happened.                                                                |
| `weight`      | `impression` 0.1 · `click` 1.0 · `view` 1.0 · `rail_depth` 0 (`EVENT_WEIGHT` in `interest-rows.ts`; the door refuses any other weight). |
| `context`     | jsonb: `{ surface, rail?, position? }` for cards (`surface` is `explore.home` or `explore.results`; `position` is the zero-based slot in the rail or grid), `{ surface, rail, depth, items }` for rail depth, `{ surface: "view.entity" }` for a page view. |

**Event semantics** (the `discovery.*` rows of `analytics.event_catalogue`):

- `impression`: a card at least 50% visible for 1 s in a visible tab, once per placement
  (`rail` + item) per page view.
- `click`: a press on the card's own stretched link (`.ex-card__link`); a sub-link to the
  creator or a skill is not a click on the item.
- `rail_depth`: the furthest `(scrollLeft + clientWidth) / scrollWidth` reached in one
  `[data-rail-id]` track, re-sent only when it grows by more than 0.01.
- `view`: a service or product page a reader evaluates (not the owner's preview or simulation, not
  a 13–17 account) was shown — once per page load, after hydration, as soon as the tab is visible.
  The batch is `surface = "view.entity"` with exactly that one event, and a view from any other
  surface is a `422`. The trigger keeps one per visitor (the signed-in person, else the session)
  per listing per 30 minutes either side, and drops one with no visitor or by the seller or an
  active member of the owning team; the service also drops the seller's own when the beacon is
  written anonymously.

> **Ranking caveat.** A ranking that reads popularity from this table should take `sum(weight)` or
> exclude impressions: a bare `count(*)` with no `event_type` filter counts an impression as much as
> a click. The deleted `search.fn_search_entities` did exactly that (Decision #340, Q0.2 (f)); the
> app's live discovery path ranks in `query.ts`.

## `search.search_weights` — the scoring matrix's coefficients

Migration [`00000018_tables_search.sql`](../../../supabase/migrations/00000018_tables_search.sql);
seeded in `00005050`; RLS "Admins read weights" (`00002014`); tuned live by `search.fn_set_weight`.
`(key PK, label, description, scope ∈ universal · talent · opportunity, weight, min_value, max_value,
is_active, updated_at, updated_by)`.

The discovery catalogue reads it through `search.ranking_weights()` (key · weight · is_active only,
[Functions.md](Functions.md)) and its quality score (`packages/backend/services/explore/ranking.ts`,
Decision #178) uses `review_sentiment`, `review_count`, `workload`, `reliability_efficiency` (scope
`talent`, seeded 1.75: a seller's delivery-efficiency composite from `org.profiles_index`, a team at
its active members' mean; Decisions #587, #615), `discovery_boost` (seeded 1.25 for the newcomer
Discovery Boost — earned, never sold), `penalty` and `interest_history`; a typed
search's Best match order adds `text_relevance` (seeded 6.00) × how well the item matches the words
(Decision #459), and a project opening whose client is warned (Client Trust Score below 3.00 from 3
reviews, `reviews.client_trust_scores`) loses `client_trust` (scope `opportunity`, seeded 2.50, the
`penalty` term's; Decision #486 (C)). A signed-in viewer's own context re-ranks their personal
rails, Home sections and a no-words Recommended browse at `context_affinity` (scope `universal`,
seeded 0.25, `max_value` 1; Decision #585, `services/explore/personalise.ts`). The other keys
belong to the SQL ranking RPCs. `verification` is deliberately NOT read by the catalogue's score:
discovery weight comes from Standing alone (PRODUCT_SPEC §Reputation & Discovery 5).

## `search.user_affinity` — a person's topic affinity

Migration `00000018`; RLS "Users manage own affinity" (own rows, `00002014`); index
`idx_user_affinity (user_id, affinity_score DESC)`. Zod: `UserAffinityRowSchema`
(`packages/types/explore/signals.ts`).

One row per person per TOPIC (`category_slug`: a lowercased skill label or category of something
they opened). Written by `search.record_view`: +1 per opening, after decaying the stored score with a
14-day half-life from `updated_at`; the Home's viewer pass reads a person's top 24 and applies the
same decay to now. It drives "Picked for you" when a person has no usable "Because you viewed" anchor.

## `search.profiles_index` — the trust penalty's cache

`discovery_penalty` is kept by `security.fn_recalc_penalty_aggregates` (the active `discovery_rank`
severity of a subject's `security.penalties`). No client role may read it (G15, Decision #340 (i);
T&S R5, #629: it is left out of the `anon` / `authenticated` column grant), so the discovery catalogue
reads the positive rows with the service role (`live-catalog.ts`) and subtracts the penalty from
the owner's items — for a project, the worse of its poster's and its client business's.

`current_workload_intensity` is the ranking's workload input (`1 − clamp(x, 0, 100) / 100`). For a
`freelancer` row it is copied from `org.freelancer_profiles.current_workload_intensity` (kept by
`projects.fn_sync_workload_intensity`). For a `team` row it is the team's active members' **live**
W_i — their `claimed` / `in_progress` / `in_review` ticket intensity summed and rounded, as
`org.profiles_index`'s team `workload` computes it — re-summed on every ticket assignee, status or
intensity change and every membership change (Decision #235, closing #233 FLAG (a)); the dead
`org.teams.current_workload_intensity` is not read. See [Functions.md](Functions.md#a-teams-live-w_i-decision-235-closing-233-flag-a).

## Embeddings on the discovery indexes (Decision #179)

`search.profiles_index`, `search.projects_index`, `search.services_index` and `search.catalogue_index`
each hold one Voyage AI `voyage-4` vector per public entity, with its bookkeeping (migration
`00000018`; HNSW `vector_ip_ops` indexes in `00004004`). Zod: `packages/types/explore/embeddings.ts`.

| Column            | Meaning                                                                                                                                                       |
| :---------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `embedding`       | `vector(1024)`, unit length, so inner product ranks exactly as cosine. NULL until `deno task embeddings:backfill` or a post-commit re-embed writes it — `db:reset` leaves every one empty. |
| `embedding_model` | The model that made it (`voyage-4`); a different model makes the row stale.                                                                                  |
| `embedding_hash`  | SHA-256 of the exact text embedded (`packages/backend/core/embedding-text.ts`). A row whose hash and model still match is never re-embedded.                   |
| `embedded_at`     | When `search.fn_set_embedding` wrote it — set exactly when a vector is.                                                                                      |

Only `search.fn_set_embedding` (service role) writes these columns, and `anon` / `authenticated`
cannot select any of them: `00002520` replaces their table-level SELECT with column grants that leave
them out, so `select=embedding` — or `select=*` — is refused. Vectors leave the database only as ids
and scores (`search.fn_nearest`, `search.fn_nearest_to_entity`; [Functions.md](Functions.md)). The mock
embeddings (`search.fn_mock_embedding` and the `trg_fill_embedding_*` triggers) are gone.

## `search.catalogue_index` — products and articles (Decision #179)

Migration `00000018`; RLS "Public can view catalogue search index" (`is_public`, `00002014`); column
grants in `00002520`; `idx_catalogue_vector` (HNSW) and `idx_catalogue_fts` (GIN) in `00004004`. Zod:
`CatalogueIndexRowSchema`.

The two discovery entities no other index covered. Keyed `(entity_type, entity_id)` like
`profiles_index`, because one table files two kinds; `services_index` could not take them, since its
key REFERENCES `marketplace.service_blueprints`.

| Column        | Meaning                                                                                   |
| :------------ | :---------------------------------------------------------------------------------------- |
| `entity_type` | `product` · `article` (CHECK).                                                            |
| `entity_id`   | `catalogue.products.id` / `catalogue.articles.id` — the ids discovery's entity vocabulary uses. |
| `title`       | A product's LISTING title (what its card shows); an article's own.                        |
| `tags`        | `text[] NOT NULL DEFAULT '{}'`: a product listing's `catalogue.listing_tags` (Decision #217(f)); empty for an article. GIN `idx_catalogue_tags`. |
| `fts`         | A product: `search.fn_listing_fts` — the title at weight A, the tags at B, the description and category at C. An article: the title, summary and topic, unweighted. |
| `is_public`   | The source is `published` — a product's listing, an article itself.                      |
| `updated_at`  | The last sync.                                                                            |

Kept by `search.sync_product_listing_to_index` (on `catalogue.listings`, product rows),
`search.sync_article_to_index` (on `catalogue.articles`) and `search.fn_listing_tags_touch` (on
`catalogue.listing_tags`), all definers; `seeds/09_search.sql` backstops the seed. Plus the embedding
columns above.

## `search.services_index` — tags (Decision #217(f))

`tags text[] NOT NULL DEFAULT '{}'` carries the service listing's `catalogue.listing_tags` (GIN
`idx_services_tags`, `00004004`), and `fts` is `search.fn_listing_fts` over the blueprint title (A),
those tags (B) and the description (C). Kept by `search.sync_service_to_index` and, on a tag change,
`search.fn_listing_tags_touch`.

## `search.discovery_readiness` — a seller's Discovery Score (Decisions #670, #675)

One row per freelancer and per team (`00000018`): the cached Discovery Score, the earned 0–100
score that replaced Get set up and Discovery Readiness for sellers (PRODUCT_SPEC §Reputation &
Discovery 2, "Discovery Score"). Written only by `search.fn_refresh_discovery_readiness`, the
triggers of `00001800`, the daily `discovery-readiness-sweep` job (`00005060`) and
`seeds/14_discovery_readiness.sql` ([Functions.md](Functions.md#discovery-score-decisions-670-675)).
It never moves ranking. The table keeps its #670 name.

| Column                    | Type                          | Notes                                                                                                   |
| :------------------------ | :---------------------------- | :------------------------------------------------------------------------------------------------------ |
| `subject_type`            | `search.profile_entity_type`  | PK part; `freelancer` or `team` only (`ck_discovery_readiness_subject`)                                 |
| `subject_id`              | `uuid`                        | PK part; the person's `user_id` or the team's `id` (no FK: the row is deleted when the subject stops qualifying) |
| `discovery_score`         | `smallint` 0–100              | the Discovery Score (`ck_discovery_readiness_score`)                                                    |
| `discovery_breakdown`     | `jsonb` object                | the score document without its subject keys: `score`, `tier`, `phase`, `setup_points`, `growth_points`, `is_marketplace_eligible`, `blockers`, `checklist`, `factors` (`DiscoveryScoreDocSchema`) |
| `is_marketplace_eligible` | `boolean`                     | the binary gate: no blocker                                                                             |
| `rail_eligible`           | `boolean`                     | gate **and** score ≥ `discovery_rail_min_score` (50, the Emerging floor); `ck_discovery_readiness_rail` forbids it without the gate |
| `computed_at`             | `timestamptz`                 | when the row was last computed                                                                          |

Private to its owner: RLS on with no policy, and no client role is granted the table (`00002520`
revokes the table-level SELECT `00002500` gives on `search`). The owner reads a fresh computation
through `search.get_discovery_readiness`; the Explore catalogue reads `rail_eligible` with the
service role (`live-catalog.ts`). Partial index `idx_discovery_readiness_rail` (`00004004`) holds
the rail-eligible rows.

## `search.discovery_score_history` — a seller's score by day (Decision #675)

One row per seller per UTC day (`00000018`), holding that day's latest score: what the owner's
"+N pts this week" compares against (`search.fn_discovery_week_delta`). Written by the same refresh
as the cache, pruned to 35 days by `search.fn_sweep_discovery_readiness`.

| Column         | Type                         | Notes                                                                 |
| :------------- | :--------------------------- | :-------------------------------------------------------------------- |
| `subject_type` | `search.profile_entity_type` | PK part; `freelancer` or `team` (`ck_discovery_score_history_subject`) |
| `subject_id`   | `uuid`                       | PK part; no FK (polymorphic, like the cache)                          |
| `day`          | `date`                       | PK part; the UTC day                                                  |
| `score`        | `smallint` 0–100             | the day's latest score (`ck_discovery_score_history_score`)           |
| `recorded_at`  | `timestamptz`                | when the day's row was last written                                   |

Private like the cache: RLS on with no policy, every privilege revoked from `PUBLIC`, `anon` and
`authenticated` (`00002520`).
