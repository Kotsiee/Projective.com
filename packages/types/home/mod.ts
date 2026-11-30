/**
 * `home` shapes — the signed-in `/home` command center and its tabs (`/home/analytics`,
 * `/home/activity`; PRD-A1).
 *
 * A read projection with no table of its own: every section is composed from reads other surfaces
 * already own, so nothing here has a migration or a `documentation/database/*` page.
 *
 *   - `context`   — whose home it is (`personal` · `team` · `business` · `restricted`) and the tabs.
 *   - `view-model` — the page's whole first paint, one discriminated shape per tab.
 *   - `attention` — the queue's urgency rule and order.
 *   - `activity-cursor` — the activity stream's two-source keyset cursor and merge.
 *   - `metrics`   — the join window, the bench's re-hire rate, a completeness percentage.
 */
export * from "./activity-cursor.ts";
export * from "./attention.ts";
export * from "./context.ts";
export * from "./metrics.ts";
export * from "./view-model.ts";
