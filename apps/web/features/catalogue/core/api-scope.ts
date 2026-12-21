import { teamOfCataloguePath, teamScopedApiPath } from "@projective/types/catalogue";

/**
 * api-scope — which seller a catalogue API call speaks for (Decision #312). A page under
 * `/teams/:handle/catalogue` reads and writes as that team, so every `/api/catalogue/*` call it makes
 * carries `?team=<handle>`, which the route verifies before acting. So does the Availability section's
 * `/api/scheduling/presets`: a team listing's presets are the team schedule's (Decision #500 (e)). The team is read from the tab's
 * address at call time, so the scope can never drift from the page making the call. Client-only:
 * without a `location` (the server, a test) nothing is scoped.
 */

const CATALOGUE_API = "/api/catalogue/";
/** The preset reads and writes a listing's Availability section makes (Decision #500 (e)). */
const PRESETS_API = "/api/scheduling/presets";

/** The team the page in this tab speaks for, or `undefined` for the acting seller. */
export function pageCatalogueTeam(): string | undefined {
	const pathname = (globalThis as { location?: { pathname?: string } }).location?.pathname;
	return pathname ? teamOfCataloguePath(pathname) : undefined;
}

/**
 * `path` scoped to a team when it is a catalogue (or preset) API path; any other path is unchanged. The
 * team is the page's unless the caller names one: `null` speaks for the acting seller whatever page
 * the call is made from, as a listing created from the header over a team's catalogue must (Decision
 * #788).
 */
export function catalogueApiPath(
	path: string,
	team: string | null | undefined = pageCatalogueTeam(),
): string {
	return path.startsWith(CATALOGUE_API) || path.startsWith(PRESETS_API)
		? teamScopedApiPath(path, team ?? undefined)
		: path;
}
