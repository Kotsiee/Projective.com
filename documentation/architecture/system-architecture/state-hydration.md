# State hydration

What the server hands an island, the pre-paint overlays and a first paint without jitter.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## State Hydration (Server to Island)

The app uses the "Islands Architecture." The boundary between server-rendered HTML and client-side
interactivity must be strictly maintained.

- **Data Fetching:** Data is **never** fetched directly inside an Island component via Supabase
  client.
- **The Pipeline:** 1. The route (`/routes/projects/[id].tsx`) executes a Server-Side call to
  a backend Service (e.g., `ProjectService.getById()`). 2. The Route passes the resolved data down
  to the Island as standard props (e.g., `<ProjectBoardIsland initialData={project} />`). 3. The
  Island receives `initialData` and instantly hydrates it into a local `@preact/signals` state or
  Store class for high-performance interactivity.

### Screen sharing mode — the pre-paint privacy overlay (Decision #297)

_Specified 2026-10-19; built 2026-12-11 (ST3–ST5; the switch shipped once `tests/e2e/screen-share.spec.ts`
passed). Business rules: `PRODUCT_SPEC.md` §Screen Sharing & Privacy Mode. Visual contract: `DESIGN_SYSTEM.md` §B.14._ The mode follows the accessibility overlays'
pattern (`pj.a11y`, §The Settings engine → "Appearance paints from the first byte") with one
difference: there is **no durable row**, because the state belongs to the device whose screen is
shown.

**State carriers.**

