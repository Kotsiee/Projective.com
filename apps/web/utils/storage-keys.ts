/**
 * storage-keys.ts — the single registry of every client-side storage key the web app writes or
 * reads. Nothing in the app should hand-write a `sessionStorage`/`localStorage`/cookie/cache key
 * literal: import the relevant dictionary here instead, so keys never drift, never silently collide,
 * and are discoverable in one place (the recurring "what did we call that key again?" tax).
 *
 * Conventions:
 *  - Every key is namespaced under the `pj` prefix so we never clash with third-party libraries
 *    sharing the same origin (Supabase GoTrue's own `sb-*` cookies, analytics, etc.).
 *  - Storage-web keys use dotted segments (`pj.session.redirectPath`); cookies use `pj_snake_case`
 *    (dots/spaces are awkward in `Set-Cookie`).
 *  - Values are frozen (`as const`) so the union of literal key strings is available to the type
 *    system and a typo is a compile error, not a silent miss.
 *
 * SSOT note: server-set auth cookies (session/refresh) are ultimately owned by Supabase GoTrue and
 * the `(dashboard)` middleware; the entries below document the app-owned names we read alongside
 * them — see `SYSTEM_ARCHITECTURE.md` §Authentication.
 */

// #region Session storage (cleared when the tab closes — transient, per-flow state)
/**
 * `window.sessionStorage` keys. Use for state that must survive a same-tab reload or an OAuth/SSO
 * round-trip but should NOT outlive the tab (return paths, in-progress onboarding, verify timers).
 */
