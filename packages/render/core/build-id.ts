/**
 * The build's id, the value `asset()` appends as `?__frsh_c=` and the static file server compares
 * it with to answer a year-long cache (Decision #756 (C)(3), RT9). The `projective:islands` Vite
 * plugin replaces `__PJ_BUILD_ID__` with one id per build, the same in the server and the client
 * bundle, as Fresh's plugin does with its `BUILD_ID`. Outside a build (a unit test) it reads
 * `"development"`.
 */

declare const __PJ_BUILD_ID__: string | undefined;

/** The build's id. */
export const BUILD_ID: string = typeof __PJ_BUILD_ID__ === "string"
	? __PJ_BUILD_ID__
	: "development";

/** The query parameter that pins an asset URL to one build (Fresh's, kept until RT10). */
export const ASSET_CACHE_BUST_KEY = "__frsh_c";
