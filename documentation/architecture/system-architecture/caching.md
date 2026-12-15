# Caching strategy

Where each read lives, how it is invalidated, and which tier to choose.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Caching Strategy

A server cache is an optimisation in front of Postgres, never a store of record. Every one sits in
one of four tiers, read in this order (Decision #341, ruling E1 Q2, which resolved #341's
contradiction (b)):

| # | Tier | Code | Scope | Bound |
| :-- | :-- | :-- | :-- | :-- |
| 1 | **Request memo** | `apps/web/utils/request-memo.ts`: `once(scope, key, run)` | One request | The request's life |
| 2 | **`ArcCache`** | `packages/backend/core/cache.ts` | One isolate; every key carries its tenant | `maxEntries` and `ttlMs`, both required |
| 3 | **Shared tier** | `packages/backend/core/kv.ts`: `openSharedStore()` | Every isolate; global keys only; optional | 64 KiB a value; the TTL each write sets |
| 4 | **Postgres** | The fat services' reads, under RLS | The source of truth | — |

A read uses the tiers its row in the placement table names, and a miss in one reads the next. Only
the discovery catalogue serves a stale entry while it refreshes (stale-while-revalidate); every
other miss waits for its read, which concurrent callers share. Tier 3 is one interface,
`SharedStore`, over Deno KV, an in-process store or Valkey, chosen by `SHARED_STORE_URL` (§The
shared tier; Decision #757).

### The rules every server cache follows

1. **The tenant rule.** A key for an RLS-scoped read carries the reader's tenant:
   `cacheKey(tenantOf(actor), namespace, params)`. `CacheTenant` (`{ userId, contextId }`) is a
   required parameter, so no call builds a global key by omission (`cache.ts` §The tenant rule).
   The access token is not part of the key, because it rotates; the user and the context it decodes
   to are. Public data is keyed under the explicit anonymous tenant, `ANONYMOUS_TENANT`
   (`cache.ts`: `{ userId: "", contextId: "" }`, the tenant `tenantOf(ANONYMOUS_READER)` yields),
   never under a key with no tenant. A viewer-scoped answer never goes to the shared tier.
2. **TTL is the guarantee; invalidation is the optimisation.** Every entry has a TTL that bounds its
   staleness on its own. Eviction (`invalidatePrefix`) and version keys (§Invalidation) make a write
   show sooner. A write they miss (the SQL console, a cron job, a lost bump) is covered by the TTL
   alone.
3. **One read per question.** Concurrent misses on one key share one read: the request memo within a
   request, and `ArcCache.through` and `cachedGlobal` across requests (single-flight; Decision #341,
   ruling E1 Q10). Sharing is safe because one key is one RLS scope. A rejection reaches only that
   flight's callers and is never stored, so the next miss reads afresh. So is a partial answer (an
   FX table missing a quote, a seat set one of whose reads failed): it answers its flight through
   `Uncached` (`cache.ts`). An invalidation detaches a flight in progress, so an answer read before a
   write is never stored after it.
4. **The shared tier holds only small, global, public values** (§The shared tier), under 64 KiB
   each. A shared-tier write that fills a cache is never awaited before the answer is sent. A
   writer's version bump is not a fill:
   a write may wait for it before it answers (§Invalidation).