| Carrier | Value | Owner | Notes |
| :-- | :-- | :-- | :-- |
| `localStorage` `LocalKeys.SCREEN_SHARE` | `"pj.local.screenShare"` = `"1"`; removed when off | `ScreenShareBridge` island | The durable per-device copy. Its `storage` event flips every other open tab of the origin. |
| Cookie `pj.screen_share` | `1`; deleted (`max-age=0`) when off | `ScreenShareBridge`, and the pre-paint restorer | Mirror only: `path=/; max-age=31536000; samesite=lax`, `Secure` on HTTPS (Decision #201's builders), **not** HttpOnly. It is **non-authoritative**: it can only remove output, never widen access. |
| `ctx.state.screenShare: boolean` | `true` only for exactly `1` | `routes/_middleware.ts` via `utils/screen-share-context.ts` `resolveScreenShare(req)` | A header read with no I/O, like `resolveA11yContext`. Anything malformed means off. |
| `<html data-screen-share="active">` | present only when on | `_app.tsx` (SSR), the pre-paint restorer, then the bridge | The one selector every CSS treatment keys on. Like the a11y overlays, only ON becomes an attribute. |
| `ScreenShareContext` | `{ active: boolean }` | `_app.tsx` provider | Per-request **context**, never a module signal, for `CurrencyContext`'s reason: one server process renders many viewers at once. The root provider does not reach a server component inside an island subtree, so `utils/screen-share-scope.ts` also opens a request-scoped `AsyncLocalStorage` (`runWithScreenShare`, around `ctx.next()`) and installs it as the ambient resolver — `CurrencyContext`'s measured remedy. |
| `screenShareActive` signal | seeded from the `<html>` attribute when the module loads | `@projective/ui/utils/screen-share` store | What islands read. `MoneyView` / the money fields / `Obscure` resolve **context → ambient → store**, the way `useCurrencyView` resolves currency. |

**`_app.tsx` duties.** Three things, in the same discipline as `data-theme` and `pj.a11y`:
1. **Write `data-screen-share="active"` on `<html>`** when `state.screenShare` is true.
2. **Provide `ScreenShareContext`** around `<Component />`, so server components mask or omit in
   the first byte.
3. **Run a pre-paint restorer** `<script>`. If the cookie is absent but the `localStorage` key is
   `"1"`, it sets the attribute before first paint and re-writes the cookie, so the next request
   is server-masked again. Its literal key **MUST** match `LocalKeys.SCREEN_SHARE`, and its cookie
   format **MUST** match `screen-share-context.ts` (`SCREEN_SHARE_PREPAINT_SCRIPT`, pinned by a unit
   test that runs it against a fake document). When the cookie exists it re-writes nothing, and
   paints the attribute only if the cookie is exactly `1` — a guard for a shell document the
   service worker served from an earlier request. It never removes the attribute.

**Standalone route inheritance.** Every route group renders through `routes/_app.tsx` under
`routes/_middleware.ts`. That includes `(standalone)` (`/inspect/[fileSlug]`), `(public)`,
`[handle]` and `_error`. The guarantee is structural, not per-route:
- No route may opt out of the app wrapper (`skipAppWrapper` or any equivalent). None does today.
  A future standalone page that needs a bare document still renders `<html>` through `_app.tsx`.
  `skipInheritedLayouts` is not such an opt-out: it drops a group's `_layout.tsx` files and keeps
  `_app.tsx`. The `/meet` lobby uses it to leave the dashboard shell (Decision #703).
- A group middleware such as `(standalone)/_middleware.ts` runs after the root one and must never
  overwrite `ctx.state.screenShare`.
- Same-origin frames and pop-outs inherit through the shared cookie. Examples are
  `/catalogue/[id]/simulate` in the catalogue Preview tab and the chat pop-out. A frame never takes
  the state as a URL parameter.

**Enforcement in three layers.** Each layer covers the gap the one before it cannot see:

| Layer | When it applies | Mechanism |
| :-- | :-- | :-- |
| **Server** | The cookie reached the request. | Server components read `ScreenShareContext`. `MoneyView` renders the mask and **omits** `data-money-minor` and the figure-bearing `title` / `aria-label`. Omit-tier content is not rendered, and is **not serialized into island props**. |
| **Pre-paint CSS** | Only `localStorage` knew, before hydration. | `:root[data-screen-share="active"]` rules in `@projective/ui` paint the mask, the solid block, the blur and `display: none` for `.ui-obscure--omit`. They protect the **frame**, not the DOM, until the next layer runs. |
| **Hydrated** | Islands are live. | Islands render from the store. `ScreenShareBridge` sweeps server-rendered nodes (`[data-money]` and `[data-obscure]`) and scrubs their text and data attributes into an in-memory `WeakMap`. `CurrencyBridge` skips any node marked `data-money-masked`. A live toggle cannot re-run a server component's `useMaskFigures` / `useMaskContacts`, so the bridge also scrubs figures, email addresses and phone numbers out of every other text node and `title` / `aria-label` / `aria-description` / `aria-valuetext` / `alt` value (`scrubServerText`; fields, rich text, message bodies and marked nodes are skipped), and on the way off puts back each one still as it left it. |

**Turning it on and off.** The bridge applies a change in this order: store (same frame) →
attribute → cookie → `localStorage` (the `storage` event carries it to other tabs) → a polite
live-region announcement ("Screen sharing mode on" / "off"). Turning it off restores swept nodes
from the `WeakMap`, and islands re-render from props they already hold. A figure that was masked
**from the first byte** never reached the client, so it stays masked until the next navigation.
A toast says so. A reload is never forced, because it would discard unsaved drafts. Every
control (and devtools) asks for a change through `setScreenShareMode(active?)`
(`features/shell/core/screen-share-request.ts`, import-free so a header island can carry it, and
re-exported by `screen-share-state.ts`) or a `pj:screen-share` `CustomEvent` on `document`
(`detail.active`; omitted = toggle); the bridge is the only code that applies one.

**Keyboard.** `shell/core/shortcuts.ts` gains `isScreenShareShortcut`: `ctrlKey || metaKey`, plus
Shift and S, with no Alt, not `repeat`, and not already `defaultPrevented`. It matches by `code ===
"KeyS"` on non-Latin layouts, like `isToggleSidebarShortcut`. Unlike `/`, it **does** fire inside
editable targets, because the shortcut exists for the person who is already live and typing. The
bridge calls `preventDefault()`. Some browsers reserve the chord (see Decision #297 flag (a)), so
the account-menu row and Settings remain the guaranteed paths. The chord is the shortcut registry's
`screen-share` entry (General, not protected), so Settings → Keyboard shortcuts can turn it off
(`data-shortcuts-off`) for a person who wants the browser's own screenshot keys back.

**The controls.** Three, and each asks the bridge rather than writing the state. Settings →
Privacy & screen sharing (`PrivacySection`, a `ToggleSwitch`) reads `PrivacySectionSchema`
`{ screenShare }` from `state.screenShare`, passed by both `/settings/[section]` and
`GET /api/settings/[section]`. The account panel's row is a `role="switch"`, because the panel is
a labelled dialog, not a menu. The top-bar mark is `ScreenShareIndicator`, drawn in the signed-in
tray and the public header. All three read the store back, so a change made by any of them, the
chord or another tab moves the rest.

**Boundaries.**
- **Services never read it.** It is a render concern of routes, components and islands. RLS, API
  payloads, money arithmetic and notifications are unchanged. No `/api/*` route branches on the
  cookie.
- **No schema change.** There is no column, migration or Zod row type, so the Additive Rule is
  untouched. Settings gains the `privacy` key in `@projective/types/settings` `SettingsSectionKey`.
  Its screen-sharing entry (`privacy.screen-share`) is device-local, so `PATCH /api/user/preferences`
  gains no field. The section's server read is `state.screenShare`. Its second entry, Blocked people
  (`privacy.blocked`, Decision #749), is the account's own blocks, read in the browser from
  `/api/user/blocks` when the block renders.
- **Not a Dev Context Switcher axis** (root §5). The real control ships in every environment, and
  a probe sets the cookie. There is no `DevOverrides` entry.
- **Threat model.** It protects the rendered frame and the visible DOM text and attributes of
  masked nodes. It does **not** protect money values that islands legitimately hold in their
  serialized props or in network responses that devtools can read. That is why secrets (API keys,
  webhook URLs, tokens) are omit-tier: they are kept out of the document and out of island props
  entirely while the mode is on, and their reveal / copy controls are disabled.

### First paint without jitter — lane width, shell identity, client cache, link prefetch (Decision #697)

Every navigation is a full server render (Decision #672), and the boot module patches the server
markup with `render()`. Anything the server could not draw in the first byte therefore pops in, or
animates, at revive. Four mechanisms close that gap. None of them relaxes "islands are dumb": the
client caches hold `/api/*` answers only, and every one is inert on the server, where Node's
Web Storage is process-wide.

**1. The middle-nav lane width.** It follows the `pj.a11y` ⁄ `pj.screen_share` pre-paint pattern.

| Carrier | Value | Owner | Notes |
| :-- | :-- | :-- | :-- |
| `localStorage` `LocalKeys.MIDDLE_LANE_WIDTH` | whole px | `useSplitter` (`@projective/ui/navigation`) | The durable per-device copy. |
| Cookie `pj.lane_w` (`CookieKeys.LANE_WIDTH`) | whole px in `[56, 560]`, read as the nearest of the lane's width states (Decision #782) | the splitter's `onCommit` → `writeLaneWidthCookie`, and the pre-paint restorer | A mirror only: `path=/; max-age=31536000; samesite=lax`, `Secure` on HTTPS, not HttpOnly. It is non-authoritative, and anything malformed reads as absent. |
| `ctx.state.laneWidth: number \| null` | the cookie's width | `routes/_middleware.ts` via `utils/lane-width-context.ts` `resolveLaneWidth(req)` | A header read with no I/O. |
| `<html style="--shell-lane-w:Npx">` | the width | `_app.tsx` (SSR), then the restorer | The lane, the seam and the canvas all read the root variable. |

The app's `MiddleNavSplitter` island passes the server width as the splitter's `initial`. With no
cookie it sets `inheritWidthOnServer`, so the server render leaves the variable to `:root`. The
restorer `LANE_WIDTH_PREPAINT_SCRIPT` (in `_app.tsx`, pinned by a unit test that runs it against a
fake document) reads the stored width, rounds it as the hook does, and sets `--shell-lane-w` before
first paint. It also re-writes a missing or stale cookie. `.ui-splitter` transitions are off until the
island sets `data-hydrated="true"`, so a revive never animates the width. **Known limit:** with no
cookie yet (a device's first visit, or cleared cookies), that one document's server `data-mode`
(collapsed or expanded) reflects the default width. The restorer writes the cookie, so the next
document is exact.

**2. The shell identity.** `ShellIdentity` (`@projective/types/user`) is what the header draws:
`userId`, `contextKey` (`<contextType>:<contextId|self>`), `displayName`, `handle`, `avatarUrl` (the
photo or `DEFAULT_AVATAR_URL`), `verificationStamp`, `profileCompleteness` (0–100, the ring),
`account` (a `CurrentUser` pick with no email or preferences), `setup` and `readAt`.
- `UserBackendService.shellIdentity` composes it from the account chrome entry
  (`UserBackendService.chrome`, O·WP13), the same entry `/api/user/me` serves: the chrome cache
  (`services/user/chrome-cache.ts`), 30 s per isolate, keyed by tenant, the person's chrome version
  and the token's chrome claims.
- Only a verified session's read is cached. A write to the person's chrome (`touchChrome`) drops
  this isolate's entries and bumps `["chrome", userId]`, so every isolate re-keys within a second;
  sign-out (`/api/auth/logout`) does the same.
- The `(dashboard)`, `(public)` and `[handle]` layouts resolve it within a 300ms budget
  (`features/shell/core/shell-identity-ssr.ts`) and pass it to `UserShell`. A read that misses the
  budget keeps running and fills the cache for the next page.
- The client copy `SessionKeys.SHELL_USER` (`shell-identity-snapshot.ts`) is read synchronously when
  `UserActions` initialises. It is ignored unless both the user and the acting context match. The
  header re-reads only when it has no seed or the seed is older than 15s.
- The avatar is `loading="eager"` `decoding="sync"` at its painted size.

**3. The client query cache** (`apps/web/utils/query-cache.ts`) is a stale-while-revalidate store for
client-read `/api/*` answers.
- **Storage.** An in-memory `Map` backed by `sessionStorage` under `SessionKeys.QUERY_CACHE`
  (`pj.session.qc:`).
- **Scope.** `<html data-cache-scope>` is `cacheScopeOf(ctx)`: an FNV-1a hash of user and acting
  context, or `guest`. The raw user id is never a storage key.
- **Purging.** A page with a different scope purges every entry. `AuthService.logout` calls
  `clearQueryCache()`, which also clears the shell snapshot.
- **Limits.** 48 entries (the oldest is evicted), 250,000 characters per entry (anything larger
  stays in memory only), and a 30-minute maximum age.
- **`useCachedQuery({ key, initialData, fetcher, ttlMs })`.**
  - Server `initialData` paints at once and is written through.
  - Otherwise a hit paints in the first client render, and a stale hit is re-read silently.
  - `isInitialLoading` (the only skeleton state) means there is neither server data nor an entry.
  - `readCache` ⁄ `writeCache` ⁄ `invalidateCache(prefix)` ⁄ `prefetchQuery` serve islands whose
    state does not fit the hook.
- **Rules.**
  - A key carries every input the answer depends on, the display currency included wherever money
    is shown or ordered.
  - A fetcher throws on a refusal, so a failure is never cached.
  - Every client write invalidates its surface's prefix at the client service's choke point. For
    example, `SavedService` drops `saved:` after any successful write, and so does a follow toggle.
  - Money surfaces keep short TTLs, so every paint is followed by a re-read.
- **Surfaces.** Only the FIRST page of a paged read is cached; "Load more" and infinite scroll read on
  from the cached cursor. Server-rendered data always wins over an entry and is written through on mount.

| Prefix | Key inputs | TTL | Dropped by |
| :-- | :-- | :-- | :-- |
| `saved:` | tab, collection (`features/saved/core/saved-cache.ts`); never under the Dev Context Switcher's `saved` axis | 30s | every successful `SavedService` write; a follow toggle (`ProfileService.follow`) |
| `explore:search:` | display currency + the canonical query, facet keys sorted (`features/explore/core/explore-cache.ts`) | 60s | nothing: no explore write changes a search answer; saved state is its own read |
| `messages:conversations?` | the request's own sorted query (`features/messaging/core/messages-cache.ts`); folder, view and sort split one answer on the client | 10s | every messaging POST or signal (`api.ts`), a star; the 30s poll writes through |
| `projects:lane:` | the lane's canonical params (`features/projects/core/feed-cache.ts`) | 30s | every successful projects write (`api.ts`), a lane star |
| `files:list?` | scope, subject, channel, folder, path, sort, facets, query (`features/files/core/files-cache.ts`) | 30s | every files POST and a star; an in-flight read that a write overtook is not stored |
| `wallet:` | wallet, currency, display currency, time zone, every ledger param (`features/wallet/core/wallet-cache.ts`) | 8s | every wallet write, and through `wallet-invalidate.ts` every checkout, payments, card-refund and projects write; a failed re-read drops the entry |
| `catalogue:list:` | team + every listings input (`features/catalogue/core/console-cache.ts`) | 30s | every catalogue POST, PUT or DELETE (`sendCatalogue`) |
| `workspaces:` | (no reads cached yet: the roster is server-rendered) | — | every workspace write (`postWorkspace`) |

**4. Link-intent prefetch** (`apps/web/utils/link-prefetch.ts`) is installed on the rail
(`ShellSidebar`) and the account menu. When a pointer rests on a link (not touch) or focus stays on
it for 80ms, two things start:
- **The document**, through a Speculation Rules `prefetch`. Chromium keeps this for the current page
  only and serves it to the next navigation; it drops it when the site's cookies change. The rule is
  withdrawn after 30s.
- **A lazily imported data warmer** for a client-read page. For example, `/saved` →
  `features/saved/core/saved-warm.ts` fills the exact key the page reads first.

A plain `<link rel="prefetch">` is never used, because Chromium reuses it for minutes regardless of
`Cache-Control`. Documents are prefetched only for `DOCUMENT_PREFETCH_PATHS`, the shell's
destinations, none of which writes on GET. Live inboxes (`/messages`, `/notifications`) and entity
pages (a GET records a view) are never prefetched. A prefetch arrives with `Sec-Purpose: prefetch`,
so a path added to the allowlist must have no GET side effect. Nothing is prefetched on Save-Data or
2G, for another origin, for a new tab or a download, or for the page already shown.
