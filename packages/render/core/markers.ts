/**
 * The strings the page and island layer writes into a page and reads back from it (Decision #756
 * (E)(a), #761): its comment ranges, the attribute a link opts into client navigation with, and the
 * names a partial request and its answer carry. The server (`island.ts`, `runtime.ts`) and the
 * browser (`revive.ts`, `navigation.ts`) import them from here, so both sides spell them the same
 * way. This module imports nothing.
 *
 * Several names are the ones Fresh gave them: `f-client-nav`, `?fresh-partial`, `data-frsh-key`, and
 * `fClientNav` in a history entry. They are part of the app's own contract now: the swap
 * engine (`apps/web/utils/partial-swap.ts`) and the stores that write history read them too.
 */

// #region Comment ranges

/** Opens an island range: `<!--pj:island:<name>:<props index>:<key>-->`. */
export const ISLAND_OPEN = "pj:island:";
/** Closes an island range. */
export const ISLAND_CLOSE = "/pj:island";
/** Opens a slot range: `<!--pj:slot:<id>:<name>-->`. */
export const SLOT_OPEN = "pj:slot:";
/** Closes a slot range. */
export const SLOT_CLOSE = "/pj:slot";
/** Opens a partial range: `<!--pj:partial:<name>-->`. */
export const PARTIAL_OPEN = "pj:partial:";
/** Closes a partial range. */
export const PARTIAL_CLOSE = "/pj:partial";

// #endregion

// #region Client navigation

/**
 * The attribute a link, or an element around it, opts into client navigation with; `"false"` opts
 * out.
 */
export const CLIENT_NAV_ATTR = "f-client-nav";

/**
 * The query parameter a partial request carries (`?fresh-partial=true`). `ctx.isPartial` and the
 * redirect that preserves it read it here; the app's resource-timing check
 * (`apps/web/utils/client-nav.ts`) spells it out too.
 */
export const PARTIAL_SEARCH_PARAM = "fresh-partial";

/** The response header that names a partial answer's state script (`pj-partial-<id>`). */
export const PARTIAL_ID_HEADER = "X-Partial-Id";

/** The id prefix of a partial answer's state script. */
export const PARTIAL_STATE_PREFIX = "pj-partial-";

/** The `data-*` attribute that carries a keyed element's key inside an island or a partial. */
export const DATA_KEY_ATTR = "data-frsh-key";

// #endregion