export const SessionKeys = {
	/** Email awaiting confirmation, so `/verify` can render + poll it after a hard reload. */
	PENDING_VERIFICATION_EMAIL: "pj.session.pendingVerificationEmail",
	/** Epoch-ms deadline of the `/verify` (and reset) resend cooldown — survives a page refresh. */
	VERIFY_RESEND_DEADLINE: "pj.session.verifyResendDeadline",
	/** `"1"` once an under-13 date of birth was submitted in this tab — the join form stays closed. */
	JOIN_AGE_LOCK: "pj.session.joinAgeLock",
	/**
	 * The `/join` choices made before a mid-flow "Continue with Google" — intent, purpose and skill tags
	 * and the step, as JSON with its save time; no name, email, date of birth or password. The Google
	 * return to `/join?oauth=google` reads it once to put the reader back where they were.
	 */
	JOIN_RESUME: "pj.session.joinResume",
	/**
	 * Unsaved Settings form drafts, `{ [section]: draft }` JSON — what lets "Expand to full page" carry a
	 * half-edited form from the contextual modal to `/settings/[section]` without losing a keystroke.
	 * Cleared per section on save or discard.
	 */
	SETTINGS_DRAFTS: "pj.session.settings.drafts",
	/**
	 * The top navigation progress line's hand-off (`{ t, p }` JSON: when it last stepped, and to
	 * what). Written while a page navigation's bar is showing and consumed ONCE by the arriving page's
	 * pre-paint script, so the line that trickled on the old page finishes its sweep on the new one.
	 * Literal MUST match `NAV_PROGRESS_PREPAINT_SCRIPT` in `features/shell/core/navigation-progress.ts`.
	 */
	NAV_PROGRESS_HANDOFF: "pj.session.navProgress",
	/**
	 * DEV-ONLY. The Developer-Tools Context Switcher's active persona/ownership/role overrides, as a
	 * JSON blob. Session-scoped (transient) on purpose: a reload should not leave a developer stuck
	 * simulating a fake persona. Read/written only by `apps/web/features/devtools/*`, which is excluded
	 * from production builds — the key is inert in production.
	 */
	DEV_CONTEXT_OVERRIDES: "pj.session.dev.contextOverrides",
	/**
	 * DEV-ONLY. The Context Switcher's Theme knobs (`{ seed, radiusScale, shadowIntensity }`
	 * JSON), present only while one differs from `DEFAULT_CONFIG`. Session-scoped for the same reason
	 * as {@link SessionKeys.DEV_CONTEXT_OVERRIDES}: a tweak survives navigation in this tab, never a
	 * new one. Read/written only by `apps/web/features/devtools/*`.
	 */
	DEV_THEME_OVERRIDES: "pj.session.dev.themeOverrides",
	/**
	 * The active floating "Pop Out Chat" popover state (task §1) — a JSON blob
	 * `{ scope, projectId, channelId, title, href, x?, y? }`. Session-scoped so a popped-out
	 * conversation survives full-page navigations (the popover re-mounts from this and shows a "Return
	 * to Channel" button when the viewer has navigated away), but does NOT outlive the tab. Closing the
	 * popover clears it.
	 */
	CHAT_POPOUT: "pj.session.chatPopout",
	/**
	 * The Explore tree's visit stack — a JSON array of `pathname + search` entries for `/explore`,
	 * `/view/[id]` and the `/[handle]` namespace, with an empty string marking where the chain was
	 * broken by a visit outside the tree. Read by the contextual Back control
	 * (`features/explore/core/explore-history.ts`), which walks it to the previous page WITH its
	 * filters intact. Session-scoped: a chain of browsing does not outlive the tab.
	 */
	EXPLORE_HISTORY: "pj.session.explore.history",
	/**
	 * The URL the Back control is navigating to, written just before it navigates. The tracker on the
	 * arriving page reads it to treat that arrival as a RETURN (the stack is walked back to the entry)
	 * rather than as a fresh forward visit that would push a duplicate. Removed on read.
	 */
	EXPLORE_HISTORY_POP: "pj.session.explore.historyPop",
	/**
	 * The anonymous per-tab key discovery telemetry stamps on `search.interest_events.session_id`, so
	 * one browsing session's impressions, clicks and rail depths join without identifying anyone.
	 */
	DISCOVERY_SESSION: "pj.session.explore.discoverySession",
	/**
	 * The `/catalogue*` lane list's scroll offset, restored when the lane mounts on the next
	 * `/catalogue` or `/catalogue/[id]` page so moving between them keeps the reader's place.
	 */
	CATALOGUE_LANE_SCROLL: "pj.session.catalogue.laneScroll",
	/**
	 * A Discovery Score step's pending target flash (Decision #690): `{ path, id, at }` JSON written
	 * when a step's link is followed and taken ONCE by the page it lands on, which scrolls to the
	 * element `id` names, flashes it and focuses its field. Stale after a few seconds.
	 */
	DISCOVERY_TARGET_FLASH: "pj.session.discovery.targetFlash",
	/**
	 * The signed-in header's shell identity snapshot (`ShellIdentity` JSON, `@projective/types/user`):
	 * photo, name, handle, stamp, completion ring and the setup behind the presence pip — ONE entry,
	 * keyed inside the value by user and acting context, so another account's or another context's
	 * face is never painted. Read synchronously when `HeaderTray` initialises, so a page whose server
	 * render could not include the identity still never flashes initials; cleared on sign-out
	 * (`features/shell/core/shell-identity-snapshot.ts`).
	 */
	SHELL_USER: "pj.session.shell.user",
	/**
	 * Prefix for the stale-while-revalidate client cache (`utils/query-cache.ts`): `…:scope` holds the
	 * scope the entries belong to (a hash of user + acting context, or `guest`), `…:<scope>:#` the
	 * entries' write times, and `…:<scope>:<key>` one entry each. A scope change purges every entry;
	 * sign-out clears them all. Registered as a prefix, like `CALENDAR_AVAILABILITY_DRAFT`.
	 */
	QUERY_CACHE: "pj.session.qc",
} as const;
// #endregion

// #region Local storage (persists across sessions — durable preferences & caches)
/**
 * `window.localStorage` keys. Use for durable, non-sensitive preferences. NEVER store credentials,
 * tokens, or PII here — those belong in `HttpOnly` cookies (see {@link CookieKeys}).
 */
