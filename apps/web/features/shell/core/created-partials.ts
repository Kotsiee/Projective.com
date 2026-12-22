import { HOME_BODY_PARTIAL } from "@features/home/core/home-nav.ts";
import type { CreatedRecord } from "./created-record.ts";

/**
 * created-partials — the server-rendered lists a create changes (Decision #792). An island that lists
 * records reads again by itself (`create-bridge.ts` `onCreated`); a list the server drew sits in a named
 * `<Partial>`, and the create host has the page in view swap it for a new one. A name that is not on the
 * page costs nothing.
 */

// #region Names
/** The `/projects` index: its header, its filters and its rows. */
export const PROJECTS_INDEX_PARTIAL = "projects-index";

/** A team or business console's Overview, Analytics or Activity tab. */
export const CONSOLE_HOME_PARTIAL = "console-home";

/** A team or business console's Projects module. */
export const CONSOLE_PROJECTS_PARTIAL = "console-projects";
// #endregion

const HOMES: readonly string[] = [HOME_BODY_PARTIAL, CONSOLE_HOME_PARTIAL];

/** The partials that may show a new record. */
export function createdPartials(entity: CreatedRecord["entity"]): readonly string[] {
	return entity === "project"
		? [...HOMES, PROJECTS_INDEX_PARTIAL, CONSOLE_PROJECTS_PARTIAL]
		: HOMES;
}