5. **Aggregates are computed in Postgres**, not folded in JS from cached or windowed rows. The
   inbox's previews come from one `comms.inbox_tails` call (Decision #508). The wallet's figures
   come from `finance.ledger_totals`, `ledger_flow` and `ledger_project_flow`, and its lists and CSV
   export page `finance.list_ledger` (Decision #341, ruling E1 Q13; O·WP11, `e52b1a0e`).
6. **Never cached across requests:** an answer that a write must show at once and that no version
   key re-keys, and anything derived from a token that outlives it (`cache.ts` §What must never be
   cached here).

### Where each read lives (the placement table)

Decision #341, ruling E1 Q11 (ADC Q11 B + C): memory first, the shared tier only for small global
values, and
fetch less (SQL aggregates, slim projections) rather than cache more. A new cached read takes a row
here in the same change.

| Data | Tier | TTL | Key scope | Invalidation | Where |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Per-request fan-out: a route handler and its lane, header, panel and footer resolvers | Request memo | One request | The request object; the key leads with its module's namespace and carries every input, `userId` and `contextId` included | — | `catalogue-ssr.ts`, `conversations-ssr.ts`, `files-ssr.ts`, `submissions-ssr.ts`, `calendar-slots.tsx`, `workspace-memo.ts`, `utils/session.ts`. `wallet-ssr.ts` (O·WP2: `WalletBackendService.home()` resolves the wallet context once, and the lane reads the handler's result from `ctx.state`) |
| Viewer-scoped reads: projects, messaging | `ArcCache`: `projectsReadCache`, `messagingReadCache` (512 entries each) | 30 s (`READ_CACHE_TTL_MS`) | Tenant | `invalidatePrefix` in the writer's isolate; the project's and each participant's version everywhere | `ProjectBackendService` (`liveRead`, `liveWrite`; Decision #555); `services/messaging/chat-versions.ts` |
| A viewer's discovery context (`search.fn_nearest_for_viewer`) | `ArcCache` | 5 min | Tenant | TTL | `services/explore/context-ranking.ts` (Decision #585); never the shared tier |
| A caller's seats on several entities: handle, name and capabilities | `ArcCache` (512 entries) | 30 s (`READ_CACHE_TTL_MS`) | Tenant, the kind and the sorted entity ids | TTL; joining or leaving an entity changes the ids, and so the key | `services/workspace/live-seats.ts` (`WorkspaceBackendService.seats`): the `/catalogue` lane's team sections (D-21) |
| The account chrome: `/api/user/me` and the first-byte shell identity (O·WP13) | `ArcCache`: `chromeCache` (2,048 entries); verified sessions only | 30 s (`CHROME_TTL_MS`) | Tenant, the person's chrome version and the token's chrome claims (its context and identity), so a re-issued token with other claims misses. An answer without the setup is served, never held |
| Public read model: the discovery catalogue | One entry per isolate, served stale while one background read refreshes it | 5 min (`CATALOG_TTL_MS`) | Global: one `anon` read every viewer shares (a viewer withheld marked pictures gets a filtered copy of it) | `["catalogue"]` version, bumped by `invalidateCatalog()` | `services/explore/live-catalog.ts` |
| Public read model: platform metrics | `ArcCache` under the anonymous tenant | 1 h (a failure is held 30 s) | Anonymous tenant | TTL | `services/marketing/PublicMetricsService.ts` |
| Public read model: the profile view and its sections, for a guest | `ArcCache` under the anonymous tenant, only for a reader with no live session | 60 s (`PROFILE_GUEST_TTL_MS`) | Anonymous tenant: the RPC and its arguments. A signed-in read (it carries `isOwner` and follows) is never held | TTL. No profile writer bumps a version yet; once one does, Q11's 5–15 min applies | `services/profile/live-profile.ts` (`guestRpc`; D-16). The reviews tab takes the rating its page already read (D-25) |
| Public read model: the similar rail (`search.fn_nearest_to_entity`) | `ArcCache` under the anonymous tenant | 5 min (`CATALOG_TTL_MS`) | Anonymous tenant: the entity and the catalogue load (`loadedAt`) it ranks against. The search runs as `anon` | The catalogue's: `invalidateCatalog()` reloads it, which re-keys every entry | `services/explore/live-view.ts` (`nearestNeighbours`; D-17). An empty answer is not held |
| Search neighbours: `search.fn_nearest` ids and scores | Memory LRU → `cachedGlobal` | 60 s / 15 min | Global, public results only: `["cache","nearest",model,dims,catalogueVersion,category,sha256(query)]`; ids, never a vector or payload | The catalogue's version in the key | `services/explore/similarity-cache.ts` (Decision #585, building #339 ruling P3 (c)). Pages 2 and later read the served order from `resultOrderCache` (10 min) |
| Query embeddings | Memory LRU (512 entries) → shared tier | 6 h / 7 d | Global: model, width and the normalised query's SHA-256 | Model and width in the key | `services/search/EmbeddingBackendService.ts` |
| FX tables | Memory → shared tier (`cachedGlobal`) | 15 min | Global: `["finance","fx","table",base,version]`. A table missing a quote is answered and never held | The `["fx"]` version: `FxService.invalidate()`, which `refreshRates` calls once the feed records a rate | `services/finance/FxService.ts` (D-12, QW-7) |
| Reference data: `security.platform_params`, `org.standing_levels`, `finance.standing_commission_tiers`, the public plans | `cachedGlobal` (memory → shared tier) | 1 h (`REFERENCE_TTL_MS`) | Global: `["reference",schema,table,…filter,version]`, read under the caller's token (granted to `authenticated` only). Held because each read answers alike for every signed-in viewer: `USING (true)`, and plans filtered to `is_public` (an admin also sees unlisted ones) | The `["reference"]` version. No service writes these tables yet (the seed and the SQL console do), so the TTL governs | `services/reference-data.ts` (D-24): `platformParams` holds the whole table as one entry; `wallet-standing.ts`, `PlanBackendService.ts`, `live-buyer.ts`, `platformDial` (`live-home.ts`), `freshness.ts`, `live-submissions.ts`. Other `platform_params` readers still read per call: the service-role jobs (`files/`, `media/`, `moderation/`, `newsletter/`), `FeeTaxBackendService`, `live-wallet.ts`, `live-calendar.ts` |
| Reference data: `org.skills` | Module memo (`cachedGlobal` when small) | 1 h | Global, once its RLS is checked | The `["reference"]` version | **Not built yet** (Decision #341, ruling E1 Q11): read per call (`UserBackendService.starterSkills`, `catalogue/live-catalogue.ts`). WP10b's step 3 named plans, `platform_params` and `standing_*` only; no prompt holds it |
| Version keys | Shared tier | Read at most once a second per isolate | `["cache","v",...scope]` | They are the invalidation | `core/kv.ts` |
| Rate-limit counters | The shared tier is permitted | — | — | — | Not used: `core/rate-limit.ts` counts per process (Decision #508 flag (h)) |
| Aggregates: inbox order, wallet flow | **Postgres**, not a cache | — | — | Always fresh | Rule 5 above |
| The in-isolate catalogue budget | The discovery catalogue's one entry per isolate, measured on every load | — | One isolate: its own load and its last 12 read times | — | `CATALOG_BUDGET` in `services/explore/live-catalog.ts`: 32 MiB of JSON or a 1 s p95 reload, whichever comes first; past it, one ops-log warning a day (Decision #740; §The catalogue's budget and the switch to per-query search) |

### The catalogue's budget and the switch to per-query search

The discovery catalogue is the one read held whole in memory: in memory now, loaded correctly, and a
measured switch to per-query search later (Decision #341, ruling E1 Q12). Every load that lands is
measured (`measureCatalog`: its items per type, the rows held beside them, its JSON size and its read
time), logged at debug, and held to `CATALOG_BUDGET` (Decision #740):

- **Size: 32 MiB of JSON per isolate** (`catalogBytes`, each shared object counted once). That is
  about 48 MiB of heap, and about 96 MiB while a withheld viewer's variant is held beside it: under a
  tenth of the 1 GiB container it was sized against (staging's instance has 2 GiB, #512 (a);
  a 512 MiB container halves it). At the seed's mix, about 2.9 KB of JSON an item, it is about 11,000
  items.
- **Reload: a 1 s p95 over the isolate's last 12 loads**, an hour or more at the 5 min TTL. The p95
  is interpolated between the two slowest loads and judged only once 12 have landed.

**The trigger.** A load at or past either budget still lands and is served. The isolate writes one
`warn` row a UTC day to `ops.log_entries` (`LogBackendService.recordServerWarning`, `source` `server`,
scope `explore.catalogue`), naming each measure past its budget and its value. That row is the
signal to build the switch.

**The switch.** **Planned** (Decision #341, ruling E1 Q12): each discovery request reads `search.*`
itself instead of filtering the whole load. Full text runs over the `search.*_index` `fts` vectors,
semantic neighbours over HNSW (`search.fn_nearest`), results come in keyset pages, and the first
pages are cached under the anonymous tenant (`ArcCache`, by the rules above). `loadCatalog` is the
seam: the query layer (`services/explore/query.ts`) consumes a list and does not care where it came
from.

### The shared tier: small, global and optional (Decision #757)

- **One interface.** `core/shared-store.ts` defines `SharedStore` (`get`, `set` with an optional
  TTL, `delete`, `watch`, `close`) and its key, `StoreKey`: an array of strings, numbers, bigints
  and booleans, as Deno KV's keys were. No method throws: a failure reads as a miss (`null`), a
  refused write (`false`) or no watch. `openSharedStore()` (`core/kv.ts`) picks one adapter per
  process and memoises it. With no store every caller runs on its memory tier alone, so the shared
  tier is never a dependency.
- **Which adapter** (`SHARED_STORE_URL`, §Environment Variable Contract). A `redis://` or
  `rediss://` URL picks Valkey on either runtime. Unset, or the placeholder, picks Deno KV on Deno
  where it opens (`deno task serve` passes `--unstable-kv`), and no store where it does not: the
  `vite` dev server, a permission refusal or a failed open, as before. On Node.js it picks the
  in-process store. Any other value is ignored with one warning that never shows it.
- **Deno KV** (`core/shared-store-deno-kv.ts`): today's default on Deno, and the one shared-tier
  file that names `Deno` (RT11 removes it). It deletes an expired entry late (a 50 ms TTL was
  still read 2 s later), so a caller that needs its bound keeps its own `expiresAt` in the value, as
  `cachedGlobal` and the session guard do.
- **The in-process store** (`core/shared-store-memory.ts`) serves one Node.js process: an LRU of
  4,096 entries and 32 MiB for values with a TTL, and a pool of 4,096 apart for values without one
  (version keys), so a cache fill never evicts a version. Its expiry is exact, and its watch wakes
  on the same process's writes.
- **Valkey** (`core/shared-store-valkey.ts`, `@redis/client`) serves more than one instance:
  DigitalOcean Managed Caching in LON1 on the app's VPC, over `rediss://`. Every command is bounded
  at 250 ms and is a miss past it, as it is while the client connects or reconnects (backoff up to
  5 s; one
  warning per outage, never the URL). Keys carry a `pj:` prefix. A watch is pub/sub: every `set`
  and `delete` publishes on `pj:watch:<key>`, and the woken watcher reads the key. The server must
  run a `volatile-*` eviction policy (`volatile-lru`): a version key has no TTL and must never be
  evicted. The production build keeps `@redis/client` external (`vite.config.ts`
  `rollupOptions.external`), so `deno task serve` and the image load it from `node_modules`, which
  the lockfiles pin (it is declared in `package.json`, RT4's layout); bundled,
  the CommonJS transform reads one of its circular requires too early and the adapter cannot load.
  The `vite` dev server has not been run against Valkey (#757 (F)(d)).
- **What it holds.** `cachedGlobal` values (search neighbours, reference tables, FX tables), query
  vectors, version keys and the session guard's 30 s liveness answers (keyed by session id;
  §Security). Never a tenant-scoped or RLS-scoped answer: every isolate serves every viewer the one
  value under a key.
- **The 64 KiB limit.** Every adapter refuses a larger value (`STORE_VALUE_LIMIT_BYTES`, Deno KV's
  own limit). `cachedGlobal` writes only a value whose JSON is at most 60 KiB; a larger one is
  served from memory alone, and the first is logged. The catalogue and profile payloads exceed the
  limit, which is why they live in the memory tier. The in-process store and Valkey hold a value as
  JSON, tagged for bytes, bigints, dates and non-finite numbers, so every read is a copy; a `Map`, a
  `Set` or a class instance is refused.
- **Off the answer path.** A cache fill is not awaited (rule 4). A read that may be slow is bounded
  and counts as a miss past its bound: 50 ms for a query vector, 100 ms for the catalogue's or an
  inbox's version.
- **One conformance suite.** `core/shared-store.testing.ts` holds the contract, and every adapter
  runs it: `shared-store.test.ts` on the in-process store and on Deno KV (under `--unstable-kv`, its
  late expiry recorded as a quirk), and `shared-store-valkey.test.ts` on a real Valkey when
  `SHARED_STORE_TEST_URL` names one (a local `valkey/valkey:8`).
- **Not in the interface:** secondary indexes; atomic transactions (profile views are counted by the
  `search.record_view` definer); queues (background work runs as scheduled jobs, §Scheduled jobs).

### Invalidation: version keys (Decision #339, ruling N2)

An eviction (`invalidatePrefix`, `ArcCache.delete`, `invalidateCatalog()`'s own drop) reaches only
the writer's isolate, and in a tenant-keyed cache only the writer's tenant. Every other reader
learns of a write through a **version key** (ADC Q7 option B; `core/kv.ts`):

- **Bump.** The fat-service writer calls `bumpCacheVersion(scope)` after its write commits. It
  writes a fresh random id to `["cache","v",...scope]`, and the writer's own isolate sees it at once.
  The project writers await it (`touchProjects`), the messaging doors wait at most a bounded time,
  and `invalidateCatalog()` does not wait. A failed bump never fails the write; the TTL covers it.
- **Read.** A reader folds `cacheVersionTag(scope)` into its key: a `v` param of an `ArcCache` key,
  or a part of a `cachedGlobal` key. `cacheVersion` reads the shared tier at most once a second per
  isolate
  (`VERSION_CHECK_MS`; concurrent reads share one), so a bump re-keys every isolate within a second
  and the orphaned entry ages out under its own TTL. A scope never bumped reads `"v0"`.
- **With no shared store, or the in-process one,** a bump is held in its own process, so it still
  reaches every other tenant's read there; other processes fall back to the TTL.
- **Out-of-band writes** (the SQL console, a cron job, a trigger such as `comms.tg_dm_auto_reply`)
  bump nothing, and the TTL covers them.

| Scope | Bumped by | Read by |
| :-- | :-- | :-- |
| `["catalogue"]` | `invalidateCatalog()`, after a write that changes what is published | The catalogue entry (a background check expires it); the search-neighbour key |
| `["projects", <prj- slug>]`, `["projects","person",userId]` | `liveWrite`, `touchProjectsOf`, and the messaging and finance doors (Decision #555) | Every cached project read, and the feed |
| `["messaging", userId]`, `["thread", <chat>]` | The send, edit and delete doors, for every participant the writer knows | The inbox, a conversation and its message page; the chat long-poll |
| `["chrome", userId]` | `touchChrome`: the preference, presence and freelancer-unlock doors, the profile, media, showcase, portfolio and availability saves, the default-preset hours, the handle change and an email confirmation. A KYC or payout webhook does not bump it: its 30 s TTL carries those | The account chrome entry: `/api/user/me`, `/api/user/setup` and the first-byte shell identity |
| `["fx"]` | `FxService.invalidate()`, which `refreshRates` calls once the feed records a rate | Every FX table key |
| `["reference"]` | No service yet: the seed and the SQL console write these tables, and the hour's TTL covers them | Every `reference-data.ts` key |

#### The project read cache contract (Decision #555)

The fat layer's read caches (`core/cache.ts`: `projectsReadCache`, `messagingReadCache`) are
per-isolate `ArcCache`s keyed by the reader's tenant, with a 30 s TTL as the backstop. A tenant key
alone cannot see another party's write, so a project read is also keyed by the project's version
(`services/projects/freshness.ts`):

- **Read.** Every cached read that names a project reads `["cache","v","projects",<prj- slug>]`
  from the shared tier **before** its query and folds it into the key (`liveRead`'s `project` argument). The slug
  is the scope because every reader holds it before it reads (Decision #88) and it never changes.
  The feed's rows are keyed by the viewer's own scope (`["projects","person",userId]`) and
  re-checked against the version of every project they list.
- **Write.** Every path that changes a project bumps its version after the write commits:
  `liveWrite` does it for every `ProjectBackendService` write (pass the slug as its `project`
  argument when the subject is not the project), and a writer that holds only row ids calls
  `touchProjectsOf(db, refs)`. A write that hands someone a project bumps their person scope. A
  write that evicts before a read-back bumps there too, because a failed read-back answers a refusal.
  Messaging sends and pins, wallet funding and the Stripe settlement, refund and dispute doors bump
  the same way. The full list is Decision #555.
- **Isolates.** A bump re-keys the writer's isolate at once and every other isolate within a second
  (`VERSION_CHECK_MS`). With no shared store (the `vite` dev server, Deno without `--unstable-kv`)
  or the in-process one, a bump holds in its own process only, and other processes fall back to the
  TTL.
- **Pure SQL jobs** cannot reach the shared tier. Where a cached answer shows that one is due, the read goes around
  the cache until it has run: a board holding a claim past `claim_ttl_minutes` (`claimSweepDue`).
  The other sweeps stay on the TTL (Decision #555 flag (b)).
- **Kept.** A read with no write in between keeps its key and stays a hit.

#### Messaging version keys and the chat long-poll (Decision #339, ruling N2)

The same primitive (`core/kv.ts`: `bumpCacheVersion`, `cacheVersionTag`, and `watchCacheVersion`,
which waits on one scope's key through the store's `watch`) carries messaging, with two kinds of
scope
(`services/messaging/chat-versions.ts`):

- **A participant's inbox scope**, `["messaging", userId]`. The inbox list, one conversation's
  metadata and a conversation's message page fold the VIEWER's version into their
  `messagingReadCache` key. The send, edit and delete doors bump the scope of every participant the
  writer knows (the thread's roster), after the write commits, so a recipient's next read misses in
  every isolate (RED D-22; `invalidatePrefix` reaches only the writer's tenant in the writer's
  isolate). A read that cannot learn the version within 100 ms goes around the cache rather than
  risk a stale entry.
- **A chat's own scope**, `["thread", <cht- ref>]` for a thread and `["thread", <channel id>]` for a
  project room. `GET /api/messaging/since` opens a watch on it BEFORE its first read, so a write
  that commits between the read and the wait still wakes it. A client already up to date (its tag
  names the chat's newest message id, `dm_threads.last_message_id` or the room's newest row, and the
  newest edit, delete or reaction change it was sent; `services/messaging/live-changes.ts`) is held
  up to 25 s and answered the moment the scope moves. A reaction added or taken back is read from
  `comms.message_reaction_changes`, the one stamp per message its trigger writes, because a removal
  leaves no reaction row to read (Decision #627); the answer carries that message's buckets as they
  now stand for the reader. Without a shared store nothing can be watched: the poll answers at once
  with `Retry-After: 5`.
- **Writes outside the doors** (`comms.tg_dm_auto_reply`, SQL, cron) bump nothing. The hold's
  closing re-read, the client's next poll and the 30 s TTL find them.
- **The cursor stays a message id.** A JavaScript instant loses the microsecond the keyset needs
  (`live-queries.ts` §Cursors), so RED D-27's encoded `(created_at, id)` cursor is not adopted; a
  change mark is the database's own instant, carried as text at full precision.

### Browser Storage: Local vs. Session

We strictly separate persistent configuration from transient session state to ensure a clean user
experience across tabs.

| Storage Type | Usage Context | Examples |
| :-- | :-- | :-- |
| **Local Storage** | Permanent preferences & Heavy Metadata | Theme (Light/Dark), Language, Offline Drafts, E2E Public Keys. |
| **Session Storage** | Tab-specific UI state | Multi-step form progress, scroll positions, "Back-to-List" filters. |
| **IndexedDB** | Large Data Blobs | Cached WASM binaries, large project datasets for `DataDisplay`. |

- **Logic Rule:** Never store sensitive JWTs in Local Storage if XSS risk is high; prefer HTTP-only
  cookies managed via Fresh middleware.

### Service Workers (SW)

Service Workers act as a programmable proxy between the Fresh App and the Network.

#### Best Practices

- **Pre-caching Assets:** On `install`, the SW fetches and caches the core UI bundle, CSS variables,
  and essential WASM modules.
- **Navigation Preload:** Enabled to allow the browser to start downloading the page HTML while the
  Service Worker is booting up.
- **Caching Strategies:**
  - **Cache-First:** For immutable assets (Fonts, Icons, compiled WASM).
  - **Network-First:** For critical data like User Profile or Permissions.
  - **Stale-While-Revalidate:** For the `GanttChart` or `Kanban` data, allowing the user to see the
    last-known state instantly while the new data fetches in the background.

#### Offline handling — what is shipped (2026-09-20)

The SW above is the **floor**: `apps/web/static/sw.js` holds a runtime shell cache (network-first
documents, cache-first hashed assets, never `/api/*`, never a non-`GET`) and answers a navigation it
cannot satisfy with an **inline fallback page**. That page is kept for the cases no in-page code can
see — a cold load while offline, a programmatic `location.assign`, a native form submission, a
connection that drops after a navigation has started. Everything below sits ABOVE it and is
installed once per document by the `OfflineBridge` island (`features/shell/islands/`, mounted from
`routes/_app.tsx`); the rules it applies are pure and unit-tested in `apps/web/utils/offline.ts`.

`isCacheable` in `sw.js` also refuses any request carrying a `Range` header. Together with the
`/api/*` rule this keeps every private byte out of the worker's cache: the file inspector reads only
through `/api/media/proxy/[fileId]` (Decision #161), so neither a whole file nor a media seek is ever
stored, and that route must stay under `/api/`. The `/vendor/<lib>/<version>/…` decoder trees follow
the ordinary static-asset rule (`isStaticAsset`: a `.js` or `.ttf` is cached, a `.wasm` or `.bcmap`
passes to the network); their paths are versioned, so a hit is never stale. `handleNavigation`
never stores a document whose `cache-control` says `no-store` (Decision #161(j)), so a
`private, no-store` page — `/inspect/[fileSlug]`, `/share/[slug]`, `/exit`, `/invite/[token]` — is
never replayed offline from the shell cache; offline, such a page gets the inline fallback.

| Layer | Mechanism | Rule |
| :-- | :-- | :-- |
| **Connectivity** | `utils/network.ts` `isOnline` — one shared signal, `navigator.onLine` trusted in the `false` direction only. | A `true` is "worth trying"; nothing but the browser's `offline` event may declare the app offline. |
| **Navigation** | A delegated, BUBBLE-phase `document` click listener (`utils/offline-guards.ts`), not a `Link` component. | Only an unmodified, primary-button, same-tab, same-origin, non-`/api/`, non-`download`, non-fragment click is intercepted. Default is prevented synchronously, then the shell cache is asked (`CacheKeys.SHELL_CACHE`, the same two lookups `sw.js` makes): stored → the guard navigates; not stored → the **interstitial** opens (`Dialog`, `role="alertdialog"`, heavy scrim tier, the SW fallback's own copy). A handler that already `preventDefault`ed is honoured; one that stops propagation falls through to the SW floor. |
| **Writes** | A reference-counted wrapper on `globalThis.fetch`, and the same check inside `apiFetch`. | A same-origin `POST`/`PUT`/`PATCH`/`DELETE` while offline is answered locally with the app's own `{ ok: false, message, code: "offline" }` envelope as a `503` (a transport folds a rejection into a generic sentence; it forwards an envelope's `message` verbatim). Reads pass through. `keepalive` sends, `x-pj-background: 1`, and `/api/logs` · `/api/telemetry` · `/api/analytics` are background and never refused. One `warning` toast per 4s burst. **Nothing is replayed**: the only queue is the project editor's own (`features/projects/core/offline-queue.ts`), which checks `isOnline` before it sends, because replaying a POST the guard did not understand is how a purchase happens twice. |
| **Paginated reads** | `utils/use-offline-stall.ts` in every infinite-scroll island (explore feed, chat feed, file + submission explorers, files hub, wallet ledger, catalogue console). | A next page that fails while the browser is offline appends an `InlineNotice` ("You are currently offline." + an underlined **Retry**) at the list's LOADING edge — the top of a chat feed — and stalls the sentinel so it cannot loop; the reader's Retry or the offline→online edge loads again. Never the interstitial. |
| **Status** | `Ribbon` (`@projective/ui/feedback`), bottom-pinned. | Empty at rest: the strip carries words only once an offline state has been established — "You are offline…" while the connection is gone, "Back online." for 2.5 s after it returns (a transition OUT of offline, never a greeting; the bridge derives the words from the last notice, not from "online right now", and the component renders no content while hidden); reserves `--ribbon-inset` so the footer band, bottom toasts and the page tail move up with it. `_app.tsx` pre-paints `:root[data-ribbon]` from `navigator.onLine` so a shell-cached page opened offline does not shift on hydration. |

### What to cache, and in which tier (selection guide)

Ask in this order for a new read, then add its row to the placement table (§Where each read lives):

1. **Is it an aggregate** (a sum, a count, an order over many rows)? Compute it in Postgres, in an
   RPC or a view, and do not cache the rows it folds.
2. **Do several regions of one request ask it?** The request memo.
3. **Does the answer depend on who reads it** (RLS, the acting context)? An `ArcCache` under
   `tenantOf(actor)` for 30 s, with a version key when another party's write must show (#555).
4. **Is it public, the same for every viewer, and large?** An `ArcCache` under the anonymous tenant
   (or the catalogue's own entry) for 5–15 min, with a global version.
5. **Is it public, small (under 64 KiB) and costly** (an external call, a vector search)?
   `cachedGlobal`.
6. **Must a write show at once, with no version key to re-key it?** Do not cache it.
7. **Browser side:** results of WASM work (file compression, video handling) go to `IndexedDB`
   (§Browser Storage). The service worker never caches `/api/*`.

### Implementation patterns: `cachedGlobal` and a tenant-keyed `ArcCache`

**A global, public value: `cachedGlobal(key, ttlMs, fetch)`** (`core/kv.ts`). Never a tenant-scoped
or RLS-scoped answer: every viewer and every isolate is served the one value under `key`.

```ts
// #region A reference table (services/reference-data.ts)
/** Read a reference table that every signed-in caller reads alike, once an hour per key. */
export async function cachedReference<T>(
	accessToken: string,
	name: readonly string[],
	fetch: (db: SupabaseClient) => Promise<T>,
): Promise<T> {
	const key = ["reference", ...name, await cacheVersionTag(REFERENCE_VERSION)];
	return await cachedGlobal(key, REFERENCE_TTL_MS, () => fetch(clientOf(accessToken)));
}
// #endregion
```

- A memory hit answers at once. A shared-tier hit fills memory for its remaining TTL. A miss calls
  `fetch` once per key however many callers wait, answers, and writes the shared tier without
  waiting.
- `null`, `false`, `0` and `""` are values, not misses.
- A value over 60 KiB stays in memory only. With no shared store the tiers are memory → `fetch`.
- A rejection of `fetch` reaches only that flight's callers and is never stored.
- A version enters the key through `cacheVersionTag(scope)`, so a writer's bump re-keys every
  isolate (§Invalidation).
- A version enters the key through `cacheVersionTag` (the search neighbours carry
  `catalogVersionTag()`).

**A viewer-scoped read and its write: an `ArcCache` under the tenant** (`core/cache.ts`). In the
projects domain `liveRead` and `liveWrite` (`ProjectBackendService.ts`) do exactly this; a new
domain copies the shape.

```ts
import {
	cachedRead,
	cacheKey,
	invalidatePrefix,
	projectsReadCache,
	tenantPrefix,
} from "../../core/cache.ts";
import { bumpCacheVersion, cacheVersionTag } from "../../core/kv.ts";
import { tenantOf } from "../read-actor.ts";

// #region Read
const scope = ["projects", slug];
// Version first, query second: a write that commits during the query bumps past this key.
const v = await cacheVersionTag(scope);
const key = cacheKey(tenantOf(actor), "projects.detail", { slug, v });
const detail = await cachedRead(projectsReadCache, key, () => readDetail(actor, slug));
// #endregion

// #region Write, after it commits
invalidatePrefix(projectsReadCache, tenantPrefix(tenantOf(actor))); // this isolate, this tenant
await bumpCacheVersion(scope); // every other tenant and isolate, within a second
// #endregion
```

### Transport compression (Decision #735)

The app compresses its own answers; nothing in front of it has to. `compression()`
(`apps/web/utils/compression.ts`) is the first middleware in `apps/web/main.ts`, ahead of
`staticFiles()`, so the built client assets (the hashed `/assets/` JavaScript and CSS) are gzipped
as well as every page, `/api` answer, the sitemap and the web manifest. It encodes with the web
`CompressionStream("gzip")`. Gzip is the only coding it writes; brotli, where wanted, is an edge's
to add.

- **Compressed:** `text/*` except `text/event-stream`; JSON and every `+json` type (the web
  manifest, JSON-LD); JavaScript; XML and every `+xml` type (SVG, the sitemap, RSS, Atom).
- **Never compressed:** a `HEAD`; a request with `Range`; a 1xx, 204, 205, 206 or 304; a response
  that already has a `Content-Encoding` or a `Content-Range`; `Cache-Control: no-transform`; a file
  transfer, meaning `Accept-Ranges: bytes` (the media proxy, deliverables) or
  `Content-Disposition: attachment` (the legal PDFs, exports); a body under 1 KiB when its
  `Content-Length` says so (`MIN_COMPRESS_BYTES`); every other type (images, fonts, PDFs, archives,
  video).
- **Negotiation:** `Accept-Encoding` is honoured, `gzip;q=0` included, and `*` stands in for an
  unlisted gzip. Every answer whose coding depended on that header carries `Vary: Accept-Encoding`,
  compressed or not, merged into what is already there (`staticFiles()` sends
  `Vary: If-None-Match`). A compressed answer drops `Content-Length` and weakens a strong `ETag`,
  because the gzip bytes are not the identity bytes; every `If-None-Match` check in the app already
  compares weakly (`ifNoneMatchSatisfied`, `parseSinceEtag`).
- **Held and streamed answers:** Deno's `CompressionStream` flushes each chunk as it is written, so
  the chat long-poll (`/api/messaging/since`, a 25 s hold) and any streamed body reach the client
  when written, not when the stream closes (`compression.test.ts`).
- **Development:** `main.ts` passes `compression({ development: IS_DEV })` (`utils/dev.ts`, Vite's
  statically replaced `import.meta.env.DEV`), and the middleware then passes every answer through,
  because Vite's dev server reads each HTML answer's text to add the stylesheets and would hand the
  browser mangled gzip bytes. `ctx.config.mode` cannot carry this: Fresh's Vite plugin never sets
  it, so it reads `production` under `deno task dev` too. A production build replaces `IS_DEV` with
  `false`, so `deno task serve` and every hosted target compress.
- **An edge in front:** a CDN or reverse proxy added later (App Platform's edge is one, Decision
  #512 (a)) passes the gzip answer through, or decodes and re-encodes it (brotli). Nothing in the
  app changes; an edge that must rewrite HTML asks for identity like any other client.