export const LocalKeys = {
	/** The last active profile/context handle, so the app can rehydrate the switcher instantly. */
	LAST_ACTIVE_CONTEXT: "pj.local.lastActiveContext",
	/**
	 * The viewer's chosen money DISPLAY currency (ISO-4217) — mirrors
	 * `org.user_preferences.preferred_display_currency`.
	 *
	 * Local storage is the fast read for a returning viewer; the durable copy is the preferences row
	 * (for a signed-in user) or the `pj.currency` cookie (for a guest, since a cookie is the only one
	 * of the two the SERVER can read, and SSR has to know the currency to paint the first byte in it).
	 * The three are written together by the switcher and reconciled against the server's answer.
	 */
	DISPLAY_CURRENCY: "pj.local.currency",
	/**
	 * The accessibility overlays (`{ contrast, font, cvd, motion }` JSON) — mirrors the four
	 * `org.user_preferences` columns. The `pj.a11y` cookie is what the server paints from; this copy
	 * lets `_app.tsx`'s pre-paint script restore the overlays (and the cookie) on a device whose
	 * cookie was cleared. Literal key MUST match that script.
	 */
	A11Y_PREFERENCES: "pj.local.a11y",
	/**
	 * Screen sharing mode on THIS device (`"1"`; removed when off) — Decision #297. The durable copy:
	 * its `storage` event flips every open tab, and `_app.tsx`'s pre-paint restorer re-paints the mode
	 * (and re-writes the `pj.screen_share` cookie) when the cookie was cleared. Never synced to the
	 * account. Literal key MUST match `SCREEN_SHARE_PREPAINT_SCRIPT` in `utils/screen-share-context.ts`.
	 */
	SCREEN_SHARE: "pj.local.screenShare",
	/**
	 * The last account milestones THIS DEVICE has seen celebrated, keyed by the person's handle — a
	 * JSON map `{ [handle]: { stamp, complete } }`. Only a raise past what is stored is celebrated, so
	 * a milestone is announced once per device and never on a first visit (Decision #155).
	 */
	SEEN_MILESTONES: "pj.local.seenMilestones",
	/** Recent Explore search terms (most-recent-first, capped) — powers the search recall list. */
	EXPLORE_RECENT_SEARCHES: "pj.local.explore.recentSearches",
	/**
	 * The items this DEVICE has opened, most-recent-first and capped — a JSON array of
	 * `{ id, type, at }` references (never a snapshot of the item, so a stale card can never be
	 * rendered from a cache the corpus has since changed).
	 *
	 * It backs the Explore Home's "Continue where you left off" rail and the footer's "Recently
	 * viewed" stack. It is deliberately CLIENT-ONLY and deliberately named for what it is: per-device
	 * recency, kept for every reader, a guest included. A signed-in person's server-side history
	 * (`org.recent_views`) is a separate record that only the Home's "Because you viewed" rail
	 * reads. This one cannot be read during SSR, so both surfaces
	 * paint nothing on the first byte and reveal only after hydration — a surface that renders an
	 * empty "Continue" heading would be claiming a history the viewer does not have.
	 */
	EXPLORE_RECENT_VIEWS: "pj.local.explore.recentViews",
	/**
	 * The Explore Home promo slots this DEVICE has dismissed — a JSON array of slot ids
	 * (`PromoSlot.id`, e.g. `cta-freelancer`). Read after hydration by `PromoGate`; the Dev Context
	 * Switcher's `promoDismissal` axis can force every dismissible slot shown or dismissed.
	 */
	EXPLORE_DISMISSED_PROMOS: "pj.local.explore.dismissedPromos",
	/**
	 * The promoted listings this DEVICE has hidden: a JSON object of item id to the epoch ms it may be
	 * promoted here again (`PromotionTracker`, Decision #770). For a guest it is the only record.
	 */
	EXPLORE_HIDDEN_PROMOTIONS: "pj.local.explore.hiddenPromotions",
	/**
	 * Desktop global-sidebar collapsed vs expanded rail preference (`"1"` collapsed | `"0"` expanded).
	 * Read pre-paint in `_app.tsx` to set `data-sidebar` before first paint (no flash-of-wrong-width).
	 */
	SIDEBAR_COLLAPSED: "pj.local.shell.sidebarCollapsed",
	/**
	 * The rail sub-menus this device left open: a JSON object of section key to the lines it last drew
	 * (`{"projects":5}`). Absent means closed, which is every section's default. Read pre-paint in
	 * `_app.tsx` to set `:root[data-nav-open]` (`features/shell/core/nav-sections.ts`).
	 */
	SIDEBAR_SECTIONS: "pj.local.shell.sidebarSections",
	/** Persisted middle-nav (Blue lane) drag width in px — restored by the MiddleNavSplitter island. */
	MIDDLE_LANE_WIDTH: "pj.local.shell.laneWidth",
	/**
	 * The conversion lane's width on a public entity-view route — deliberately a SEPARATE key from
	 * {@link MIDDLE_LANE_WIDTH}.
	 *
	 * That one key is shared by every laned surface in the product, so a drag on `/projects` moves the
	 * lane on `/messages`, `/files` and `/view` alike. The entity view's lane is not navigation, it is
	 * the transaction (DESIGN_SYSTEM §D.7), and it needs more room than a channel list — so it ships a
	 * wider default. Without its own key that default would be silently discarded for any viewer who
	 * has ever dragged any other lane, because `useSplitter` restores the stored width in preference to
	 * `initial`.
	 */
	VIEW_LANE_WIDTH: "pj.local.shell.viewLaneWidth",
	/**
	 * Guest floating side-nav collapsed vs expanded preference (`"1"` collapsed | `"0"` expanded).
	 * The guest equivalent of {@link SIDEBAR_COLLAPSED}: read pre-paint in `_app.tsx` to set
	 * `:root[data-guest-nav]` before first paint (no flash-of-wrong-width), re-synced by the
	 * `GuestAside` island after hydration. Neither read nor written on a tablet, where the panel is a
	 * drawer that starts closed.
	 */
	GUEST_NAV_COLLAPSED: "pj.local.shell.guestNavCollapsed",
	/**
	 * Whether a GUEST has hidden the Explore Search-Results filter sidebar (`"1"` hidden | `"0"`
	 * shown). Read pre-paint in `_app.tsx` to set `:root[data-explore-filters]` before first paint,
	 * re-synced by the explore islands after hydration (`features/explore/core/filter-visibility.ts`).
	 */
	EXPLORE_FILTERS_HIDDEN: "pj.local.explore.filtersHidden",
	/**
	 * The `/projects` feed's applied filter state, partitioned BY context id. Stored as a single JSON
	 * map (`Record<contextId, ProjectFeedParams>`) under this one key — the `StorageKey` union is
	 * closed, so we can't synthesise a per-context key literal; the partition lives inside the value.
	 * Lets each workspace reload exactly the filters the actor last left it on (the Continuity rule).
	 */
	PROJECTS_FILTERS: "pj.local.projects.filters",
	/**
	 * The Project Details sidebar's channel-tree accordion open/closed state — a JSON
	 * `Record<groupKey, boolean>` (`general|stages|teams|dms`). Persists the user's collapse
	 * preference across reloads; read after hydration (never during SSR) so it can't cause a
	 * hydration mismatch against the server-rendered defaults.
	 */
	PROJECT_CHANNEL_GROUPS: "pj.local.projects.channelGroups",
	/**
	 * Per-channel preference map for the channel-header actions (§1) — a JSON
	 * `Record<channelId, { starred?: boolean; muted?: boolean; pinned?: boolean }>`. The channel Star
	 * toggle, plus the kebab menu's Mute / Pin toggles, persist here optimistically until the live
	 * backend (`projects.channel_prefs`, behind `PROJECTS_BACKEND_LIVE`) owns them. Read after hydration
	 * only, so it never diverges from the SSR-painted baseline.
	 */
	PROJECT_CHANNEL_PREFS: "pj.local.projects.channelPrefs",
	/**
	 * Whether the owner's setup surface saves on its own when a field loses focus — `"1"` or `"0"`.
	 *
	 * A per-device working preference rather than an account setting: it says how somebody likes to
	 * edit at the desk they are sitting at, and it changes nothing about the project. Defaults to OFF,
	 * because a save is a write other people can see and the owner should opt into it rather than
	 * discover it. Shared cross-island (the footer rig owns the toggle, the body owns the blur that
	 * acts on it) and read only after hydration, so it can never diverge from the SSR paint.
	 */
	PROJECT_AUTOSAVE: "pj.local.projects.autoSave",
	/**
	 * When the setup surface last had a save acknowledged, as `{"id":"<projectId>","at":<epoch ms>}`.
	 *
	 * A DEVICE fact, not a project one: `ProjectSetup` carries no `updatedAt`, so there is nothing on
	 * the server projection to render and the only honest thing to report is what this browser
	 * watched happen. It is scoped to the id so a stale timestamp cannot be attributed to a different
	 * engagement — opening project B must not show project A's last save.
	 *
	 * ONE entry, deliberately, rather than a map keyed by project. A map grows without bound and
	 * needs an eviction rule nobody would ever tune; a single most-recent entry answers the only
	 * question the surface asks ("when did I last save THIS one?") and is empty for every other
	 * project, which is the correct answer there anyway.
	 */
	PROJECT_SAVED_AT: "pj.local.projects.savedAt",
	/**
	 * What the owner quoted per stage before the fee breakdown's "Cover seller commission" raised the
	 * prices: `[{"id":"<projectId>","quotes":[…]}]`, newest first, the last twenty projects. Read and
	 * checked against the prices in the form by `features/projects/core/cover-quotes.ts`.
	 */
	PROJECT_COVER_QUOTES: "pj.local.projects.coverQuotes",
	/**
	 * The File Explorer's zoom-driven view density (a `0`–`1` float). Below the centre threshold the
	 * workspace is the list/table view; above it, the grid — and within each half the value scales the
	 * card/thumbnail size. Shared cross-island (the footer View Control Rig ↔ the explorer body).
	 */
	FILES_ZOOM: "pj.local.files.zoom",
	/** The file tables' column arrangement (DataTable `ColumnLayout`: order, widths, hidden). */
	FILES_COLUMNS: "pj.local.files.columns",
	/** The folder colours last picked, newest first (a JSON array of `#rrggbb`). */
	FILES_FOLDER_COLORS: "pj.local.files.folderColors",
	/**
	 * Whether the `/files` details panel stands docked from 1280px (`"1"` open | `"0"` closed; absent is
	 * closed). The hub's own choice, apart from the shell's `CONTEXT_PANEL_DOCKED`: that one defaults
	 * open, and a details panel that opens by default is the auto-open this toggle replaced. Below
	 * 1280px the panel is a drawer that is never persisted.
	 */
	FILES_DETAILS_OPEN: "pj.local.files.detailsOpen",
	/** Whether the file inspector's details panel is open on desktop (`"1"`|`"0"`). */
	INSPECTOR_PANEL_OPEN: "pj.local.inspector.panelOpen",
	/**
	 * The inspector side panel's tab (`"view"` | `"details"`), shared by `/inspect` and the preview
	 * modal so the next file opens on the tab last chosen (Decision #400).
	 */
	INSPECTOR_PANEL_TAB: "pj.local.inspector.panelTab",
	/** Whether the file preview modal's side panel is open on desktop (`"1"`|`"0"`). */
	PREVIEW_ASIDE_OPEN: "pj.local.preview.asideOpen",
	/**
	 * The Catalogue console's zoom-driven view density (a `0`–`1` float) — the same list⇄grid model as
	 * the File Explorer, shared cross-island (the footer View Control Rig ↔ the console body). Its own key
	 * so the seller's catalogue density is independent of their file density.
	 */
	CATALOGUE_ZOOM: "pj.local.catalogue.zoom",
	/** The catalogue list's column arrangement (DataTable `ColumnLayout`: order, widths, hidden). */
	CATALOGUE_COLUMNS: "pj.local.catalogue.columns",
	/**
	 * Whether the listing workspace saves edits on its own — `"1"` or `"0"`. Absent reads as ON, the
	 * workspace's long-standing behaviour; a per-device preference read only after hydration.
	 */
	CATALOGUE_AUTOSAVE: "pj.local.catalogue.autoSave",
	/**
	 * Whether the workspace Roles screen saves a permission switch on its own — `"1"` or `"0"`.
	 * Absent reads as ON; a per-device preference read only after hydration (Decision #321).
	 */
	WORKSPACE_ROLES_AUTOSAVE: "pj.local.workspaceRoles.autoSave",
	/**
	 * The workspace console's zoom-driven view density (a `0`–`1` float) — the same list⇄grid model as
	 * the File Explorer, shared cross-island (the footer rig ↔ the roster body). One key across
	 * `/teams` and `/businesses`: they are one surface parameterised by kind, so a reader who set a
	 * comfortable density on their teams expects the same on their businesses.
	 */
	WORKSPACE_ZOOM: "pj.local.workspace.zoom",
	/**
	 * The workspace Members module's People density (a `0`–`1` float) — its own key, because People
	 * opens on the comparison TABLE (Teams C2) while the roster opens on cards, and a reader who widens
	 * one should not find the other moved. One key across `/teams` and `/businesses`, like the roster's.
	 */
	WORKSPACE_PEOPLE_ZOOM: "pj.local.workspace.peopleZoom",
	/**
	 * The workspace Members module's last reading of its people (`people` | `chart`), so the header
	 * band's Members tab returns a reader who left the org chart for Roles to the org chart. One key
	 * across `/teams` and `/businesses`, like the People density.
	 */
	WORKSPACE_PEOPLE_READING: "pj.local.workspace.peopleReading",
	/**
	 * The workspace Projects module's density (a `0`–`1` float, Decision #724) — its own key, because
	 * Projects opens on the comparison TABLE like People while the roster opens on cards. One key across
	 * `/teams` and `/businesses`, like the People density.
	 */
	WORKSPACE_PROJECTS_ZOOM: "pj.local.workspace.projectsZoom",
	/**
	 * The project Members tab's zoom-driven view density (a `0`–`1` float) — the same list⇄grid model
	 * as the File Explorer, shared cross-island (the footer rig ↔ the roster body). One key across the
	 * project, stage and conversation rosters: they are one surface over three scopes.
	 */
	MEMBERS_ZOOM: "pj.local.members.zoom",
	/** The project timeline's zoom, in px per day (the Gantt footer rig + the `Ctrl`+wheel gesture). */
	TIMELINE_ZOOM: "pj.local.timeline.zoom",
	/**
	 * The `/calendar` hub's view mode (`day` | `week` | `month` | `timeline`).
	 *
	 * Owned by the APP, not by the calendar engine: the hub hoists the view control into its footer
	 * band, so it passes `view` (and `zoom`) to the engine and the engine persists neither. Two
	 * owners for one value is how the reader's choice came to be written on every change and read
	 * back never.
	 */
	CALENDAR_VIEW: "pj.local.calendar.view",
	/** The `/calendar` hub's position on the calendar zoom axis (0 Month … 1 Day), set by its footer slider. */
	CALENDAR_ZOOM: "pj.local.calendar.zoom",
	/** The `/calendar` hub's timeline scale, in px per day. */
	CALENDAR_TIMELINE_ZOOM: "pj.local.calendar.timelineZoom",
	/** The `/calendar` hub's "Snap zoom to intervals" preference (`"false"` when switched off). */
	CALENDAR_SNAP_ZOOM: "pj.local.calendar.snapZoom",
	/** The meeting provider a host last picked in the event composer; a new entry's room starts on it. */
	CALENDAR_MEETING_PROVIDER: "pj.local.calendar.meetingProvider",
	/**
	 * Prefix for `/calendar?view=availability`'s local draft, one key per acting owner beneath it
	 * (`…:<owner>`): `{ openId, presets }` JSON, every template edited and not yet saved. Written on each
	 * edit, so leaving the page loses nothing and asks nothing; removed once nothing is pending
	 * (`features/calendar/core/availability-draft.ts`). Weekly hours only — no time-off reasons.
	 */
	CALENDAR_AVAILABILITY_DRAFT: "pj.local.calendar.availabilityDraft",
	/**
	 * Prefix for the calendar engine's own density persistence — it writes `…:zoom` beneath this.
	 * Registered rather than left as a literal at the call site so every client key on the platform is
	 * enumerable from one place.
	 */
	CALENDAR_DENSITY: "pj.local.calendar",
	/**
	 * The shopping basket — a JSON array of the item ids the visitor has added from an Entity View page
	 * (`/view/[id]`). A client-side stub until the `/api/basket` endpoint lands; shared cross-island so
	 * the sidebar CTA reflects the current basket membership.
	 */
	BASKET: "pj.local.basket",
	/**
	 * The basket the `/basket` lane last had selected (a `finance.baskets` id). An owner may keep
	 * several named baskets, so a reload that always landed on the default would silently move the
	 * reader off the wishlist they were working in.
	 */
	BASKET_LAST: "pj.local.basket.lastBasket",
	/**
	 * The owner scope (`personal` · `team:{id}` · …) the header basket drawer's switcher last chose,
	 * off the checkout routes — where the URL's `?owner=` is the selection instead.
	 */
	BASKET_OWNER: "pj.local.basket.owner",
	/**
	 * The in-progress checkout draft — a JSON blob of the buyer's UNSUBMITTED selections (chosen
	 * provider, chosen card id, typed promo code) keyed by basket id. Deliberately **never** an amount
	 * and **never** an instrument: every figure is server-computed and a card is an opaque Stripe
	 * reference, so nothing persisted here can be replayed into a charge. Cleared once a checkout
	 * succeeds.
	 */
	CHECKOUT_DRAFT: "pj.local.checkout.draft",
	/**
	 * DEV-ONLY. Persisted screen position of the Money Flow debugger window (`{x,y}` JSON), so it
	 * reopens where the developer left it. Inert in production (the host is build-excluded).
	 */
	MONEY_FLOW_WINDOW_POS: "pj.local.dev.moneyFlowWindowPos",
	/** DEV-ONLY. Persisted size of the Money Flow debugger window (`{w,h}` px JSON). */
	MONEY_FLOW_WINDOW_SIZE: "pj.local.dev.moneyFlowWindowSize",
	/**
	 * DEV-ONLY. Whether the Money Flow debugger window is currently OPEN (`"1"`|`"0"`), so an open
	 * window reappears (in its saved position) after a navigation or hard refresh. Inert in production.
	 */
	MONEY_FLOW_WINDOW_OPEN: "pj.local.dev.moneyFlowWindowOpen",
	/**
	 * The `/messages` inbox sidebar's applied search + partition + advanced-filter state — a single JSON
	 * blob (`ConversationListParams`, sans cursor). Restores the last-left inbox filters across reloads
	 * (the Continuity rule). Read after hydration only, so it never diverges from the SSR baseline.
	 */
	MESSAGES_FILTERS: "pj.local.messages.filters",
	/**
	 * The `/messages` body inbox row density — `"comfortable"` (default, two-line rows with the
	 * engagement context) or `"compact"`. Owned by the footer band's density control, read by the body.
	 * Mirrors the Files zoom key: the footer band owns density, the body reads it.
	 */
	MESSAGES_DENSITY: "pj.local.messages.density",
	/**
	 * Whether the middle-nav frame's right context panel stands docked from 1280px (`"1"` open | `"0"`
	 * closed) — one preference for every surface that registers a panel (a conversation's context, a
	 * channel's details), like the lane width. Read after hydration; below 1280px the panel is a drawer
	 * that is never persisted.
	 */
	CONTEXT_PANEL_DOCKED: "pj.local.shell.contextPanel",
	/** Persisted width (px) of the middle-nav frame's right context panel — restored by `MiddleNavPanel`. */
	CONTEXT_PANEL_WIDTH: "pj.local.shell.contextPanelWidth",
	/**
	 * DEV-ONLY. Persisted screen position of the Dev Tools Context-Switcher window (`{x,y}` JSON), so it
	 * reopens where the developer left it. Inert in production (the Dev Tools are build-excluded).
	 */
	DEV_CONTEXT_WINDOW_POS: "pj.local.dev.contextWindowPos",
	/** DEV-ONLY. Persisted screen position of the Dev Tools Log & API Inspector window (`{x,y}` JSON). */
	DEV_INSPECTOR_WINDOW_POS: "pj.local.dev.inspectorWindowPos",
	/**
	 * DEV-ONLY. Persisted size of the Dev Tools Context-Switcher window (`{w,h}` px JSON), so a window
	 * resized via its corner handle reopens at that size. Inert in production (Dev Tools are build-excluded).
	 */
	DEV_CONTEXT_WINDOW_SIZE: "pj.local.dev.contextWindowSize",
	/** DEV-ONLY. Persisted size of the Dev Tools Log & API Inspector window (`{w,h}` px JSON). */
	DEV_INSPECTOR_WINDOW_SIZE: "pj.local.dev.inspectorWindowSize",
	/**
	 * DEV-ONLY. Whether the Context-Switcher window is currently OPEN (`"1"`|`"0"`), so an open window
	 * reappears (in its saved position) after a navigation or hard refresh. Inert in production.
	 */
	DEV_CONTEXT_WINDOW_OPEN: "pj.local.dev.contextWindowOpen",
	/** DEV-ONLY. Whether the Log & API Inspector window is currently OPEN (`"1"`|`"0"`). */
	DEV_INSPECTOR_WINDOW_OPEN: "pj.local.dev.inspectorWindowOpen",
	/**
	 * DEV-ONLY. The Dev Tools Invites window — the draggable QA panel that lists every invitation the
	 * developer has sent and can FORCE an invitee's answer without a second account. Position (`{x,y}`),
	 * size (`{w,h}`) and open flag, persisted like the two sibling windows. Inert in production (the Dev
	 * Tools are build-excluded, and the server answers its endpoints 404 outside development).
	 */
	DEV_INVITES_WINDOW_POS: "pj.local.dev.invitesWindowPos",
	DEV_INVITES_WINDOW_SIZE: "pj.local.dev.invitesWindowSize",
	DEV_INVITES_WINDOW_OPEN: "pj.local.dev.invitesWindowOpen",
	/**
	 * DEV-ONLY. The persisted dev log ring buffer (a JSON `LogEntry[]`), so captured logs survive page
	 * navigations and hard refreshes (F5). Written through by the logger while "keep logs on refresh" is
	 * on, and flushed on page unload when it is off. Inert in production (the logger keeps no history
	 * there, so nothing is ever written).
	 */
	DEV_LOG_CACHE: "pj.local.dev.logCache",
	/**
	 * DEV-ONLY. The "Keep logs on refresh" preference (`"1"`|`"0"`, default on) — the Log Inspector's
	 * persistence switch. Governs whether {@link DEV_LOG_CACHE} carries over a reload or is flushed on
	 * unload. Inert in production.
	 */
	DEV_LOG_PERSIST: "pj.local.dev.logPersist",
} as const;
// #endregion

