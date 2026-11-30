import { HttpError } from "fresh";
import { define } from "@web/utils/state.ts";

/**
 * `/legal/workspace/audit-packs` — the IP workspace's audit packs (Decision #270, ruling (a)) — is not
 * built, so the address answers 404 and no placeholder is reachable (LG0). LG4 opened the workspace's
 * index and its transfer records (Decision #643); LG5 opens audit packs. `workspace` stays a reserved
 * legal segment, a restricted surface and a robots `Disallow`, and the route stays in `(dashboard)`, so
 * its guard still meets a guest first.
 */
export const unbuiltWorkspaceHandler = define.handlers({
	GET() {
		throw new HttpError(404);
	},
});
