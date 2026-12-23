# Backend services: discovery, catalogue and the public pages

Explore, telemetry, the catalogue write surface, the entity view, the public profile and Saved.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Discovery (Explore) services

The Explore feature is the second, **read-only** implementation of the contract: `ExploreService`
(client) → `/api/explore/{search,item,related,suggest}` (thin) → `services/explore/ExploreBackendService.ts`
(fat) → `ServiceResult<T>`. The fat service owns the whole discovery query — filtering, ranking,
merged-section grouping, item lookup, and paged feed expansion — over the LIVE catalogue
(`services/explore/live-catalog.ts`: one `anon` read of the public marketplace, cached 5 min and
shared by every visitor; a catalogue write expires it in every isolate through its version key,
Decision #339 ruling N2) with `query.ts` and the server-side `skills.ts` resolver, which the app
**never** imports. The `/explore` route and `/view/[id]` call the service directly for SSR first
paint; the `SearchDashboard` island refines client-side via `ExploreService` (filter/sort changes,
infinite-scroll pages, drawer refresh). A search's money facets (`price`, `budget`) and its price
order are read in the viewer's display currency: both doors hand the service a `QueryMoney` (the
display currency and the platform FX table, `discoveryMoneyFor(ctx.state.currency)`), `query.ts`
projects each listing's figure into it before comparing (a figure it cannot project is left
unfiltered by `price` and trails the price order), and the paging order key carries the currency
(Decision #696). This is a presentation-grade projection, the same one a card's price makes, and
never a settlement figure. Cross-boundary shapes — `ExploreItem`, `ExploreParams`,
`ResultGroup`, `SearchPayload`, `HomeFeed`, `SuggestQuery`/`Suggestions` — are the Zod SSOT at
**`@projective/types/explore`**. Typeahead: `GET /api/explore/suggest?q=&scope=` Zod-validates
`SuggestQuerySchema` (422 on failure) and calls `ExploreBackendService.suggest`, which runs the pure
prefix ranker `services/explore/suggest.ts` over the TTL-cached catalogue (top hits per listing type,
matched skills/categories, matched `@handle`s; an empty `q` returns trending — the skills and
categories of the catalogue's trending items (`catalog.trending`, the same signal as Home's rail),
topped up by those most listed in scope over 30 days when the platform is quiet). The client
side is `useSearchSuggest` over the pure `core/suggest-controller.ts` (200ms debounce, one
`AbortController` per request, a request sequence number), rendered by `SearchSuggest`; recent
searches are per-device (`core/search-history.ts`, `LocalKeys.EXPLORE_RECENT_SEARCHES`).
`SearchDashboard.runSearch` aborts and sequence-guards its own refinements and shows a Retry notice
on failure instead of stale results.
**The Stage filter (Decision #777).** `query.ts` matches `?stage=` against `ProjectItem.stageFilters`
(`ProjectStageFilter`), never the stage's name: `hiring`, a stage taking applications has a seat left;
`planning`, no stage has started; `in-progress`, a stage has work under way (`stageFiltersOf`,
`stage-position.ts`). A seat is left on an `unlimited` stage, and on a `limited` one while its live
assignments are under `seat_count`; that count is read as service role, since a visitor holds no grant
on `projects.stage_assignments`, and only the number of seats left goes out (the filter's answer, and
the project page's seat count, which reads the same `stageSeatsOf`), never who holds one. A project between two
stages answers neither `planning` nor `in-progress`.
**Ranking and personalisation (Decision #178).** The catalogue load also reads the ranking signals —
penalised `search.profiles_index` rows, `search.ranking_weights()`, `search.trending_entities()`
(definers projecting coefficients and an aggregate floored at three people) and, as service role,
`search.fn_starter_boost_inputs()` (who has a verified portfolio, and the starter boost's dials; a failed
read gives nobody the starter; Decision #772) — and scores every item
once (`ranking.ts`), so the catalogue is assembled best-first and every "recommended" order reads
`catalog.scoreById`. A typed search's default order is **Best match** (Decision #459): `query.ts`
adds `text_relevance` × the pure `lexical.ts` word match (a field-weighted BM25 over the fields the
text filter reads, plus title coverage and the words in the order typed, 0–1) to each item's
quality score (`ranking.ts` `bestMatchScore`), puts an exact title first and never changes the
filter's result set; `?sort=recommended` keeps the quality order.
`home({ actor, sim })` composes the SHARED feed (sections, promos, the
Recommended lists, Trending) from that cache, then, for a signed-in viewer, runs a VIEWER-SCOPED pass
(`viewer-signals.ts`): `org.recent_views`, `org.user_bookmarks`, `search.user_affinity` and their
stated interests, read with `getUserClient(jwt)` per request and never cached, composed into the
personal rails by the pure `personalise.ts`; a failed pass is logged and the shared feed served. A view
is recorded by `recordView` → `search.record_view` (a definer, the only writer of `org.recent_views`),
fired in the background by the `/view/[entity]`, `/[handle]/view/[item]` and `/[handle]` routes and,
for the results drawer's in-place open, `POST /api/explore/views`. `/explore` renews a lapsed session
in place and forwards the Dev Context Switcher's `pj.dev.discovery` cookie in development only.
Saves: a card's Star and the results drawer's Save are the shared saved system (Decision #180):
`features/saved/core/saved-state.ts` answers a whole grid's flags with one batched
`GET /api/saved/state`, and a press writes `POST|DELETE /api/saved` optimistically →
`SavedBackendService` → the caller's `org.user_bookmarks` row under their own JWT, rolled back on
refusal. `/api/explore/bookmark` and its `ExploreBookmarkService` are removed (DS3, Decision #422),
so the table has one door. Live only: without Supabase a save answers 503 and rolls back, and the
Dev Context Switcher's `saved` axis simulates the set client-side.
**Semantic ranking (Decision #179).** Discovery can rank with Voyage AI `voyage-4` vectors (1024
dimensions, unit length — inner product ranks as cosine) behind one switch, `isEmbeddingsLive(req?)`
(`core/supabase.ts`): not mocked, Supabase configured, `VOYAGE_API_KEY` present (a Voyage platform
key, `pa-…`; any other shape counts as absent, Decision #412 (d)), and
`EMBEDDINGS_ENABLED` — or, in development only, the Dev Context Switcher's `pj.dev.embeddings` cookie
(`on` | `off`), which the routes forward only under `IS_DEV` and the gate honours only under
`DENO_ENV=development`. Off, discovery is byte-for-byte the heuristic path and nothing calls Voyage.
On, `ExploreBackendService.search` embeds the query (`services/search/EmbeddingBackendService.ts`:
plain `fetch`, batching, a timeout and a deadline, at most two retries on 5xx / network — and on 429
for documents only — and a two-level query cache keyed by the normalised query: a per-isolate LRU of
512 entries for 6 hours, then the shared tier (§Caching Strategy) for 7 days under
`["cache", "embeddings", EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, "query", sha256Hex(normalised)]`, the
vector stored as its 4,096 `Float32Array` bytes, so a model or width change starts a fresh namespace
and raw search text never reaches a key; a shared-tier read slower than 50 ms, a failed read or a
value of the wrong length is a miss, a shared-tier hit fills the memory layer and bills no tokens, a
fresh vector is written to both (the shared tier fire-and-forget) and a failure to neither; the shared
tier is optional — with no store `core/kv.ts`'s `openSharedStore` answers `null` and only the
in-memory layer runs), asks `search.fn_nearest` for the category's nearest public entities, and the pure
`services/explore/semantic.ts` re-ranks the JS candidate set on a ranked sort (Best match or
Recommended; an exact title stays first under Best match) through `SEMANTIC_BLEND_WEIGHT` and adds
up to 12 high-similarity neighbours that pass the same facets; the
`/view` "Similar" rail reads `search.fn_nearest_to_entity` (the item's stored vector, its owner's
items excluded) and keeps the heuristic rail when there is no vector. A search's non-empty resolved
neighbours are kept per isolate for 60 s (an LRU of 256 keyed by normalised query and category,
`services/explore/similarity-cache.ts`), so a later page of the same search never repeats
`search.fn_nearest`. Both nearest functions run their HNSW scans with `hnsw.ef_search = 200` and
`hnsw.iterative_scan = relaxed_order` (Decision #339 ruling N4), since HNSW filters after its
candidate scan and a narrow category would otherwise starve. Any Voyage or database failure
falls back to the heuristic for that request with one `[embeddings]` server-log line. A query that,
once normalised, is shorter than 3 characters or has no letter ranks heuristically and never calls
Voyage. A cache-miss query call is guarded per caller first (COMMS SR2, CAS S30): a caller — the
signed-in user, else the client address `utils/client-key.ts` resolves — may cause 30 query
embeddings a minute (`CLIENT_QUERY_EMBEDDINGS_PER_MINUTE`, a `SlidingWindowLimiter`), and past it the
search ranks heuristically with `reason: client_budget` (the development header
`x-discovery-ranking-reason`), never a 429; a memory or shared-tier hit is not counted. It is then
guarded
twice per isolate. A query 429 is not retried; it is
returned at once with its `Retry-After`. A circuit breaker opens after 3 consecutive transient
failures (anything but a refusal, a malformed answer or a missing key) for 30 s, or for the tripping
429's `Retry-After` when longer (at most 5 minutes), then lets one trial call through: success closes
it, failure re-opens it. A token bucket allows a burst of 20 calls, refilled at 5 a second. An open
breaker or an empty bucket refuses without touching the network (`reason: "circuit_open"` /
`"budget"`), cache hits are still served, and the search ranks heuristically; the breaker logs once
when it opens and once when it closes instead of once per request. The document path keeps retrying
429s and is not guarded by either. Vectors are
written by `npm run embeddings:backfill` and re-embedded after committed listing, profile, project
or workspace writes (`services/search/embedding-sync.ts`): the re-embeds are queued and run as one
sync once 30 s pass with no further write (`REEMBED_SETTLE_MS`), one run per item at a time, so an
autosaving edit session embeds its final text once; a queue lost with its isolate is caught up by the
hash check and the backfill. Both skip an item whose
stored text hash and model still match, and both write through the service-role-only
`search.fn_set_embedding`, which refuses a vector off unit length (`PV422`); the sync logs that item
and skips it. The re-embed queue lives in the process that made the write, so the hourly
`search-embeddings-backfill` job (`POST /api/search/cron/embeddings`, `SEARCH_CRON_SECRET`) catches
up on whatever a lost queue missed: at most 50 stale items a run, and a no-op while
`isEmbeddingsLive()` is false (COMMS SR2, CAS S14). Each sync chunk is one Voyage request (planned under `DOCUMENT_BATCH`'s
input and token ceilings), so a refused request never discards vectors already billed. In development
`/explore`, the `/view` pages and every `/api/explore/*` response carry
`x-discovery-ranking: semantic | heuristic`, and the switcher shows the effective state
(`GET /api/explore/ranking`, 404 in production).

**Context-aware ranking** (Decision #585). For a signed-in viewer, `search.fn_nearest_for_viewer`
runs under their token: inside the database it averages the stored vectors of the public items in
their own `search.interest_events` (click · view · save · hire · apply · message, 90 days, event
weight × a 14-day half-life) into one normalised vector and answers the nearest public rows per
kind, as ids and scores; below 5 events it answers nothing, and the viewer's own profile, teams,
businesses, listings and projects are excluded. EXECUTE is `authenticated` only. The answer is
viewer-scoped, so `services/explore/context-ranking.ts` caches it per tenant in an `ArcCache` for 5
minutes and never in the shared tier. It re-ranks the Home personal rails and, at
`context_affinity`, Home's
sections and Recommended lists and a no-words Recommended browse, through `blendSemantic`'s
position formula (`personalise.ts`); a typed search, a guest and the promo slots are untouched. The
gate is `isContextRankingLive(req?)`: it follows `isEmbeddingsLive`, and in development the Dev
Context Switcher's `pj.dev.context-ranking` cookie forces it on or off (no Voyage call is made, so
`on` needs no key).

**Neighbour cache and paging** (§Caching Strategy, the placement table; CAS S24). A search's
resolved `fn_nearest` rows (ids and scores, never a vector) pass through `cachedGlobal` under
`["cache","nearest",model,dims,catalogueVersion,category,sha256(normalised query)]` for 15 minutes,
behind the per-isolate 60-second LRU (`services/explore/similarity-cache.ts`), so every isolate
shares one `fn_nearest` call per query; the catalogue version is the version key
`live-catalog.ts` bumps, and with no shared store the TTL governs. Every hit is re-resolved against
the anon
catalogue, so a stale entry can cost relevance, never visibility. A search's served order is kept
per (params, the catalogue's `loadedAt`) in an `ArcCache`, and pages 2 and later of an isolated feed
are slices of it, so a page that would rank differently on its own (a semantic page 1, then a
heuristic page 2) can no longer duplicate or skip a result.

## Promoted placements (Decision #770)

The rules are `PRODUCT_SPEC.md` §Reputation & Discovery 2, the numbers `finance-model.md` §16.10, the tables
and doors `database/marketplace/`. `services/promotions/` is the server half:

| File | Does |
| :-- | :-- |
| `placement-engine.ts` | Pure: given the board, the viewer's state and a rail's organic results, which promotion shows and why, or which kind of empty it is. Tiers, caps, pace, reliability and the weighted draw are all here, and tested without a database. |
| `placement-board.ts` | Reads `marketplace.promotion_board()` (cached about 30 s) and `promotion_viewer_state()` (per person, for seconds) with the service client, and batches slot outcomes into `record_promotion_slots`. |
| `promoted-cards.ts` | Turns a rail into its slot: the engine's answer, the card, and its signed token. `ExploreBackendService` calls it for a Home rail, a results rail and an isolated feed's first page. |
| `placement-token.ts` | The token a card carries: an HMAC over the promotion, the tier, the rail and the viewer it was drawn for, for a day. A browser can only report a card it was given. |
| `PromotionsBackendService.ts` | `record` (the beacon), `preference` / `savePreference` (the viewer's choice) and `report` (`/admin/promotions`). |

**Order of refusal.** A 13–17 account and an automated agent are answered before the board is read, so no
promotion is loaded for either. A failed read of the board or the viewer shows no promotion and never fails
the page.

**What the browser sends.** `PromotionTracker` (mounted by `ExploreScreen`, never for a 13–17 account) watches
`[data-promo-token]`: a card half on screen for a second is a view, opening it a click, **Hide** a hide. It
posts `{ sessionId, events: [{ token, kind }] }` to `/api/explore/promotions`. A signed-in person's hide is
kept on their account for 90 days; a guest's is kept on the device only. Whether a click counts is the
database's decision.

## Discovery telemetry & client observability

Five write paths. They share one transport rule and one table discipline, and add no vendor:
web vitals are measured with the browser's own `PerformanceObserver`, not the `web-vitals`
package.

| Signal | Client | Thin route | Fat service | Table | Gate |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Impressions · card clicks · rail depth (`discovery.*`) | `features/explore/islands/ImpressionTracker.island.tsx` | `POST /api/explore/events` | `services/search/InterestBackendService.ts` → `search.fn_record_interest_events` | `search.interest_events` | `EXPLORE_BACKEND_LIVE` |
| A listing's page views (`discovery.view`, MARKETPLACE SC5) | `features/view/islands/ListingViewBeacon.island.tsx` (mounted by `EntityViewPage` on service and product pages) | `POST /api/explore/events` | `services/search/InterestBackendService.ts` → `search.fn_record_interest_events` | `search.interest_events` (`event_type = 'view'`), rolled up into `analytics.daily_rollups` and `catalogue.listings.view_count` | `EXPLORE_BACKEND_LIVE` |
| Promoted cards seen, clicked and hidden (Decision #770) | `features/explore/islands/PromotionTracker.island.tsx` | `POST /api/explore/promotions` | `services/promotions/PromotionsBackendService.ts` → `marketplace.record_promotion_events` | `marketplace.promotion_events` | `EXPLORE_BACKEND_LIVE` |
| Discovery queries (`discovery.search`) | (server-side) | `/explore` SSR · `GET /api/explore/search` | `ExploreBackendService.search` → `services/search/query-log.ts` → `search.fn_log_query` | `search.query_logs` | `EXPLORE_BACKEND_LIVE` |
| Production `warn`/`error` logs | `utils/logger.ts` | `POST /api/logs` | `services/logging/LogBackendService.ingest` | `ops.log_entries` | `LOGGING_BACKEND_LIVE` |
| Core Web Vitals (CLS · LCP · INP) | `features/shell/islands/WebVitalsBridge.island.tsx` (mounted in `_app`) | `POST /api/logs/vitals` | `LogBackendService.ingestVitals` | `ops.log_entries` (`level = 'metric'`) | `LOGGING_BACKEND_LIVE` |
| Server 5xx | `routes/_error.tsx` | (none) | `LogBackendService.recordServerError` | `ops.log_entries` (`source = 'server'`) | `LOGGING_BACKEND_LIVE` (the console line is unconditional) |

- **Impression definition.** ONE page-level `IntersectionObserver` over every `[data-item-id]`
  card (a `MutationObserver` picks up cards a refinement adds). A card at least 50% visible for 1 s
  in a visible tab counts once per placement (rail + item) per page view. Rails are the
  `[data-rail-id]` tracks `RailFrame` renders; their depth comes from one capturing `scroll` listener.
  Batches flush at 20 events, on a 10 s heartbeat, on `visibilitychange → hidden` and on `pagehide`.
- **View definition.** A service or product page a reader evaluates (never the owner's preview or
  buyer simulation, never a 13–17 account) sends ONE `discovery.view` after hydration, once the tab
  is visible, as a batch of its own (`surface = "view.entity"`; the schema refuses a view from any
  other surface). `search.trg_interest_events_view` keeps at most one per visitor (the signed-in
  person, else the session) per listing per 30 minutes and drops the seller's own and the owning
  team's; the service drops the seller's own too when the token has lapsed. `listing.views` is the
  day's distinct sessions; `fn_rollup_listings` sums it into `catalogue.listings.view_count`.
- **Transport.** `navigator.sendBeacon` with a JSON blob (same-origin, so the session cookie rides
  along and the route resolves the actor with `readActor`). The fallback, when the beacon is refused,
  is `fetch(…, { keepalive: true })` with `x-pj-background: 1`, which the offline guard never blocks.
  The routes answer `202`/`422`/`429`/`503` for logs; nothing reads them.
- **Identity.** Discovery events go through one door, `search.fn_record_interest_events`, called
  as the service role (`services/search/interest-writer.ts`; PRD-C36, Decision #739): no client
  role may INSERT into `search.interest_events` or execute the door. The door takes the viewer as
  `p_actor`, so the service proves it from the viewer's own token first (`core/acting-user.ts`); a
  guest, a lapsed or forged token, or unreadable keys write the batch with `user_id` NULL rather
  than losing it, and the door stamps `created_at` itself. Queries and logs insert under the
  caller's JWT (`services/telemetry-writer.ts`), so the definer or RLS pins `user_id` to
  `auth.uid()` or NULL, and a refused attributed write (an expired token, a forged decode) is
  retried once as `anon` with `user_id` NULL.
- **Trust.** The client sends public slugs/handles; `InterestBackendService` resolves them against
  the cached public catalogue and drops any id that is not in it, taking the entity type from the
  catalogue, not the request. A per-process `SlidingWindowLimiter` (30 batches/min per user or
  session) bounds a runaway tab. The route answers a crawler, headless browser or scripted client
  `202` and stores nothing (`utils/automated-agent.ts`, a `User-Agent` filter, which a missing header
  also trips). Since PRD-C36 nothing reaches `search.interest_events` except through them: no client
  role may write the table or call its door. Neither is abuse protection on its own, though: the
  limiter keys on the beacon's own session key, so a script that rotates session keys and sends a
  browser `User-Agent` still posts through the route, bounded by the catalogue check and the view
  trigger's 30-minute rule (Decision #739 flag (a)).
- **Development.** The logger and `WebVitalsBridge` never call the server in development (vitals
  go to the Dev Tools log inspector). The `ImpressionTracker` and the `ListingViewBeacon` do beacon,
  and the service acknowledges without writing unless `EXPLORE_BACKEND_LIVE` is on.
- **Client render failures.** `ErrorBoundary` (`@projective/ui/feedback`) contains a broken island
  subtree and reports through `logger.error` (and so `/api/logs` in production). The
  `SearchDashboard` island is wrapped in one.
- **`ops` is a PostgREST-exposed schema** for `ops.log_entries` alone (`supabase/config.toml`
  `[api].schemas`; `USAGE` granted, every other `ops` table still revoked). A hosted project must
  add `ops` to **Settings → API → Exposed schemas** too, or every live log insert fails with
  `PGRST106` and is echoed to the console instead.

## Catalogue services (the first WRITE surface)

The seller-side Catalogue (`/catalogue` + the per-item workspace `/catalogue/[id]`) is the **first
write-oriented** implementation of the contract, through the same thin/fat split: `CatalogueService`
(client) → `/api/catalogue/{list,item,create,update,status,media,media/reorder,media/save,batch,duplicate,skills}`
(thin: parse + Zod + auth guard, and the age gate on a publish) →
`services/catalogue/CatalogueBackendService.ts` (fat) → `ServiceResult<T>`. It is **live only**, as
the signed-in seller: reads under the catalogue policies (`live-catalogue.ts`), writes through the
`catalogue.*` doors (`live-catalogue-writes.ts`) — `create_listing`, `save_listing` (with
`expected_updated_at`: a stale save is a `409` whose `details.current` is the listing's current
`updatedAt`), `apply_listing_media`, `set_listing_status`, `set_listings_status` (one outcome per
listing) and `duplicate_listing`. `update` reads its body as JSON whatever its content type, because
the workspace flushes unsaved edits with `navigator.sendBeacon` (a `text/plain` Blob) when the page
is hidden. `media/save` keeps the showcase's existing items by file (emptying a slot or editing its
alt text, no re-cut) through the same `apply_listing_media` door; `skills` answers `org.skills`
labels for a typed prefix. The SEO tags typeahead is `GET /api/search/suggest-tags?q=`, a thin
route over `ExploreBackendService.suggest` that offers the skills and categories it matched as tags. A guest gets a `401` and an outage a `503`, never a sample
catalogue. Cross-boundary shapes are the Zod SSOT at **`@projective/types/catalogue`**; pricing is
**not forked** (`ServiceType`, `EntityPricing` and the discovery `ticketPrice`/`sessionPrice`
fields are reused). A listing's `offer` is mapped to and from its blueprint or product columns in
one module (`offer-columns.ts`), so a field cannot be written under one name and read under another.

**One card mapping (Decision #217, plan §4.6).** The discovery card a listing renders as is built by
the pure `listingCardItem(source)` (`@projective/types/explore/listing-card.ts`), which both the
explore assembler (`live-catalog.ts#assemble`, from rows) and the workspace's live card (from the
edited `ListingDetail`, which satisfies `ListingCardSource` as it is) call. A contract test holds
the two row mappings to the same item for every fixture listing
(`services/catalogue/card-fidelity.test.ts`). The showcase rows are mapped to slots once, too
(`services/catalogue/listing-media.ts`): a slot is drawn from its public 16:10 rendition.

**Showcase renditions.** The profile showcase and the listing showcase share one cut,
`services/media/showcase-rendition.ts#cutShowcaseRendition`: the caller's library asset is re-read
under their session, slot 1 takes a still only, and the pipeline (service role) writes a public
rendition owned by the surface's owner. The surface's own door then decides, under the caller's
session, whether it may be placed (`org.save_showcase`, `catalogue.apply_listing_media`); a refusal
retires the rendition.

**The item workspace store.** `/catalogue/[id]`'s islands (lane outline, header band, canvas,
footer rig, panel) share `features/catalogue/core/workspace-store.ts`, the one network owner for
the listing. It autosaves 800 ms after the last edit with a **section-scoped** patch (every field of
each Edit section that changed) against `expectedUpdatedAt`. A `409` is first compared with the
server's copy: if every patch field still holds what this tab saved or last beaconed, the bump was
its own (a showcase write or a landed beacon moves `updatedAt` too) and the save is retried
silently; otherwise the seller chooses Reload theirs or Overwrite with mine. The rules are pure, in
`workspace-model.ts`.

**The owner's buyer simulation.** `CatalogueBackendService.previewView` composes the same
`EntityView` `/view/[id]` renders, through the same assembler, from `resolveListing(slug, { as:
"owner", actor })` (`services/explore/listing-source.ts`): the listing read with the seller's own
token, draft and paused included. A listing that is not the caller's resolves exactly as a missing
one (`404`), so the answer never reveals that it exists.

**Analytics and Clients (plan §4.7, §9.2).** Two read-only fat services sit beside it, behind
`GET /api/catalogue/analytics` and `GET /api/catalogue/clients` · `/api/catalogue/clients/<handle>`
· `/api/catalogue/waitlist` (a group-session listing's queue, `projects.get_listing_waitlist`,
Decision #455)
(thin: auth guard, then `?listing=` (a `svc-`/`prd-` slug, the workspace tab) or `?scope=`
(`ConsoleScope`, the console view), `?period=` and the dev-axis `?sim=`, each refused with a `422`
keyed by parameter; the handle is a `ClientKey` with its `@` stripped). Both resolve a scope to the
seller's listings in one place (`services/catalogue/listing-scope.ts`; a collection scope reads
`catalogue.collection_listings`), and both keep their arithmetic in a pure module the tests hold
without a database:

- `CatalogueAnalyticsBackendService.overview` reads `analytics.daily_rollups` under the seller's
  JWT through the INVOKER `catalogue.get_listing_rollups` (`analytics` is not an exposed schema;
  the table's own policy still decides), paged past `max_rows`, and assembles tiles (gross, orders, conversion, churn, Standing
  impact), the revenue series (daily; weekly for `90d` / `12m`), the funnel, the booking heatmap
  (only when the scope sells sessions, in the seller's timezone), keywords and the console's top
  listings (`analytics-model.ts`). A rate is `null` below 20 in its denominator and a keyword is
  listed only from 5 sessions (Decision #217(k)). Gross stays in the one currency it was taken in
  and is converted through `FxService` into the display currency only when it spans several; a
  currency with no rate counts as nothing, never 1:1. The window ends on the last rolled-up UTC day
  (`lastRolledUpDay`: yesterday once the 02:10 job has settled at 02:30 UTC), so today is never in
  it and the canvas says so. Standing impact (#217(h)) counts the reviews on, and the project
  stages completed from, listings that carry a CREATE category; with none in scope the tile says so
  rather than printing 0.
- **The console header's rollups are the same tiles, not a second count.** `CataloguePage.stats`
  (the `CatalogueRollups` sentence) takes its gross volume, change, orders and conversion from
  `live-catalogue-analytics.ts#liveHeadline`: the same scope resolution, rollups read, window and
  pure `buildAnalytics` as `overview`, copied out of the tiles by `analytics-model.ts#headlineOf`.
  Its scope is the lane's type segment (`all` / `product` / `service`), which is also what the
  console's Analytics view covers unless an explicit `?scope=` (a delivery model or a collection)
  narrows it. The list read accepts every `AnalyticsPeriod`, `12m` included, so a period chosen on
  the Analytics view moves the header with it. Only what is live and the average review are counted
  by the list read itself. `analytics-headline.test.ts` holds the agreement on the pure copy and on
  the live read over a stub database.
- **The canvas** (`features/catalogue/components/analytics/AnalyticsCanvas.tsx`, shared by the
  console's `?view=analytics` and the workspace's `?tab=analytics`) fetches `/api/catalogue/analytics`
  after first paint, through the pure view-model `core/analytics-view.ts`. While a read is in flight
  it shows skeletons, and a failed read shows its reason and a Retry. It never shows zeros or the
  previous window's figures. A tile below its threshold prints "Not enough data yet", with the
  threshold in a tooltip. A funnel whose first step is under 20 is printed as counts, not drawn.
- `CatalogueClientsBackendService.pipeline` calls `catalogue.get_client_pipeline` once and maps it
  (`client-pipeline.ts`): rows outside the scope, or with no buyer handle (an order a team placed),
  are dropped; buyers fold into one card at their most urgent `laneOf` lane; action-required cards
  lead by severity (`dispute_open` › `revision_requested` › `reschedule_open` › `handshake_pending`
  › `submission_pending` › `inquiry_unanswered`), then recency. `client` adds the buyer's directory
  identity, the pair's one DM thread (read, never minted) and their open reschedule rounds through
  `ScheduleBackendService.openReschedules` (the calendar's own coordination read and privacy
  projection); a buyer with nothing in scope is a `404`.

Unlike the listing reads, these two have a **fixture path**: with `CATALOGUE_BACKEND_LIVE=false` they
answer deterministic fixtures for each state of the `catalogueAnalytics` / `clientPipeline` dev axes
(`?sim=`, ignored live), built over the fixture catalogue and passed through the same pure modules.

Every write drops the public catalogue's cache (`invalidateCatalog`) and re-embeds what it touched
(`reembedInBackground`); a listing's embedding text includes its search tags and its search-result
description (`core/embedding-text.ts`). Seller-ness is **not a hard server-side redirect**: the Dev
Context Switcher must be able to flip an authed dev to a seller persona at runtime, so no route
gates on `isFreelancer` (Decisions #14/#16/#48) and RLS plus the doors are the real access gate. The
publish gate (`publishReadiness`) is enforced client-side (to explain the Publish action) and in the
database. Feature history: Decisions #53 and #217.

**`WalletBackendService`** (`services/finance/`) is the context-scoped Wallet & Finance surface
(`/wallet` — one command-centre page and its action dialogs) — the 14th thin/fat read and the finance domain's first
WRITE surface, over the finance Zod SSOT (`@projective/types/finance`). Thin `WalletService` (client) →
`apiFetch` → `/api/wallet/{overview,switcher,transactions,activity,payouts,funding,methods,invoices,
access,conversion,action}` (thin routes = HTTP + Zod + guard, NO server capability gate) → the fat service →
`ServiceResult<T>`. **All money math is the server's** (`live-wallet.ts` and the database doors): the
three-state balance projection, the commission→vault-cut→template→remainder-to-vault team split
(finance-model §5), FX conversion + `Intl` formatting into the viewer's display currency, the KYC gate
— the client only formats the returned `MoneyView`s (never computes a balance/split/fee/conversion).
The read projections + action inputs + the `MoneyView`/`WalletQuery`/`WalletSim` shapes + the pure
`formatMoney`/`capabilitiesForRole` helpers are the SSOT at **`packages/types/finance/wallet.ts`**.
**Reads are always live; every money write is behind `FINANCE_BACKEND_LIVE` (PRD-B3, LD2).** There
is no fixture wallet: every read projection reads the caller's own `finance.*` rows under their JWT
(`wallet-scope` · `live-wallet` · `wallet-ledger`), whatever the flag says, so a person still sees
their real wallet with it off; a guest gets a 401 and a failed read a 503, never a sample. Every
user-initiated money write a finance service makes passes ONE chokepoint first,
`services/finance/money-gate.ts` (`refuseUnlessMoneyLive` · `moneyWritesLive`), in the call order
of §Integration Blueprints → Stripe 1.1: signed in (401), then the flag (503 "Payments are switched
off on this server.", `details.code = "money_writes_off"`), then the action's own checks and its
door. That covers every `/wallet` action (the Stripe-backed ones, which also need Stripe's keys, and
the internal moves: transfer, distribute, fund-escrow, recurring rules, payout schedule, spend
requests and decisions, pots), checkout orders and approval requests, invoicing terms and billing
controls, invoice payment, paid revisions and dispute writes. With it off the wallet draws every
offered action locked with the reason (`live-wallet.actionsFor`, `MONEY_LOCKED`), so no control
offers a press that can only be refused. `money-gate.test.ts` proves each
refuses before any request; `money-gate.gate.test.ts` fails when a finance door the database does
not declare `STABLE` is called from a function that skips the chokepoint, unless it is allowlisted
with its reason (the service-role webhook and cron doors, a rate lock, telemetry). Money a project's
own lifecycle moves is behind the same switch (PRD-B7, #734): each `ProjectBackendService`
settlement step whose door moves money (accepting a submission, approving or opening a stage, a
Fair Exit on a stage or a ticket and its contest, cancelling a project) asks `moneyStepRefused`
after the signed-in check and answers the same 503 before any request. A revision request, a paid
round's raise, completing or reopening an engagement and the previews move none and keep working,
and the fixture road, whose stub moves none, is not refused. `settlement-money-gate.test.ts` and
the static `settlement-money-gate.gate.test.ts` hold it. The board's own escrow side effects (a
claim, a move, deleting a stage or a ticket) are not behind it yet (PRD-B9, #734 (b)).
The wallet is the **finance face of the active context**
(Decisions #16/#17): the same route resolves a different wallet via a `?w=scope:id` switcher override.
Full feature detail is logged in the root `CLAUDE.md` §8 Decision #55; the single-page presentation
that replaced the deep pages is Decision #122.

## Saved services (the one saved / favourites system, Decision #180)

Every star, save and favourite control writes through ONE path: `SavedService` (client,
`features/saved/core/`) → `/api/saved` (thin) → `services/saved/SavedBackendService.ts` (fat) →
`ServiceResult<T>`. The fat service keeps each kind's save in the store it already had — bookmarks
(`org.user_bookmarks`, fileable into `org.user_bookmark_collections`) for listings, people and
project channels; the project star (`projects.user_preferences`); the conversation star (dispatched to
`MessagingBackendService.setStarred` → `comms.set_dm_starred`); message favourites; the file owner's
star (dispatched to `FilesBackendService.star`) — and every write evicts the tenant's projects and
messaging read caches so the next read agrees. Follows stay `ProfileBackendService`'s; `/saved`
lists them read-only. `SavedBackendService.pins` answers when each thing of some kinds was saved,
keyed `type:ref`, for `NavPreviewBackendService` (`services/user/`, Decision #370), which composes the
inbox, project feed, catalogue console and workspace roster reads into the rail's right-click
previews and pins saved things first (`nav-preview-rank.ts`). **Live only** (like Profile and Files): there are no fixtures to save into, so
`dev:mock` answers 503 and the client rolls back; the Dev Context Switcher's `saved` axis substitutes
the set client-side. The client half is one optimistic discipline (`features/saved/core/optimistic.ts`:
apply → persist → roll back → announce) and one batched `/api/saved/state` lookup for the cards and
lanes whose own read carries no flag. Routes: ROUTING.md §Saved API. Zod SSOT:
`@projective/types/org` (`saved.ts`).

## The Entity View — polymorphic archetype resolution

`/view/[entity]` is a **read** surface over `ExploreBackendService.viewPage(id)` behind
`EXPLORE_BACKEND_LIVE`, and it is the clearest instance of the slot-resolver pattern doing real
architectural work rather than layout plumbing.

> ⚠️ **Flagged, not resolved here (§8 Decision #179(c)).** `viewPage` no longer sits behind
> `EXPLORE_BACKEND_LIVE`: every discovery read is live with no fixture fallback
> (`ExploreBackendService`), and the flag now gates only the discovery telemetry writes and
> stub-mode saves. The sentence above, the Environment Variable Contract's gate comment and Decision
> #12 still describe the stub-first design. A human decides how to reword them.

**The archetype is resolved server-side, once.** A pure `resolveArchetype(item, view)` maps a
listing's delivery model onto one of five bodies — `pipeline` · `one_off` · `session` · `cohort` ·
`product` — and both the canvas and the conversion lane are driven from that single answer. It keys
on the **resolved item**, never on `?type=` in the URL, which is presentational SEO only: a query
string is caller-controlled, and a body that trusts it can be made to render a purchase control for
a listing that is not for sale.

**Two regions, one offer, resolved by two members of the same resolver family.**
`viewLaneFor(url, authed)` supplies the transactional lane and `viewHeaderFor(url)` the
scroll-migrated sub-header; both are pure, synchronous, URL-keyed and composed by the `(public)` and
`[handle]` layouts, so the correct chrome paints in the first SSR byte. Neither may be an island — a
client-resolved lane cannot paint on the first byte and would flash an empty rail on every
navigation.

**Money crosses the boundary already resolved.** The fat service returns integer minor units plus
the resolved `EntityPricing`; the client renders through `MoneyView` and never totals, converts or
formats a figure itself. The card that linked here and the page it opened share the same pricing
resolver, so they cannot quote different numbers (§8 Decision #45).

**Availability and capacity are server facts too.** Seat counts, next-available slots and stage state
are computed by the service and rendered as given — a client that derives them re-derives them
differently the moment a fixture changes.

## The Public Profile — live reads, one write door, and the media pipeline

`/[handle]` is **live-only** (2026-09-23): there is no fixture profile and no backend gate. The fat
`ProfileBackendService` (`@server/services/profile/`) reads through the `org.get_profile_*` definer
functions and writes through `org.save_profile` / `org.set_profile_avatar` / `org.save_showcase`
(see `database/org/Functions.md`), under the caller's own JWT. Three rules shape it:

- **The database decides visibility and ownership.** Every read answers `NULL` for an unknown
  handle and for a hidden one alike (404 either way, so a private profile's existence is never
  disclosed), and a failed read is a **503**, never an empty profile — `undefined` means "could not
  ask", `null` means "asked, and there is nothing you may see". The owner views are gated on the
  read's `viewer.isOwner`, never on the unverified chrome token, and the `edit` routes guard in
  `define.handlers`.
- **Raw facts in, presentation out.** The SQL returns storage references and codes; the mapping to
  the `ProfileView` Zod SSOT (labels, Standing tiers, URLs, `srcset`) happens once, in TypeScript.
  URLs are built in exactly one place (`core/storage-url.ts`), because a URL is a deployment fact.
- **A person's picture has one door.** Every surface that shows OTHER people — project rosters and
  feeds, message senders, contact pickers, the nav's account button — resolves names and avatars
  through `org.get_party_cards` (`profile/party-cards.ts`), so a new avatar reaches all of them on
  their next read. The open tab updates at once through a `pj:avatar-changed` window event
  (`apps/web/utils/avatar-sync.ts`), which the nav's account island listens for.
- **A person's picture has one ranking.** `@projective/types/user` (`avatar.ts`) is the only code
  that orders avatar sources: the uploaded photo at the surface's tier (`avatarTierFor` — `sm` ≤ 48px,
  `md` ≤ 128px, `lg` beyond, per `TIER_LONG_EDGE.avatar`), else the sign-in provider's picture
  (`get_party_cards.oauth_avatar`, user-writable, so rendered only through the provider-host allowlist
  `safeOAuthAvatarUrl`), else `null`. The server applies the first two rungs (`party-cards.ts`,
  `UserBackendService.me`, and the profile page: `org.get_profile_view.oauth_avatar` through
  `profile/live-profile.ts`, Decision #687, so a Google sign-up's picture shows on `/[handle]` as it
  does in the top bar); the UI applies the third — `UserAvatar` paints `DEFAULT_AVATAR_URL` for a
  `null` and for a photo that fails to load, with initials beneath (Decision #127).

**The media pipeline** (`@server/services/media/`) is the only way bytes reach a public bucket:

1. **Quarantine.** The browser declares an upload (`files.items` at `pending_upload` in
   `quarantine`, the only shape `files.fn_guard_pipeline_columns` lets a client write) and PUTs the
   bytes to a signed URL under its own id prefix.
2. **Validate.** The service role claims the row (`pending_upload → scanning`, one winner), then
   **sniffs the magic bytes** — the declared type and extension are never trusted — and refuses and
   deletes anything that is not a picture or video it can read (`quarantined` for an executable or
   markup file, `error` otherwise).
3. **Decode + tier in a sandboxed decoder pool** (`pipeline.ts`, `image-worker.ts`,
   `image-codec.ts`): decoding is itself the proof the file is the picture it claims to be; three
   WebP tiers are written per the SSOT's `TIER_LONG_EDGE`, never upscaled, with a BlurHash and
   colour summary for the placeholder. A video is never decoded server-side: the browser extracts
   its poster still, which is sniffed and tiered like any image. The decoder meets hostile bytes
   first, so it runs with no environment (the service-role key), no network, no writes and no child
   processes, behind one seam (`decoder-sandbox.ts` `spawnDecoder`; #756 (E)(d)). It is a child
   process under `--permission` that reads only the media folder, `packages/types` and the
   installed npm packages (`node_modules`). It starts with an empty environment, because Node's
   permission model has no env scope, and checks its own grants before it reads a job
   (`decoder-host.ts`). Node refuses the network only from 25 (`--allow-net`), so on an older Node
   the pool starts no decoder and answers unavailable. `decoder-sandbox.test.ts` proves each
   refusal.
4. **Admit** the original to the owner's private library (`personal/users/{id}/library/{asset}/…`),
   write `files.item_variants`, mark `uploaded`, delete the quarantine object. A pipeline or storage
   failure resets the row so a retry can finish it.
5. **Renditions.** Placing an image on the profile cuts a **rendition** server-side from the library
   ORIGINAL with the shared crop model (`@projective/types/files` `crop.ts` — the same arithmetic the
   browser previews), re-encodes it (which also strips EXIF and anything a polyglot could carry) and
   writes it with its tiers to the public `avatars` or `showcase` bucket, where only the service role
   may write. The attach RPC then re-checks that the rendition belongs to the profile's owner. Each
   target has a crop SHAPE (`RENDITION_SHAPE`): the avatar is clamped to its visible CIRCLE, so it
   can reach every edge of the picture at any rotation and its minimum zoom does not change as it
   turns; the square stored around it may overhang the picture, and the cut fills those corners from
   the nearest edge pixel (no surface shows them). The showcase frame is clamped as a whole box.
6. **The sign-in picture** (`/api/media/oauth-avatar-sync`, `services/media/oauth-avatar.ts`). The
   provider's picture is never read by the browser (a canvas drawn from the provider CDN is tainted,
   and the URL is user-writable metadata). The server reads the URL from the caller's VERIFIED
   identity (`UserBackendService.oauthAvatar`), checks it against the provider allowlist, fetches it
   under the link guards (`files/link-fetch.ts` — https, pinned DNS, no private addresses, an 8 MiB cap,
   one deadline), re-checks the final host after redirects, sniffs the bytes, and then runs the SAME
   quarantine flow a browser upload takes (declare → service-role write to the declared quarantine
   object → complete). The result is an ordinary library asset; nothing about the profile changes
   until the person frames it and saves. Until then, wherever that person appears, their Google picture
   is drawn from `/api/media/sign-in-picture` (`services/media/sign-in-picture.ts`, Decision #797): a
   small copy the server keeps in the shared tier, never in a bucket, so no viewer's browser asks
   Google for it. Services build the address with `personAvatarUrl` (`sign-in-picture-href.ts`), never
   with `resolveAvatarUrl`, and `sign-in-picture.test.ts` holds them to it.

The picker for all three rendition surfaces (the profile photo, a showcase slot, a group conversation
photo) is the File Picker in **media mode** (`AssetPicker` `media`, `files/components/media-crop/`):
Upload from device · Projective Library · Sign-in account, then a fixed-size Crop & Adjust stage
(rule-of-thirds guides, an infinite rotation ruler, Reset) whose save hands the source and its crop to
the host — `/api/profile/[handle]/media` or the group-photo route (Decision #158). It runs in two
steps, Browse → **Continue** → Crop → **Save & Apply**: adding to the showcase chooses up to as many
sources as there are empty slots (a chosen card toggles off), each framed in turn with circular
chevrons and an active tray. **Nothing is written before Save & Apply** (Decision #160): a device file
is held in the tab as an object URL and the sign-in picture is only previewed; on save each goes
through the quarantine pipeline above, then the renditions are cut. Cancel revokes the blobs and
leaves `files.items` untouched.

`MediaBackendService` also owns the READ side of private bytes for the file inspector:
`streamAsset` streams a library or project object through `/api/media/proxy/[fileId]` after the
files read gate, never writes and never counts (Decision #161; §Asset Management → The file inspector
and the streaming proxy).

Gaps, stated: variant bytes are not metered against the owner's storage quota. (Every original is
scanned for malware before it leaves quarantine: §Storage Lifecycle step 2 has the one description.)