// #region Cookies (some HttpOnly + server-owned — documented here for the whole team)
/**
 * Cookie names. The session cookies themselves are `sb-access-token` / `sb-refresh-token`, owned by
 * `auth-cookies.ts` (HttpOnly, server-set, unreadable from JS); the catalogue lane's memory is app-owned.
 */
export const CookieKeys = {
	/**
	 * The `/catalogue*` lane's memory — its filter, team selection and open sections
	 * (`features/catalogue/core/lane-model.ts`). Readable, not HttpOnly: the lane writes it and the
	 * server paints the lane from it on the next catalogue page. Carries no identifiers.
	 */
	CATALOGUE_LANE: "pj_catalogue_lane",
	/**
	 * The shared middle-nav lane width in whole px — the server-readable mirror of
	 * {@link LocalKeys.MIDDLE_LANE_WIDTH}, written by the `MiddleNavSplitter` island on every committed
	 * drag, key step or collapse, and re-written by `_app.tsx`'s pre-paint script when it is missing.
	 * The server paints `--shell-lane-w` on `<html>` and the lane from it, so the first byte has the
	 * reader's width (`utils/lane-width-context.ts`). Presentation only; dotted like `pj.a11y` and
	 * `pj.screen_share`, its sibling first-paint mirrors.
	 */
	LANE_WIDTH: "pj.lane_w",
} as const;
// #endregion

// #region System caches (CacheStorage / IndexedDB store names)
/** Named `CacheStorage` buckets and IndexedDB store names. */
export const CacheKeys = {
	/**
	 * IndexedDB database holding writes made while offline, awaiting a connection.
	 *
	 * IndexedDB rather than `localStorage` because a queued write is a structured payload measured in
	 * tens of kilobytes, and `localStorage` is a synchronous ~5 MB string store shared by every key on
	 * the origin — a project's whole configuration serialised into it would compete for that budget
	 * with every preference beside it, and would block the main thread on each write.
	 */
	OFFLINE_DB: "pj-offline",
	/** Object store inside {@link CacheKeys.OFFLINE_DB}: one pending write per project, keyed by id. */
	OFFLINE_WRITES: "writes",
	/**
	 * `CacheStorage` bucket for the shell the service worker serves offline.
	 *
	 * Versioned in the name rather than by a stored generation number, so a deploy that changes the
	 * caching rules discards the previous bucket wholesale on activate instead of inheriting entries
	 * written under rules it no longer applies.
	 */
	SHELL_CACHE: "pj-shell-v1",
} as const;
// #endregion

/** Union of every known key literal — handy for exhaustive audits/telemetry. */
export type StorageKey =
	| (typeof SessionKeys)[keyof typeof SessionKeys]
	| (typeof LocalKeys)[keyof typeof LocalKeys]
	| (typeof CookieKeys)[keyof typeof CookieKeys]
	| (typeof CacheKeys)[keyof typeof CacheKeys];

// #region SSR-safe accessors
/**
 * Read/write helpers that no-op safely when there is no DOM (server render / prerender). They keep
 * the `try/catch` for Safari private-mode + storage-disabled once, here, rather than at every call
 * site. Prefer these over touching `globalThis.sessionStorage` directly.
 */
function store(kind: "session" | "local"): Storage | null {
	try {
		return kind === "session" ? globalThis.sessionStorage : globalThis.localStorage;
	} catch {
		return null;
	}
}

/** Read a stored string, or `null` if unset/unavailable. */
export function readStored(kind: "session" | "local", key: StorageKey): string | null {
	try {
		return store(kind)?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

/** Persist a string. Silently no-ops when storage is unavailable. */
export function writeStored(kind: "session" | "local", key: StorageKey, value: string): void {
	try {
		store(kind)?.setItem(key, value);
	} catch {
		// storage full / disabled — non-fatal, the feature degrades to in-memory only.
	}
}

/** Remove a stored key. */
export function removeStored(kind: "session" | "local", key: StorageKey): void {
	try {
		store(kind)?.removeItem(key);
	} catch {
		// no-op
	}
}
// #endregion
